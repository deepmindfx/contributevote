import { useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  Clock,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Users,
  Vote,
  XCircle,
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
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import CountdownTimer from "@/components/ui/countdown-timer";
import {
  AdasheService,
  formatAdasheDuration,
  formatProposalTypeLabel,
  getAdasheMemberDisplayName,
  type AdasheCircle,
  type AdasheCycle,
  type AdasheGroupSummary,
  type AdasheMember,
  type AdasheMyMembership,
  type AdasheProposal,
} from "@/services/supabase/adasheService";
import { AdasheRefundDialog } from "./AdasheRefundDialog";
import {
  computeAdashePayoutFee,
  formatAdashePayoutFeeLabel,
} from "@/services/supabase/pricingService";
import { useAdasheLanguage } from "@/lib/adasheI18n";
import { triggerHaptic } from "@/lib/haptics";
import { cn } from "@/lib/utils";

interface AdasheGovernanceTabProps {
  group: AdasheGroupSummary;
  circle: AdasheCircle;
  members: AdasheMember[];
  cycles: AdasheCycle[];
  currentCycle: AdasheCycle | null;
  proposals: AdasheProposal[];
  myMembership: AdasheMyMembership | null;
  currentUserId: string;
  onRefresh: () => Promise<void>;
  onVoteRecorded?: (info: { title: string; subtitle: string; badge?: string }) => void;
}

const EXTRA_HOURS_OPTIONS = [
  { hours: 24, label: "+24 hours", detail: "1 extra day" },
  { hours: 48, label: "+48 hours", detail: "2 extra days" },
  { hours: 72, label: "+72 hours", detail: "3 extra days" },
];

function fmtDateTime(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return isValid(d) ? format(d, "MMM d, yyyy · h:mm a") : "";
}

export function AdasheGovernanceTab({
  group,
  circle,
  members,
  cycles,
  currentCycle,
  proposals,
  myMembership,
  currentUserId,
  onRefresh,
  onVoteRecorded,
}: AdasheGovernanceTabProps) {
  const { t } = useAdasheLanguage(group.id);
  const [votingId, setVotingId] = useState<string | null>(null);
  const votingRef = useRef(false);
  const [extendOpen, setExtendOpen] = useState(false);
  const [extraHours, setExtraHours] = useState(48);
  const [extendReason, setExtendReason] = useState("");
  const [submittingExtend, setSubmittingExtend] = useState(false);
  const submittingExtendRef = useRef(false);
  const [pauseConfirmOpen, setPauseConfirmOpen] = useState(false);
  const [submittingPause, setSubmittingPause] = useState(false);
  const submittingPauseRef = useRef(false);
  const [refundOpen, setRefundOpen] = useState(false);

  const closeExtendDialog = () => {
    setExtendOpen(false);
    setExtendReason("");
    setExtraHours(48);
  };

  const isActiveMember = myMembership?.status === "active";
  const completedRoundsCount = cycles.filter((c) => c.status === "paid_out").length;
  const payoutBreakdown = computeAdashePayoutFee(
    Number(circle.pot_amount || 0),
    Number(circle.fee_percent_snapshot ?? 0),
    Number(circle.fee_cap_snapshot ?? 0)
  );
  const memberNameById = new Map(
    members.map((m) => [m.user_id, getAdasheMemberDisplayName(m)])
  );

  const pendingProposals = proposals.filter((p) => p.status === "pending");
  const pastProposals = proposals.filter((p) => p.status !== "pending");

  const handleVote = async (proposalId: string, approve: boolean) => {
    if (votingRef.current || votingId) return;
    triggerHaptic("confirm");
    votingRef.current = true;
    setVotingId(proposalId);
    try {
      const res = await AdasheService.voteAdasheProposal(proposalId, approve);
      if (!res.success) {
        toast.error(res.error || "Couldn’t record your vote.");
        return;
      }
      if (res.executed || res.status === "executed" || res.status === "approved") {
        toast.success("Vote passed and applied!");
        onVoteRecorded?.({
          title: "Vote Passed & Applied!",
          subtitle: "The circle reached consensus and the decision was applied automatically.",
          badge: "Approved",
        });
      } else if (res.status === "rejected") {
        toast.info("Vote closed — proposal was declined.");
      } else {
        toast.success(approve ? "You voted Approve!" : "You voted Decline.");
        onVoteRecorded?.({
          title: approve ? "Vote Recorded — Approved" : "Vote Recorded — Declined",
          subtitle: "Your vote is locked in the circle record while remaining members vote.",
          badge: approve ? "Voted Yes" : "Voted No",
        });
      }
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Couldn’t record your vote.");
    } finally {
      votingRef.current = false;
      setVotingId(null);
    }
  };

  const handleCreateExtendGrace = async () => {
    if (submittingExtendRef.current || submittingExtend) return;
    triggerHaptic("confirm");
    submittingExtendRef.current = true;
    setSubmittingExtend(true);
    try {
      const res = await AdasheService.createAdasheProposal(
        group.id,
        "extend_grace",
        { extra_hours: extraHours },
        extendReason.trim() || `Give members ${extraHours} extra hours to finish Round ${currentCycle?.cycle_number || 1}.`
      );
      if (!res.success) {
        toast.error(res.error || "Couldn’t start due date extension vote.");
        return;
      }
      toast.success("Due date extension vote started!");
      closeExtendDialog();
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Couldn’t start due date extension vote.");
    } finally {
      submittingExtendRef.current = false;
      setSubmittingExtend(false);
    }
  };

  const handlePauseOrResume = async () => {
    if (submittingPauseRef.current || submittingPause) return;
    const isPaused = circle.circle_status === "paused";
    triggerHaptic("confirm");
    submittingPauseRef.current = true;
    setSubmittingPause(true);
    try {
      const res = await AdasheService.createAdasheProposal(
        group.id,
        isPaused ? "resume_circle" : "pause_circle",
        {},
        isPaused ? "Resume scheduled rounds for this circle." : "Temporarily pause this circle."
      );
      if (!res.success) {
        toast.error(res.error || "Couldn’t submit proposal.");
        return;
      }
      setPauseConfirmOpen(false);
      toast.success(isPaused ? "Resume vote opened!" : "Pause vote opened!");
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Couldn’t submit proposal.");
    } finally {
      submittingPauseRef.current = false;
      setSubmittingPause(false);
    }
  };

  const renderProposalDetail = (proposal: AdasheProposal) => {
    const payload = proposal.payload || {};
    if (proposal.proposal_type === "lock_schedule" && Array.isArray(payload.proposed_order)) {
      return (
        <div className="space-y-1.5 rounded-2xl border bg-muted/30 p-3.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Proposed Turn Order
          </p>
          <ol className="grid gap-1.5 sm:grid-cols-2">
            {(payload.proposed_order as string[]).map((uid, idx) => (
              <li key={uid} className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-primary/15 text-[10px] font-extrabold text-primary tabular-nums">
                  #{idx + 1}
                </span>
                <span className="truncate">{memberNameById.get(uid) || "Member"}</span>
              </li>
            ))}
          </ol>
        </div>
      );
    }
    if (proposal.proposal_type === "swap_positions") {
      const targetName =
        payload.target_name ||
        (payload.target_user_id ? memberNameById.get(payload.target_user_id) : null) ||
        "Circle Member";
      const fromPos = payload.from_position ? `Turn #${payload.from_position}` : "their turn";
      const targetPosNum = payload.target_position ?? payload.to_position;
      const toPos = targetPosNum ? `Turn #${targetPosNum}` : "their turn";
      return (
        <div className="rounded-2xl border bg-muted/30 px-4 py-3 text-xs leading-relaxed text-foreground">
          <strong>{proposal.proposer_name || "A member"}</strong> wants to swap{" "}
          <strong>{fromPos}</strong> with <strong>{targetName}</strong> ({toPos}). Only{" "}
          <strong>{targetName}</strong> needs to approve.
        </div>
      );
    }
    if (proposal.proposal_type === "extend_grace") {
      return (
        <div className="rounded-2xl border bg-muted/30 px-4 py-3 text-xs text-foreground">
          Add <strong>+{Number(payload.extra_hours || 24)} hours</strong> of extra grace time to the current round.
        </div>
      );
    }
    if (proposal.proposal_type === "cancel_and_refund_cycle") {
      return (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-xs leading-relaxed text-foreground">
          Stop this circle and refund <strong>100% of current open round payments</strong> back to each payer. Completed past rounds stay untouched.
        </div>
      );
    }
    return null;
  };

  const renderProposalCard = (proposal: AdasheProposal) => {
    const totalVotes = Number(proposal.votes_for || 0) + Number(proposal.votes_against || 0);
    const eligible = Math.max(1, Number(proposal.total_eligible_voters || 1));
    const approvalRate = totalVotes > 0 ? (Number(proposal.votes_for || 0) / totalVotes) * 100 : 0;
    const rejectionRate = totalVotes > 0 ? (Number(proposal.votes_against || 0) / totalVotes) * 100 : 0;
    const isPending = proposal.status === "pending";
    const isEligible = Array.isArray(proposal.eligible_voter_ids)
      ? proposal.eligible_voter_ids.includes(currentUserId)
      : Boolean(proposal.is_eligible ?? myMembership?.can_vote);
    const hasVoted = proposal.my_vote !== null && proposal.my_vote !== undefined;
    const isSwap = proposal.proposal_type === "swap_positions";
    const isSwapTarget = isSwap && proposal.payload?.target_user_id === currentUserId;
    const canCastNow =
      isPending && !hasVoted && (isSwap ? isSwapTarget : isEligible && myMembership?.can_vote !== false);

    return (
      <article
        key={proposal.id}
        className={cn(
          "cp-card-native overflow-hidden",
          canCastNow && "border-primary/40"
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-5 py-3.5">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-foreground">
              <Vote className="h-4 w-4 text-primary" />
              {formatProposalTypeLabel(proposal.proposal_type)}
            </span>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Proposed by {proposal.proposer_name || "Member"} · {fmtDateTime(proposal.created_at)}
            </p>
          </div>
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold capitalize",
              proposal.status === "pending"
                ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                : proposal.status === "approved" || proposal.status === "executed"
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "bg-red-500/12 text-red-700 dark:text-red-300"
            )}
          >
            {proposal.status === "pending"
              ? "Open Vote"
              : proposal.status === "executed"
                ? "Approved & Applied"
                : proposal.status}
          </span>
        </div>

        <div className="space-y-4 p-5">
          {renderProposalDetail(proposal)}

          {proposal.reason && (
            <p className="text-sm leading-relaxed text-foreground">
              “{proposal.reason}”
            </p>
          )}

          {isPending && proposal.voting_deadline && (
            <div className="inline-flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3 py-1.5">
              <CountdownTimer deadline={proposal.voting_deadline} size="sm" showLabel={true} />
            </div>
          )}

          {/* Vote Progress Bar (for group votes) */}
          {!isSwap && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <Users className="h-3.5 w-3.5" />
                  {totalVotes} of {eligible} voted
                </span>
                <span className="font-bold text-foreground tabular-nums">
                  {Math.round(approvalRate)}% Yes · {Math.round(proposal.approval_threshold || 60)}% needed
                </span>
              </div>
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-secondary">
                {totalVotes > 0 && (
                  <>
                    <div
                      className="h-full bg-primary transition-all duration-500"
                      style={{ width: `${approvalRate}%` }}
                    />
                    <div
                      className="h-full bg-destructive/80 transition-all duration-500"
                      style={{ width: `${rejectionRate}%` }}
                    />
                  </>
                )}
              </div>
              <div className="flex items-center justify-between text-[11px] font-medium tabular-nums">
                <span className="text-primary">Approve ({proposal.votes_for || 0})</span>
                <span className="text-destructive/90">Decline ({proposal.votes_against || 0})</span>
              </div>
            </div>
          )}

          {/* Action Buttons */}
          {hasVoted ? (
            <div
              className={cn(
                "flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold",
                proposal.my_vote
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-destructive/30 bg-destructive/10 text-destructive"
              )}
            >
              {proposal.my_vote ? (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  You voted Approve
                </>
              ) : (
                <>
                  <XCircle className="h-4 w-4" />
                  You voted Decline
                </>
              )}
            </div>
          ) : canCastNow ? (
            <div className="grid grid-cols-2 gap-2.5">
              <Button
                type="button"
                disabled={Boolean(votingId)}
                onClick={() => handleVote(proposal.id, true)}
                className="cp-tactile-press h-11 gap-2 rounded-xl font-bold"
              >
                <ThumbsUp className="h-4 w-4" />
                {isSwap ? "Accept Swap" : "Approve"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(votingId)}
                onClick={() => handleVote(proposal.id, false)}
                className="cp-tactile-press h-11 gap-2 rounded-xl border-destructive/35 font-bold text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <ThumbsDown className="h-4 w-4" />
                Decline
              </Button>
            </div>
          ) : isPending && isSwap ? (
            <p className="rounded-xl bg-muted/40 py-2.5 text-center text-xs text-muted-foreground">
              Waiting for the other member to respond to this swap request.
            </p>
          ) : null}
        </div>
      </article>
    );
  };

  const canShowCircleActions =
    isActiveMember && (circle.circle_status === "active" || circle.circle_status === "paused");

  const circleActionsGrid = (
    <div className="grid gap-2.5 sm:grid-cols-3">
      {circle.circle_status === "active" && currentCycle && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            triggerHaptic("tap");
            setExtendOpen(true);
          }}
          className="cp-tactile-press h-11 justify-start gap-2 rounded-xl px-3.5 text-xs font-bold"
        >
          <Clock className="h-4 w-4 shrink-0 text-primary" />
          Extend Due Date
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        disabled={submittingPause}
        onClick={() => {
          triggerHaptic("tap");
          setPauseConfirmOpen(true);
        }}
        className="cp-tactile-press h-11 justify-start gap-2 rounded-xl px-3.5 text-xs font-bold"
      >
        {circle.circle_status === "paused" ? (
          <>
            <PlayCircle className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            Resume Circle
          </>
        ) : (
          <>
            <PauseCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            Pause Circle
          </>
        )}
      </Button>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          triggerHaptic("tap");
          setRefundOpen(true);
        }}
        className="cp-tactile-press h-11 justify-start gap-2 rounded-xl border-destructive/30 px-3.5 text-xs font-bold text-destructive hover:bg-destructive/10 hover:text-destructive"
      >
        <RotateCcw className="h-4 w-4 shrink-0" />
        Cancel &amp; Refund Round
      </Button>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Active Votes (Always First so Ballots are Immediately Visible) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-foreground">
            {t.openVotesHeading(pendingProposals.length)}
          </h2>
        </div>

        {pendingProposals.length === 0 ? (
          <Card className="cp-card-native p-7 text-center">
            <span className="mx-auto grid h-11 w-11 place-items-center rounded-2xl bg-accent text-primary">
              <CheckCircle2 className="h-5 w-5" />
            </span>
            <p className="mt-3 text-sm font-bold text-foreground">{t.noOpenVotesTitle}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t.noOpenVotesSubtitle}
            </p>
          </Card>
        ) : (
          <div className="space-y-3.5">
            {pendingProposals.map(renderProposalCard)}
          </div>
        )}
      </div>

      {/* Circle Actions (Collapsed Under Disclosure When Open Votes Need Attention) */}
      {canShowCircleActions && (
        pendingProposals.length > 0 ? (
          <details className="cp-card-native overflow-hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4">
              <span>
                <span className="block text-sm font-bold text-foreground">Circle actions</span>
                <span className="block text-xs text-muted-foreground">
                  Extend due date, pause/resume, or cancel &amp; refund via member vote
                </span>
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            </summary>
            <div className="border-t bg-muted/20 p-5">
              {circleActionsGrid}
            </div>
          </details>
        ) : (
          <Card className="cp-card-native p-5">
            <h2 className="text-sm font-bold text-foreground">Circle actions</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Any big change needs a fair member vote — nobody can make changes alone.
            </p>
            <div className="mt-4">{circleActionsGrid}</div>
          </Card>
        )
      )}

      {/* Collapsible Plain-English Circle Rules */}
      <details className="cp-card-native overflow-hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4">
          <span className="flex items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent text-primary">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <span>
              <span className="block text-sm font-bold text-foreground">{t.circleRulesTitle}</span>
              <span className="block text-xs text-muted-foreground">
                {t.circleRulesSubtitle}
              </span>
            </span>
          </span>
          <ChevronDown className="h-4 w-4 text-muted-foreground" />
        </summary>

        <div className="space-y-2.5 border-t bg-muted/20 p-5 text-xs leading-relaxed text-muted-foreground">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="rounded-xl border bg-card p-3">
              <span className="block text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                {t.eachPersonPays}
              </span>
              <span className="mt-0.5 block text-sm font-extrabold text-foreground tabular-nums">
                ₦{Number(circle.contribution_amount).toLocaleString("en-NG")} · {t.frequencyLabel(circle.frequency)}
              </span>
            </div>
            <div className="rounded-xl border bg-card p-3">
              <span className="block text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                {t.potAndPayoutFee}
              </span>
              <span className="mt-0.5 block text-sm font-extrabold text-primary tabular-nums">
                {payoutBreakdown.fee > 0
                  ? `₦${payoutBreakdown.net.toLocaleString("en-NG", { maximumFractionDigits: 2 })} ${t.netWord} · ${formatAdashePayoutFeeLabel(payoutBreakdown.feePercent, payoutBreakdown.feeCap)}`
                  : `₦${Number(circle.pot_amount).toLocaleString("en-NG")} (0%)`}
              </span>
            </div>
            <div className="rounded-xl border bg-card p-3">
              <span className="block text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                {t.turnOrderAndDuration}
              </span>
              <span className="mt-0.5 block text-sm font-bold text-foreground">
                {t.payoutOrderLabel(circle.payout_order_mode)} · {formatAdasheDuration(circle.member_limit, circle.frequency)}
              </span>
            </div>
            <div className="rounded-xl border bg-card p-3">
              <span className="block text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                {t.gracePeriodLabel}
              </span>
              <span className="mt-0.5 block text-sm font-bold text-foreground">
                {t.graceHoursDetail(circle.grace_period_hours)}
              </span>
            </div>
          </div>

          <ul className="space-y-1.5 pt-2">
            <li>• Everyone pays every round (including their own payout round) from their in-app CollectiPay wallet so every person collects the exact same payout.</li>
            <li>• As soon as the last person pays a round, CollectiPay sends the payout straight to that round’s recipient automatically — nobody can divert it.</li>
            <li>• Only future unpaid turns can be swapped, and only when both members agree.</li>
            <li>• If the group votes to cancel mid-way, only the current open round’s payments are refunded 100% back to each payer.</li>
          </ul>
        </div>
      </details>

      {/* Past Votes */}
      {pastProposals.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-bold text-foreground">
            {t.pastVotesHeading(pastProposals.length)}
          </h3>
          <div className="space-y-3">
            {pastProposals.slice(0, 6).map(renderProposalCard)}
          </div>
        </div>
      )}

      {/* Extend Due Date Dialog */}
      <Dialog
        open={extendOpen}
        onOpenChange={(next) => {
          if (!next) {
            closeExtendDialog();
          } else {
            setExtendOpen(true);
          }
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-primary" />
              Extend Round {currentCycle?.cycle_number || 1} due date
            </DialogTitle>
            <DialogDescription>
              Propose extra grace time so everyone has a fair chance to pay this round.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <div className="grid grid-cols-3 gap-2">
              {EXTRA_HOURS_OPTIONS.map((opt) => (
                <button
                  key={opt.hours}
                  type="button"
                  data-selected={extraHours === opt.hours}
                  onClick={() => {
                    triggerHaptic("tap");
                    setExtraHours(opt.hours);
                  }}
                  className="cp-tile-option cp-tactile-press px-2.5 py-3 text-center"
                >
                  <span className="block text-sm font-extrabold text-foreground">{opt.label}</span>
                  <span className="block text-[11px] text-muted-foreground">{opt.detail}</span>
                </button>
              ))}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="extend-reason" className="text-sm font-semibold">
                Short note <span className="font-normal text-muted-foreground">· Optional</span>
              </Label>
              <Textarea
                id="extend-reason"
                rows={2}
                maxLength={200}
                placeholder="e.g. Salary hits on Friday, giving everyone 48 extra hours."
                value={extendReason}
                onChange={(e) => setExtendReason(e.target.value)}
                className="rounded-xl text-sm"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={closeExtendDialog}
              className="h-11 rounded-xl"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={submittingExtend}
              onClick={handleCreateExtendGrace}
              className="cp-tactile-press h-11 rounded-xl font-bold"
            >
              {submittingExtend ? "Submitting…" : "Start Extension Vote"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Native Pause / Resume Circle Vote Confirmation */}
      <AlertDialog
        open={pauseConfirmOpen}
        onOpenChange={(next) => {
          if (!submittingPause) {
            setPauseConfirmOpen(next);
          }
        }}
      >
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {circle.circle_status === "paused"
                ? "Start a vote to resume this circle?"
                : "Start a vote to pause this circle?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {circle.circle_status === "paused"
                ? `This opens a member vote to resume scheduled rounds for “${group.name}”. Rounds only resume once eligible members approve.`
                : `This opens a member vote to temporarily pause “${group.name}”. Nothing changes until members approve, and the circle can be resumed anytime by vote.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-2">
            <AlertDialogCancel disabled={submittingPause} className="h-11 rounded-xl">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={submittingPause}
              onClick={(e) => {
                e.preventDefault();
                void handlePauseOrResume();
              }}
              className="cp-tactile-press h-11 rounded-xl font-bold"
            >
              {submittingPause
                ? "Submitting…"
                : circle.circle_status === "paused"
                  ? "Start Resume Vote"
                  : "Start Pause Vote"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Cancel & Refund Open Round Dialog */}
      <AdasheRefundDialog
        open={refundOpen}
        onOpenChange={setRefundOpen}
        groupId={group.id}
        circleName={group.name}
        currentCycle={currentCycle}
        completedRoundsCount={completedRoundsCount}
        onSuccess={onRefresh}
      />
    </div>
  );
}
