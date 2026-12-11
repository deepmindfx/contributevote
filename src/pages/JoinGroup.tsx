import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, Clock } from "lucide-react";
import { toast } from "sonner";
import { GroupJoinPreview } from "@/components/contribution/GroupJoinPreview";
import { PublicGroupStats } from "@/components/contribution/PublicGroupStats";
import { ShareGroupButton } from "@/components/contribution/ShareGroupButton";
import { AdasheInvitePreviewCard } from "@/components/adashe/AdasheInvitePreviewCard";
import { GroupJoinService } from "@/services/supabase/groupJoinService";
import {
  AdasheService,
  type AdasheJoinPreview,
} from "@/services/supabase/adasheService";
import { useGroupCoverState } from "@/hooks/useGroupCoverUrl";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { useSupabaseContribution } from "@/contexts/SupabaseContributionContext";
import { triggerHaptic } from "@/lib/haptics";
type Group = Awaited<ReturnType<typeof GroupJoinService.getPublicGroupInfo>>;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function JoinGroup() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, isAuthenticated, loading: authLoading, refreshCurrentUser } = useSupabaseUser();
  const { refreshContributionData } = useSupabaseContribution();
  const [loaded, setLoaded] = useState<{
    key: string;
    groupId: string;
    userId?: string;
    group: Group;
    adashePreview?: AdasheJoinPreview | null;
    failed?: boolean;
  }>();
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([id, retry, isAuthenticated, user?.id]);
  const current = loaded?.key === key ? loaded : undefined;
  const retainedAdashePreview =
    loaded?.groupId === id && loaded?.userId === user?.id && loaded?.adashePreview
      ? loaded.adashePreview
      : null;
  const group: any = current?.group;
  const adashePreview = current ? (current.adashePreview ?? null) : retainedAdashePreview;
  const { url: shareCoverUrl, loading: shareCoverLoading } = useGroupCoverState(
    group?.privacy === "public" ? group.cover_image_url : null
  );
  const [joining, setJoining] = useState(false);
  const joiningRef = useRef(false);
  const [requestSent, setRequestSent] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setRequestSent(false);
  }, [id]);

  useEffect(() => {
    if (!id || authLoading) return;
    let active = true;
    setError("");
    void (async () => {
      try {
        const publicGroup = await GroupJoinService.getPublicGroupInfo(id);
        if (!active) return;
        if (publicGroup) {
          setLoaded({ key, groupId: id, userId: user?.id, group: publicGroup, adashePreview: null });
          return;
        }
        // If not a public pool and user is signed in, check private Adashe circle preview
        if (isAuthenticated && UUID_REGEX.test(id)) {
          const preview = await AdasheService.getAdasheJoinPreview(id);
          if (!active) return;
          if (preview) {
            setLoaded({ key, groupId: id, userId: user?.id, group: null, adashePreview: preview });
            return;
          }
        }
        setLoaded({ key, groupId: id, userId: user?.id, group: null, adashePreview: null });
      } catch {
        if (active) {
          setLoaded({ key, groupId: id, userId: user?.id, group: null, adashePreview: null, failed: true });
        }
      }
    })();
    return () => { active = false; };
  }, [id, key, isAuthenticated, authLoading, user?.id]);

  const join = async () => {
    if (!group || !user || joiningRef.current || joining) return;
    joiningRef.current = true;
    setJoining(true);
    setError("");
    try {
      const result = await GroupJoinService.joinGroup(user.id, group.id);
      if (result.success) {
        await refreshContributionData(true);
        navigate(`/groups/${group.id}`, { replace: true });
      } else {
        setError(result.error || "Couldn’t join this group. Try again.");
      }
    } finally {
      joiningRef.current = false;
      setJoining(false);
    }
  };

  const requestJoinAdashe = async () => {
    if (!adashePreview || !user || joiningRef.current || joining) return;
    joiningRef.current = true;
    setJoining(true);
    setError("");
    try {
      const res = await AdasheService.requestJoinAdasheCircle(adashePreview.group_id);
      if (!res.success) {
        setError(res.error || "Couldn’t send your join request.");
        return;
      }
      if (res.status === "active") {
        await refreshContributionData(true);
        navigate(`/groups/${adashePreview.group_id}`, { replace: true });
        return;
      }
      setRequestSent(true);
      toast.success("Join request sent! The organizer will review and approve you.");
      setRetry((v) => v + 1);
    } catch (err: any) {
      setError(err?.message || "Couldn’t send your join request.");
    } finally {
      joiningRef.current = false;
      setJoining(false);
    }
  };

  // Private Adashe Circle Request-to-Join View
  if (adashePreview) {
    const hasVerifiedBvn =
      Boolean(adashePreview.user_bvn_verified) ||
      /^\d{11}$/.test(String(user?.bvn || "").trim());
    const needsBvn = isAuthenticated && !hasVerifiedBvn;
    const isAlreadyMember = adashePreview.my_status === "active" || adashePreview.is_creator;
    const isPending = requestSent || adashePreview.my_status === "pending_approval";
    const isFormingOpen =
      adashePreview.circle_status === "forming" && adashePreview.spots_remaining > 0;

    return (
      <GroupJoinPreview
        group={{
          name: adashePreview.name,
          description: adashePreview.description,
          category: adashePreview.category,
          target_amount: adashePreview.pot_amount,
          privacy: "private",
          group_type: "adashe",
          cover_image_url: adashePreview.cover_image_url,
          enable_voting_rights: true,
        }}
        loading={false}
        error=""
        inviter={adashePreview.creator_name || undefined}
        hideStandardRules={true}
        topContent={
          <AdasheInvitePreviewCard
            groupId={adashePreview.group_id}
            preview={adashePreview}
            needsBvn={needsBvn}
            onBvnVerified={async () => {
              await refreshCurrentUser();
              setRetry((v) => v + 1);
            }}
          />
        }
      >
        {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
        <div className="space-y-2.5 pt-1">
          {isAlreadyMember ? (
            <Link
              to={`/groups/${adashePreview.group_id}`}
              className="cb-btn cb-btn--primary w-full inline-flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="h-4 w-4" />
              Open Adashe Circle
            </Link>
          ) : isPending ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold text-amber-900">
                <Clock className="h-5 w-5 shrink-0 text-amber-700" />
                Request sent! Waiting for {adashePreview.creator_name || "the organizer"} to approve you.
              </div>
              <Link to={`/groups/${adashePreview.group_id}`} className="cb-btn cb-btn--secondary w-full">
                View Circle Status
              </Link>
            </div>
          ) : !isFormingOpen ? (
            <div className="rounded-2xl border bg-[#f5f7f6] p-4 text-center text-sm font-medium text-[#52606d]">
              {adashePreview.circle_status === "cancelled"
                ? "This Adashe circle has been cancelled and is no longer accepting members."
                : adashePreview.circle_status === "completed"
                  ? "This Adashe circle has already completed all its rounds."
                  : adashePreview.spots_remaining <= 0
                    ? "This Adashe circle is already full."
                    : "This Adashe circle has already started and is no longer accepting new members."}
            </div>
          ) : needsBvn ? null : (
            <button
              type="button"
              onClick={() => {
                triggerHaptic("confirm");
                void requestJoinAdashe();
              }}
              disabled={joining}
              className="cb-btn cb-btn--primary cp-tactile-press w-full disabled:opacity-50"
            >
              {joining ? "Sending Request…" : "Request to Join Circle"}
            </button>
          )}
        </div>
      </GroupJoinPreview>
    );
  }

  // Signed-out visitor hitting a private Adashe UUID link -> prompt clean Sign In
  if (!current?.failed && current && !group && !isAuthenticated && id && UUID_REGEX.test(id)) {
    return (
      <GroupJoinPreview
        group={null}
        loading={false}
        isAdasheInvite={true}
        error="This may be a private Adashe savings circle. Sign in to view the circle details and request to join."
        fallbackAction={
          <Link
            to={`/auth?redirect=${encodeURIComponent(location.pathname + location.search)}`}
            className="cb-btn cb-btn--primary w-full"
          >
            Sign in to View Circle
          </Link>
        }
      />
    );
  }

  const accountNumber = [group?.account_number, group?.account_details?.accountNumber, group?.account_details?.account_number]
    .find((value): value is string => typeof value === "string" && /^\d{10}$/.test(value));
  const bankName =
    group?.bank_name ||
    group?.account_details?.bank_name ||
    group?.account_details?.bankName;
  const accountName =
    group?.account_name ||
    group?.account_details?.accountName ||
    group?.account_details?.account_name ||
    group?.name;

  const shareControl = group ? (
    <ShareGroupButton
      groupId={group.id}
      shareSlug={group.share_slug}
      groupName={group.name}
      groupDescription={group.description || ""}
      category={group.category}
      targetAmount={Number(group.target_amount || 0)}
      currentAmount={Number(group.current_amount || 0)}
      coverUrl={shareCoverUrl}
      coverLoading={shareCoverLoading}
      accountNumber={accountNumber}
      bankName={bankName}
      accountName={accountName}
      triggerClassName="h-9 border-[#dce6e1] bg-white px-3.5 text-xs font-bold text-[#0f1729] shadow-sm hover:bg-[#edf3f0]"
      triggerLabel="Share group"
    />
  ) : null;

  const publicStatsBlock = group ? (
    <PublicGroupStats
      groupId={group.id}
      groupName={group.name}
      currentAmount={Number(group.current_amount || 0)}
      targetAmount={Number(group.target_amount || 0)}
      frequency={group.frequency}
      enableVotingRights={group.enable_voting_rights}
      votingThreshold={group.voting_threshold}
      accountNumber={accountNumber}
      bankName={bankName}
      accountName={accountName}
    />
  ) : null;

  return (
    <GroupJoinPreview
      group={group}
      loading={!current && Boolean(id)}
      headerAction={shareControl}
      topContent={publicStatsBlock}
      error={current?.failed ? "We couldn’t load this group. Try again." : "This group is unavailable for public joining."}
      onRetry={current?.failed ? () => setRetry((value) => value + 1) : undefined}
    >
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
      <div className="space-y-2.5 pt-1">
        {authLoading ? (
          <button
            type="button"
            disabled
            className="cb-btn cb-btn--primary w-full opacity-60"
          >
            Checking account…
          </button>
        ) : isAuthenticated ? (
          <button
            type="button"
            onClick={join}
            disabled={joining}
            className="cb-btn cb-btn--primary w-full disabled:opacity-50"
          >
            {joining ? "Joining…" : "Join Public Pool"}
          </button>
        ) : (
          <Link
            to={`/auth?redirect=${encodeURIComponent(location.pathname + location.search)}`}
            className="cb-btn cb-btn--primary w-full"
          >
            Sign in to Join Pool
          </Link>
        )}
      </div>
    </GroupJoinPreview>
  );
}
