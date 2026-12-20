import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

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

// Server-side rate limiter & cache to strictly enforce the Gemini Free Tier limit (5 requests per minute)
let lastGeminiCallTimestamp = 0;
let lastKnownBuyers: any[] = [];
const MIN_GEMINI_INTERVAL_MS = 12000; // 12s ensures strictly under 5 RPM

// Analyze screen endpoint for Facebook buyer identification
app.post("/api/analyze-screen", async (req, res) => {
  try {
    const { imageBase64, forced } = req.body;
    if (!imageBase64) {
      res.status(400).json({ error: "No imageBase64 provided", buyers: [] });
      return;
    }

    const now = Date.now();
    const elapsed = now - lastGeminiCallTimestamp;

    // If client requested too fast without explicit manual override, return cached results cleanly
    if (!forced && elapsed < MIN_GEMINI_INTERVAL_MS && lastGeminiCallTimestamp > 0) {
      const waitSeconds = Math.ceil((MIN_GEMINI_INTERVAL_MS - elapsed) / 1000);
      res.json({
        buyers: lastKnownBuyers,
        cached: true,
        isQuotaExceeded: false,
        retryAfterSeconds: waitSeconds,
      });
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

    const schemaConfig = {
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
    };

    const callGemini = async (modelName: string) => {
      return await ai.models.generateContent({
        model: modelName,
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
        config: schemaConfig,
      });
    };

    let response;
    try {
      lastGeminiCallTimestamp = Date.now();
      response = await callGemini("gemini-3.8-flash");
    } catch (primaryErr: any) {
      const primaryErrStr = String(primaryErr?.message || primaryErr || "");
      const isQuota = primaryErrStr.includes("429") || 
                      primaryErrStr.includes("quota") || 
                      primaryErrStr.includes("RESOURCE_EXHAUSTED");

      if (isQuota) {
        console.warn("Primary model rate limit hit, attempting fallback to gemini-2.5-flash...");
        try {
          response = await callGemini("gemini-2.5-flash");
        } catch (fallbackErr: any) {
          console.warn("Fallback model also encountered rate limit or error:", fallbackErr?.message || fallbackErr);
          throw primaryErr; // Propagate for unified quota calculation
        }
      } else {
        throw primaryErr;
      }
    }

    const text = response?.text;
    if (!text) {
      res.json({ buyers: lastKnownBuyers, cached: true });
      return;
    }

    try {
      const data = JSON.parse(text);
      if (Array.isArray(data?.buyers)) {
        lastKnownBuyers = data.buyers;
      }
      res.json({
        buyers: Array.isArray(data?.buyers) ? data.buyers : [],
        isQuotaExceeded: false,
      });
    } catch (parseError) {
      console.warn("JSON parse warning, returning cached buyers:", parseError);
      res.json({ buyers: lastKnownBuyers, cached: true });
    }
  } catch (error: any) {
    const errorStr = String(error?.message || error || "");
    const isQuota = errorStr.includes("429") ||
                    errorStr.includes("quota") ||
                    errorStr.includes("RESOURCE_EXHAUSTED");

    let retryAfterSeconds = 20;
    const retryMatch = errorStr.match(/retry in ([0-9.]+)s/i);
    if (retryMatch && retryMatch[1]) {
      retryAfterSeconds = Math.max(5, Math.ceil(parseFloat(retryMatch[1])));
    }

    if (isQuota) {
      console.warn(`[Quota Protection] Gemini rate limit reached. Auto-cooling for ${retryAfterSeconds}s.`);
      // Return 200 with structured quota instructions so client gracefully pauses without error crashes
      res.status(200).json({
        buyers: lastKnownBuyers,
        cached: true,
        isQuotaExceeded: true,
        retryAfterSeconds: retryAfterSeconds,
        error: `Gemini Free Tier quota reached. Cooling down for ${retryAfterSeconds}s before resuming.`,
      });
      return;
    }

    console.warn("Non-quota API error caught:", errorStr);
    res.status(200).json({
      buyers: lastKnownBuyers,
      cached: true,
      isQuotaExceeded: false,
      error: error?.message || "Temporarily unable to process frame",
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
    app.use((_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

setupApp();
