import { GroupCoverImage } from "@/components/contribution/GroupCover";
import { useState, useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import Header from "@/components/layout/Header";
import BrandLoader from "@/components/ui/BrandLoader";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Users,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Plus,
  Compass,
  SlidersHorizontal,
  Globe,
  Lock,
  Repeat,
} from "lucide-react";
import { useSupabaseContribution } from "@/contexts/SupabaseContributionContext";
import { AdasheService, formatAdasheFrequency } from "@/services/supabase/adasheService";
import { format, isValid, parseISO } from "date-fns";
import {
  CATEGORIES,
  getCategoryLabel,
} from "@/services/supabase/groupEnhancementService";
import CategoryIcon from "@/components/ui/CategoryIcon";
import {
  SpotlightBadge,
  VerifiedCrowdfunderBadge,
} from "@/components/contribution/VerifiedCrowdfunderBadge";
import { triggerHaptic } from "@/lib/haptics";
import { cn } from "@/lib/utils";

const ITEMS_PER_PAGE = 9;
type GroupTypeFilter = "all" | "adashe" | "standard";

function parseTypeParam(raw: string | null): GroupTypeFilter {
  if (raw === "adashe" || raw === "standard") return raw;
  return "all";
}

const AllGroups = () => {
  const { contributions, loading: isLoading } = useSupabaseContribution();
  const [searchParams, setSearchParams] = useSearchParams();
  const typeParam = parseTypeParam(searchParams.get("type"));
  const [sortBy, setSortBy] = useState<"date" | "category" | "progress">("date");
  const [showArchived, setShowArchived] = useState(false);
  const [filterCategory, setFilterCategory] = useState<string>("all");
  const [filterType, setFilterType] = useState<GroupTypeFilter>(typeParam);
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    setFilterType(typeParam);
    if (typeParam === "adashe") {
      setFilterCategory("all");
    }
  }, [typeParam]);

  const selectFilterType = (next: GroupTypeFilter, withHaptic = false) => {
    if (withHaptic) triggerHaptic("tap");
    setFilterType(next);
    if (next === "adashe") {
      setFilterCategory("all");
    }
    setSearchParams(
      (prev) => {
        const updated = new URLSearchParams(prev);
        if (next === "all") updated.delete("type");
        else updated.set("type", next);
        return updated;
      },
      { replace: true }
    );
  };

  const typeCounts = useMemo(() => {
    const visible = contributions.filter((g) => showArchived || !g.archived);
    let adashe = 0;
    let standard = 0;
    for (const g of visible) {
      if ((g as { group_type?: string }).group_type === "adashe") adashe++;
      else standard++;
    }
    return { all: visible.length, adashe, standard };
  }, [contributions, showArchived]);

  const adasheIds = useMemo(
    () => contributions.filter((g) => (g as any).group_type === "adashe").map((g) => g.id),
    [contributions]
  );
  const { data: adasheMap = {} } = useQuery({
    queryKey: ["adashe-circles-summary", adasheIds],
    queryFn: () => AdasheService.getAdasheCirclesSummary(adasheIds),
    enabled: adasheIds.length > 0,
    staleTime: 20_000,
  });

  const sortedContributions = useMemo(() => {
    const groups = contributions.filter((group) => {
      const isAdashe = (group as any).group_type === "adashe";
      const matchesType =
        filterType === "all" ||
        (filterType === "adashe" && isAdashe) ||
        (filterType === "standard" && !isAdashe);
      return (
        matchesType &&
        (showArchived || !group.archived) &&
        (filterCategory === "all" || group.category === filterCategory)
      );
    });
    if (sortBy === "progress") return groups.sort((a, b) => Number(b.current_amount || 0) - Number(a.current_amount || 0));
    if (sortBy === "category") return groups.sort((a, b) => (a.category || "").localeCompare(b.category || ""));
    return groups;
  }, [sortBy, showArchived, filterCategory, filterType, contributions]);

  useEffect(() => {
    setCurrentPage(1);
  }, [sortBy, showArchived, filterCategory, filterType]);

  // Portfolio metrics across active groups
  const portfolioStats = useMemo(() => {
    const activeList = sortedContributions.filter((g) => !g.archived);
    const totalPooled = activeList.reduce((sum, g) => sum + Number(g.current_amount || 0), 0);
    const totalTarget = activeList.reduce((sum, g) => sum + Number(g.target_amount || 0), 0);
    const adasheCombinedPot = activeList.reduce((sum, g) => {
      const circle = adasheMap[g.id];
      const pot = circle
        ? Number(circle.contribution_amount) * circle.member_limit
        : Number(g.target_amount || 0);
      return sum + (Number.isFinite(pot) ? pot : 0);
    }, 0);
    const overallProgress =
      totalTarget > 0 ? Math.min(100, Math.round((totalPooled / totalTarget) * 100)) : 0;

    return {
      count: activeList.length,
      totalPooled,
      totalTarget,
      adasheCombinedPot,
      overallProgress,
    };
  }, [sortedContributions, adasheMap]);

  const totalPages = Math.ceil(sortedContributions.length / ITEMS_PER_PAGE);
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const endIndex = startIndex + ITEMS_PER_PAGE;
  const currentGroups = sortedContributions.slice(startIndex, endIndex);

  const goToPage = (page: number) => {
    setCurrentPage(page);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const safeFormatDate = (dateString?: string) => {
    if (!dateString) return "Flexible";
    try {
      let date = parseISO(dateString);
      if (!isValid(date)) date = new Date(dateString);
      if (!isValid(date)) return "Flexible";
      return format(date, "MMM d, yyyy");
    } catch {
      return "Flexible";
    }
  };

  return (
    <div className="min-h-screen">
      <Header mobilePanel />

      <main className="app-page app-panel-page desktop-panel-wide max-w-5xl">
        <section className="app-panel-hero" aria-labelledby="my-groups-heading">
          <div className="flex flex-wrap items-start justify-between gap-3 sm:items-center sm:gap-4">
            <h1 id="my-groups-heading" className="app-page-title">My groups</h1>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <Button
                asChild
                className="app-panel-primary h-11 flex-1 rounded-xl px-3.5 font-semibold shadow-sm sm:flex-none sm:px-4"
              >
                <Link to="/create-group?type=adashe">
                  <Repeat size={17} aria-hidden="true" />
                  Start Adashe
                </Link>
              </Button>
              <Button
                asChild
                variant="ghost"
                className="h-11 flex-1 rounded-xl bg-white px-3.5 font-semibold text-[#0b392c] shadow-sm hover:bg-[#effaf3] hover:text-[#0b392c] active:bg-[#e2f5e9] sm:flex-none sm:px-4"
              >
                <Link to="/create-group">
                  <Plus size={17} aria-hidden="true" />
                  New group
                </Link>
              </Button>
              <Button
                asChild
                variant="ghost"
                className="app-panel-secondary h-11 w-full rounded-xl px-3.5 font-semibold sm:w-auto sm:px-4"
              >
                <Link to="/discover">
                  <Compass size={17} aria-hidden="true" />
                  Discover
                </Link>
              </Button>
            </div>
          </div>
          {!isLoading && portfolioStats.count > 0 && (
            filterType === "adashe" ? (
              <div className="mt-5">
                <p className="panel-kicker text-sm font-medium">
                  {portfolioStats.count} active Adashe {portfolioStats.count === 1 ? "circle" : "circles"}
                </p>
                <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="text-[clamp(1.9rem,6vw,2.8rem)] font-semibold leading-tight tracking-[-.055em] tabular-nums break-words">
                    ₦{portfolioStats.adasheCombinedPot.toLocaleString("en-NG")}
                  </p>
                  <p className="panel-kicker text-sm">combined pot per round</p>
                </div>
              </div>
            ) : (
              <div className="mt-5">
                <p className="panel-kicker text-sm font-medium">Raised across {portfolioStats.count} listed {portfolioStats.count === 1 ? "group" : "groups"}</p>
                <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="text-[clamp(1.9rem,6vw,2.8rem)] font-semibold leading-tight tracking-[-.055em] tabular-nums break-words">
                    ₦{portfolioStats.totalPooled.toLocaleString()}
                  </p>
                  <p className="panel-kicker text-sm tabular-nums">of ₦{portfolioStats.totalTarget.toLocaleString()} combined goal</p>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-label="Combined funding progress" aria-valuenow={portfolioStats.overallProgress}>
                  <div className="h-full rounded-full bg-[#dcf6b8]" style={{ width: portfolioStats.overallProgress + "%" }} />
                </div>
              </div>
            )
          )}
        </section>

        <div className="app-panel-body space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="app-section-title">Your groups</h2>
              {(filterCategory !== "all" || filterType !== "all") && (
                <p className="text-sm text-muted-foreground">
                  {[
                    filterType === "adashe" ? "Adashe Circles" : filterType === "standard" ? "Standard Pools" : null,
                    filterCategory !== "all" ? getCategoryLabel(filterCategory) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
            </div>
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="outline" className="gap-2">
                  <SlidersHorizontal size={16} aria-hidden="true" /> Filters
                  {(filterCategory !== "all" || filterType !== "all" || sortBy !== "date" || showArchived) && (
                    <span className="h-2 w-2 rounded-full bg-primary" aria-label="Filters applied" />
                  )}
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Sort and filter groups</DialogTitle>
                  <DialogDescription className="sr-only">Choose which groups to show and how to order them.</DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label htmlFor="group-type-filter" className="text-sm font-medium">Type</label>
                    <Select value={filterType} onValueChange={(v) => selectFilterType(v as GroupTypeFilter)}>
                      <SelectTrigger id="group-type-filter"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All groups</SelectItem>
                        <SelectItem value="standard">Shared Goal Pools</SelectItem>
                        <SelectItem value="adashe">Adashe Circles (Ajo / Esusu)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="group-category-filter" className="text-sm font-medium">Category</label>
                    <Select value={filterCategory} onValueChange={setFilterCategory}>
                      <SelectTrigger id="group-category-filter"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All categories</SelectItem>
                        {CATEGORIES.map((category) => (
                          <SelectItem key={category.value} value={category.value}>
                            <span className="inline-flex items-center gap-2">
                              <CategoryIcon category={category.value} size={14} className="text-primary" />
                              {category.label}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="group-sort-order" className="text-sm font-medium">Sort by</label>
                    <Select value={sortBy} onValueChange={(value) => setSortBy(value as typeof sortBy)}>
                      <SelectTrigger id="group-sort-order"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="date">Newest first</SelectItem>
                        <SelectItem value="progress">Most funded</SelectItem>
                        <SelectItem value="category">By category</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3 text-sm font-medium">
                    <Checkbox checked={showArchived} onCheckedChange={(value) => setShowArchived(value === true)} />
                    Include archived groups
                  </label>
                </div>
                <DialogClose asChild><Button className="w-full">Show groups</Button></DialogClose>
              </DialogContent>
            </Dialog>
          </div>

          {/* 1-Tap Group Type Segmented Filter Bar */}
          <div
            className="grid grid-cols-3 gap-1 rounded-2xl border bg-muted/45 p-1"
            role="tablist"
            aria-label="Filter groups by type"
          >
            {(
              [
                { value: "all" as const, label: "All", count: typeCounts.all },
                { value: "adashe" as const, label: "Adashe", count: typeCounts.adashe },
                { value: "standard" as const, label: "Goal Pools", count: typeCounts.standard },
              ] as const
            ).map((tab) => {
              const active = filterType === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => selectFilterType(tab.value, true)}
                  className={cn(
                    "cp-tactile-press inline-flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition-all sm:text-sm",
                    active
                      ? "bg-card text-primary shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {tab.value === "adashe" && <Repeat className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                  <span className="truncate">{tab.label}</span>
                  {!isLoading && (
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                        active
                          ? "bg-primary/12 text-primary"
                          : "bg-muted text-muted-foreground"
                      )}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

        {/* Content */}
        {isLoading ? (
          <BrandLoader variant="page" message="Loading your groups…" />
        ) : sortedContributions.length === 0 ? (
          <Card className="rounded-[1.5rem] p-6 text-center shadow-sm sm:p-10">
            <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-accent text-primary">
              {filterType === "adashe" ? <Repeat className="h-7 w-7" /> : <Users className="h-7 w-7" />}
            </div>
            <h3 className="text-lg font-bold tracking-tight">
              {filterType === "adashe" && filterCategory === "all"
                ? "No Adashe circles yet"
                : filterCategory === "all"
                  ? "No groups to show"
                  : "No groups in this category"}
            </h3>
            <p className="mx-auto mt-1.5 max-w-sm text-sm text-muted-foreground">
              {showArchived
                ? "Archived groups are included in this view."
                : "Start a rotating Adashe circle, create a shared savings pool, or explore open community groups."}
            </p>
            {!showArchived && (
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                <Button asChild className="h-11 w-full rounded-xl font-semibold sm:w-auto">
                  <Link to="/create-group?type=adashe">
                    <Repeat className="h-4 w-4" aria-hidden="true" />
                    Start Adashe
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  className="h-11 w-full rounded-xl border-primary/30 font-semibold text-primary hover:bg-primary/5 hover:text-primary sm:w-auto"
                >
                  <Link to="/create-group">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    New group
                  </Link>
                </Button>
                <Button asChild variant="outline" className="h-11 w-full rounded-xl font-semibold sm:w-auto">
                  <Link to="/discover">Explore public groups</Link>
                </Button>
              </div>
            )}
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {currentGroups.map((contribution) => {
                const isAdashe = (contribution as any).group_type === "adashe";
                const adasheCircle = isAdashe ? adasheMap[contribution.id] : undefined;
                const currentAmount = Number(contribution.current_amount || 0);
                const targetAmount = Number(contribution.target_amount || 0);
                const memberCount = Array.isArray(contribution.contributors)
                  ? contribution.contributors.length
                  : 0;
                const progressPercentage = isAdashe && adasheCircle
                  ? adasheCircle.circle_status === "forming"
                    ? Math.min(100, Math.round((memberCount / Math.max(1, adasheCircle.member_limit)) * 100))
                    : adasheCircle.circle_status === "completed"
                      ? 100
                      : Math.min(100, Math.round((adasheCircle.current_cycle_number / Math.max(1, adasheCircle.member_limit)) * 100))
                  : targetAmount > 0
                    ? Math.min(100, Math.round((currentAmount / targetAmount) * 100))
                    : 0;
                const isPublic = !isAdashe && contribution.privacy === "public";
                const adashePot = adasheCircle
                  ? Number(adasheCircle.contribution_amount) * adasheCircle.member_limit
                  : targetAmount;
                const adasheStatusLabel = adasheCircle
                  ? adasheCircle.circle_status === "forming"
                    ? `Forming · ${memberCount}/${adasheCircle.member_limit}`
                    : adasheCircle.circle_status === "voting_schedule"
                      ? "Vote on Order"
                      : adasheCircle.circle_status === "completed"
                        ? "Completed"
                        : adasheCircle.circle_status === "paused"
                          ? "Paused"
                          : adasheCircle.circle_status === "cancelled"
                            ? "Cancelled"
                            : `Round ${Math.max(1, adasheCircle.current_cycle_number)}/${adasheCircle.member_limit}`
                  : "Adashe";

                return (
                  <Link
                    key={contribution.id}
                    to={`/groups/${contribution.id}`}
                    className="group block rounded-[1.35rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Card className="flex h-full flex-col justify-between overflow-hidden rounded-[1.35rem] border bg-card shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md">
                      <div>
                        {contribution.cover_image_url && (
                          <div className="relative aspect-[16/9] w-full overflow-hidden bg-muted">
                            <GroupCoverImage
                              reference={contribution.cover_image_url}
                              alt={contribution.name || "Group cover"}
                              loading="lazy"
                              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent" />
                          </div>
                        )}
                        <div className="p-5 pb-0">
                        {/* Card Top Strip */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span
                              className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-accent text-primary"
                              aria-hidden="true"
                            >
                              {isAdashe ? (
                                <Repeat className="h-5 w-5" />
                              ) : (
                                <CategoryIcon category={contribution.category} size={20} />
                              )}
                            </span>
                            <div className="min-w-0">
                              <span className="inline-block text-[11px] font-semibold uppercase tracking-wide text-primary">
                                {isAdashe ? "ADASHE CIRCLE" : getCategoryLabel(contribution.category)}
                              </span>
                              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                                {isPublic ? (
                                  <Globe className="h-3 w-3" />
                                ) : (
                                  <Lock className="h-3 w-3" />
                                )}
                                <span className="capitalize">
                                  {isAdashe
                                    ? formatAdasheFrequency(adasheCircle?.frequency || contribution.frequency)
                                    : contribution.frequency || "Flexible"}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {isAdashe && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                <Repeat className="h-3 w-3" />
                                Adashe
                              </span>
                            )}
                            {contribution.archived && (
                              <Badge variant="secondary" className="text-[10px]">
                                Archived
                              </Badge>
                            )}
                            <span className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground transition-all group-hover:translate-x-0.5 group-hover:bg-accent group-hover:text-primary">
                              <ChevronRight className="h-4 w-4" />
                            </span>
                          </div>
                        </div>

                        {/* Title & Description */}
                        {(contribution.is_verified || contribution.is_pinned || contribution.spotlight_label) && (
                          <div className="mt-3 flex flex-wrap items-center gap-1.5">
                            {(contribution.is_pinned || contribution.spotlight_label) && (
                              <SpotlightBadge
                                label={contribution.spotlight_label}
                                isPinned={Boolean(contribution.is_pinned)}
                              />
                            )}
                            {contribution.is_verified && <VerifiedCrowdfunderBadge />}
                          </div>
                        )}
                        <h3 className="mt-3 line-clamp-1 text-base font-bold tracking-tight text-foreground group-hover:text-primary transition-colors">
                          {contribution.name || "Unnamed Group"}
                        </h3>
                        {contribution.description && (
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                            {contribution.description}
                          </p>
                        )}
                        </div>
                      </div>

                      {/* Financial Progress & Meta */}
                      <div className="mt-5 space-y-3 p-5 pt-0">
                        <div>
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-xl font-extrabold tracking-[-0.035em] text-foreground tabular-nums">
                              ₦{(isAdashe ? adashePot : currentAmount).toLocaleString()}
                            </span>
                            <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-bold text-accent-foreground tabular-nums">
                              {isAdashe ? adasheStatusLabel : `${progressPercentage}%`}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                            {isAdashe
                              ? `Pot per round · ₦${Number(
                                  adasheCircle?.contribution_amount || contribution.contribution_amount || 0
                                ).toLocaleString()} each`
                              : `of ₦${targetAmount.toLocaleString()} goal`}
                          </p>
                          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-primary transition-all duration-300"
                              style={{ width: `${progressPercentage}%` }}
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <Users className="h-3.5 w-3.5" />
                            {isAdashe && adasheCircle
                              ? `${memberCount} / ${adasheCircle.member_limit} members`
                              : `${memberCount} ${memberCount === 1 ? "member" : "members"}`}
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="h-3.5 w-3.5" />
                            {safeFormatDate(contribution.end_date || contribution.start_date || contribution.created_at)}
                          </span>
                        </div>
                      </div>
                    </Card>
                  </Link>
                );
              })}
            </div>

            {totalPages > 1 && (
              <div className="flex flex-col items-center justify-between gap-4 pt-4 sm:flex-row">
                <p className="text-xs font-medium text-muted-foreground">
                  Showing {startIndex + 1}–{Math.min(endIndex, sortedContributions.length)} of{" "}
                  {sortedContributions.length} groups
                </p>

                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => goToPage(currentPage - 1)}
                    disabled={currentPage === 1}
                    className="h-9 rounded-xl"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Prev
                  </Button>

                  <div className="flex gap-1">
                    {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => {
                      const showPage =
                        page === 1 ||
                        page === totalPages ||
                        (page >= currentPage - 1 && page <= currentPage + 1);

                      const showEllipsis =
                        (page === currentPage - 2 && currentPage > 3) ||
                        (page === currentPage + 2 && currentPage < totalPages - 2);

                      if (showEllipsis) {
                        return (
                          <span key={page} className="px-1.5 py-1 text-xs text-muted-foreground">
                            …
                          </span>
                        );
                      }

                      if (!showPage) return null;

                      return (
                        <Button
                          key={page}
                          variant={currentPage === page ? "default" : "outline"}
                          size="sm"
                          onClick={() => goToPage(page)}
                          className="h-9 w-9 rounded-xl p-0"
                        >
                          {page}
                        </Button>
                      );
                    })}
                  </div>

                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => goToPage(currentPage + 1)}
                    disabled={currentPage === totalPages}
                    className="h-9 rounded-xl"
                  >
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
        </div>
      </main>
    </div>
  );
};

export default AllGroups;
