import { GoogleGenAI, LiveServerMessage, Modality } from "@google/genai";
import { Buyer } from '../types';

const getAi = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("GEMINI_API_KEY is missing");
    throw new Error("API Key is missing. Please check your configuration.");
  }
  return new GoogleGenAI({ apiKey });
};

export const analyzeFacebookScreen = async (base64Image: string): Promise<{ buyers: Buyer[] }> => {
  try {
    const ai = getAi();
    const model = "gemini-2.5-flash";
    const prompt = `
      Analyze this screenshot of a Facebook Live or Post comments section.
      Identify potential buyers who are expressing intent to purchase or asking about price/availability.
      Ignore casual viewers or random comments.
      
      CRITICAL INSTRUCTION FOR NAMES:
      You MUST extract the EXACT username as it appears in the Facebook UI (usually in bold text right above or next to the comment). 
      DO NOT guess, hallucinate, or make up names. DO NOT extract names from the body of the comment itself.
      If you cannot clearly read the username for a comment, do not include that comment.
      
      For each potential buyer, extract:
      - Name (The exact Facebook username of the commenter)
      - The exact comment text
      - Intent level (HOT: "sold", "mine", "buy", "take it"; WARM: "price?", "how much", "details"; COLD: generic questions)
      - A suggested short, friendly reply to close the sale or provide info.

      Return JSON:
      {
        "buyers": [
          {
            "id": "unique_id_based_on_name_and_time",
            "name": "Exact Facebook Username",
            "comment": "Comment text",
            "intent": "hot" | "warm" | "cold",
            "suggestedReply": "Reply text",
            "timestamp": "Current time"
          }
        ]
      }
    `;

    const response = await ai.models.generateContent({
      model: model,
      contents: {
        parts: [
          { inlineData: { mimeType: "image/jpeg", data: base64Image } },
          { text: prompt }
        ]
      },
      config: {
        responseMimeType: "application/json"
      }
    });

    const text = response.text;
    if (!text) return { buyers: [] };
    
    const data = JSON.parse(text);
    return {
      buyers: data.buyers.map((b: any) => ({
        ...b,
        id: Math.random().toString(36).substr(2, 9),
        timestamp: new Date().toLocaleTimeString()
      }))
    };
  } catch (e) {
    console.error("Failed to parse Gemini response", e);
    return { buyers: [] };
  }
};

export const connectLiveAssistant = (callbacks: {
  onopen: () => void,
  onmessage: (msg: LiveServerMessage) => void,
  onclose: () => void,
  onerror: (err: any) => void
}) => {
  const ai = getAi();
  return ai.live.connect({
    model: "gemini-2.5-flash-native-audio-preview-09-2025",
    callbacks,
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: "Zephyr" } },
      },
      systemInstruction: "You are a helpful sales assistant for a Facebook Live seller. Listen to the seller and the environment. When the seller asks for help or when you spot a buyer in the visual feed (which will be sent separately), provide short, punchy advice.",
    },
  });
};
