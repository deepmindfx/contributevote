/**
 * Cursor-safe Naira amount input utilities.
 * Keeps underlying state as a clean numeric string (e.g. "100000.50") while
 * rendering live thousands separators (e.g. "100,000.50") without cursor jump.
 */

export interface AmountInputOptions {
  allowDecimals?: boolean;
  maxDecimals?: number;
  maxIntegerDigits?: number;
}

export function sanitizeAmountInput(raw: string, options: AmountInputOptions = {}): string {
  const { allowDecimals = true, maxDecimals = 2, maxIntegerDigits = 12 } = options;
  const cleaned = raw.replace(/,/g, "").replace(allowDecimals ? /[^0-9.]/g : /[^0-9]/g, "");
  if (!cleaned) return "";

  if (!allowDecimals) {
    const stripped = cleaned.replace(/^0+(?=\d)/, "");
    return stripped.slice(0, maxIntegerDigits);
  }

  const dotIdx = cleaned.indexOf(".");
  if (dotIdx === -1) {
    const stripped = cleaned.replace(/^0+(?=\d)/, "");
    return stripped.slice(0, maxIntegerDigits);
  }

  let whole = cleaned.slice(0, dotIdx).replace(/^0+(?=\d)/, "").slice(0, maxIntegerDigits);
  const decimals = cleaned
    .slice(dotIdx + 1)
    .replace(/\./g, "")
    .slice(0, maxDecimals);

  if (!whole) whole = "0";
  return `${whole}.${decimals}`;
}

export function formatAmountInputDisplay(sanitized: string): string {
  if (!sanitized) return "";
  const dotIdx = sanitized.indexOf(".");
  const whole = dotIdx === -1 ? sanitized : sanitized.slice(0, dotIdx);
  const decimals = dotIdx === -1 ? "" : sanitized.slice(dotIdx);
  const formattedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${formattedWhole}${decimals}`;
}

function countMeaningfulChars(value: string, endIndex: number, allowDecimals: boolean): number {
  let count = 0;
  let seenDot = false;
  const limit = Math.min(endIndex, value.length);
  for (let i = 0; i < limit; i++) {
    const ch = value[i];
    if (ch >= "0" && ch <= "9") {
      count++;
    } else if (allowDecimals && ch === "." && !seenDot) {
      seenDot = true;
      count++;
    }
  }
  return count;
}

function cursorPositionForMeaningfulCount(formatted: string, targetCount: number, allowDecimals: boolean): number {
  if (targetCount <= 0) return 0;
  let count = 0;
  let seenDot = false;
  for (let i = 0; i < formatted.length; i++) {
    const ch = formatted[i];
    if (ch >= "0" && ch <= "9") {
      count++;
    } else if (allowDecimals && ch === "." && !seenDot) {
      seenDot = true;
      count++;
    }
    if (count === targetCount) {
      return i + 1;
    }
  }
  return formatted.length;
}

export function applyFormattedAmountChange(
  input: HTMLInputElement,
  onChange: (sanitized: string) => void,
  options: AmountInputOptions = {}
): string {
  const allowDecimals = options.allowDecimals !== false;
  const rawValue = input.value;
  const selectionStart = input.selectionStart ?? rawValue.length;
  const rawMeaningfulBeforeCursor = countMeaningfulChars(rawValue, selectionStart, allowDecimals);

  const sanitized = sanitizeAmountInput(rawValue, options);
  const formatted = formatAmountInputDisplay(sanitized);

  // Adjust cursor if leading zeros in the integer part were collapsed (e.g. "005" -> "5")
  // or if a bare leading dot was normalized (".5" -> "0.5").
  const rawDotIdx = allowDecimals ? rawValue.indexOf(".") : -1;
  const rawWholeDigits = (rawDotIdx === -1 ? rawValue : rawValue.slice(0, rawDotIdx)).replace(/[^0-9]/g, "");
  const leadingZerosDropped = rawWholeDigits.match(/^0+(?=\d)/)?.[0].length ?? 0;
  const prependedZero = rawDotIdx !== -1 && rawWholeDigits.length === 0 ? 1 : 0;
  const adjustedCount = Math.max(0, rawMeaningfulBeforeCursor - leadingZerosDropped + prependedZero);

  onChange(sanitized);

  requestAnimationFrame(() => {
    if (document.activeElement === input) {
      const nextPos = cursorPositionForMeaningfulCount(formatted, adjustedCount, allowDecimals);
      try {
        input.setSelectionRange(nextPos, nextPos);
      } catch {
        // Ignore browsers/inputs that reject selection ranges
      }
    }
  });

  return sanitized;
}
