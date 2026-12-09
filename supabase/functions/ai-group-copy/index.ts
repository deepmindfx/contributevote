import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

const GROUP_NAME_MAX_LENGTH = 35;
const GROUP_DESCRIPTION_MAX_LENGTH = 500;
const GROUP_DESCRIPTION_MAX_LINES = 8;
const MAX_IMAGE_BASE64_CHARS = 560_000; // ~410 KB raw image ceiling

const DISALLOWED_NAME_CHARS = /[\p{Cc}\p{Cf}<>@#$%*/\\|{}[\]^=;:?"`~+!()_]/gu;
const DISALLOWED_DESC_CHARS = /[\p{Cc}\p{Cf}<>{}\\]|`/gu;
const URL_PATTERN = /(https?:\/\/\S+|www\.\S+|\b[a-z0-9-]+\.(com|ng|net|org|io|co|me|ly|xyz|app|site|link|gg)\b)/gi;

type TargetMode = "title" | "description" | "both";
type ToneMode = "warm" | "professional" | "faith" | "celebratory";

interface AiGroupCopyRequest {
  action?: "generate" | "test";
  target?: TargetMode;
  category?: string;
  categoryLabel?: string;
  draftName?: string;
  draftDescription?: string;
  hint?: string;
  tone?: ToneMode;
  targetAmount?: string;
  contributionAmount?: string;
  frequency?: string;
  endDate?: string;
  coverImageDataUrl?: string;
}

interface AiRuntimeSettings {
  enabled: boolean;
  apiKey: string;
  model: string;
  hourlyLimit: number;
  allowCoverPhoto: boolean;
  source: "database" | "env" | "none";
}

const AI_SETTINGS_CACHE_MS = 15_000;
let cachedAiSettings: AiRuntimeSettings | null = null;
let cachedAiSettingsAt = 0;

async function getAiRuntimeSettings(
  supabaseAdmin: any,
  forceRefresh = false
): Promise<AiRuntimeSettings> {
  const now = Date.now();
  if (!forceRefresh && cachedAiSettings && now - cachedAiSettingsAt < AI_SETTINGS_CACHE_MS) {
    return cachedAiSettings;
  }

  const envKey = (Deno.env.get("GEMINI_API_KEY") || Deno.env.get("GOOGLE_AI_STUDIO_API_KEY") || "").trim();
  const envModel = (Deno.env.get("GEMINI_MODEL") || "").trim();

  let dbRow: any = null;
  try {
    const { data, error } = await supabaseAdmin
      .from("platform_ai_settings")
      .select("enabled, gemini_api_key, gemini_model, hourly_limit_per_user, allow_cover_photo_analysis")
      .eq("id", "default")
      .maybeSingle();
    if (!error && data) dbRow = data;
  } catch (err) {
    console.warn("Could not read platform_ai_settings:", err);
  }

  const dbKey = String(dbRow?.gemini_api_key || "").trim();
  const apiKey = dbKey || envKey;
  const source: AiRuntimeSettings["source"] = dbKey ? "database" : envKey ? "env" : "none";
  const model = String(dbRow?.gemini_model || "").trim() || envModel || "gemini-2.5-flash-lite";
  const hourlyLimit = Math.min(100, Math.max(1, Number(dbRow?.hourly_limit_per_user) || 20));
  const enabled = dbRow?.enabled !== false;
  const allowCoverPhoto = dbRow?.allow_cover_photo_analysis !== false;

  cachedAiSettings = { enabled, apiKey, model, hourlyLimit, allowCoverPhoto, source };
  cachedAiSettingsAt = now;
  return cachedAiSettings;
}

function visibleLength(text: string): number {
  return Array.from(text.replace(/[\uFE0E\uFE0F]/g, "")).length;
}

function sanitizeTitle(raw: string): string | null {
  if (typeof raw !== "string") return null;
  let s = raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(URL_PATTERN, " ")
    .replace(/\*\*/g, "")
    .replace(DISALLOWED_NAME_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (visibleLength(s) > GROUP_NAME_MAX_LENGTH) {
    const chars = Array.from(s);
    let cut = "";
    for (const ch of chars) {
      const next = cut + ch;
      if (visibleLength(next) > GROUP_NAME_MAX_LENGTH) break;
      cut = next;
    }
    const lastSpace = cut.lastIndexOf(" ");
    s = (lastSpace >= 12 ? cut.slice(0, lastSpace) : cut).replace(/[\s&.,-]+$/, "").trim();
  }

  if (visibleLength(s) < 3) return null;
  if ((s.match(/[A-Za-z]/g) || []).length < 2) return null;
  return s;
}

function sanitizeDescription(raw: string): string | null {
  if (typeof raw !== "string") return null;
  let s = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(URL_PATTERN, "")
    .replace(DISALLOWED_DESC_CHARS, "")
    .replace(/(.)\1{9,}/gu, "$1$1$1")
    .replace(/[ ]{3,}/g, " ")
    .replace(/[ ]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const lines = s.split("\n").slice(0, GROUP_DESCRIPTION_MAX_LINES);
  s = lines.join("\n").trim();

  if (visibleLength(s) > GROUP_DESCRIPTION_MAX_LENGTH) {
    const chars = Array.from(s);
    let cut = "";
    for (const ch of chars) {
      const next = cut + ch;
      if (visibleLength(next) > GROUP_DESCRIPTION_MAX_LENGTH - 1) break;
      cut = next;
    }
    const lastStop = Math.max(cut.lastIndexOf("."), cut.lastIndexOf("!"), cut.lastIndexOf(" "));
    s = (lastStop >= 120 ? cut.slice(0, lastStop) : cut).trim();
    if (!/[.!?]$/.test(s)) s += ".";
  }

  if ((s.match(/[A-Za-z0-9]/g) || []).length < 3) return null;
  return s;
}

function parseImageDataUrl(raw?: string): { mimeType: string; data: string } | null {
  if (typeof raw !== "string" || !raw.startsWith("data:image/")) return null;
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(raw.trim());
  if (!match) return null;
  const mimeType = match[1] === "image/jpg" ? "image/jpeg" : match[1];
  const data = match[2];
  if (data.length < 32 || data.length > MAX_IMAGE_BASE64_CHARS) return null;
  return { mimeType, data };
}

function formatNairaShort(raw?: string): string | null {
  const n = Number(String(raw || "").replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  return `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;
}

function buildFallbackSuggestions(req: {
  target: TargetMode;
  categoryLabel: string;
  draftName: string;
  draftDescription: string;
  hint: string;
  tone: ToneMode;
  goalLabel: string | null;
  shareLabel: string | null;
  frequency: string;
  endDate: string;
}): { titles: string[]; descriptions: string[] } {
  const topic = req.draftName || req.hint || req.categoryLabel || "Group Savings";
  const baseWords = topic
    .replace(/[^A-Za-z0-9 '&.-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 4)
    .join(" ");

  const titleCandidates = [
    req.draftName ? `${baseWords} Pool` : `${baseWords} Fund`,
    req.tone === "celebratory" ? `${baseWords} Celebration` : `${baseWords} Circle`,
    req.tone === "faith" ? `${baseWords} Support` : `${baseWords} Savings`,
    `${req.categoryLabel || "Community"} Fund`,
  ]
    .map((t) => sanitizeTitle(t))
    .filter((t): t is string => Boolean(t));

  const uniqueTitles = [...new Set(titleCandidates)].slice(0, 3);

  const goalLine = req.goalLabel ? `Our target is ${req.goalLabel}` : "Every contribution brings us closer to our shared goal";
  const shareLine = req.shareLabel ? ` with a suggested ${req.shareLabel} ${req.frequency} share` : "";
  const deadlineLine = req.endDate ? ` before ${req.endDate}` : "";
  const detailLine = req.hint || req.draftDescription;

  const descCandidates = [
    `${goalLine}${shareLine}${deadlineLine}. ${detailLine ? `${detailLine}. ` : ""}Every Naira is tracked transparently inside CollectiPay so everyone can follow our progress together.`,
    `Welcome to ${uniqueTitles[0] || "our group pool"}. We are pooling funds together for ${req.hint || req.categoryLabel.toLowerCase()}${req.goalLabel ? ` toward a ${req.goalLabel} goal` : ""}. Contribute easily from your CollectiPay wallet or any Nigerian bank app.`,
    `Let us achieve this together. ${goalLine}${deadlineLine}.${shareLine ? ` Members can contribute ${req.shareLabel} (${req.frequency}) or any comfortable amount.` : ""} All contributions are recorded transparently for every member to see.`,
  ]
    .map((d) => sanitizeDescription(d))
    .filter((d): d is string => Boolean(d));

  return {
    titles: req.target === "description" ? [] : uniqueTitles,
    descriptions: req.target === "title" ? [] : [...new Set(descCandidates)].slice(0, 3),
  };
}

async function callGemini(
  apiKey: string,
  model: string,
  parts: Array<Record<string, unknown>>
): Promise<{ titles: string[]; descriptions: string[] } | null> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetch(endpoint, {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0.75,
        maxOutputTokens: 900,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            titles: {
              type: "ARRAY",
              items: { type: "STRING" },
            },
            descriptions: {
              type: "ARRAY",
              items: { type: "STRING" },
            },
          },
          required: ["titles", "descriptions"],
        },
      },
    }),
  }).catch(() => null);

  if (!response) return null;
  if (!response.ok) {
    const status = response.status;
    await response.body?.cancel().catch(() => {});
    console.warn("Gemini API returned non-OK", { model, status });
    return null;
  }

  const payload = await response.json().catch(() => null);
  const rawText = payload?.candidates?.[0]?.content?.parts
    ?.map((p: { text?: string }) => (typeof p?.text === "string" ? p.text : ""))
    .join("")
    .trim();
  if (!rawText) return null;

  try {
    const parsed = JSON.parse(rawText);
    return {
      titles: Array.isArray(parsed?.titles) ? parsed.titles.filter((x: unknown) => typeof x === "string") : [],
      descriptions: Array.isArray(parsed?.descriptions)
        ? parsed.descriptions.filter((x: unknown) => typeof x === "string")
        : [],
    };
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return json({ error: "Sign in to use the AI writing assistant." }, 401);
    }

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const token = authHeader.slice(7).trim();
    const {
      data: { user },
      error: authError,
    } = await supabaseAdmin.auth.getUser(token);
    if (authError || !user) {
      return json({ error: "Invalid session. Please sign in again." }, 401);
    }

    const body = (await req.json().catch(() => null)) as AiGroupCopyRequest | null;
    if (!body || typeof body !== "object") {
      return json({ error: "Invalid request payload." }, 400);
    }

    // Admin-only live connection check from Super Admin -> Gateway & AI Settings
    if (body.action === "test") {
      const startedAt = Date.now();
      const { data: adminProfile } = await supabaseAdmin
        .from("profiles")
        .select("role, status")
        .eq("id", user.id)
        .maybeSingle();
      if (adminProfile?.role !== "admin" || (adminProfile?.status && adminProfile.status !== "active")) {
        return json({ success: false, error: "Active administrator access required." }, 403);
      }

      const settings = await getAiRuntimeSettings(supabaseAdmin, true);
      if (!settings.apiKey) {
        return json({
          success: false,
          error: "No Gemini API key is configured yet. Save a Google AI Studio key first.",
          latencyMs: Date.now() - startedAt,
          source: settings.source,
        });
      }

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.model)}:generateContent`;
      const probe = await fetch(endpoint, {
        method: "POST",
        signal: AbortSignal.timeout(12_000),
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": settings.apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Reply with OK" }] }],
          generationConfig: { maxOutputTokens: 8, temperature: 0 },
        }),
      }).catch(() => null);

      const latencyMs = Date.now() - startedAt;
      if (!probe) {
        return json({
          success: false,
          error: "Could not reach Google AI Studio API (network timeout).",
          model: settings.model,
          source: settings.source,
          latencyMs,
        });
      }

      const probeJson = await probe.json().catch(() => null);
      if (!probe.ok) {
        const apiMsg =
          typeof probeJson?.error?.message === "string"
            ? probeJson.error.message.trim().slice(0, 180)
            : `Gemini returned HTTP ${probe.status}`;
        return json({
          success: false,
          error: apiMsg,
          model: settings.model,
          source: settings.source,
          latencyMs,
        });
      }

      return json({
        success: true,
        model: settings.model,
        source: settings.source,
        latencyMs,
      });
    }

    const aiSettings = await getAiRuntimeSettings(supabaseAdmin, false);
    if (!aiSettings.enabled) {
      return json({ error: "AI writing assistant is currently paused by platform administrators." }, 403);
    }

    const target: TargetMode =
      body.target === "title" || body.target === "description" || body.target === "both"
        ? body.target
        : "both";
    const tone: ToneMode =
      body.tone === "warm" || body.tone === "professional" || body.tone === "faith" || body.tone === "celebratory"
        ? body.tone
        : "warm";

    const category = String(body.category || "personal").trim().slice(0, 40);
    const categoryLabel = String(body.categoryLabel || category).trim().slice(0, 60);
    const draftName = String(body.draftName || "").trim().slice(0, 80);
    const draftDescription = String(body.draftDescription || "").trim().slice(0, 650);
    const hint = String(body.hint || "").trim().slice(0, 300);
    const frequency = String(body.frequency || "flexible").trim().slice(0, 30);
    const endDate = String(body.endDate || "").trim().slice(0, 20);
    const goalLabel = formatNairaShort(body.targetAmount);
    const shareLabel = formatNairaShort(body.contributionAmount);
    const image = aiSettings.allowCoverPhoto ? parseImageDataUrl(body.coverImageDataUrl) : null;

    // Enforce per-user sliding-window quota configured in Admin Settings to protect free-tier API budget
    const { data: quota, error: quotaError } = await supabaseAdmin.rpc("service_claim_ai_copy_quota", {
      p_user_id: user.id,
      p_limit: aiSettings.hourlyLimit,
      p_window_minutes: 60,
    });
    if (quotaError) {
      console.warn("Quota check error:", quotaError.message);
    } else if (quota && quota.allowed === false) {
      return json(
        { error: `You’ve reached the hourly AI assistant limit (${aiSettings.hourlyLimit}/hour). Please try again shortly.` },
        429
      );
    }

    const geminiKey = aiSettings.apiKey;
    if (!geminiKey) {
      const fallback = buildFallbackSuggestions({
        target,
        categoryLabel,
        draftName,
        draftDescription,
        hint,
        tone,
        goalLabel,
        shareLabel,
        frequency,
        endDate,
      });
      return json({
        ...fallback,
        source: "smart_templates",
        usedImage: false,
        remaining: typeof quota?.remaining === "number" ? quota.remaining : undefined,
        notice: "Showing curated CollectiPay suggestions while live Gemini AI key is being connected.",
      });
    }

    const toneDescriptions: Record<ToneMode, string> = {
      warm: "warm, friendly, community-minded, and trustworthy",
      professional: "clean, crisp, transparent, and executive/organized",
      faith: "respectful, heartfelt, grateful, and community-faith inspired",
      celebratory: "joyful, upbeat, celebratory, and inviting",
    };

    const promptText = [
      "You are the writing assistant inside CollectiPay, a Nigerian group contribution and transparent savings platform (currency: Naira ₦).",
      `Task: Generate polished ${target === "both" ? "titles and descriptions" : target === "title" ? "group titles" : "group descriptions"} for a contribution pool.`,
      `Tone: ${toneDescriptions[tone]}.`,
      "",
      "Context provided by organizer:",
      `- Category / Event type: ${categoryLabel} (${category})`,
      goalLabel ? `- Savings goal: ${goalLabel}` : null,
      shareLabel ? `- Suggested contribution per member: ${shareLabel} (${frequency})` : `- Contribution rhythm: ${frequency}`,
      endDate ? `- Target end date: ${endDate}` : null,
      draftName ? `- Current draft title to refine/optimize: "${draftName}"` : null,
      draftDescription ? `- Current draft description to refine/optimize: "${draftDescription}"` : null,
      hint ? `- Organizer notes / event details: "${hint}"` : null,
      image ? "- A group cover photo is attached. Use clear visual clues from the photo (setting, occasion, theme) naturally without inventing people's names." : null,
      "",
      "STRICT RULES (must obey 100%):",
      target === "description"
        ? "- Return an empty array [] for `titles`."
        : "- Return 3 distinct, natural, catchy `titles`. EACH title MUST be 3 to 35 characters long (including spaces) because it is also used as a bank account name. Allowed characters: letters, numbers, spaces, apostrophe ('), hyphen (-), ampersand (&), period (.), and at most 1 optional fitting emoji. NO exclamation marks, colons, slashes, hashtags, or links.",
      target === "title"
        ? "- Return an empty array [] for `descriptions`."
        : "- Return 3 distinct, well-crafted `descriptions` (varying from concise 2-sentence to slightly richer 3–4 sentence transparency copy). EACH description MUST be under 430 characters (strict max 500 chars) and at most 5 lines. Plain text with basic punctuation and tasteful emojis allowed. NO markdown symbols (**, ##, backticks), NO HTML tags (< > { }), and NO website links or URLs.",
      "- Write naturally for Nigerian friends, families, teams, or communities. Do not sound robotic or overly salesy.",
      "- Never fabricate names, dates, or amounts that were not provided.",
    ]
      .filter((line): line is string => line !== null)
      .join("\n");

    const parts: Array<Record<string, unknown>> = [{ text: promptText }];
    if (image) {
      parts.push({ inlineData: { mimeType: image.mimeType, data: image.data } });
    }

    const models = [...new Set([aiSettings.model || "gemini-2.5-flash-lite", "gemini-2.5-flash"])];

    let rawResult: { titles: string[]; descriptions: string[] } | null = null;
    let usedModel = models[0];
    for (const model of models) {
      usedModel = model;
      rawResult = await callGemini(geminiKey, model, parts);
      if (rawResult && (rawResult.titles.length > 0 || rawResult.descriptions.length > 0)) {
        break;
      }
    }

    if (!rawResult) {
      const fallback = buildFallbackSuggestions({
        target,
        categoryLabel,
        draftName,
        draftDescription,
        hint,
        tone,
        goalLabel,
        shareLabel,
        frequency,
        endDate,
      });
      return json({
        ...fallback,
        source: "smart_templates",
        usedImage: false,
        remaining: typeof quota?.remaining === "number" ? quota.remaining : undefined,
        notice: "Gemini AI is temporarily busy — showing curated suggestions instead.",
      });
    }

    const cleanTitles =
      target === "description"
        ? []
        : [...new Set(rawResult.titles.map(sanitizeTitle).filter((t): t is string => Boolean(t)))].slice(0, 3);
    const cleanDescriptions =
      target === "title"
        ? []
        : [...new Set(rawResult.descriptions.map(sanitizeDescription).filter((d): d is string => Boolean(d)))].slice(0, 3);

    // If strict sanitization filtered out everything for a requested slot, fill cleanly from fallback
    const fallback = buildFallbackSuggestions({
      target,
      categoryLabel,
      draftName,
      draftDescription,
      hint,
      tone,
      goalLabel,
      shareLabel,
      frequency,
      endDate,
    });

    return json({
      titles: cleanTitles.length > 0 ? cleanTitles : fallback.titles,
      descriptions: cleanDescriptions.length > 0 ? cleanDescriptions : fallback.descriptions,
      source: "gemini",
      model: usedModel,
      usedImage: Boolean(image),
      remaining: typeof quota?.remaining === "number" ? quota.remaining : undefined,
    });
  } catch (err) {
    console.error("ai-group-copy error:", err);
    return json({ error: "Could not generate suggestions right now. Please try again." }, 500);
  }
});
