import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Clock,
  History,
  ImagePlus,
  Lock,
  PlusCircle,
  Repeat,
  Share2,
  Trash2,
  Users,
  Vote,
  Wallet,
} from "lucide-react";
import { format, isValid } from "date-fns";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import Header from "@/components/layout/Header";
import BrandLoader from "@/components/ui/BrandLoader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { TransactionPinDialog } from "@/components/security/TransactionPinDialog";
import {
  CollectiPayReceipt,
  type CollectiPayReceiptData,
} from "@/components/receipt/CollectiPayReceipt";
import { GroupCoverImage } from "@/components/contribution/GroupCover";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { useSupabaseContribution } from "@/contexts/SupabaseContributionContext";
import {
  formatByteSize,
  updateGroupCoverImage,
  uploadGroupCoverImageWithMeta,
} from "@/services/supabase/groupImageService";
import { primeGroupCoverCache } from "@/hooks/useGroupCoverUrl";
import {
  AdasheService,
  type AdasheCircleDetails,
} from "@/services/supabase/adasheService";
import {
  computeAdashePayoutFee,
  formatAdashePayoutFeeLabel,
} from "@/services/supabase/pricingService";
import { useAdasheLanguage } from "@/lib/adasheI18n";
import { triggerHaptic } from "@/lib/haptics";
import { AdasheLanguageSwitcher } from "./AdasheLanguageSwitcher";
import {
  AdasheCelebrationBanner,
  type AdasheCelebrationState,
} from "./AdasheCelebrationBanner";
import { AdasheFormingCard } from "./AdasheFormingCard";
import { AdasheFlyerStudioDialog } from "./AdasheFlyerStudioDialog";
import { AdasheTurnsTab } from "./AdasheTurnsTab";
import { AdasheGovernanceTab } from "./AdasheGovernanceTab";
import { AdasheHistoryTab } from "./AdasheHistoryTab";
import { cn } from "@/lib/utils";

interface AdasheCircleViewProps {
  groupId: string;
}

function fmtShortDate(iso?: string | null) {
  if (!iso) return "TBD";
  const d = new Date(iso);
  return isValid(d) ? format(d, "MMM d, yyyy") : "TBD";
}

export function AdasheCircleView({ groupId }: AdasheCircleViewProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, refreshCurrentUser } = useSupabaseUser();
  const { refreshContributionData } = useSupabaseContribution();
  const { lang, setLang, t } = useAdasheLanguage(groupId);
  const [activeTab, setActiveTab] = useState<"turns" | "votes" | "history">("turns");
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [paying, setPaying] = useState(false);
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const [isRemovingCover, setIsRemovingCover] = useState(false);
  const [receiptModal, setReceiptModal] = useState<CollectiPayReceiptData | null>(null);
  const [lastReceiptData, setLastReceiptData] = useState<CollectiPayReceiptData | null>(null);
  const [celebration, setCelebration] = useState<AdasheCelebrationState | null>(null);
  const [lockedPayCycle, setLockedPayCycle] = useState<{
    id: string;
    cycle_number: number;
    recipient_name: string | null;
    paid_count: number;
  } | null>(null);
  const lockedPayCycleRef = useRef<{
    id: string;
    cycle_number: number;
    recipient_name: string | null;
    paid_count: number;
  } | null>(null);
  const payingRef = useRef(false);
  const attemptIdRef = useRef<string | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const proposalIdsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const queryKey = ["adashe-circle", groupId, user?.id] as const;

  const { data, isLoading, isError, error, refetch } = useQuery<AdasheCircleDetails>({
    queryKey,
    queryFn: () => AdasheService.getAdasheCircleDetails(groupId),
    enabled: Boolean(groupId && user?.id),
    staleTime: 10_000,
    retry: 1,
  });

  proposalIdsRef.current = new Set((data?.proposals || []).map((p) => p.id));

  // Realtime refresh for live round payments, member approvals, payouts, and votes
  useEffect(() => {
    if (!groupId || !user?.id) return;
    let timer: number | undefined;
    let needsUserRefresh = false;
    const scheduleRefetch = (refreshWallet = false) => {
      if (refreshWallet) needsUserRefresh = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!mountedRef.current) return;
        const shouldRefreshWallet = needsUserRefresh;
        needsUserRefresh = false;
        void queryClient.invalidateQueries({ queryKey });
        if (shouldRefreshWallet) {
          void refreshCurrentUser().catch(() => undefined);
        }
      }, 220);
    };

    const channel = supabase
      .channel(`adashe-circle-${groupId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "adashe_circles", filter: `group_id=eq.${groupId}` },
        () => scheduleRefetch(false)
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "adashe_members", filter: `group_id=eq.${groupId}` },
        () => scheduleRefetch(false)
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "adashe_cycles", filter: `group_id=eq.${groupId}` },
        () => scheduleRefetch(true)
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "adashe_cycle_contributions", filter: `group_id=eq.${groupId}` },
        () => scheduleRefetch(false)
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "adashe_governance_proposals", filter: `group_id=eq.${groupId}` },
        () => scheduleRefetch(false)
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "contribution_groups", filter: `id=eq.${groupId}` },
        () => scheduleRefetch(false)
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "adashe_governance_votes" },
        (payload: any) => {
          const proposalId = payload?.new?.proposal_id ?? payload?.old?.proposal_id;
          if (!proposalId || proposalIdsRef.current.has(proposalId)) {
            scheduleRefetch(false);
          }
        }
      )
      .subscribe();

    return () => {
      window.clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, user?.id, queryClient, refreshCurrentUser]);

  const handleRefreshAll = async () => {
    await Promise.allSettled([
      refetch(),
      refreshCurrentUser(),
      refreshContributionData(true),
      queryClient.invalidateQueries({ queryKey: ["my-adashe-proposals"] }),
    ]);
  };

  const handleCoverPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !user?.id || !data?.group.id || isUploadingCover || isRemovingCover) return;
    setIsUploadingCover(true);
    try {
      const { coverReference, originalBytes, compressedBytes, previewDataUrl } =
        await uploadGroupCoverImageWithMeta(user.id, file);
      await updateGroupCoverImage(data.group.id, coverReference);
      primeGroupCoverCache(user.id, coverReference, previewDataUrl);
      if (!mountedRef.current) return;
      toast.success(
        originalBytes > compressedBytes
          ? `Cover updated (${formatByteSize(originalBytes)} → ${formatByteSize(compressedBytes)} HD)`
          : "Cover photo updated!"
      );
      await handleRefreshAll();
    } catch (err: any) {
      if (mountedRef.current) {
        toast.error(err?.message || "Couldn’t update cover photo.");
      }
    } finally {
      if (mountedRef.current) {
        setIsUploadingCover(false);
      }
    }
  };

  const handleRemoveCover = async () => {
    if (!data?.group.id || isRemovingCover || isUploadingCover) return;
    setIsRemovingCover(true);
    try {
      await updateGroupCoverImage(data.group.id, null);
      if (!mountedRef.current) return;
      toast.success("Cover photo removed.");
      await handleRefreshAll();
    } catch (err: any) {
      if (mountedRef.current) {
        toast.error(err?.message || "Couldn’t remove cover photo.");
      }
    } finally {
      if (mountedRef.current) {
        setIsRemovingCover(false);
      }
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen">
        <Header mobilePanel />
        <main className="app-page max-w-4xl space-y-4">
          <Skeleton className="h-60 rounded-3xl" />
          <Skeleton className="h-14 rounded-2xl" />
          <Skeleton className="h-56 rounded-2xl" />
        </main>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="min-h-screen">
        <Header />
        <div className="app-page max-w-xl">
          <Card className="rounded-[1.5rem] p-10 text-center shadow-sm">
            <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <Users className="h-7 w-7" />
            </div>
            <h2 className="text-xl font-bold tracking-tight">Couldn’t open Adashe circle</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              {error instanceof Error ? error.message : "You may not have access to this private circle."}
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2.5">
              <Button onClick={() => void refetch()} className="h-11 rounded-xl">
                Retry
              </Button>
              <Button asChild variant="outline" className="h-11 rounded-xl">
                <Link to="/all-groups">Back to My Groups</Link>
              </Button>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  const { group, circle, members, cycles, current_cycle_payments, proposals, audit_events, my_membership } =
    data;
  const isCreator = Boolean(my_membership?.is_creator || group.creator_id === user?.id);
  const isPendingApproval = my_membership?.status === "pending_approval" && !isCreator;
  const activeMembersCount = members.filter((m) => m.status === "active").length;
  const currentCycle =
    cycles.find((c) => c.cycle_number === circle.current_cycle_number) ||
    cycles.find((c) => c.status === "collecting" || c.status === "ready_for_payout") ||
    null;

  const hasPaidCurrentRound = Boolean(my_membership?.has_paid_current_cycle);
  const myCurrentPayment = current_cycle_payments.find(
    (p) => p.user_id === user?.id && p.status === "paid"
  );
  const walletBalance = Number(user?.wallet_balance || 0);
  const requiredAmount = Number(circle.contribution_amount || 0);
  const potAmount = Number(circle.pot_amount || 0);
  const canPayCurrentRound =
    circle.circle_status === "active" &&
    Boolean(currentCycle) &&
    (my_membership?.status === "active" || my_membership?.status === "defaulted");
  const showFundWallet =
    canPayCurrentRound && !hasPaidCurrentRound && walletBalance < requiredAmount;
  const walletShortfall = Math.max(0, requiredAmount - walletBalance);
  const showSecondaryFlyer =
    circle.circle_status !== "forming" &&
    circle.circle_status !== "completed" &&
    circle.circle_status !== "cancelled" &&
    isCreator;
  const hasHeroActions =
    canPayCurrentRound ||
    (circle.circle_status === "forming" && !isPendingApproval) ||
    (circle.circle_status === "voting_schedule" && !isPendingApproval) ||
    showSecondaryFlyer;
  const payoutBreakdown = computeAdashePayoutFee(
    potAmount,
    Number(circle.fee_percent_snapshot ?? 0),
    Number(circle.fee_cap_snapshot ?? 0)
  );
  const payoutFeeDisplay =
    payoutBreakdown.fee > 0
      ? `₦${payoutBreakdown.fee.toLocaleString("en-NG", { maximumFractionDigits: 2 })} (${payoutBreakdown.feePercent}%${payoutBreakdown.isCapped ? ", capped" : ""})`
      : "₦0.00 (0%)";
  const heroProgressPct = isPendingApproval
    ? null
    : circle.circle_status === "active" && currentCycle
      ? Math.min(
          100,
          Math.round((currentCycle.paid_count / Math.max(1, circle.member_limit)) * 100)
        )
      : circle.circle_status === "completed"
        ? 100
        : null;
  const pendingActionableVotes = proposals.filter((p) => {
    if (p.status !== "pending") return false;
    if (p.my_vote !== null && p.my_vote !== undefined) return false;
    if (p.proposal_type === "swap_positions") {
      return p.payload?.target_user_id === user?.id;
    }
    return Array.isArray(p.eligible_voter_ids)
      ? p.eligible_voter_ids.includes(user?.id || "")
      : Boolean(my_membership?.can_vote);
  }).length;

  const statusBadge = (() => {
    if (isPendingApproval) {
      return "Awaiting Approval";
    }
    switch (circle.circle_status) {
      case "forming":
        return t.statusForming(activeMembersCount, circle.member_limit);
      case "voting_schedule":
        return t.statusVotingSchedule;
      case "active":
        return t.statusRound(circle.current_cycle_number, circle.member_limit);
      case "paused":
        return t.statusPaused;
      case "completed":
        return t.statusCompleted;
      case "cancelled":
        return t.statusCancelled;
      default:
        return circle.circle_status;
    }
  })();

  const handleOpenPay = () => {
    if (!currentCycle || circle.circle_status !== "active") return;
    if (walletBalance < requiredAmount) {
      triggerHaptic("error");
      toast.error(
        `You need ₦${requiredAmount.toLocaleString("en-NG")} in your wallet (current balance: ₦${walletBalance.toLocaleString("en-NG")}).`
      );
      return;
    }
    triggerHaptic("confirm");
    const snapshot = {
      id: currentCycle.id,
      cycle_number: currentCycle.cycle_number,
      recipient_name: currentCycle.recipient_name ?? null,
      paid_count: currentCycle.paid_count,
    };
    lockedPayCycleRef.current = snapshot;
    setLockedPayCycle(snapshot);
    attemptIdRef.current = crypto.randomUUID();
    setPinDialogOpen(true);
  };

  const handlePayWithPin = async (pin: string) => {
    const targetCycle = lockedPayCycleRef.current;
    if (!targetCycle || payingRef.current) return;
    if (circle.circle_status !== "active") {
      throw new Error("This circle is no longer accepting round payments. Please refresh.");
    }
    payingRef.current = true;
    setPaying(true);
    try {
      const attemptId = attemptIdRef.current || crypto.randomUUID();
      attemptIdRef.current = attemptId;
      const res = await AdasheService.payAdasheCycleContribution(
        group.id,
        targetCycle.id,
        pin,
        attemptId
      );
      if (!res.success) {
        throw new Error(res.error || "Couldn’t complete your round payment.");
      }

      lockedPayCycleRef.current = null;
      attemptIdRef.current = null;
      if (!mountedRef.current) return;

      setPinDialogOpen(false);
      setLockedPayCycle(null);

      const netPaidOut = Number(res.payout?.net_amount ?? payoutBreakdown.net);
      const payoutFeeCharged = Number(res.payout?.fee ?? payoutBreakdown.fee);

      if (res.payout_triggered) {
        triggerHaptic("celebrate");
        const recipientLabel = targetCycle.recipient_name || "the round recipient";
        toast.success(
          `Round ${targetCycle.cycle_number} complete! ₦${netPaidOut.toLocaleString(
            "en-NG",
            { maximumFractionDigits: 2 }
          )} sent straight to ${recipientLabel}’s wallet!`
        );
        setCelebration({
          id: Date.now(),
          kind: "payout_triggered",
          title: `Round ${targetCycle.cycle_number} Complete — Instant Payout Sent!`,
          subtitle:
            payoutFeeCharged > 0
              ? `₦${netPaidOut.toLocaleString("en-NG", { maximumFractionDigits: 2 })} net (after ₦${payoutFeeCharged.toLocaleString("en-NG", { maximumFractionDigits: 2 })} payout fee) was credited straight to ${recipientLabel}’s CollectiPay wallet.`
              : `₦${netPaidOut.toLocaleString("en-NG", { maximumFractionDigits: 2 })} was credited straight to ${recipientLabel}’s CollectiPay wallet.`,
          highlightBadge: `₦${netPaidOut.toLocaleString("en-NG", { maximumFractionDigits: 2 })} paid out`,
          canViewReceipt: true,
        });
      } else {
        triggerHaptic("success");
        const nextPaidCount = res.paid_count || targetCycle.paid_count + 1;
        const remainingCount = Math.max(0, circle.member_limit - nextPaidCount);
        toast.success(
          `✓ Paid Round ${targetCycle.cycle_number} (₦${requiredAmount.toLocaleString("en-NG")})!`
        );
        setCelebration({
          id: Date.now(),
          kind: "round_paid",
          title: `Round ${targetCycle.cycle_number} Paid!`,
          subtitle:
            remainingCount === 0
              ? "Everyone has paid this round!"
              : `${nextPaidCount} of ${circle.member_limit} paid — ${remainingCount} more ${remainingCount === 1 ? "person" : "people"} left before automatic payout.`,
          highlightBadge: `₦${requiredAmount.toLocaleString("en-NG")}`,
          canViewReceipt: true,
        });
      }

      const nextReceipt: CollectiPayReceiptData = {
        kind: "contribution",
        title: "Adashe Round Payment",
        amount: requiredAmount,
        fee: 0,
        status: "completed",
        date: new Date().toISOString(),
        reference: res.reference_id || res.transaction_id || `ADASHE-R${targetCycle.cycle_number}`,
        transactionId: res.transaction_id,
        groupName: group.name,
        paymentMethod: "wallet",
        sender: { label: "Paid By", name: user?.name || "You" },
        recipient: {
          label: "Round Recipient",
          name: targetCycle.recipient_name || group.name,
          subtitle: `Round ${targetCycle.cycle_number} of ${circle.member_limit}`,
        },
        extraRows: [
          { label: "Circle", value: group.name },
          { label: "Round", value: `Round ${targetCycle.cycle_number} of ${circle.member_limit}` },
          { label: "Members Paid", value: `${res.paid_count || targetCycle.paid_count + 1} / ${circle.member_limit}` },
          { label: "Contribution Fee", value: "₦0.00 (Free)", highlight: true },
          { label: "Round Payout Fee", value: payoutFeeDisplay },
        ],
      };
      setPaying(false);
      setLastReceiptData(nextReceipt);
      setReceiptModal(nextReceipt);

      await handleRefreshAll();
    } finally {
      payingRef.current = false;
      if (mountedRef.current) {
        setPaying(false);
      }
    }
  };

  const handleShareInviteLink = async () => {
    triggerHaptic("confirm");
    const url = `${window.location.origin}/join/${group.id}`;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `Join ${group.name} (${t.term})`,
          text: `Join our private ${t.term} circle "${group.name}" on CollectiPay — ₦${requiredAmount.toLocaleString("en-NG")} per round (${activeMembersCount}/${circle.member_limit} joined).`,
          url,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Private invite link copied!");
    } catch {
      toast.error("Couldn’t copy invite link.");
    }
  };

  return (
    <div className="min-h-screen">
      {paying && !pinDialogOpen && !receiptModal && (
        <BrandLoader
          variant="overlay"
          badge="Adashe Payment"
          message={`Paying Round ${lockedPayCycle?.cycle_number || currentCycle?.cycle_number || 1}`}
          submessage="Confirming your round payment from your CollectiPay wallet…"
        />
      )}
      {isUploadingCover && (
        <BrandLoader
          variant="overlay"
          badge="Cover Photo"
          message="Updating cover photo"
          submessage="Optimizing your circle picture…"
        />
      )}
      <input
        ref={coverInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleCoverPhotoChange}
      />

      <Header mobilePanel />

      <main className="app-page app-panel-page desktop-panel-split cp-page-enter max-w-4xl">
        {/* Evergreen Native Hero Card */}
        <section
          className="app-panel-hero group-detail-hero relative overflow-hidden"
          aria-labelledby="adashe-circle-title"
        >
          {group.cover_image_url && (
            <>
              <GroupCoverImage
                reference={group.cover_image_url}
                alt=""
                className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-25"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#07241c] via-[#0b352a]/85 to-[#0b352a]/60" />
            </>
          )}

          <div className="relative z-10">
            {/* Top Utility Bar */}
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2">
              <Button
                type="button"
                variant="ghost"
                className="group-detail-back h-8 shrink-0 gap-1.5 px-0 text-xs font-semibold sm:text-sm"
                onClick={() => navigate("/all-groups")}
              >
                <ArrowLeft size={15} aria-hidden="true" />
                {t.backToGroups}
              </Button>

              <div className="flex shrink-0 items-center justify-end gap-1.5">
                <AdasheLanguageSwitcher lang={lang} onChange={setLang} variant="hero" />
                {isCreator && (
                  <div className="inline-flex items-center overflow-hidden rounded-full border border-white/20 bg-white/12 backdrop-blur-sm">
                    <button
                      type="button"
                      disabled={isUploadingCover || isRemovingCover}
                      onClick={() => coverInputRef.current?.click()}
                      aria-label={
                        group.cover_image_url
                          ? "Change circle cover photo"
                          : "Add circle cover photo"
                      }
                      title={
                        group.cover_image_url
                          ? "Change background cover photo"
                          : "Add a background cover photo for this circle"
                      }
                      className="cp-tactile-press inline-flex h-7 items-center gap-1.5 px-2 text-[11px] font-bold text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dbf5b4] disabled:opacity-60 sm:px-2.5"
                    >
                      {group.cover_image_url ? (
                        <Camera className="h-3.5 w-3.5 shrink-0 opacity-90" aria-hidden="true" />
                      ) : (
                        <ImagePlus className="h-3.5 w-3.5 shrink-0 opacity-90" aria-hidden="true" />
                      )}
                      <span className="hidden sm:inline">
                        {group.cover_image_url ? "Change cover" : "Add cover"}
                      </span>
                    </button>
                    {group.cover_image_url && (
                      <button
                        type="button"
                        disabled={isUploadingCover || isRemovingCover}
                        aria-busy={isRemovingCover}
                        onClick={() => void handleRemoveCover()}
                        aria-label="Remove circle cover photo"
                        title="Remove background cover photo"
                        className="cp-tactile-press inline-flex h-7 items-center gap-1 border-l border-white/20 px-2 text-[11px] font-semibold text-white/85 transition-colors hover:bg-rose-500/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dbf5b4] disabled:opacity-60"
                      >
                        <Trash2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="hidden sm:inline">
                          {isRemovingCover ? "Removing…" : "Remove"}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Circle Type & Live Status Pills */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-bold text-[#dbf5b4]">
                <Repeat className="h-3 w-3 shrink-0" aria-hidden="true" />
                {t.term} · <Lock className="h-3 w-3 shrink-0" aria-hidden="true" /> {t.privateLabel}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#dbf5b4] px-2.5 py-1 text-[11px] font-extrabold text-[#0c3027]">
                {statusBadge}
              </span>
            </div>

            {/* Circle Title */}
            <h1 id="adashe-circle-title" className="app-page-title mt-2.5 break-words">
              {group.name}
            </h1>

            {/* Pot Amount Hero */}
            <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="panel-kicker text-xs font-semibold uppercase tracking-wider">
                  {payoutBreakdown.fee > 0
                    ? t.potEachRoundWithFee(formatAdashePayoutFeeLabel(payoutBreakdown.feePercent, payoutBreakdown.feeCap))
                    : t.potEachRoundZeroFee}
                </p>
                <p className="mt-1 text-[clamp(2rem,7vw,3rem)] font-extrabold leading-none tracking-[-0.045em] text-white tabular-nums">
                  ₦{potAmount.toLocaleString("en-NG")}
                </p>
                <p className="mt-2 text-xs text-[#c7e7d8] tabular-nums">
                  {t.eachPersonPays}{" "}
                  <strong className="text-white">
                    ₦{requiredAmount.toLocaleString("en-NG")}
                  </strong>{" "}
                  · {t.frequencyLabel(circle.frequency)} · {circle.member_limit} {t.peopleWord}
                  {payoutBreakdown.fee > 0 && (
                    <>
                      {" "}· {t.winnerGets}{" "}
                      <strong className="text-[#dbf5b4]">
                        ₦{payoutBreakdown.net.toLocaleString("en-NG", { maximumFractionDigits: 2 })} {t.netWord}
                      </strong>
                    </>
                  )}
                </p>
              </div>

              {my_membership?.payout_position && (
                <div className="cp-adashe-pop rounded-2xl border border-white/15 bg-white/10 px-3.5 py-2.5 text-right backdrop-blur-sm">
                  <span className="block text-[10.5px] font-semibold uppercase tracking-wider text-[#c7e7d8]">
                    {t.yourTurnLabel}
                  </span>
                  <span className="mt-0.5 block text-lg font-extrabold text-[#dbf5b4] tabular-nums">
                    {t.turnOf(my_membership.payout_position, circle.member_limit)}
                  </span>
                </div>
              )}
            </div>

            {/* Plain-English Current Round Summary + Live Shimmer Progress */}
            <div className="mt-4 rounded-2xl border border-white/15 bg-white/[0.08] px-4 py-3 text-xs text-[#dbf5b4] backdrop-blur-sm sm:text-sm">
              {isPendingApproval ? (
                <span>
                  Your join request is awaiting organizer approval. Circle member details stay private until you’re approved.
                </span>
              ) : circle.circle_status === "forming" ? (
                <span>{t.waitingToJoin(activeMembersCount, circle.member_limit, fmtShortDate(circle.start_date))}</span>
              ) : circle.circle_status === "voting_schedule" ? (
                <span>{t.allJoinedVote(circle.member_limit)}</span>
              ) : circle.circle_status === "active" && currentCycle ? (
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                  <span className="cp-adashe-live-dot mr-0.5 text-[#dbf5b4]" aria-hidden="true" />
                  <span>
                    {t.nextToCollect}{" "}
                    <strong className="text-white">
                      {currentCycle.recipient_name || "Circle Member"}
                    </strong>{" "}
                    · {t.dueLabel} <strong className="text-white">{fmtShortDate(currentCycle.due_date)}</strong> ·{" "}
                    <strong className="text-white tabular-nums">
                      {t.paidCountLabel(currentCycle.paid_count, circle.member_limit)}
                    </strong>
                  </span>
                </span>
              ) : circle.circle_status === "completed" ? (
                <span>
                  🎉 {t.completedBanner(`₦${payoutBreakdown.net.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`, circle.member_limit)}
                </span>
              ) : circle.circle_status === "paused" ? (
                <span>{t.pausedBanner}</span>
              ) : (
                <span>{t.cancelledBanner}</span>
              )}

              {heroProgressPct !== null && (
                <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                  <div
                    className={cn(
                      "h-full rounded-full bg-[#dbf5b4] transition-all duration-700 ease-out",
                      heroProgressPct > 0 && heroProgressPct < 100 && "cp-adashe-shimmer"
                    )}
                    style={{ width: `${heroProgressPct}%` }}
                  />
                </div>
              )}
            </div>

            {/* Balanced Hero Action Bar */}
            {hasHeroActions && (
              <div className="mt-5 space-y-2.5">
                {circle.circle_status === "forming" && !isPendingApproval && (
                  isCreator ? (
                    <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center lg:grid lg:grid-cols-2">
                      <AdasheFlyerStudioDialog
                        group={group}
                        circle={circle}
                        spotsFilled={activeMembersCount}
                        organizerName={user?.name || undefined}
                        triggerLabel={t.promoFlyerShort}
                        triggerVariant="secondary"
                        triggerClassName="app-panel-primary cp-tactile-press h-11 min-h-0 w-full min-w-0 justify-center gap-1.5 rounded-xl px-3 text-xs font-extrabold shadow-sm sm:w-auto sm:px-5 sm:text-sm lg:w-full lg:px-3 lg:text-xs xl:text-[13px] [&>span]:truncate"
                      />
                      <Button
                        type="button"
                        onClick={() => void handleShareInviteLink()}
                        className="app-panel-secondary cp-tactile-press h-11 min-h-0 w-full min-w-0 justify-center gap-1.5 rounded-xl px-3 text-xs font-bold sm:w-auto sm:px-5 sm:text-sm lg:w-full lg:px-3 lg:text-xs xl:text-[13px]"
                      >
                        <Share2 className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />
                        <span className="truncate">{t.shareInviteLink}</span>
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      onClick={() => void handleShareInviteLink()}
                      className="app-panel-primary cp-tactile-press h-12 w-full justify-center gap-2 rounded-2xl px-6 text-sm font-extrabold shadow-md sm:w-auto lg:w-full"
                    >
                      <Share2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{t.shareInviteLink}</span>
                    </Button>
                  )
                )}

                {circle.circle_status === "voting_schedule" && !isPendingApproval && (
                  <Button
                    type="button"
                    onClick={() => {
                      triggerHaptic("tap");
                      setActiveTab("votes");
                    }}
                    className="app-panel-primary cp-tactile-press h-12 w-full justify-center gap-2 rounded-2xl px-6 text-sm font-extrabold shadow-md sm:w-auto lg:w-full"
                  >
                    <Vote className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{t.voteOnTurnOrder}</span>
                  </Button>
                )}

                {canPayCurrentRound && currentCycle && (
                  hasPaidCurrentRound ? (
                    <div className="flex w-full items-center justify-between gap-2.5 rounded-2xl bg-[#dbf5b4] px-4 py-2.5 text-sm font-extrabold text-[#0c3027] shadow-sm sm:inline-flex sm:w-auto sm:min-w-[17rem] lg:flex lg:w-full">
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {t.youPaidRound(currentCycle.cycle_number).replace(/^✓\s*/, "")}
                        </span>
                      </span>
                      {myCurrentPayment && (
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic("tap");
                            setReceiptModal({
                              kind: "contribution",
                              title: "Adashe Round Payment",
                              amount: Number(myCurrentPayment.amount),
                              fee: 0,
                              status: "completed",
                              date: myCurrentPayment.paid_at,
                              reference: myCurrentPayment.reference_id || myCurrentPayment.transaction_id,
                              transactionId: myCurrentPayment.transaction_id,
                              groupName: group.name,
                              paymentMethod: "wallet",
                              extraRows: [
                                { label: "Circle", value: group.name },
                                {
                                  label: "Round",
                                  value: `Round ${currentCycle.cycle_number} of ${circle.member_limit}`,
                                },
                                { label: "Contribution Fee", value: "₦0.00 (Free)", highlight: true },
                                { label: "Round Payout Fee", value: payoutFeeDisplay },
                              ],
                            });
                          }}
                          className="cp-tactile-press shrink-0 rounded-lg bg-[#0c3027]/12 px-2.5 py-1.5 text-xs font-bold text-[#0c3027] transition-colors hover:bg-[#0c3027]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0c3027]"
                        >
                          {t.receiptLabel}
                        </button>
                      )}
                    </div>
                  ) : showFundWallet ? (
                    <div className="space-y-1.5">
                      <Button
                        asChild
                        className="app-panel-primary cp-tactile-press h-12 w-full justify-center gap-2 rounded-2xl px-5 text-sm font-extrabold shadow-md sm:w-auto lg:w-full"
                      >
                        <Link
                          to="/dashboard?wallet=add"
                          onClick={() => triggerHaptic("confirm")}
                        >
                          <PlusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className="truncate">
                            Fund Wallet to Pay (Need ₦{walletShortfall.toLocaleString("en-NG")} more)
                          </span>
                        </Link>
                      </Button>
                      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-[#c7e7d8] tabular-nums">
                        <span>
                          Wallet balance:{" "}
                          <strong className="text-white">
                            ₦{walletBalance.toLocaleString("en-NG")}
                          </strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Round {currentCycle.cycle_number} needs{" "}
                          <strong className="text-[#dbf5b4]">
                            ₦{requiredAmount.toLocaleString("en-NG")}
                          </strong>
                        </span>
                      </p>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      onClick={handleOpenPay}
                      className="app-panel-primary cp-tactile-press h-12 w-full justify-center gap-2 rounded-2xl px-6 text-sm font-extrabold shadow-md sm:w-auto lg:w-full"
                    >
                      <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {t.payRoundButton(
                          currentCycle.cycle_number,
                          `₦${requiredAmount.toLocaleString("en-NG")}`
                        )}
                      </span>
                    </Button>
                  )
                )}

                {showSecondaryFlyer && (
                  <div className="flex flex-wrap items-center gap-2">
                    <AdasheFlyerStudioDialog
                      group={group}
                      circle={circle}
                      spotsFilled={activeMembersCount}
                      organizerName={user?.name || undefined}
                      triggerLabel={t.promoFlyerShort}
                      triggerVariant="ghost"
                      triggerClassName="app-panel-secondary cp-tactile-press h-10 min-h-0 justify-center gap-1.5 rounded-xl px-3.5 text-xs font-bold [&>span]:truncate"
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Overlapping Sheet Body */}
        <div className="app-panel-body space-y-5">
          {/* Joyful Celebration Feedback Banner */}
          {celebration && (
            <AdasheCelebrationBanner
              celebration={celebration}
              onDismiss={() => setCelebration(null)}
              onViewReceipt={
                lastReceiptData ? () => setReceiptModal(lastReceiptData) : undefined
              }
            />
          )}

          {/* Forming Controls Card */}
          {circle.circle_status === "forming" && !isPendingApproval && (
            <AdasheFormingCard
              group={group}
              circle={circle}
              members={members}
              currentUserId={user?.id || ""}
              isCreator={isCreator}
              onRefresh={handleRefreshAll}
              onStarted={(info) => {
                triggerHaptic("celebrate");
                setCelebration({
                  id: Date.now(),
                  kind: "turns_drawn",
                  title: info.title,
                  subtitle: info.subtitle,
                  highlightBadge: info.badge,
                });
              }}
            />
          )}

          {/* Pending Approval State for Non-Active Viewer */}
          {my_membership?.status === "pending_approval" && (
            <Card className="cp-card-native border-amber-500/30 bg-amber-500/[0.06] p-5 text-center">
              <Clock className="mx-auto h-8 w-8 text-amber-600 dark:text-amber-400" />
              <h2 className="mt-2 text-base font-bold text-foreground">
                Waiting for the organizer to approve you
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                You’ll get a notification as soon as you’re approved into {group.name}.
              </p>
            </Card>
          )}

          {/* Clean 3-Tab Native Segmented Bar */}
          {!isPendingApproval && (
          <Tabs
            value={activeTab}
            onValueChange={(v) => {
              triggerHaptic("tap");
              setActiveTab(v as "turns" | "votes" | "history");
            }}
          >
            <TabsList className="app-segmented grid w-full grid-cols-3 bg-muted/60 p-1">
              <TabsTrigger value="turns" className="min-w-0 gap-1.5 px-1.5 text-xs sm:px-3 sm:text-sm">
                <Repeat className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t.tabTurns}</span>
              </TabsTrigger>
              <TabsTrigger value="votes" className="min-w-0 gap-1.5 px-1.5 text-xs sm:px-3 sm:text-sm">
                <Vote className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t.tabVotesRules}</span>
                {pendingActionableVotes > 0 && (
                  <span className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-extrabold text-primary-foreground tabular-nums">
                    {pendingActionableVotes}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="history" className="min-w-0 gap-1.5 px-1.5 text-xs sm:px-3 sm:text-sm">
                <History className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{t.tabHistory}</span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="turns" className="cp-adashe-pop mt-4">
              <AdasheTurnsTab
                groupId={group.id}
                circle={circle}
                members={members}
                cycles={cycles}
                currentCycle={currentCycle}
                currentCyclePayments={current_cycle_payments}
                myMembership={my_membership}
                currentUserId={user?.id || ""}
                onRefresh={handleRefreshAll}
                onOpenPay={handleOpenPay}
              />
            </TabsContent>

            <TabsContent value="votes" className="cp-adashe-pop mt-4">
              <AdasheGovernanceTab
                group={group}
                circle={circle}
                members={members}
                cycles={cycles}
                currentCycle={currentCycle}
                proposals={proposals}
                myMembership={my_membership}
                currentUserId={user?.id || ""}
                onRefresh={handleRefreshAll}
                onVoteRecorded={(info) => {
                  triggerHaptic("success");
                  setCelebration({
                    id: Date.now(),
                    kind: "vote_recorded",
                    title: info.title,
                    subtitle: info.subtitle,
                    highlightBadge: info.badge,
                  });
                }}
              />
            </TabsContent>

            <TabsContent value="history" className="cp-adashe-pop mt-4">
              <AdasheHistoryTab
                group={group}
                circle={circle}
                cycles={cycles}
                currentCyclePayments={current_cycle_payments}
                auditEvents={audit_events}
              />
            </TabsContent>
          </Tabs>
          )}
        </div>
      </main>

      {/* 4-Digit Transaction PIN Dialog for Round Payment */}
      <TransactionPinDialog
        open={pinDialogOpen}
        onOpenChange={(open) => {
          setPinDialogOpen(open);
          if (!open) {
            attemptIdRef.current = null;
            lockedPayCycleRef.current = null;
            setLockedPayCycle(null);
          }
        }}
        title={`Pay Round ${lockedPayCycle?.cycle_number || currentCycle?.cycle_number || 1}`}
        description={
          payoutBreakdown.fee > 0
            ? `Enter your 4-digit Transaction PIN to pay your turn for ${group.name} (₦0 contribution fee). When all ${circle.member_limit} members pay, ${lockedPayCycle?.recipient_name || currentCycle?.recipient_name || "this round’s recipient"} receives ₦${payoutBreakdown.net.toLocaleString("en-NG", { maximumFractionDigits: 2 })} net (${payoutFeeDisplay} payout fee).`
            : `Enter your 4-digit Transaction PIN to pay your turn for ${group.name}. Your payment goes straight toward ${lockedPayCycle?.recipient_name || currentCycle?.recipient_name || "this round"}’s pot (0% fee).`
        }
        amount={requiredAmount}
        confirmLabel={`Pay ₦${requiredAmount.toLocaleString("en-NG")}`}
        pending={paying}
        verifyInAction={true}
        onVerified={handlePayWithPin}
      />

      {/* Instant Payment Receipt Modal */}
      <Dialog open={Boolean(receiptModal)} onOpenChange={(open) => !open && setReceiptModal(null)}>
        <DialogContent className="max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-md overflow-y-auto rounded-3xl p-4 sm:p-5">
          <DialogTitle className="sr-only">Adashe Payment Receipt</DialogTitle>
          {receiptModal && (
            <CollectiPayReceipt
              data={receiptModal}
              showActions={true}
              onDone={() => setReceiptModal(null)}
              doneLabel="Done"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
