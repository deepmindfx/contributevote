import { useState } from "react";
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
  const [swapTarget, setSwapTarget] = useState<AdasheCycle | null>(null);
  const [swapReason, setSwapReason] = useState("");
  const [submittingSwap, setSubmittingSwap] = useState(false);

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

  // Can current user swap with a future cycle?
  // User's own future turn must also be strictly upcoming (cycle_number > current_cycle_number)
  const myPosition = myMembership?.payout_position ?? null;
  const canISwapFutureTurns =
    circle.circle_status === "active" &&
    myMembership?.status === "active" &&
    myPosition !== null &&
    myPosition > circle.current_cycle_number;

  const handleRequestSwap = async () => {
    if (!swapTarget || submittingSwap) return;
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
      setSwapTarget(null);
      setSwapReason("");
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Couldn’t send swap request.");
    } finally {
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
                  Round {currentCycle.cycle_number} of {circle.member_limit}
                </p>
                <h2 className="mt-0.5 text-base font-bold text-foreground">
                  Who has paid this round?
                </h2>
              </div>
              <span className="rounded-full bg-primary/12 px-3 py-1 text-xs font-extrabold text-primary tabular-nums">
                {currentCycle.paid_count} of {circle.member_limit} paid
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
                Collected:{" "}
                <strong className="text-foreground">
                  ₦{Number(currentCycle.collected_amount || 0).toLocaleString("en-NG")}
                </strong>{" "}
                of ₦{Number(currentCycle.expected_amount || circle.pot_amount).toLocaleString("en-NG")}
              </span>
              <span>Due {fmtShortDate(currentCycle.due_date)}</span>
            </div>
          </div>

          <ul className="divide-y divide-border">
            {activeMembers.map((member) => {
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
                      <p className="flex flex-wrap items-center gap-1.5 truncate text-sm font-bold text-foreground">
                        <span className="truncate">{name}</span>
                        {isSelf && (
                          <span className="text-xs font-normal text-muted-foreground">(You)</span>
                        )}
                        {isRecipientThisRound && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                            <Crown className="h-3 w-3" />
                            Collects this round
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
                      Paid
                    </span>
                  ) : isSelf && circle.circle_status === "active" ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={onOpenPay}
                      className="h-9 gap-1.5 rounded-xl px-3.5 text-xs font-bold"
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      Pay now
                    </Button>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-3 py-1 text-xs font-bold text-amber-700 dark:text-amber-300">
                      <Clock className="h-3.5 w-3.5" />
                      Waiting
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {/* Numbered Rotation Timeline */}
      <Card className="cp-card-native overflow-hidden">
        <div className="border-b bg-muted/25 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-foreground">Turn Order</h2>
              <p className="text-xs text-muted-foreground">
                {cycles.length > 0
                  ? payoutBreakdown.fee > 0
                    ? `Everyone collects ₦${payoutBreakdown.net.toLocaleString("en-NG", { maximumFractionDigits: 2 })} net on their turn (₦${payoutBreakdown.gross.toLocaleString("en-NG")} pot · ${payoutBreakdown.feePercent}% payout fee).`
                    : `Everyone gets ₦${Number(circle.pot_amount).toLocaleString("en-NG")} on their turn (0% payout fee).`
                  : "Turns will appear here as soon as all members join and the circle starts."}
              </p>
            </div>
            {circle.draw_seed && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                <Sparkles className="h-3 w-3" />
                Fair Random Draw
              </span>
            )}
          </div>
        </div>

        {cycles.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            {circle.circle_status === "voting_schedule"
              ? "A proposed turn order is up for member vote — check the Votes & Rules tab to approve it!"
              : "Once all spots are filled and the organizer starts the circle, every member’s turn #1 to #" +
                circle.member_limit +
                " will be locked here."}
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
                    isCurrent && "bg-primary/[0.04]"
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
                            Your turn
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
                        Collected
                      </span>
                    )}
                    {isCurrent && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3 py-1 text-xs font-bold text-primary">
                        <span className="cp-adashe-live-dot" aria-hidden="true" />
                        Collecting ({cycle.paid_count}/{circle.member_limit})
                      </span>
                    )}
                    {isUpcoming && (
                      <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
                        Upcoming
                      </span>
                    )}
                    {isRefunded && (
                      <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-800 dark:text-amber-300">
                        Refunded
                      </span>
                    )}
                    {isCancelled && (
                      <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
                        Cancelled
                      </span>
                    )}

                    {canSwapWithThis && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setSwapTarget(cycle)}
                        className="h-8 gap-1.5 rounded-xl px-2.5 text-xs font-semibold"
                      >
                        <ArrowLeftRight className="h-3.5 w-3.5" />
                        Swap turn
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
            setSwapTarget(null);
            setSwapReason("");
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
              onClick={() => setSwapTarget(null)}
              className="h-11 rounded-xl"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={submittingSwap}
              onClick={handleRequestSwap}
              className="h-11 rounded-xl font-bold"
            >
              {submittingSwap ? "Sending…" : "Send Swap Request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
