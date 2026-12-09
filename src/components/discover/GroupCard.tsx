import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowUpRight, BadgeCheck, Calendar, CheckCircle2, ShieldCheck, Users } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import CategoryIcon from "@/components/ui/CategoryIcon";
import {
  SpotlightBadge,
  VerifiedCrowdfunderBadge,
} from "@/components/contribution/VerifiedCrowdfunderBadge";
import { getCategoryLabel } from "@/services/supabase/groupEnhancementService";
import { supabase } from "@/integrations/supabase/client";
import { GroupJoinService } from "@/services/supabase/groupJoinService";
import { cn } from "@/lib/utils";
import { useGroupCoverUrl } from "@/hooks/useGroupCoverUrl";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";

interface GroupCardProps {
  group: any;
  lightSurface?: boolean;
}

export default function GroupCard({ group, lightSurface = false }: GroupCardProps) {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useSupabaseUser();
  const [isMember, setIsMember] = useState(false);
  const [loading, setLoading] = useState(true);

  const currentAmount = Number(group.current_amount || 0);
  const targetAmount = Number(group.target_amount || 0);
  const progress =
    targetAmount > 0 ? Math.min(100, Math.max(0, (currentAmount / targetAmount) * 100)) : 0;

  const hasContributorCount = Array.isArray(group.contributors);
  const contributorCount = hasContributorCount
    ? group.contributors[0]?.count ?? group.contributors.length
    : 0;
  const isFunded = progress >= 100;
  const isVerified = Boolean(group.is_verified);
  const isPinned = Boolean(group.is_pinned);
  const spotlightLabel = group.spotlight_label as string | null | undefined;
  const hasSpotlight = isPinned || Boolean(spotlightLabel);
  const coverImageUrl = useGroupCoverUrl(group.cover_image_url);
  const creatorName = String(group.creator?.name || "Community organizer").trim();
  const creatorAvatar =
    typeof group.creator?.avatar === "string" && group.creator.avatar.trim()
      ? group.creator.avatar.trim()
      : null;
  const creatorVerified = Boolean(group.creator?.is_verified_organizer);
  const creatorInitials =
    creatorName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || "")
      .join("") || "CO";

  useEffect(() => {
    if (authLoading) return;
    if (!user?.id) {
      setIsMember(false);
      setLoading(false);
      return;
    }
    if (group.creator_id === user.id) {
      setIsMember(true);
      setLoading(false);
      return;
    }
    let active = true;
    setIsMember(false);
    setLoading(true);
    const checkMembership = async () => {
      try {
        const { data } = await supabase
          .from("contributors")
          .select("id")
          .eq("group_id", group.id)
          .eq("user_id", user.id)
          .maybeSingle();
        if (active) setIsMember(!!data);
      } catch {
        if (active) setIsMember(false);
      } finally {
        if (active) setLoading(false);
      }
    };
    void checkMembership();
    return () => {
      active = false;
    };
  }, [authLoading, user?.id, group.id, group.creator_id]);

  const handlePrimaryAction = () => {
    navigate(
      !loading && isMember
        ? `/groups/${group.id}`
        : GroupJoinService.getJoinPath(group.id, group.share_slug)
    );
  };

  if (lightSurface) {
    return (
      <article
        onClick={handlePrimaryAction}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handlePrimaryAction();
          }
        }}
        className={cn(
          "cb-group-bento group flex h-full min-w-0 cursor-pointer flex-col justify-between overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#075847]",
          hasSpotlight && "cb-group-bento--spotlight",
          !hasSpotlight && isVerified && "cb-group-bento--verified"
        )}
      >
        <div>
          {coverImageUrl ? (
            <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#e8efec]">
              <img
                src={coverImageUrl}
                alt={group.name}
                loading="lazy"
                onError={(e) => {
                  e.currentTarget.hidden = true;
                }}
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-black/15" />
              {(hasSpotlight || isVerified) && (
                <div className="absolute left-3.5 top-3.5 flex flex-wrap items-center gap-1.5">
                  {hasSpotlight && <SpotlightBadge label={spotlightLabel} isPinned={isPinned} onDark />}
                  {isVerified && <VerifiedCrowdfunderBadge onDark />}
                </div>
              )}
              <div className="absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/92 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-wider text-[#0f1729] backdrop-blur-sm">
                  <CategoryIcon category={group.category} size={12} className="text-[#059669]" />
                  {getCategoryLabel(group.category)}
                </span>
                {isFunded ? (
                  <span className="rounded-full bg-[#dcf7a7] px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#07261c]">
                    Funded
                  </span>
                ) : group.enable_voting_rights !== false ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                    <ShieldCheck className="h-3 w-3 text-[#dcf7a7]" />
                    Vote-gated
                  </span>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="p-6 pb-0">
              {(hasSpotlight || isVerified) && (
                <div className="mb-3.5 flex flex-wrap items-center gap-1.5">
                  {hasSpotlight && <SpotlightBadge label={spotlightLabel} isPinned={isPinned} />}
                  {isVerified && <VerifiedCrowdfunderBadge />}
                </div>
              )}

              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[#e4f5ec] text-[#06694d]">
                    <CategoryIcon category={group.category} size={20} />
                  </span>
                  <div className="min-w-0">
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-[#059669]">
                      {getCategoryLabel(group.category)}
                    </span>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <Avatar className="h-5 w-5 border border-[#d7e5de]">
                        {creatorAvatar && <AvatarImage src={creatorAvatar} alt={creatorName} className="object-cover" />}
                        <AvatarFallback className="bg-[#e4f5ec] text-[9px] font-bold text-[#06694d]">
                          {creatorInitials}
                        </AvatarFallback>
                      </Avatar>
                      <p className="truncate text-xs font-medium text-[#475569]">
                        {creatorName}
                      </p>
                      {creatorVerified && (
                        <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-[#059669]" aria-label="Verified organizer" />
                      )}
                    </div>
                  </div>
                </div>

                {isFunded ? (
                  <span className="shrink-0 rounded-full bg-[#e1f6eb] px-2.5 py-1 text-[11px] font-bold text-[#047857]">
                    Funded
                  </span>
                ) : group.enable_voting_rights !== false ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#f1f5f3] px-2.5 py-1 text-[10px] font-semibold text-[#4b5b53]">
                    <ShieldCheck className="h-3 w-3 text-[#059669]" />
                    Vote-gated
                  </span>
                ) : null}
              </div>
            </div>
          )}

          <div className="px-6 pt-4">
            <h3 className="line-clamp-1 font-['Instrument_Sans',sans-serif] text-[1.08rem] font-extrabold tracking-tight text-[#0f1729] transition-colors group-hover:text-[#075847]">
              {group.name}
            </h3>
            {coverImageUrl && (
              <div className="mt-2 flex items-center gap-2">
                <Avatar className="h-6 w-6 border border-[#d7e5de] shadow-sm">
                  {creatorAvatar && <AvatarImage src={creatorAvatar} alt={creatorName} className="object-cover" />}
                  <AvatarFallback className="bg-[#e4f5ec] text-[10px] font-bold text-[#06694d]">
                    {creatorInitials}
                  </AvatarFallback>
                </Avatar>
                <span className="truncate text-xs font-semibold text-[#334155]">
                  {creatorName}
                </span>
                {creatorVerified && (
                  <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-[#059669]" aria-label="Verified organizer" />
                )}
              </div>
            )}
            <p className="mt-1.5 line-clamp-2 min-h-[2.4rem] text-xs leading-relaxed text-[#64717d]">
              {group.description || "Transparent community savings pool powered by CollectiPay."}
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-4 p-6 pt-0">
          <div className="rounded-2xl bg-[#f5f8f6] p-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-['Instrument_Sans',sans-serif] text-xl font-extrabold tracking-tight text-[#0f1729] tabular-nums">
                ₦{currentAmount.toLocaleString("en-NG")}
              </span>
              <span className="rounded-full bg-[#e1f6eb] px-2 py-0.5 text-[11px] font-bold text-[#047857] tabular-nums">
                {progress.toFixed(0)}%
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[#64717d] tabular-nums">
              of ₦{targetAmount.toLocaleString("en-NG")} goal
            </p>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#dfe8e3]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#075847] to-[#059669] transition-all duration-300"
                style={{ width: `${Math.max(progress, currentAmount > 0 ? 4 : 0)}%` }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1 text-xs text-[#64717d]">
            <div className="flex items-center gap-3">
              {hasContributorCount && (
                <span className="inline-flex items-center gap-1 font-semibold text-[#334155]">
                  <Users className="h-3.5 w-3.5 text-[#64717d]" />
                  {contributorCount}
                </span>
              )}
              <span className="inline-flex items-center gap-1 capitalize">
                <Calendar className="h-3.5 w-3.5" />
                {group.frequency || "Flexible"}
              </span>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={(e) => {
                e.stopPropagation();
                handlePrimaryAction();
              }}
              className={
                isMember
                  ? "inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#e4f5ec] px-3.5 text-xs font-bold text-[#06694d] transition-colors hover:bg-[#d2efe0]"
                  : "inline-flex h-9 items-center gap-1 rounded-xl bg-[#071913] px-3.5 text-xs font-bold text-white shadow-sm transition-all hover:bg-[#0d2b21]"
              }
            >
              {isMember ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Open pool
                </>
              ) : (
                <>
                  View &amp; Join
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </article>
    );
  }

  return (
    <Card
      onClick={handlePrimaryAction}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handlePrimaryAction();
        }
      }}
      className={cn(
        "cp-card-native cp-pressable group flex h-full min-w-0 cursor-pointer flex-col justify-between overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        hasSpotlight &&
          "border-amber-500/40 bg-gradient-to-b from-amber-500/[0.045] via-card to-card ring-1 ring-amber-500/15",
        !hasSpotlight && isVerified && "border-emerald-500/35"
      )}
    >
      <div>
        {coverImageUrl && (
          <div className="relative aspect-[16/9] w-full overflow-hidden bg-muted">
            <img
              src={coverImageUrl}
              alt={group.name}
              loading="lazy"
              onError={(e) => {
                e.currentTarget.hidden = true;
              }}
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-black/20" />
            {(hasSpotlight || isVerified) && (
              <div className="absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
                {hasSpotlight && <SpotlightBadge label={spotlightLabel} isPinned={isPinned} onDark />}
                {isVerified && <VerifiedCrowdfunderBadge onDark />}
              </div>
            )}
            <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-wider text-white backdrop-blur-sm">
                <CategoryIcon category={group.category} size={12} className="text-[#dbf5b4]" />
                {getCategoryLabel(group.category)}
              </span>
              {isFunded ? (
                <span className="rounded-full bg-[#dbf5b4] px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#0c3027]">
                  Funded
                </span>
              ) : group.enable_voting_rights !== false ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-0.5 text-[10px] font-semibold text-white/95 backdrop-blur-sm">
                  <ShieldCheck className="h-3 w-3 text-[#dbf5b4]" />
                  Vote-gated
                </span>
              ) : null}
            </div>
          </div>
        )}

        <div className="p-5 pb-0">
          {!coverImageUrl && (hasSpotlight || isVerified) && (
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              {hasSpotlight && <SpotlightBadge label={spotlightLabel} isPinned={isPinned} />}
              {isVerified && <VerifiedCrowdfunderBadge />}
            </div>
          )}

          {!coverImageUrl && (
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-accent text-primary">
                  <CategoryIcon category={group.category} size={20} />
                </span>
                <div className="min-w-0">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-primary">
                    {getCategoryLabel(group.category)}
                  </span>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <Avatar className="h-5 w-5 border border-border">
                      {creatorAvatar && <AvatarImage src={creatorAvatar} alt={creatorName} className="object-cover" />}
                      <AvatarFallback className="bg-accent text-[9px] font-bold text-primary">
                        {creatorInitials}
                      </AvatarFallback>
                    </Avatar>
                    <p className="truncate text-xs font-medium text-muted-foreground">
                      {creatorName}
                    </p>
                    {creatorVerified && (
                      <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-primary" aria-label="Verified organizer" />
                    )}
                  </div>
                </div>
              </div>

              {isFunded ? (
                <span className="shrink-0 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  Funded
                </span>
              ) : group.enable_voting_rights !== false ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted/70 px-2.5 py-1 text-[10px] font-semibold text-muted-foreground">
                  <ShieldCheck className="h-3 w-3 text-primary" />
                  Vote-gated
                </span>
              ) : null}
            </div>
          )}

          <div className={coverImageUrl ? "" : "mt-4"}>
            <h3 className="line-clamp-1 text-base font-bold tracking-tight text-foreground transition-colors group-hover:text-primary">
              {group.name}
            </h3>
            {coverImageUrl && (
              <div className="mt-1.5 flex items-center gap-2">
                <Avatar className="h-6 w-6 border border-border">
                  {creatorAvatar && <AvatarImage src={creatorAvatar} alt={creatorName} className="object-cover" />}
                  <AvatarFallback className="bg-accent text-[10px] font-bold text-primary">
                    {creatorInitials}
                  </AvatarFallback>
                </Avatar>
                <span className="truncate text-xs font-medium text-muted-foreground">
                  {creatorName}
                </span>
                {creatorVerified && (
                  <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-primary" aria-label="Verified organizer" />
                )}
              </div>
            )}
            <p className="mt-1 line-clamp-2 min-h-[2.3rem] text-xs leading-relaxed text-muted-foreground">
              {group.description || "Transparent community savings pool powered by CollectiPay."}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-5 space-y-4 p-5 pt-0">
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-extrabold tracking-tight text-foreground tabular-nums">
              ₦{currentAmount.toLocaleString("en-NG")}
            </span>
            <span className="text-xs font-bold text-primary tabular-nums">
              {progress.toFixed(0)}%
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
            of ₦{targetAmount.toLocaleString("en-NG")} goal
          </p>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${Math.max(progress, currentAmount > 0 ? 4 : 0)}%` }}
            />
          </div>
        </div>

        <div className="flex items-center justify-between border-t pt-3.5 text-xs text-muted-foreground">
          <div className="flex items-center gap-3">
            {hasContributorCount && (
              <span className="inline-flex items-center gap-1 font-medium">
                <Users className="h-3.5 w-3.5" />
                {contributorCount}
              </span>
            )}
            <span className="inline-flex items-center gap-1 capitalize">
              <Calendar className="h-3.5 w-3.5" />
              {group.frequency || "Flexible"}
            </span>
          </div>

          <Button
            type="button"
            size="sm"
            variant={isMember ? "secondary" : "default"}
            disabled={loading}
            onClick={(e) => {
              e.stopPropagation();
              handlePrimaryAction();
            }}
            className="h-9 gap-1 rounded-xl px-3.5 text-xs font-bold"
          >
            {isMember ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                Open pool
              </>
            ) : (
              <>
                View &amp; Join
                <ArrowUpRight className="h-3.5 w-3.5" />
              </>
            )}
          </Button>
        </div>
      </div>
    </Card>
  );
}
