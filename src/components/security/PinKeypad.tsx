import React, { forwardRef, useEffect, useRef } from "react";
import { Delete, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { triggerHaptic } from "@/lib/haptics";

const PIN_DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

function dismissActiveTextInput() {
  if (typeof document === "undefined") return;
  const activeEl = document.activeElement as HTMLElement | null;
  if (
    activeEl &&
    (activeEl.tagName === "INPUT" ||
      activeEl.tagName === "TEXTAREA" ||
      activeEl.tagName === "SELECT" ||
      activeEl.isContentEditable)
  ) {
    activeEl.blur();
  }
}

export interface PinCodeBoxesProps {
  value: string;
  length?: number;
  showPin?: boolean;
  active?: boolean;
  disabled?: boolean;
  hasError?: boolean;
  compact?: boolean;
  label?: string;
  onSelect?: () => void;
  className?: string;
}

/**
 * Fintech-style 4-digit PIN display boxes.
 * Uses pure non-input elements so mobile OS keyboards never pop up.
 */
export function PinCodeBoxes({
  value,
  length = 4,
  showPin = false,
  active = true,
  disabled = false,
  hasError = false,
  compact = false,
  label = "4-digit Transaction PIN",
  onSelect,
  className,
}: PinCodeBoxesProps) {
  const digits = value.replace(/\D/g, "").slice(0, length);
  const nextIndex = Math.min(digits.length, length - 1);
  const statusLabel = `${label} (${digits.length} of ${length} digits entered)`;

  const renderBoxes = () =>
    Array.from({ length }).map((_, idx) => {
      const char = digits[idx] ?? "";
      const isFilled = Boolean(char);
      const isCurrent = active && !disabled && digits.length < length && idx === nextIndex;

      return (
        <span
          key={idx}
          aria-hidden="true"
          className={cn(
            "relative flex items-center justify-center rounded-xl border-2 font-bold tabular-nums transition-all duration-150 select-none",
            compact ? "h-11 w-11 text-lg" : "h-12 w-12 text-xl sm:h-[52px] sm:w-[52px]",
            hasError
              ? "border-destructive bg-destructive/5 text-destructive"
              : isCurrent
              ? "border-primary bg-accent/40 ring-2 ring-primary/20 text-foreground"
              : isFilled
              ? "border-primary/60 bg-card text-foreground shadow-sm"
              : "border-border bg-muted/40 text-muted-foreground",
            disabled && "opacity-60"
          )}
        >
          {isFilled ? (
            showPin ? (
              <span>{char}</span>
            ) : (
              <span className="h-3 w-3 rounded-full bg-foreground transition-transform duration-150 scale-100" />
            )
          ) : isCurrent ? (
            <span className="h-5 w-0.5 animate-pulse rounded-full bg-primary" />
          ) : null}
        </span>
      );
    });

  if (onSelect) {
    return (
      <button
        type="button"
        disabled={disabled}
        aria-label={statusLabel}
        aria-pressed={active}
        onClick={() => {
          dismissActiveTextInput();
          triggerHaptic("tap");
          onSelect();
        }}
        className={cn(
          "inline-flex cursor-pointer items-center justify-center gap-2.5 rounded-2xl p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
          compact && "gap-2",
          className
        )}
      >
        {renderBoxes()}
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label={statusLabel}
      className={cn("inline-flex items-center justify-center gap-2.5", compact && "gap-2", className)}
    >
      {renderBoxes()}
    </div>
  );
}

export interface PinVisibilityToggleProps {
  showPin: boolean;
  onToggle: () => void;
  disabled?: boolean;
  className?: string;
}

export function PinVisibilityToggle({
  showPin,
  onToggle,
  disabled = false,
  className,
}: PinVisibilityToggleProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        triggerHaptic("light");
        onToggle();
      }}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50",
        className
      )}
    >
      {showPin ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      {showPin ? "Hide PIN" : "Show PIN"}
    </button>
  );
}

export interface PinKeypadProps {
  value: string;
  onChange: (nextValue: string) => void;
  length?: number;
  disabled?: boolean;
  compact?: boolean;
  /** Listen for physical desktop keyboard digits/backspace/enter when no text input is focused. */
  listenKeyboard?: boolean;
  /** Optional callback triggered when Enter is pressed on a physical keyboard with a full PIN. */
  onSubmit?: () => void;
  /** Show the "CollectiPay Secure Keypad" trust caption above the grid. */
  showSecurityLabel?: boolean;
  className?: string;
}

/**
 * Custom fintech 3x4 PIN keypad for CollectiPay.
 * Prevents mobile phone keyboards from popping up during PIN authorization
 * while keeping full physical keyboard accessibility on desktop.
 */
export const PinKeypad = forwardRef<HTMLDivElement, PinKeypadProps>(function PinKeypad(
  {
    value,
    onChange,
    length = 4,
    disabled = false,
    compact = false,
    listenKeyboard = false,
    onSubmit,
    showSecurityLabel = true,
    className,
  },
  forwardedRef
) {
  const digits = value.replace(/\D/g, "").slice(0, length);
  const internalRef = useRef<HTMLDivElement | null>(null);
  const latestRef = useRef({ digits, length, onChange, onSubmit });
  latestRef.current = { digits, length, onChange, onSubmit };

  const setRefs = (node: HTMLDivElement | null) => {
    internalRef.current = node;
    if (typeof forwardedRef === "function") {
      forwardedRef(node);
    } else if (forwardedRef) {
      forwardedRef.current = node;
    }
  };

  const appendDigit = (digit: string) => {
    const { digits: cur, length: maxLen, onChange: handleChange } = latestRef.current;
    if (disabled || cur.length >= maxLen) return;
    dismissActiveTextInput();
    triggerHaptic("tap");
    const next = `${cur}${digit}`;
    latestRef.current.digits = next;
    handleChange(next);
  };

  const handleBackspace = () => {
    const { digits: cur, onChange: handleChange } = latestRef.current;
    if (disabled || cur.length === 0) return;
    dismissActiveTextInput();
    triggerHaptic("light");
    const next = cur.slice(0, -1);
    latestRef.current.digits = next;
    handleChange(next);
  };

  const handleClear = () => {
    const { digits: cur, onChange: handleChange } = latestRef.current;
    if (disabled || cur.length === 0) return;
    dismissActiveTextInput();
    triggerHaptic("light");
    latestRef.current.digits = "";
    handleChange("");
  };

  useEffect(() => {
    if (!listenKeyboard || disabled) return;

    const focusKeypadSurface = (activeEl: HTMLElement | null) => {
      if (
        activeEl &&
        (activeEl.tagName === "BUTTON" || activeEl.tagName === "A") &&
        activeEl.dataset.pinKey !== "digit"
      ) {
        internalRef.current?.focus({ preventScroll: true });
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.tagName === "SELECT" ||
          activeEl.isContentEditable)
      ) {
        return;
      }

      const {
        digits: currentDigits,
        length: maxLen,
        onChange: handleChange,
        onSubmit: handleSubmit,
      } = latestRef.current;

      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        focusKeypadSurface(activeEl);
        if (currentDigits.length < maxLen) {
          const next = `${currentDigits}${event.key}`;
          latestRef.current.digits = next;
          handleChange(next);
        }
      } else if (event.key === "Backspace") {
        event.preventDefault();
        focusKeypadSurface(activeEl);
        if (currentDigits.length > 0) {
          const next = currentDigits.slice(0, -1);
          latestRef.current.digits = next;
          handleChange(next);
        }
      } else if (event.key === "Delete") {
        event.preventDefault();
        focusKeypadSurface(activeEl);
        if (currentDigits.length > 0) {
          latestRef.current.digits = "";
          handleChange("");
        }
      } else if (event.key === "Enter" && currentDigits.length === maxLen && handleSubmit) {
        const isNonKeypadInteractive =
          activeEl &&
          (activeEl.tagName === "A" ||
            (activeEl.tagName === "BUTTON" && activeEl.dataset.pinKey !== "digit"));
        if (isNonKeypadInteractive) return;
        event.preventDefault();
        handleSubmit();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [listenKeyboard, disabled]);

  const keyHeight = compact ? "h-11 text-lg" : "h-12 text-xl sm:h-[52px]";

  return (
    <div
      ref={setRefs}
      tabIndex={-1}
      className={cn(
        "w-full select-none rounded-2xl border border-border/70 bg-muted/35 p-2.5 outline-none sm:p-3",
        className
      )}
    >
      {showSecurityLabel && (
        <div className="mb-2 flex items-center justify-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>CollectiPay Secure Keypad</span>
        </div>
      )}

      <div className={cn("grid grid-cols-3", compact ? "gap-1.5" : "gap-2")}>
        {PIN_DIGITS.map((digit) => (
          <button
            key={digit}
            type="button"
            data-pin-key="digit"
            disabled={disabled}
            onClick={() => appendDigit(digit)}
            aria-label={`Digit ${digit}`}
            className={cn(
              "flex items-center justify-center rounded-xl border border-border/60 bg-card font-bold tabular-nums text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all hover:bg-accent/50 active:scale-[0.96] active:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
              keyHeight
            )}
          >
            {digit}
          </button>
        ))}

        {/* Bottom-left: Clear */}
        <button
          type="button"
          disabled={disabled || digits.length === 0}
          onClick={handleClear}
          aria-label="Clear PIN"
          className={cn(
            "flex items-center justify-center rounded-xl border border-transparent bg-transparent text-xs font-semibold text-muted-foreground transition-all hover:bg-muted/70 hover:text-foreground active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35",
            compact ? "h-11" : "h-12 sm:h-[52px]"
          )}
        >
          Clear
        </button>

        {/* Bottom-center: 0 */}
        <button
          type="button"
          data-pin-key="digit"
          disabled={disabled}
          onClick={() => appendDigit("0")}
          aria-label="Digit 0"
          className={cn(
            "flex items-center justify-center rounded-xl border border-border/60 bg-card font-bold tabular-nums text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all hover:bg-accent/50 active:scale-[0.96] active:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
            keyHeight
          )}
        >
          0
        </button>

        {/* Bottom-right: Backspace */}
        <button
          type="button"
          disabled={disabled || digits.length === 0}
          onClick={handleBackspace}
          aria-label="Delete last digit"
          className={cn(
            "flex items-center justify-center rounded-xl border border-transparent bg-transparent text-foreground transition-all hover:bg-muted/70 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35",
            compact ? "h-11" : "h-12 sm:h-[52px]"
          )}
        >
          <Delete className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
});
