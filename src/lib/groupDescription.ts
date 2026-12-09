export const GROUP_DESCRIPTION_MAX_LENGTH = 500;
/** Soft input ceiling so pasted text >500 chars displays a clear counter warning instead of silent slicing. */
export const GROUP_DESCRIPTION_SOFT_INPUT_CAP = 650;
export const GROUP_DESCRIPTION_MAX_LINES = 8;

// Disallow HTML/code injection delimiters and invisible/control chars (newlines & emoji joiners handled separately).
const DISALLOWED_DESCRIPTION_CHARS = /[\p{Cc}\p{Cf}<>{}\\]|`/u;
const URL_LIKE_PATTERN =
  /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|ng|net|org|io|co|me|ly|xyz|app|site|link|gg)\b)/i;
const REPEATED_CHAR_SPAM_PATTERN = /(.)\1{9,}/u;

type GraphemeSegmenter = {
  segment(input: string): Iterable<{ segment: string }>;
};

let cachedSegmenter: GraphemeSegmenter | null | undefined;

function getGraphemeSegmenter(): GraphemeSegmenter | null {
  if (cachedSegmenter !== undefined) return cachedSegmenter;
  try {
    const IntlWithSegmenter = Intl as typeof Intl & {
      Segmenter?: new (locales?: string, options?: { granularity: "grapheme" }) => GraphemeSegmenter;
    };
    cachedSegmenter = IntlWithSegmenter.Segmenter
      ? new IntlWithSegmenter.Segmenter("en", { granularity: "grapheme" })
      : null;
  } catch {
    cachedSegmenter = null;
  }
  return cachedSegmenter;
}

/**
 * Splits a string into user-perceived grapheme clusters so multi-codepoint emojis
 * (e.g. ❤️, 🇳🇬, 👨‍👩‍👧‍👦) are never split in half during slicing or truncation.
 */
export function splitGraphemes(text: string): string[] {
  const segmenter = getGraphemeSegmenter();
  if (segmenter) {
    return Array.from(segmenter.segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

/**
 * Counts visible characters while ignoring invisible emoji variation selectors
 * so emojis like ❤️ count consistently between frontend and PostgreSQL.
 */
export function visibleDescriptionLength(raw: string): number {
  const normalized = normalizeGroupDescription(raw).replace(/[\uFE0E\uFE0F]/g, "");
  return Array.from(normalized).length;
}

/**
 * Normalizes line breaks, smart quotes/dashes, tabs, and excessive blank lines for storage/validation.
 */
export function normalizeGroupDescription(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[ ]{3,}/g, " ")
    .replace(/[ ]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Cleans input while typing without stripping trailing spaces/newlines mid-sentence:
 * normalizes smart quotes/dashes/tabs, caps blank lines at one empty line, and caps by code points.
 */
export function cleanGroupDescriptionInput(raw: string): string {
  const normalized = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/^\n+/, "")
    .replace(/\n{3,}/g, "\n\n");
  return splitGraphemes(normalized).slice(0, GROUP_DESCRIPTION_SOFT_INPUT_CAP).join("");
}

function getLineCount(normalized: string): number {
  if (!normalized) return 0;
  return normalized.split("\n").length;
}

/**
 * Validates an optional group description using standard fintech content hygiene rules:
 * - Optional (blank is valid)
 * - Up to 500 visible characters and at most 8 lines
 * - Plain text, numbers, basic punctuation, and emojis allowed
 * - No HTML/code symbols (< > { } \ `), control characters, external links/URLs, or repeated-character spam
 * - At least 3 letters/numbers if provided
 */
export function getGroupDescriptionError(raw: string): string | null {
  const description = normalizeGroupDescription(raw);
  if (!description) return null;

  const length = visibleDescriptionLength(description);
  if (length > GROUP_DESCRIPTION_MAX_LENGTH) {
    return `Keep the description within ${GROUP_DESCRIPTION_MAX_LENGTH} characters.`;
  }

  if (getLineCount(description) > GROUP_DESCRIPTION_MAX_LINES) {
    return `Use at most ${GROUP_DESCRIPTION_MAX_LINES} lines in the group description.`;
  }

  // Strip allowed newlines and emoji joiners/variation selectors before checking disallowed symbols
  const strippedForSymbolCheck = description.replace(/[\n\u200D\uFE0E\uFE0F]/g, "");
  if (DISALLOWED_DESCRIPTION_CHARS.test(strippedForSymbolCheck)) {
    return "Remove HTML/code symbols (< > { } \\ `) or hidden control characters from the description.";
  }

  if (URL_LIKE_PATTERN.test(description)) {
    return "Group description cannot include website links or URLs.";
  }

  if (REPEATED_CHAR_SPAM_PATTERN.test(description)) {
    return "Avoid repeating the same character many times in the description.";
  }

  const alphaNumCount = (description.match(/[A-Za-z0-9]/g) || []).length;
  if (alphaNumCount < 3) {
    return "Description must include at least 3 letters or numbers (or leave it blank).";
  }

  return null;
}

/**
 * Live inline hint shown while typing: flags limit overruns, disallowed symbols, URLs, or spam immediately
 * without nagging while the user is typing their first 1–2 characters.
 */
export function getLiveGroupDescriptionHint(raw: string): string | null {
  const description = normalizeGroupDescription(raw);
  if (!description) return null;

  const length = visibleDescriptionLength(description);
  if (length > GROUP_DESCRIPTION_MAX_LENGTH) {
    return `Keep the description within ${GROUP_DESCRIPTION_MAX_LENGTH} characters.`;
  }

  if (getLineCount(description) > GROUP_DESCRIPTION_MAX_LINES) {
    return `Use at most ${GROUP_DESCRIPTION_MAX_LINES} lines in the group description.`;
  }

  const strippedForSymbolCheck = description.replace(/[\n\u200D\uFE0E\uFE0F]/g, "");
  if (DISALLOWED_DESCRIPTION_CHARS.test(strippedForSymbolCheck)) {
    return "Remove HTML/code symbols (< > { } \\ `) or hidden control characters.";
  }

  if (URL_LIKE_PATTERN.test(description)) {
    return "Website links and URLs are not allowed in group descriptions.";
  }

  if (REPEATED_CHAR_SPAM_PATTERN.test(description)) {
    return "Avoid repeating the same character many times.";
  }

  if (length >= 3 && (description.match(/[A-Za-z0-9]/g) || []).length < 3) {
    return "Include at least 3 letters or numbers, or leave the description blank.";
  }

  return null;
}

export interface DescriptionPreviewResult {
  fullText: string;
  preview: string;
  isTruncated: boolean;
}

/**
 * Safely truncates a group description by visible grapheme count and line count at a clean word boundary,
 * avoiding tiny awkward truncations (e.g. hiding only 4 trailing characters behind "Read more").
 */
export function truncateDescriptionPreview(
  raw: string | null | undefined,
  maxChars = 160,
  maxLines = 3
): DescriptionPreviewResult {
  const fullText = (raw || "").replace(/\r\n?/g, "\n").trim();
  if (!fullText) {
    return { fullText: "", preview: "", isTruncated: false };
  }

  const lines = fullText.split("\n");
  const exceedsLines = lines.length > maxLines;
  const fullGraphemes = splitGraphemes(fullText);
  // Avoid hiding just a few trailing characters behind a "Read more" toggle
  const graceChars = Math.min(18, Math.max(8, Math.floor(maxChars * 0.12)));
  const exceedsChars = fullGraphemes.length > maxChars + graceChars;

  if (!exceedsLines && !exceedsChars) {
    return { fullText, preview: fullText, isTruncated: false };
  }

  let candidate = exceedsLines ? lines.slice(0, maxLines).join("\n") : fullText;
  const candidateGraphemes = splitGraphemes(candidate);

  if (candidateGraphemes.length > maxChars) {
    const sliced = candidateGraphemes.slice(0, maxChars).join("");
    const minWordCut = Math.floor(sliced.length * 0.65);
    const lastSpace = Math.max(sliced.lastIndexOf(" "), sliced.lastIndexOf("\n"));
    candidate = lastSpace >= minWordCut ? sliced.slice(0, lastSpace) : sliced;
  }

  const trimmed = candidate.replace(/[\s,;:-]+$/u, "").trim();
  const preview = trimmed ? `${trimmed}…` : `${candidateGraphemes.slice(0, maxChars).join("").trim()}…`;
  return { fullText, preview, isTruncated: true };
}
