import { supabase } from "@/integrations/supabase/client";

export type AiCopyTarget = "title" | "description" | "both";
export type AiCopyTone = "warm" | "professional" | "faith" | "celebratory";

export interface AiGroupCopyPayload {
  target: AiCopyTarget;
  category: string;
  categoryLabel: string;
  draftName?: string;
  draftDescription?: string;
  hint?: string;
  tone: AiCopyTone;
  targetAmount?: string;
  contributionAmount?: string;
  frequency?: string;
  endDate?: string;
  coverImageDataUrl?: string | null;
  excludeTitles?: string[];
  excludeDescriptions?: string[];
}

export interface AiGroupCopyResponse {
  titles: string[];
  descriptions: string[];
  source: "gemini" | "smart_templates";
  model?: string;
  usedImage: boolean;
  quotaReached?: boolean;
  remaining?: number;
  notice?: string;
}

export async function generateAiGroupCopy(
  payload: AiGroupCopyPayload
): Promise<AiGroupCopyResponse> {
  const { data, error } = await supabase.functions.invoke("ai-group-copy", {
    body: {
      ...payload,
      coverImageDataUrl: payload.coverImageDataUrl || undefined,
    },
  });

  if (error) {
    let message = "Could not generate suggestions right now. Please try again.";
    try {
      const ctx = (error as { context?: unknown }).context;
      if (ctx instanceof Response) {
        const parsed = await ctx.json().catch(() => null);
        if (typeof parsed?.error === "string" && parsed.error.trim()) {
          message = parsed.error.trim();
        }
      } else if (typeof error.message === "string" && error.message.trim() && !error.message.includes("non-2xx")) {
        message = error.message.trim();
      }
    } catch {
      // keep default friendly error
    }
    throw new Error(message);
  }

  if (!data || typeof data !== "object") {
    throw new Error("No suggestions were returned. Please try again.");
  }

  return {
    titles: Array.isArray(data.titles) ? data.titles : [],
    descriptions: Array.isArray(data.descriptions) ? data.descriptions : [],
    source: data.source === "gemini" ? "gemini" : "smart_templates",
    model: typeof data.model === "string" ? data.model : undefined,
    usedImage: Boolean(data.usedImage),
    quotaReached: Boolean(data.quotaReached),
    remaining: typeof data.remaining === "number" ? data.remaining : undefined,
    notice: typeof data.notice === "string" ? data.notice : undefined,
  };
}
