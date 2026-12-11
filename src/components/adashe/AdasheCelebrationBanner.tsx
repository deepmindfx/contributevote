import { CheckCircle2, PartyPopper, ReceiptText, Shuffle, Sparkles, Vote, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { triggerHaptic, type HapticKind } from "@/lib/haptics";
import { cn } from "@/lib/utils";

export type AdasheCelebrationKind =
  | "round_paid"
  | "payout_triggered"
  | "turns_drawn"
  | "vote_recorded";

export interface AdasheCelebrationState {
  id: number;
  kind: AdasheCelebrationKind;
  title: string;
  subtitle: string;
  highlightBadge?: string;
  canViewReceipt?: boolean;
}

export function triggerAdasheHaptic(pattern: number | number[] | HapticKind = 14): boolean {
  if (typeof pattern === "string") {
    return triggerHaptic(pattern);
  }
  if (Array.isArray(pattern)) {
    if (pattern.length >= 5) return triggerHaptic("celebrate");
    if ((pattern[0] ?? 0) >= 20) return triggerHaptic("error");
    return triggerHaptic("success");
  }
  if (pattern <= 9) return triggerHaptic("tap");
  if (pattern <= 11) return triggerHaptic("step");
  return triggerHaptic("light");
}

export function AdasheCelebrationBanner({
  celebration,
  onDismiss,
  onViewReceipt,
}: {
  celebration: AdasheCelebrationState;
  onDismiss: () => void;
  onViewReceipt?: () => void;
}) {
  const isPayout = celebration.kind === "payout_triggered";
  const isDraw = celebration.kind === "turns_drawn";
  const isVote = celebration.kind === "vote_recorded";

  const Icon = isPayout
    ? PartyPopper
    : isDraw
      ? Shuffle
      : isVote
        ? Vote
        : CheckCircle2;

  return (
    <div
      key={celebration.id}
      role="status"
      aria-live="polite"
      className={cn(
        "cp-adashe-celebrate relative overflow-hidden rounded-3xl border p-4 shadow-md sm:p-5",
        isPayout
          ? "border-emerald-400/45 bg-gradient-to-br from-[#0c352a] via-[#0e4a39] to-[#083026] text-white"
          : "border-emerald-500/35 bg-gradient-to-br from-emerald-500/14 via-primary/8 to-card text-foreground"
      )}
    >
      {/* Subtle floating sparkle accents */}
      <Sparkles
        aria-hidden="true"
        className={cn(
          "cp-adashe-spark pointer-events-none absolute right-12 top-3 h-4 w-4",
          isPayout ? "text-[#dbf5b4]" : "text-emerald-500/70"
        )}
      />
      <Sparkles
        aria-hidden="true"
        style={{ animationDelay: "180ms" }}
        className={cn(
          "cp-adashe-spark pointer-events-none absolute bottom-3 right-24 h-3.5 w-3.5",
          isPayout ? "text-emerald-300" : "text-primary/60"
        )}
      />

      <div className="flex items-start gap-3.5 pr-7">
        <span
          className={cn(
            "cp-adashe-check-ring grid h-11 w-11 shrink-0 place-items-center rounded-2xl shadow-sm",
            isPayout
              ? "bg-[#dbf5b4] text-[#0c3027]"
              : "bg-emerald-500 text-white"
          )}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              className={cn(
                "text-sm font-extrabold tracking-tight sm:text-base",
                isPayout ? "text-white" : "text-foreground"
              )}
            >
              {celebration.title}
            </h2>
            {celebration.highlightBadge && (
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tabular-nums",
                  isPayout
                    ? "bg-[#dbf5b4] text-[#0c3027]"
                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                )}
              >
                {celebration.highlightBadge}
              </span>
            )}
          </div>
          <p
            className={cn(
              "mt-1 text-xs leading-relaxed sm:text-sm",
              isPayout ? "text-[#d2efe0]" : "text-muted-foreground"
            )}
          >
            {celebration.subtitle}
          </p>

          {celebration.canViewReceipt && onViewReceipt && (
            <div className="mt-3">
              <Button
                type="button"
                size="sm"
                variant={isPayout ? "secondary" : "outline"}
                onClick={onViewReceipt}
                className={cn(
                  "h-8 gap-1.5 rounded-xl px-3 text-xs font-bold",
                  isPayout && "bg-[#dbf5b4] text-[#0c3027] hover:bg-[#cef09f]"
                )}
              >
                <ReceiptText className="h-3.5 w-3.5" />
                View Receipt
              </Button>
            </div>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className={cn(
          "absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full transition-colors",
          isPayout
            ? "text-white/75 hover:bg-white/15 hover:text-white"
            : "text-muted-foreground hover:bg-muted hover:text-foreground"
        )}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
