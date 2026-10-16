import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

// Body parser with 25mb limit for screen frames
app.use(express.json({ limit: "25mb" }));

// Lazy initialize Gemini client
let aiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  if (!aiClient) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY environment variable is not configured.");
    }
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return aiClient;
}

// Health check endpoint
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    hasApiKey: Boolean(process.env.GEMINI_API_KEY),
    timestamp: new Date().toISOString(),
  });
});

// Analyze screen endpoint for Facebook buyer identification
app.post("/api/analyze-screen", async (req, res) => {
  try {
    const { imageBase64 } = req.body;
    if (!imageBase64) {
      res.status(400).json({ error: "No imageBase64 provided" });
      return;
    }

    const ai = getGeminiClient();
    const prompt = `
You are an expert sales assistant analyzing a live video, screen share, or screenshot of Facebook Live comments, Facebook Post comments, or Marketplace / Messenger chat.

TASK:
Identify and extract all potential buyers who are expressing interest, intent to purchase, asking about price/availability/shipping/size, or claiming items (e.g., "sold", "mine", "want", "take it", "how much", "available?", "price?", "dm sent").

CRITICAL RULES FOR ACCURACY:
1. NAME ACCURACY: Extract the EXACT human commenter's name or profile username as shown in bold text right beside or above their comment. 
   - NEVER use Facebook UI buttons or badge words as names (DO NOT use "Follow", "Top fan", "Author", "Admin", "Moderator", "View more comments", "Reply", "Like", "Share", "Send message", "Facebook User").
   - If a name is cut off or illegible, make your best high-confidence reading from visible characters.
2. COMMENT TEXT: Extract the exact comment text accurately.
3. INTENT CLASSIFICATION:
   - "hot": Strong buying triggers (e.g., "sold", "mine", "claiming item #2", "I'll take it", "send invoice", "ready to pay", "want both").
   - "warm": High interest or inquiries (e.g., "how much?", "what size is this?", "is this still available?", "do you ship to TX?", "can I see the back?", "interested").
   - "cold": Mild interest or general inquiries (e.g., "pretty color", "what is this made of?", "nice collection").
4. SUGGESTED REPLY: Generate a short, punchy, hyper-effective sales closing response ready for the seller to copy-paste.
5. IGNORE spam, random chat reactions, or seller's own broadcast comments.

Return a valid JSON object matching this schema.
`;

    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: "image/jpeg",
              data: imageBase64,
            },
          },
          { text: prompt },
        ],
      },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            buyers: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: {
                    type: Type.STRING,
                    description: "The exact Facebook username/commenter name.",
                  },
                  comment: {
                    type: Type.STRING,
                    description: "The exact comment message text.",
                  },
                  intent: {
                    type: Type.STRING,
                    description: "Intent level: hot, warm, or cold.",
                  },
                  suggestedReply: {
                    type: Type.STRING,
                    description: "A fast, actionable, friendly suggested reply for the seller.",
                  },
                },
                required: ["name", "comment", "intent", "suggestedReply"],
              },
            },
          },
          required: ["buyers"],
        },
      },
    });

    const text = response.text;
    if (!text) {
      res.json({ buyers: [] });
      return;
    }

    try {
      const data = JSON.parse(text);
      res.json(data);
    } catch (parseError) {
      console.error("JSON parse error:", parseError, text);
      res.json({ buyers: [] });
    }
  } catch (error: any) {
    const errorStr = String(error?.message || error || "");
    console.error("Error in /api/analyze-screen:", errorStr);

    // Express requires numeric status code (e.g. 429, 500).
    // Google RPC status may return string 'RESOURCE_EXHAUSTED' which causes RangeError if passed directly.
    let numericStatus = 500;
    const rawStatus = error?.status || error?.statusCode;
    if (typeof rawStatus === "number" && rawStatus >= 100 && rawStatus < 600) {
      numericStatus = rawStatus;
    } else if (
      rawStatus === "RESOURCE_EXHAUSTED" ||
      errorStr.includes("429") ||
      errorStr.includes("quota") ||
      errorStr.includes("RESOURCE_EXHAUSTED")
    ) {
      numericStatus = 429;
    }

    // Try extracting retry delay seconds from Gemini error if present
    let retryAfterSeconds = 15;
    const retryMatch = errorStr.match(/retry in ([0-9.]+)s/i);
    if (retryMatch && retryMatch[1]) {
      retryAfterSeconds = Math.max(5, Math.ceil(parseFloat(retryMatch[1])));
    }

    res.status(numericStatus).json({
      error: numericStatus === 429 
        ? `Gemini quota reached. Resuming automatically in ${retryAfterSeconds}s.` 
        : (error?.message || "Failed to analyze screen frame with Gemini."),
      isQuotaExceeded: numericStatus === 429,
      retryAfterSeconds: numericStatus === 429 ? retryAfterSeconds : undefined,
      buyers: [],
    });
  }
});

// Always return JSON for API errors so client never gets an HTML error page
app.use("/api", (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("API error handler caught:", err);
  res.status(500).json({
    error: err?.message || "Internal API Error",
    buyers: [],
  });
});

// Setup Vite or static serving
async function setupApp() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

setupApp();
