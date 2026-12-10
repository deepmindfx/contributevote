import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Plus, Repeat, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useSupabaseContribution } from "@/contexts/SupabaseContributionContext";
import CategoryIcon from "@/components/ui/CategoryIcon";
import { GroupCoverImage } from "@/components/contribution/GroupCover";
import { AdasheService } from "@/services/supabase/adasheService";

const naira = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 2 });

export default function GroupsList() {
  const { contributions, loading } = useSupabaseContribution();
  const groups = contributions.filter((group) => !group.archived).slice(0, 3);
  const adasheIds = groups
    .filter((g) => (g as any).group_type === "adashe")
    .map((g) => g.id);
  const { data: adasheMap = {} } = useQuery({
    queryKey: ["adashe-circles-summary", adasheIds],
    queryFn: () => AdasheService.getAdasheCirclesSummary(adasheIds),
    enabled: adasheIds.length > 0,
    staleTime: 20_000,
  });

  return (
    <>
      <div className="mb-3 flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h2 id="groups-heading" className="app-section-title">My groups</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            asChild
            size="sm"
            variant="outline"
            className="h-9 gap-1.5 rounded-xl border-primary/25 bg-primary/[0.06] px-3 text-xs font-semibold text-primary hover:bg-primary/15 hover:text-primary"
          >
            <Link to="/create-group?type=adashe">
              <Repeat size={14} aria-hidden="true" />
              Start Adashe
            </Link>
          </Button>
          <Button asChild size="sm" variant="ghost" className="h-9 gap-1 rounded-xl px-2.5 text-primary">
            <Link to="/all-groups">View all <ChevronRight size={15} aria-hidden="true" /></Link>
          </Button>
        </div>
      </div>
      <Card className="overflow-hidden rounded-[1.35rem]">
        {loading ? (
          <div className="space-y-4 p-5" role="status" aria-label="Loading groups">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-2 w-full" />
          </div>
        ) : groups.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-5 py-9 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-accent text-primary">
              <Users size={21} aria-hidden="true" />
            </span>
            <h3 className="font-semibold">No groups yet</h3>
            <p className="max-w-64 text-sm text-muted-foreground">Start a rotating Adashe circle or a shared savings pool together.</p>
            <div className="mt-1 flex w-full flex-wrap items-center justify-center gap-2 sm:w-auto">
              <Button asChild className="h-10 rounded-xl font-semibold">
                <Link to="/create-group?type=adashe">
                  <Repeat size={15} aria-hidden="true" />
                  Start Adashe
                </Link>
              </Button>
              <Button asChild variant="outline" className="h-10 rounded-xl font-semibold">
                <Link to="/create-group">
                  <Plus size={15} aria-hidden="true" />
                  Create a group
                </Link>
              </Button>
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {groups.map((group) => {
              const isAdashe = (group as any).group_type === "adashe";
              const adasheCircle = isAdashe ? adasheMap[group.id] : undefined;
              const raised = group.current_amount ?? 0;
              const target = group.target_amount ?? 0;
              const members = group.contributors?.length ?? 0;
              const progress = isAdashe && adasheCircle
                ? adasheCircle.circle_status === "forming"
                  ? Math.min(100, Math.round((members / Math.max(1, adasheCircle.member_limit)) * 100))
                  : adasheCircle.circle_status === "voting_schedule"
                    ? 100
                    : adasheCircle.circle_status === "completed"
                      ? 100
                      : adasheCircle.circle_status === "cancelled"
                        ? 0
                        : Math.min(100, Math.round((adasheCircle.current_cycle_number / Math.max(1, adasheCircle.member_limit)) * 100))
                : target > 0
                  ? Math.min(100, Math.max(0, Math.round((raised / target) * 100)))
                  : 0;
              const adasheSubtitle = adasheCircle
                ? adasheCircle.circle_status === "forming"
                  ? `Forming · ${members} of ${adasheCircle.member_limit} joined`
                  : adasheCircle.circle_status === "voting_schedule"
                    ? `Voting on turn order · ${adasheCircle.member_limit} members`
                    : adasheCircle.circle_status === "paused"
                      ? `Paused · Round ${Math.max(1, adasheCircle.current_cycle_number)} of ${adasheCircle.member_limit}`
                      : adasheCircle.circle_status === "completed"
                        ? `Completed · ${adasheCircle.member_limit} rounds`
                        : adasheCircle.circle_status === "cancelled"
                          ? `Cancelled · ${adasheCircle.member_limit} members`
                          : `Round ${Math.max(1, adasheCircle.current_cycle_number)} of ${adasheCircle.member_limit} · ${adasheCircle.member_limit} members`
                : `${members} ${members === 1 ? "member" : "members"}`;

              return (
                <li key={group.id}>
                  <Link to={`/groups/${group.id}`} className="block p-4 transition-colors hover:bg-muted/45 focus-visible:bg-muted focus-visible:outline-none sm:px-5">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="relative grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-accent text-primary" aria-hidden="true">
                        <CategoryIcon category={group.category} size={19} />
                        {group.cover_image_url && (
                          <GroupCoverImage reference={group.cover_image_url} alt="" loading="lazy" className="absolute inset-0 size-full object-cover"
                            onError={(event) => { event.currentTarget.hidden = true; }} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h3 className="truncate text-sm font-semibold">{group.name}</h3>
                          {isAdashe && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                              <Repeat className="h-2.5 w-2.5" />
                              Adashe
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {isAdashe ? adasheSubtitle : `${members} ${members === 1 ? "member" : "members"}`}
                        </p>
                      </div>
                      <ChevronRight size={18} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                    </div>
                    <Progress className="mb-2 mt-4 h-1.5" value={progress} aria-label={`${group.name} progress`} />
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm tabular-nums">
                      {isAdashe ? (
                        <>
                          <span className="font-semibold">
                            ₦{naira.format(adasheCircle ? Number(adasheCircle.contribution_amount) * adasheCircle.member_limit : target)}{" "}
                            <span className="font-normal text-muted-foreground">pot / round</span>
                          </span>
                          <span className="text-xs font-medium text-primary">
                            ₦{naira.format(Number(group.contribution_amount || adasheCircle?.contribution_amount || 0))} / person
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="font-semibold">₦{naira.format(raised)} <span className="font-normal text-muted-foreground">of ₦{naira.format(target)}</span></span>
                          <span className="text-xs font-medium text-primary">{progress}% funded</span>
                        </>
                      )}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
