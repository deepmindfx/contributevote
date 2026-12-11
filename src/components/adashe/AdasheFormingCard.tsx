import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ListOrdered,
  Play,
  Shuffle,
  UserCheck,
  UserMinus,
  Users,
  Vote,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
import { InviteMembersDialog } from "@/components/contribution/InviteMembersDialog";
import {
  AdasheService,
  getAdasheMemberDisplayName,
  type AdasheCircle,
  type AdasheGroupSummary,
  type AdasheMember,
} from "@/services/supabase/adasheService";
import { useAdasheLanguage } from "@/lib/adasheI18n";
import { triggerHaptic } from "@/lib/haptics";
import { cn } from "@/lib/utils";

interface AdasheFormingCardProps {
  group: AdasheGroupSummary;
  circle: AdasheCircle;
  members: AdasheMember[];
  currentUserId: string;
  isCreator: boolean;
  onRefresh: () => Promise<void>;
  onStarted?: (info: { title: string; subtitle: string; badge?: string }) => void;
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "M";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function AdasheFormingCard({
  group,
  circle,
  members,
  currentUserId,
  isCreator,
  onRefresh,
  onStarted,
}: AdasheFormingCardProps) {
  const { t } = useAdasheLanguage(group.id);
  const activeMembers = members.filter((m) => m.status === "active");
  const pendingMembers = members.filter((m) => m.status === "pending_approval");
  const spotsFilled = activeMembers.length;
  const spotsTotal = circle.member_limit;
  const isFull = spotsFilled >= spotsTotal;
  const progressPct = Math.min(100, Math.round((spotsFilled / Math.max(1, spotsTotal)) * 100));

  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [confirmRemoveTarget, setConfirmRemoveTarget] = useState<{
    userId: string;
    name: string;
    isSelf: boolean;
  } | null>(null);
  const busyRef = useRef(false);
  const busy = Boolean(reviewingId || removingId || starting);
  const [customOrderIds, setCustomOrderIds] = useState<string[]>(() =>
    activeMembers.map((m) => m.user_id)
  );

  // Keep custom reorder list in sync when members join/leave
  const activeIdsKey = activeMembers.map((m) => m.user_id).join(",");
  useEffect(() => {
    const activeIds = activeMembers.map((m) => m.user_id);
    setCustomOrderIds((prev) => {
      const kept = prev.filter((id) => activeIds.includes(id));
      const added = activeIds.filter((id) => !kept.includes(id));
      return [...kept, ...added];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIdsKey]);

  const handleReview = async (memberUserId: string, approve: boolean, name: string) => {
    if (busyRef.current || busy) return;
    triggerHaptic(approve ? "confirm" : "tap");
    busyRef.current = true;
    setReviewingId(memberUserId);
    try {
      const res = await AdasheService.reviewAdasheJoinRequest(group.id, memberUserId, approve);
      if (!res.success) {
        toast.error(res.error || "Couldn’t update join request.");
        return;
      }
      toast.success(approve ? `${name} joined the circle!` : `Declined ${name}’s request.`);
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Couldn’t update join request.");
    } finally {
      busyRef.current = false;
      setReviewingId(null);
    }
  };

  const executeRemoveOrLeave = async (target: {
    userId: string;
    name: string;
    isSelf: boolean;
  }) => {
    if (busyRef.current || busy) return;
    triggerHaptic("confirm");
    busyRef.current = true;
    setRemovingId(target.userId);
    try {
      const res = await AdasheService.leaveOrRemoveAdasheMember(group.id, target.userId);
      if (!res.success) {
        toast.error(res.error || "Couldn’t update circle membership.");
        return;
      }
      setConfirmRemoveTarget(null);
      toast.success(target.isSelf ? "You left the circle." : `${target.name} was removed.`);
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Couldn’t update circle membership.");
    } finally {
      busyRef.current = false;
      setRemovingId(null);
    }
  };

  const moveOrder = (index: number, direction: -1 | 1) => {
    if (busy) return;
    const nextIdx = index + direction;
    if (nextIdx < 0 || nextIdx >= customOrderIds.length) {
      triggerHaptic("boundary");
      return;
    }
    triggerHaptic("step");
    setCustomOrderIds((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const handleActivate = async () => {
    if (busyRef.current || busy || !isFull) return;
    triggerHaptic("confirm");
    busyRef.current = true;
    setStarting(true);
    try {
      const proposedOrder =
        circle.payout_order_mode === "voted_custom" ? customOrderIds : null;
      const res = await AdasheService.activateAdasheCircle(group.id, proposedOrder);
      if (!res.success) {
        toast.error(res.error || "Couldn’t start the circle yet.");
        return;
      }
      if (circle.payout_order_mode === "voted_custom") {
        toast.success("Turn order sent for group vote! Everyone can now approve it.");
        onStarted?.({
          title: "Turn Order Sent for Vote!",
          subtitle: "Every member can now review and approve the turn schedule in Votes & Rules.",
          badge: "Vote open",
        });
      } else if (circle.payout_order_mode === "random_draw") {
        toast.success("Fair draw complete! Turns are locked and Round 1 is now open.");
        const roster = Array.isArray((res as any).roster) ? (res as any).roster : [];
        const myEntry = roster.find((r: any) => r?.user_id === currentUserId);
        const myTurnNum = myEntry?.position ?? myEntry?.payout_position;
        onStarted?.({
          title: "Fair Random Draw Complete!",
          subtitle: myTurnNum
            ? `Every turn is locked permanently — you are Turn #${myTurnNum} of ${circle.member_limit}. Round 1 is now open!`
            : "Every turn is locked permanently and Round 1 is now open!",
          badge: myTurnNum ? `You are Turn #${myTurnNum}` : "Round 1 Open",
        });
      } else {
        toast.success("Circle started! Round 1 is now open.");
        onStarted?.({
          title: "Circle Started — Round 1 Open!",
          subtitle: "Turns are locked in join order. Everyone can now pay Round 1 straight from their wallet.",
          badge: "Round 1 Open",
        });
      }
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Couldn’t start the circle.");
    } finally {
      busyRef.current = false;
      setStarting(false);
    }
  };

  const memberById = new Map(activeMembers.map((m) => [m.user_id, m]));

  return (
    <Card className="cp-card-native overflow-hidden border-primary/20">
      {/* Progress Header */}
      <div className="border-b bg-muted/25 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary">
              <Users className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-foreground">
                {isFull ? t.everyoneInTitle : t.spotsFilledTitle(spotsFilled, spotsTotal)}
              </h2>
              <p className="text-xs text-muted-foreground">
                {isFull
                  ? t.everyoneInSubtitle
                  : t.inviteMoreSubtitle(spotsTotal - spotsFilled)}
              </p>
            </div>
          </div>

          <span className="rounded-full bg-primary/12 px-3 py-1 text-xs font-extrabold text-primary tabular-nums">
            {spotsFilled} / {spotsTotal}
          </span>
        </div>

        <div className="mt-3.5 h-2 w-full overflow-hidden rounded-full bg-secondary">
          <div
            className={cn(
              "h-full rounded-full bg-primary transition-all duration-700 ease-out",
              progressPct > 0 && progressPct < 100 && "cp-adashe-shimmer"
            )}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      <div className="space-y-5 p-5">
        {/* Pending Join Requests (Creator Only) */}
        {isCreator && pendingMembers.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
                <UserCheck className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                {t.waitingApprovalHeading(pendingMembers.length)}
              </h3>
            </div>
            <div className="space-y-2">
              {pendingMembers.map((member) => {
                const name = getAdasheMemberDisplayName(member);
                return (
                  <div
                    key={member.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-3.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-amber-500/20 text-xs font-extrabold text-amber-800 dark:text-amber-200">
                        {getInitials(name)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-foreground">{name}</p>
                        <p className="text-xs text-muted-foreground">{t.bvnVerifiedRequested}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy || isFull}
                        onClick={() => handleReview(member.user_id, true, name)}
                        className="cp-tactile-press h-9 gap-1.5 rounded-xl font-bold"
                      >
                        <Check className="h-4 w-4" />
                        {t.approve}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => handleReview(member.user_id, false, name)}
                        className="cp-tactile-press h-9 gap-1.5 rounded-xl border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        <X className="h-4 w-4" />
                        {t.decline}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Joined Members Roster */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-foreground">
              {t.joinedMembersHeading(spotsFilled)}
            </h3>
            {!isFull && isCreator && (
              <InviteMembersDialog groupId={group.id} groupName={group.name} />
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {activeMembers.map((member, idx) => {
              const name = getAdasheMemberDisplayName(member);
              const isSelf = member.user_id === currentUserId;
              const canRemove =
                !member.is_creator && (isCreator || isSelf);
              return (
                <div
                  key={member.id}
                  className="flex items-center justify-between gap-2.5 rounded-2xl border bg-card p-3"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-xs font-extrabold text-primary">
                      {getInitials(name)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {name}{" "}
                        {isSelf && (
                          <span className="text-xs font-normal text-muted-foreground">(You)</span>
                        )}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {member.is_creator ? "Circle Organizer" : `Spot #${idx + 1} · Ready`}
                      </p>
                    </div>
                  </div>
                  {canRemove && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      onClick={() => {
                        triggerHaptic("tap");
                        setConfirmRemoveTarget({ userId: member.user_id, name, isSelf });
                      }}
                      aria-label={isSelf ? "Leave circle" : `Remove ${name}`}
                      className="cp-tactile-press h-8 w-8 shrink-0 rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    >
                      <UserMinus className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Ready-to-Start Creator Controls */}
        {isFull && isCreator && (
          <div className="space-y-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4">
            {circle.payout_order_mode === "voted_custom" ? (
              <>
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
                    <ListOrdered className="h-4 w-4 text-primary" />
                    Set turn order for group vote
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Use the arrows to arrange who collects Round #1 through Round #{spotsTotal}. Everyone will vote to approve this order before Round 1 starts.
                  </p>
                </div>

                <div className="space-y-2">
                  {customOrderIds.map((uid, idx) => {
                    const member = memberById.get(uid);
                    if (!member) return null;
                    const name = getAdasheMemberDisplayName(member);
                    const atTop = idx === 0;
                    const atBottom = idx === customOrderIds.length - 1;
                    return (
                      <div
                        key={uid}
                        className="flex items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-primary text-xs font-extrabold text-primary-foreground tabular-nums">
                            #{idx + 1}
                          </span>
                          <span className="truncate text-sm font-semibold text-foreground">
                            {name}
                            {uid === currentUserId ? " (You)" : ""}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            disabled={busy}
                            aria-disabled={atTop || busy}
                            onClick={() => moveOrder(idx, -1)}
                            aria-label={`Move ${name} up`}
                            className={cn(
                              "cp-tactile-press h-8 w-8 rounded-lg",
                              atTop && "opacity-40"
                            )}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="outline"
                            disabled={busy}
                            aria-disabled={atBottom || busy}
                            onClick={() => moveOrder(idx, 1)}
                            aria-label={`Move ${name} down`}
                            className={cn(
                              "cp-tactile-press h-8 w-8 rounded-lg",
                              atBottom && "opacity-40"
                            )}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <Button
                  type="button"
                  disabled={busy}
                  onClick={handleActivate}
                  className="cp-tactile-press h-12 w-full gap-2 rounded-xl text-sm font-bold shadow-sm"
                >
                  <Vote className="h-4 w-4" />
                  {starting ? "Submitting turn order…" : "Send Turn Order for Group Vote"}
                </Button>
              </>
            ) : (
              <div className="space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-foreground">
                    {circle.payout_order_mode === "random_draw"
                      ? "Ready for the fair turn draw!"
                      : "All spots filled — ready to begin!"}
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {circle.payout_order_mode === "random_draw"
                      ? "CollectiPay will randomly shuffle everyone’s turn once and lock it forever so it’s 100% fair."
                      : "Turns will be locked in the exact order everyone joined, and Round 1 will open immediately."}
                  </p>
                </div>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={handleActivate}
                  className="cp-tactile-press h-12 w-full gap-2 rounded-xl text-sm font-bold shadow-sm"
                >
                  {circle.payout_order_mode === "random_draw" ? (
                    <Shuffle className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4" />
                  )}
                  {starting
                    ? "Starting circle…"
                    : circle.payout_order_mode === "random_draw"
                      ? "Draw Turns & Start Circle"
                      : "Start Circle"}
                </Button>
              </div>
            )}
          </div>
        )}

        {isFull && !isCreator && (
          <div className="rounded-2xl border bg-muted/35 p-4 text-center text-xs text-muted-foreground">
            All {spotsTotal} members have joined! Waiting for the organizer to start Round 1.
          </div>
        )}
      </div>

      {/* Native Leave / Remove Member Confirmation */}
      <AlertDialog
        open={Boolean(confirmRemoveTarget)}
        onOpenChange={(next) => {
          if (!next && !removingId) {
            setConfirmRemoveTarget(null);
          }
        }}
      >
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmRemoveTarget?.isSelf
                ? "Leave this Adashe circle?"
                : `Remove ${confirmRemoveTarget?.name || "this member"}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmRemoveTarget?.isSelf
                ? `You’ll give up your spot in “${group.name}” before Round 1 starts. No money has been collected yet, and you’d need a new invite and organizer approval to rejoin.`
                : `${confirmRemoveTarget?.name || "This member"} will lose their spot in “${group.name}” and the spot will open for someone else. No money has been collected yet.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-2">
            <AlertDialogCancel disabled={busy} className="h-11 rounded-xl">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                if (confirmRemoveTarget) {
                  void executeRemoveOrLeave(confirmRemoveTarget);
                }
              }}
              className="cp-tactile-press h-11 rounded-xl bg-destructive font-bold text-destructive-foreground hover:bg-destructive/90"
            >
              {removingId
                ? confirmRemoveTarget?.isSelf
                  ? "Leaving…"
                  : "Removing…"
                : confirmRemoveTarget?.isSelf
                  ? "Leave Circle"
                  : "Remove Member"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
