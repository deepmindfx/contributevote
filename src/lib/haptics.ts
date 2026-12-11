/**
 * Cross-browser tactile & haptic feedback helper for CollectiPay.
 *
 * Uses the Web Vibration API on supported mobile browsers (Android Chrome / PWA)
 * with strict safety guards:
 * - Never fires when the user prefers reduced motion (`prefers-reduced-motion: reduce`)
 * - Never fires in background/hidden tabs (`document.visibilityState !== "visible"`)
 * - Never fires before a user gesture (`navigator.userActivation?.hasBeenActive === false`)
 * - Fails silently on iOS Safari / desktop browsers without Vibration API support
 *   (pair buttons with `.cp-tactile-press`, `.cp-adashe-tick`, or `.cp-adashe-bump` CSS
 *   micro-springs in `app-shell.css` for crisp visual feedback on iOS/desktop).
 */

export type HapticKind =
  | "tap"
  | "step"
  | "select"
  | "boundary"
  | "confirm"
  | "light"
  | "success"
  | "celebrate"
  | "error";

const HAPTIC_PATTERNS: Record<HapticKind, number | number[]> = {
  tap: 8,
  light: 10,
  step: 10,
  select: 12,
  confirm: [12, 24, 16],
  boundary: [14, 28, 18],
  success: [14, 38, 22],
  celebrate: [18, 45, 24, 45, 32],
  error: [22, 35, 22],
};

export function triggerHaptic(kind: HapticKind = "tap"): boolean {
  try {
    if (typeof window === "undefined" || typeof navigator === "undefined") {
      return false;
    }
    if (typeof document !== "undefined" && document.visibilityState !== "visible") {
      return false;
    }
    if (
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return false;
    }
    const userActivation = (navigator as Navigator & {
      userActivation?: { hasBeenActive?: boolean };
    }).userActivation;
    if (userActivation && userActivation.hasBeenActive === false) {
      return false;
    }
    if (typeof navigator.vibrate !== "function") {
      return false;
    }
    return Boolean(navigator.vibrate(HAPTIC_PATTERNS[kind] ?? 10));
  } catch {
    return false;
  }
}
