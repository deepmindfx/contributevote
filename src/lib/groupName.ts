import { splitGraphemes } from "@/lib/groupDescription";

export const GROUP_NAME_MIN_LENGTH = 3;
export const GROUP_NAME_MAX_LENGTH = 35;
/** Soft input ceiling so pasted names >35 chars show a clear counter error instead of silent mid-word slicing. */
export const GROUP_NAME_SOFT_INPUT_CAP = 60;

// Block HTML/code/spam symbols & control characters while allowing letters, numbers, basic punctuation, and emojis.
const DISALLOWED_CHARS_PATTERN = /[\p{Cc}\p{Cf}<>@#$%*/\\|{}[\]^=;:?"`~+!()_]/u;
const URL_LIKE_PATTERN = /(https?:\/\/|www\.|\.(com|ng|net|org|io|co)\b)/i;
const EMOJI_PATTERN = /\p{Extended_Pictographic}/u;

/**
 * Counts visible characters while ignoring invisible emoji variation selectors
 * so an emoji like ❤️ counts as 1 character instead of 2.
 */
export function visibleGroupNameLength(raw: string): number {
  const normalized = normalizeGroupName(raw).replace(/[\uFE0E\uFE0F]/g, "");
  return Array.from(normalized).length;
}

/**
 * Normalizes smart quotes and repeated spaces so mobile keyboards work smoothly.
 */
export function normalizeGroupName(raw: string): string {
  return raw
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Cleans input while typing: converts smart apostrophes/dashes, collapses repeated spaces,
 * strips leading whitespace, and caps safely by Unicode code points (never splitting surrogate pairs).
 */
export function cleanGroupNameInput(raw: string): string {
  const normalized = raw
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/^\s+/, "")
    .replace(/\s{2,}/g, " ");
  return splitGraphemes(normalized).slice(0, GROUP_NAME_SOFT_INPUT_CAP).join("");
}

/**
 * Returns the clean ASCII bank-safe version sent to Flutterwave / NIBSS
 * ("<Group Title> - CollectiPay", stripping emojis/non-ASCII symbols and
 * trimming cleanly at a word boundary within 46 total characters).
 */
export function toBankAccountGroupName(raw: string, fallback = "CollectiPay Group"): string {
  const suffix = " - CollectiPay";
  const maxLabelLength = 32;
  let cleaned = normalizeGroupName(raw)
    .replace(/[^A-Za-z0-9 '&.,-]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s&.,-]+|[\s&.,-]+$/g, "")
    .trim();
  let prev = "";
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned
      .replace(/^collectipay(?=$|[\s&.,-])/i, "")
      .replace(/(?:^|[\s&.,-])collectipay$/i, "")
      .replace(/^[\s&.,-]+|[\s&.,-]+$/g, "")
      .trim();
  }
  if (cleaned.length > maxLabelLength) {
    const sliced = cleaned.slice(0, maxLabelLength);
    const lastSpace = sliced.lastIndexOf(" ");
    cleaned = (lastSpace >= 16 ? sliced.slice(0, lastSpace) : sliced)
      .replace(/[\s&.,-]+$/, "")
      .trim();
  }
  return cleaned.length >= 2 ? `${cleaned}${suffix}` : fallback;
}

export function hasGroupNameEmoji(raw: string): boolean {
  return EMOJI_PATTERN.test(raw);
}

/**
 * Validates a group name: 3–35 characters, letters/numbers/basic punctuation/emojis allowed
 * (emojis are displayed on cards and automatically stripped for Flutterwave bank accounts),
 * at least 2 letters, no URLs or spam symbols.
 */
export function getGroupNameError(raw: string): string | null {
  const name = normalizeGroupName(raw);
  if (!name) return "Enter a group name.";
  const length = visibleGroupNameLength(name);
  if (length < GROUP_NAME_MIN_LENGTH) {
    return `Group name must be at least ${GROUP_NAME_MIN_LENGTH} characters.`;
  }
  if (length > GROUP_NAME_MAX_LENGTH) {
    return `Keep the group name within ${GROUP_NAME_MAX_LENGTH} characters (it’s also your bank account name).`;
  }
  // Ignore zero-width joiner / variation selectors used inside valid multi-codepoint emojis
  const strippedForSymbolCheck = name.replace(/[\u200D\uFE0E\uFE0F]/g, "");
  if (DISALLOWED_CHARS_PATTERN.test(strippedForSymbolCheck)) {
    return "Use letters, numbers, spaces, basic punctuation (', -, &, .), or emojis — no special symbols.";
  }
  const letterCount = (name.match(/[A-Za-z]/g) || []).length;
  if (letterCount < 2) {
    return "Group name must include at least 2 letters.";
  }
  if (URL_LIKE_PATTERN.test(name)) {
    return "Group name cannot include website links.";
  }
  return null;
}

/**
 * Live inline hint shown while typing: flags disallowed symbols, links, or >35 chars immediately
 * without nagging while the user is still typing the first 1–2 valid letters.
 */
export function getLiveGroupNameHint(raw: string): string | null {
  const name = normalizeGroupName(raw);
  if (!name) return null;
  const length = visibleGroupNameLength(name);
  if (length > GROUP_NAME_MAX_LENGTH) {
    return `Keep the group name within ${GROUP_NAME_MAX_LENGTH} characters (it’s also your bank account name).`;
  }
  const strippedForSymbolCheck = name.replace(/[\u200D\uFE0E\uFE0F]/g, "");
  if (DISALLOWED_CHARS_PATTERN.test(strippedForSymbolCheck)) {
    return "Use letters, numbers, spaces, basic punctuation (', -, &, .), or emojis — no special symbols.";
  }
  if (URL_LIKE_PATTERN.test(name)) {
    return "Group name cannot include website links.";
  }
  if (length >= GROUP_NAME_MIN_LENGTH && (name.match(/[A-Za-z]/g) || []).length < 2) {
    return "Group name must include at least 2 letters.";
  }
  return null;
}
