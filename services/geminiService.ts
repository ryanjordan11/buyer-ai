import { Buyer } from '../types';

export interface ScreenAnalysisResult {
  buyers: Buyer[];
  error?: string;
  isQuotaExceeded?: boolean;
  retryAfterSeconds?: number;
}

/**
 * Analyzes a screenshot of a Facebook Live stream, Post comments, or chat
 * by sending the frame to the full-stack server API backed by Gemini 3.8 Flash.
 */
export const analyzeFacebookScreen = async (base64Image: string, forced: boolean = false): Promise<ScreenAnalysisResult> => {
  try {
    const response = await fetch('/api/analyze-screen', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ imageBase64: base64Image, forced }),
    });

    const contentType = response.headers.get('content-type') || '';
    let data: any = null;

    if (contentType.includes('application/json')) {
      try {
        data = await response.json();
      } catch (jsonErr) {
        console.warn("JSON parse warning on API response:", jsonErr);
      }
    } else {
      // Non-JSON response (e.g. HTML error page or proxy error)
      const rawText = await response.text();
      console.warn("Non-JSON response from /api/analyze-screen:", rawText.slice(0, 150));
      return {
        buyers: [],
        error: `Server returned unexpected format (${response.status}). Please try again.`,
      };
    }

    if (!response.ok || data?.isQuotaExceeded) {
      const isQuota = response.status === 429 || Boolean(data?.isQuotaExceeded);
      const retryAfterSeconds = data?.retryAfterSeconds || (isQuota ? 20 : undefined);
      const errorMessage = data?.error || (isQuota ? `API Quota limit reached. Pausing for ${retryAfterSeconds}s.` : `Server error: ${response.status}`);

      return {
        buyers: [],
        error: errorMessage,
        isQuotaExceeded: isQuota,
        retryAfterSeconds: retryAfterSeconds,
      };
    }

    const rawBuyers = Array.isArray(data?.buyers) ? data.buyers : [];

    const parsedBuyers: Buyer[] = rawBuyers.map((b: any, index: number) => {
      const sanitizedIntent = ['hot', 'warm', 'cold'].includes(b.intent?.toLowerCase()) 
        ? b.intent.toLowerCase() 
        : 'warm';

      return {
        id: b.id || `buyer_${Date.now()}_${index}_${Math.random().toString(36).substring(2, 7)}`,
        name: (b.name || 'Facebook User').trim(),
        comment: (b.comment || '').trim(),
        intent: sanitizedIntent as 'hot' | 'warm' | 'cold',
        suggestedReply: (b.suggestedReply || 'Thanks for your interest! Sending you a message right now with all the details.').trim(),
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      };
    });

    return { 
      buyers: parsedBuyers,
      isQuotaExceeded: false,
    };
  } catch (error: any) {
    console.error("Network or parsing error analyzing screen:", error);
    return { 
      buyers: [], 
      error: error?.message || "Failed to communicate with screen analysis service.",
    };
  }
};
