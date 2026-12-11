import { useRef, useState } from "react";
import {
  ArrowLeftRight,
  Calendar,
  CheckCircle2,
  Clock,
  Crown,
  Sparkles,
  Wallet,
} from "lucide-react";
import { format, isValid } from "date-fns";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  AdasheService,
  getAdasheMemberDisplayName,
  type AdasheCircle,
  type AdasheCycle,
  type AdasheCycleContribution,
  type AdasheMember,
  type AdasheMyMembership,
} from "@/services/supabase/adasheService";
import { computeAdashePayoutFee } from "@/services/supabase/pricingService";
import { useAdasheLanguage } from "@/lib/adasheI18n";
import { triggerHaptic } from "@/lib/haptics";
import { cn } from "@/lib/utils";

interface AdasheTurnsTabProps {
  groupId: string;
  circle: AdasheCircle;
  members: AdasheMember[];
  cycles: AdasheCycle[];
  currentCycle: AdasheCycle | null;
  currentCyclePayments: AdasheCycleContribution[];
  myMembership: AdasheMyMembership | null;
  currentUserId: string;
  onRefresh: () => Promise<void>;
  onOpenPay: () => void;
}

function fmtShortDate(iso?: string | null) {
  if (!iso) return "TBD";
  const d = new Date(iso);
  return isValid(d) ? format(d, "MMM d, yyyy") : "TBD";
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "M";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function AdasheTurnsTab({
  groupId,
  circle,
  members,
  cycles,
  currentCycle,
  currentCyclePayments,
  myMembership,
  currentUserId,
  onRefresh,
  onOpenPay,
}: AdasheTurnsTabProps) {
  const { t } = useAdasheLanguage(groupId);
  const [swapTarget, setSwapTarget] = useState<AdasheCycle | null>(null);
  const [swapReason, setSwapReason] = useState("");
  const [submittingSwap, setSubmittingSwap] = useState(false);
  const [checklistFilter, setChecklistFilter] = useState<"all" | "waiting">("all");
  const submittingSwapRef = useRef(false);

  const closeSwapDialog = () => {
    setSwapTarget(null);
    setSwapReason("");
  };

  const activeMembers = members.filter(
    (m) => m.status === "active" || m.status === "defaulted"
  );
  const payoutBreakdown = computeAdashePayoutFee(
    Number(circle.pot_amount || 0),
    Number(circle.fee_percent_snapshot ?? 0),
    Number(circle.fee_cap_snapshot ?? 0)
  );
  const paidUserIds = new Set(
    currentCyclePayments.filter((p) => p.status === "paid").map((p) => p.user_id)
  );
  const paymentByUserId = new Map(
    currentCyclePayments.map((p) => [p.user_id, p])
  );

  // Sort checklist: Unpaid You → This round's collector → Waiting → Paid
  const sortedActiveMembers = [...activeMembers].sort((a, b) => {
    const rank = (m: AdasheMember) => {
      const hasPaid = paidUserIds.has(m.user_id);
      const isSelf = m.user_id === currentUserId;
      const isCollector = currentCycle?.recipient_user_id === m.user_id;
      if (isSelf && !hasPaid) return 0;
      if (isCollector) return 1;
      if (!hasPaid) return 2;
      return 3;
    };
    return rank(a) - rank(b);
  });
  const waitingCount = activeMembers.filter((m) => !paidUserIds.has(m.user_id)).length;
  const showChecklistFilter = activeMembers.length > 6;
  const visibleChecklistMembers =
    showChecklistFilter && checklistFilter === "waiting"
      ? sortedActiveMembers.filter((m) => !paidUserIds.has(m.user_id))
      : sortedActiveMembers;

  // Can current user swap with a future cycle?
  // User's own future turn must also be strictly upcoming (cycle_number > current_cycle_number)
  const myPosition = myMembership?.payout_position ?? null;
  const canISwapFutureTurns =
    circle.circle_status === "active" &&
    myMembership?.status === "active" &&
    myPosition !== null &&
    myPosition > circle.current_cycle_number;

  const handleRequestSwap = async () => {
    if (!swapTarget || submittingSwapRef.current || submittingSwap) return;
    triggerHaptic("confirm");
    submittingSwapRef.current = true;
    setSubmittingSwap(true);
    try {
      const res = await AdasheService.createAdasheProposal(
        groupId,
        "swap_positions",
        { target_user_id: swapTarget.recipient_user_id },
        swapReason.trim() ||
          `Requesting to swap Turn #${myPosition} with Turn #${swapTarget.cycle_number}.`
      );
      if (!res.success) {
        toast.error(res.error || "Couldn’t send swap request.");
        return;
      }
      toast.success(
        `Swap request sent to ${swapTarget.recipient_name || "member"}! It will happen as soon as they accept.`
      );
      closeSwapDialog();
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Couldn’t send swap request.");
    } finally {
      submittingSwapRef.current = false;
      setSubmittingSwap(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Live Current-Round Checklist */}
      {currentCycle && (
        <Card className="cp-card-native overflow-hidden">
          <div className="border-b bg-muted/25 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-primary">
                  {t.statusRound(currentCycle.cycle_number, circle.member_limit)}
                </p>
                <h2 className="mt-0.5 text-base font-bold text-foreground">
                  {t.whoHasPaidTitle}
                </h2>
              </div>
              <span className="rounded-full bg-primary/12 px-3 py-1 text-xs font-extrabold text-primary tabular-nums">
                {t.paidCountLabel(currentCycle.paid_count, circle.member_limit)}
              </span>
            </div>

            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className={cn(
                  "h-full rounded-full bg-primary transition-all duration-700 ease-out",
                  currentCycle.paid_count > 0 &&
                    currentCycle.paid_count < circle.member_limit &&
                    "cp-adashe-shimmer"
                )}
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((currentCycle.paid_count / Math.max(1, circle.member_limit)) * 100)
                  )}%`,
                }}
              />
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
              <span>
                {t.collectedLabel}{" "}
                <strong className="text-foreground">
                  ₦{Number(currentCycle.collected_amount || 0).toLocaleString("en-NG")}
                </strong>{" "}
                {t.ofWord} ₦{Number(currentCycle.expected_amount || circle.pot_amount).toLocaleString("en-NG")}
              </span>
              <span>{t.dueLabel} {fmtShortDate(currentCycle.due_date)}</span>
            </div>

            {showChecklistFilter && (
              <div
                className="mt-3 inline-flex items-center gap-1 rounded-full border border-border/80 bg-background/80 p-0.5"
                role="group"
                aria-label="Filter round checklist"
              >
                <button
                  type="button"
                  aria-pressed={checklistFilter === "waiting"}
                  onClick={() => {
                    triggerHaptic("tap");
                    setChecklistFilter("waiting");
                  }}
                  className={cn(
                    "cp-tactile-press rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors tabular-nums",
                    checklistFilter === "waiting"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {t.waitingStatus} ({waitingCount})
                </button>
                <button
                  type="button"
                  aria-pressed={checklistFilter === "all"}
                  onClick={() => {
                    triggerHaptic("tap");
                    setChecklistFilter("all");
                  }}
                  className={cn(
                    "cp-tactile-press rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors tabular-nums",
                    checklistFilter === "all"
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  All ({activeMembers.length})
                </button>
              </div>
            )}
          </div>

          <ul className="divide-y divide-border">
            {visibleChecklistMembers.length === 0 ? (
              <li className="px-5 py-6 text-center text-xs text-muted-foreground">
                Everyone has paid this round!
              </li>
            ) : (
            visibleChecklistMembers.map((member) => {
              const name = getAdasheMemberDisplayName(member);
              const hasPaid = paidUserIds.has(member.user_id);
              const payment = paymentByUserId.get(member.user_id);
              const isRecipientThisRound = currentCycle.recipient_user_id === member.user_id;
              const isSelf = member.user_id === currentUserId;

              return (
                <li
                  key={member.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={cn(
                        "grid h-10 w-10 shrink-0 place-items-center rounded-full text-xs font-extrabold",
                        hasPaid
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-muted text-muted-foreground"
                      )}
                    >
                      {getInitials(name)}
                    </span>
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-foreground">
                        <span className="truncate">{name}</span>
                        {isSelf && (
                          <span className="text-xs font-normal text-muted-foreground">(You)</span>
                        )}
                        {isRecipientThisRound && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                            <Crown className="h-3 w-3 shrink-0" />
                            {t.collectsThisRound}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {hasPaid && payment?.paid_at
                          ? `Paid ₦${Number(payment.amount).toLocaleString("en-NG")} · ${fmtShortDate(payment.paid_at)}`
                          : `Owes ₦${Number(circle.contribution_amount).toLocaleString("en-NG")}`}
                      </p>
                    </div>
                  </div>

                  {hasPaid ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {t.paidStatus}
                    </span>
                  ) : isSelf && circle.circle_status === "active" ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={onOpenPay}
                      className="cp-tactile-press h-9 gap-1.5 rounded-xl px-3.5 text-xs font-bold"
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      {t.payNow}
                    </Button>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-3 py-1 text-xs font-bold text-amber-700 dark:text-amber-300">
                      <Clock className="h-3.5 w-3.5" />
                      {t.waitingStatus}
                    </span>
                  )}
                </li>
              );
            })
            )}
          </ul>
        </Card>
      )}

      {/* Numbered Rotation Timeline */}
      <Card className="cp-card-native overflow-hidden">
        <div className="border-b bg-muted/25 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-foreground">{t.turnOrderTitle}</h2>
              <p className="text-xs text-muted-foreground">
                {cycles.length > 0
                  ? payoutBreakdown.fee > 0
                    ? `${t.winnerGets} ₦${payoutBreakdown.net.toLocaleString("en-NG", { maximumFractionDigits: 2 })} ${t.netWord} (₦${payoutBreakdown.gross.toLocaleString("en-NG")} · ${payoutBreakdown.feePercent}%)`
                    : `${t.winnerGets} ₦${Number(circle.pot_amount).toLocaleString("en-NG")} (0%)`
                  : t.turnOrderEmpty(circle.member_limit)}
              </p>
            </div>
            {circle.draw_seed && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                <Sparkles className="h-3 w-3" />
                {t.fairRandomDrawBadge}
              </span>
            )}
          </div>
        </div>

        {cycles.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            {circle.circle_status === "voting_schedule"
              ? t.turnOrderVotingHint
              : t.turnOrderEmpty(circle.member_limit)}
          </div>
        ) : (
          <ol className="divide-y divide-border">
            {cycles.map((cycle) => {
              const isCurrent =
                cycle.status === "collecting" || cycle.status === "ready_for_payout";
              const isPaidOut = cycle.status === "paid_out";
              const isUpcoming = cycle.status === "upcoming";
              const isRefunded = cycle.status === "refunded";
              const isCancelled = cycle.status === "cancelled";
              const isMine = cycle.recipient_user_id === currentUserId;
              const canSwapWithThis =
                canISwapFutureTurns && isUpcoming && !isMine;

              return (
                <li
                  key={cycle.id}
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5",
                    isMine
                      ? "bg-emerald-500/[0.06] ring-1 ring-inset ring-emerald-500/20"
                      : isCurrent && "bg-primary/[0.04]"
                  )}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={cn(
                        "grid h-10 w-10 shrink-0 place-items-center rounded-2xl text-sm font-extrabold tabular-nums",
                        isPaidOut
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : isCurrent
                            ? "bg-primary text-primary-foreground shadow-sm"
                            : "bg-muted text-foreground"
                      )}
                    >
                      #{cycle.cycle_number}
                    </span>

                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-foreground">
                        <span className="truncate">
                          {cycle.recipient_name || "Circle Member"}
                        </span>
                        {isMine && (
                          <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-bold text-primary">
                            {t.yourTurnChip}
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {isPaidOut && cycle.paid_out_at
                            ? `Paid ${fmtShortDate(cycle.paid_out_at)}`
                            : `Due ${fmtShortDate(cycle.due_date)}`}
                        </span>
                        <span>·</span>
                        <span className="font-semibold text-foreground">
                          ₦{Number(cycle.expected_amount).toLocaleString("en-NG")} pot
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {isPaidOut && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {t.collectedStatus}
                      </span>
                    )}
                    {isCurrent && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3 py-1 text-xs font-bold text-primary">
                        <span className="cp-adashe-live-dot" aria-hidden="true" />
                        {t.collectingStatus(cycle.paid_count, circle.member_limit)}
                      </span>
                    )}
                    {isUpcoming && (
                      <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
                        {t.upcomingStatus}
                      </span>
                    )}
                    {isRefunded && (
                      <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-800 dark:text-amber-300">
                        {t.refundedStatus}
                      </span>
                    )}
                    {isCancelled && (
                      <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
                        {t.statusCancelled}
                      </span>
                    )}

                    {canSwapWithThis && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          triggerHaptic("tap");
                          setSwapTarget(cycle);
                        }}
                        className="cp-tactile-press h-8 gap-1.5 rounded-xl px-2.5 text-xs font-semibold"
                      >
                        <ArrowLeftRight className="h-3.5 w-3.5" />
                        {t.swapTurnButton}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </Card>

      {/* Swap Turn Request Dialog */}
      <Dialog
        open={Boolean(swapTarget)}
        onOpenChange={(open) => {
          if (!open) {
            closeSwapDialog();
          }
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowLeftRight className="h-5 w-5 text-primary" />
              Swap turn with {swapTarget?.recipient_name || "member"}?
            </DialogTitle>
            <DialogDescription>
              Offer to trade your upcoming <strong>Turn #{myPosition}</strong> for{" "}
              <strong>Turn #{swapTarget?.cycle_number}</strong> ({fmtShortDate(swapTarget?.due_date)}).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="rounded-2xl border bg-muted/35 p-3.5 text-xs leading-relaxed text-muted-foreground">
              Only <strong className="text-foreground">{swapTarget?.recipient_name}</strong> needs to accept. Nobody else’s turn changes, and the swap is saved permanently in the circle history.
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="swap-note" className="text-sm font-semibold">
                Add a short note <span className="font-normal text-muted-foreground">· Optional</span>
              </Label>
              <Textarea
                id="swap-note"
                rows={2}
                maxLength={200}
                placeholder="e.g. I have school fees coming up next month — would you mind swapping?"
                value={swapReason}
                onChange={(e) => setSwapReason(e.target.value)}
                className="rounded-xl text-sm"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={closeSwapDialog}
              className="h-11 rounded-xl"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={submittingSwap}
              onClick={handleRequestSwap}
              className="cp-tactile-press h-11 rounded-xl font-bold"
            >
              {submittingSwap ? "Sending…" : "Send Swap Request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
