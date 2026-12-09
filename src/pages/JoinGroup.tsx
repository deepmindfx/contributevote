import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { GroupJoinPreview } from "@/components/contribution/GroupJoinPreview";
import { PublicGroupStats } from "@/components/contribution/PublicGroupStats";
import { ShareGroupButton } from "@/components/contribution/ShareGroupButton";
import { GroupJoinService } from "@/services/supabase/groupJoinService";
import { useGroupCoverState } from "@/hooks/useGroupCoverUrl";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { useSupabaseContribution } from "@/contexts/SupabaseContributionContext";
type Group = Awaited<ReturnType<typeof GroupJoinService.getPublicGroupInfo>>;

export default function JoinGroup() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, isAuthenticated, loading: authLoading } = useSupabaseUser();
  const { refreshContributionData } = useSupabaseContribution();
  const [loaded, setLoaded] = useState<{ key: string; group: Group; failed?: boolean }>();
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([id, retry]);
  const current = loaded?.key === key ? loaded : undefined;
  const group: any = current?.group;
  const { url: shareCoverUrl, loading: shareCoverLoading } = useGroupCoverState(
    group?.privacy === "public" ? group.cover_image_url : null
  );
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!id) return;
    let active = true;
    setError("");
    void GroupJoinService.getPublicGroupInfo(id).then(
      (group) => { if (active) setLoaded({ key, group }); },
      () => { if (active) setLoaded({ key, group: null, failed: true }); },
    );
    return () => { active = false; };
  }, [id, key]);

  const join = async () => {
    if (!group || !user || joining) return;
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
      setJoining(false);
    }
  };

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
