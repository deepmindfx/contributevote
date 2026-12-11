import type { FormEvent } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Clock,
  Globe,
  ListOrdered,
  Lock,
  Repeat,
  ShieldCheck,
  Shuffle,
  Vote,
} from "lucide-react";
import { CardContent, CardDescription, CardFooter, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import CategoryIcon from "@/components/ui/CategoryIcon";
import { getCategoryLabel } from "@/services/supabase/groupEnhancementService";
import {
  formatAdasheDuration,
  type AdashePayoutOrderMode,
} from "@/services/supabase/adasheService";
import {
  computeAdashePayoutFee,
  formatAdashePayoutFeeLabel,
} from "@/services/supabase/pricingService";
import { useAdasheLanguage } from "@/lib/adasheI18n";
import { AdasheLanguageSwitcher } from "@/components/adashe/AdasheLanguageSwitcher";
import { triggerHaptic } from "@/lib/haptics";
import { cn } from "@/lib/utils";
import type { GroupDetails } from "./DetailsStep";

export type GroupSettings = {
  privacy: "public" | "private";
  enableVotingRights: boolean;
  votingThreshold: number;
  payoutOrderMode: AdashePayoutOrderMode;
  gracePeriodHours: number;
};

const VOTING_THRESHOLDS = [
  { value: 50, label: "50%", tag: "Simple majority" },
  { value: 60, label: "60%", tag: "Recommended" },
  { value: 75, label: "75%", tag: "Supermajority" },
  { value: 80, label: "80%", tag: "High consensus" },
];

const PAYOUT_ORDER_OPTIONS: Array<{
  value: AdashePayoutOrderMode;
  title: string;
  badge?: string;
  desc: string;
  icon: typeof Shuffle;
}> = [
  {
    value: "random_draw",
    title: "Fair Random Draw",
    badge: "Recommended",
    desc: "CollectiPay picks turns randomly once everyone joins — completely fair and locked.",
    icon: Shuffle,
  },
  {
    value: "join_order",
    title: "First-Come First-Served",
    desc: "People collect in the exact order they join the circle.",
    icon: ListOrdered,
  },
  {
    value: "voted_custom",
    title: "Group Votes on Order",
    desc: "You suggest who collects when, and members vote to approve before Round 1.",
    icon: Vote,
  },
];

const GRACE_PERIOD_OPTIONS = [
  { value: 24, label: "24h", detail: "1 day extra" },
  { value: 48, label: "48h", detail: "2 days · Default" },
  { value: 72, label: "72h", detail: "3 days extra" },
];

export interface AdasheEligibilityInfo {
  freeRemaining: number | null;
  freeLimit: number;
  paidFee: number;
  payoutPercent: number;
  payoutFeeCap: number;
}

interface SettingsStepProps {
  formData: GroupDetails & GroupSettings;
  coverPreviewUrl?: string | null;
  freeRemaining?: number | null;
  adasheEligibility?: AdasheEligibilityInfo;
  walletBalance?: number;
  onPrivacyChange: (privacy: GroupSettings["privacy"]) => void;
  onVotingChange: (enabled: boolean) => void;
  onThresholdChange: (threshold: number) => void;
  onPayoutOrderChange: (mode: AdashePayoutOrderMode) => void;
  onGracePeriodChange: (hours: number) => void;
  onBack: () => void;
  onSubmit: () => void;
  pending: boolean;
}

export default function SettingsStep({
  formData,
  coverPreviewUrl,
  freeRemaining,
  adasheEligibility,
  walletBalance,
  onPrivacyChange,
  onVotingChange,
  onThresholdChange,
  onPayoutOrderChange,
  onGracePeriodChange,
  onBack,
  onSubmit,
  pending,
}: SettingsStepProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit();
  };

  const { lang, setLang, t } = useAdasheLanguage();
  const isAdashe = formData.groupType === "adashe";
  const adasheAmount = Number(formData.adasheContributionAmount || 0);
  const adasheMembers = Math.min(20, Math.max(2, Math.trunc(Number(formData.memberLimit)) || 5));
  const adashePot = adasheAmount * adasheMembers;
  const targetNum = isAdashe ? adashePot : Number(formData.targetAmount || 0);
  const isPublic = !isAdashe && formData.privacy === "public";

  const adasheFreeRemaining = adasheEligibility?.freeRemaining ?? null;
  const adasheFreeLimit = adasheEligibility?.freeLimit ?? 1;
  const adashePaidFee = adasheEligibility?.paidFee ?? 1000;
  const adashePayoutPercent = adasheEligibility?.payoutPercent ?? 1;
  const adashePayoutFeeCap = adasheEligibility?.payoutFeeCap ?? 2500;
  const adashePayoutBreakdown = computeAdashePayoutFee(
    adashePot,
    adashePayoutPercent,
    adashePayoutFeeCap
  );

  const requiredFee = isAdashe
    ? typeof adasheFreeRemaining === "number"
      ? adasheFreeRemaining > 0
        ? 0
        : adashePaidFee
      : 0
    : isPublic
      ? 1000
      : typeof freeRemaining === "number"
        ? freeRemaining > 0
          ? 0
          : 500
        : 0;

  const hasInsufficientWallet =
    requiredFee > 0 && typeof walletBalance === "number" && walletBalance < requiredFee;

  const privateFeeBadge =
    typeof freeRemaining === "number"
      ? freeRemaining > 0
        ? `Free (${freeRemaining} of 3 left)`
        : "₦500 fee"
      : "First 3 free · ₦500 after";

  const adasheFeeBadge =
    typeof adasheFreeRemaining === "number"
      ? adasheFreeRemaining > 0
        ? adasheFreeLimit === 1
          ? "1st Adashe Free"
          : `Free (${adasheFreeRemaining} of ${adasheFreeLimit} left)`
        : `₦${adashePaidFee.toLocaleString("en-NG")} fee`
      : adasheFreeLimit === 1
        ? `1st free · ₦${adashePaidFee.toLocaleString("en-NG")} after`
        : `First ${adasheFreeLimit} free · ₦${adashePaidFee.toLocaleString("en-NG")} after`;

  const feeDisplay = isAdashe
    ? typeof adasheFreeRemaining === "number"
      ? adasheFreeRemaining > 0
        ? adasheFreeLimit === 1
          ? "Free (1st Adashe circle)"
          : `Free (${adasheFreeRemaining} of ${adasheFreeLimit} left)`
        : `₦${adashePaidFee.toLocaleString("en-NG")} wallet fee`
      : `1st free · ₦${adashePaidFee.toLocaleString("en-NG")} after`
    : isPublic
      ? "₦1,000 wallet fee"
      : typeof freeRemaining === "number"
        ? freeRemaining > 0
          ? `Free (${freeRemaining} of 3 private left)`
          : "₦500 wallet fee"
        : "First 3 private free · ₦500 after";

  const submitLabel = pending
    ? "Verifying eligibility…"
    : isAdashe
      ? typeof adasheFreeRemaining === "number"
        ? adasheFreeRemaining > 0
          ? "Create Adashe Circle · Free"
          : `Create Adashe Circle · ₦${adashePaidFee.toLocaleString("en-NG")}`
        : "Create Adashe Circle"
      : isPublic
        ? "Create Public Pool · ₦1,000"
        : typeof freeRemaining === "number"
          ? freeRemaining > 0
            ? "Create Private Pool · Free"
            : "Create Private Pool · ₦500"
          : "Create group pool";

  return (
    <form onSubmit={handleSubmit}>
      <CardHeader className="group-form-heading pb-3 pt-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold tracking-tight">
              {isAdashe ? t.turnsAndSafetyTitle : "Governance & privacy"}
            </h2>
            <CardDescription className="mt-1">
              {isAdashe
                ? t.turnsAndSafetySubtitle
                : "Control who can join your pool and how withdrawals are authorized."}
            </CardDescription>
          </div>
          {isAdashe && (
            <AdasheLanguageSwitcher lang={lang} onChange={setLang} variant="surface" />
          )}
        </div>
      </CardHeader>

      <CardContent className="group-form-fields space-y-6 pb-6">
        {isAdashe ? (
          <>
            {/* Compact 1-Line Private Circle Status Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-2.5 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                <Lock className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span>{t.privateLabel} invite-only · Wallet-only</span>
              </span>
              <span
                className={cn(
                  "inline-flex rounded-full px-2.5 py-0.5 text-[10.5px] font-bold tabular-nums",
                  typeof adasheFreeRemaining === "number" && adasheFreeRemaining === 0
                    ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                )}
              >
                {adasheFeeBadge}
              </span>
            </div>

            {/* Who Collects First? (Primary Launch Choice) */}
            <div className="space-y-2.5">
              <p id="adashe-order-label" className="text-sm font-semibold">
                {t.whoCollectsFirstLabel}
              </p>
              <div
                className="grid gap-2.5"
                role="radiogroup"
                aria-labelledby="adashe-order-label"
              >
                {PAYOUT_ORDER_OPTIONS.map((item) => {
                  const Icon = item.icon;
                  const selected = formData.payoutOrderMode === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-selected={selected}
                      onClick={() => {
                        triggerHaptic("select");
                        onPayoutOrderChange(item.value);
                      }}
                      className="cp-tile-option cp-tactile-press flex items-start gap-3 p-3.5 text-left"
                    >
                      <span
                        className={cn(
                          "grid h-10 w-10 shrink-0 place-items-center rounded-xl",
                          selected
                            ? "bg-primary text-primary-foreground"
                            : "bg-accent text-primary"
                        )}
                      >
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="flex flex-wrap items-center gap-2">
                            <strong className="text-sm font-bold text-foreground">
                              {t.payoutOrderLabel(item.value)}
                            </strong>
                            {item.badge && (
                              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                {item.badge}
                              </span>
                            )}
                          </span>
                          {selected && (
                            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                              <Check className="h-3 w-3" aria-hidden="true" />
                            </span>
                          )}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                          {item.desc}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Smart Safety Defaults (Collapsed by Default) */}
            <details className="overflow-hidden rounded-2xl border bg-muted/20">
              <summary className="app-disclosure px-4">
                <span className="flex min-w-0 items-center gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent text-primary">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-foreground">
                      Safety defaults · {formData.gracePeriodHours}h grace · {formData.votingThreshold}% vote
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {t.gracePeriodLabel} &amp; {t.circleRulesTitle} — Customize
                    </span>
                  </span>
                </span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>

              <div className="space-y-5 border-t bg-card p-4">
                {/* Extra Time / Grace Period Pills */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-sm font-semibold">
                      <Clock className="h-4 w-4 text-primary" aria-hidden="true" />
                      {t.gracePeriodLabel}
                    </p>
                    <span className="text-xs font-medium text-muted-foreground">
                      {t.graceHoursDetail(formData.gracePeriodHours)}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t.gracePeriodLabel}>
                    {GRACE_PERIOD_OPTIONS.map((opt) => {
                      const selected = formData.gracePeriodHours === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          data-selected={selected}
                          onClick={() => {
                            triggerHaptic("tap");
                            onGracePeriodChange(opt.value);
                          }}
                          className="cp-tile-option cp-tactile-press px-3 py-2.5 text-center"
                        >
                          <span className="block text-base font-extrabold tabular-nums text-foreground">
                            {opt.label}
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            {opt.detail}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Circle Voting Threshold */}
                <div className="space-y-2.5 rounded-2xl border bg-muted/25 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold">Circle vote rule</p>
                    <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary tabular-nums">
                      {formData.votingThreshold}% Yes to pass
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {VOTING_THRESHOLDS.map((item) => {
                      const selected = formData.votingThreshold === item.value;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          data-selected={selected}
                          onClick={() => {
                            triggerHaptic("tap");
                            onThresholdChange(item.value);
                          }}
                          className="cp-tile-option cp-tactile-press px-3 py-2.5 text-center"
                        >
                          <span className="block text-base font-extrabold tabular-nums text-foreground">
                            {item.label}
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            {item.tag}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Used if members vote to extend a due date, pause, or cancel and refund an open round.
                  </p>
                </div>
              </div>
            </details>
          </>
        ) : (
          <>
            {/* Privacy Selector */}
            <div className="space-y-2.5">
              <p id="group-privacy-label" className="text-sm font-semibold">
                Who can discover &amp; join?
              </p>
              <div
                className="grid gap-3 sm:grid-cols-2"
                role="radiogroup"
                aria-labelledby="group-privacy-label"
              >
                {[
                  {
                    value: "private" as const,
                    title: "Private Invite-Only",
                    badge: privateFeeBadge,
                    badgeTone:
                      typeof freeRemaining === "number" && freeRemaining === 0
                        ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                        : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                    desc: "Hidden from Discover; only people with your invite link can join.",
                    icon: Lock,
                  },
                  {
                    value: "public" as const,
                    title: "Public Pool (Discover)",
                    badge: "₦1,000 fee",
                    badgeTone: "bg-primary/12 text-primary",
                    desc: "Listed publicly on Discover; anyone can find, view stats, and contribute.",
                    icon: Globe,
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  const selected = formData.privacy === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-selected={selected}
                      onClick={() => onPrivacyChange(item.value)}
                      className="cp-tile-option flex items-start gap-3 p-3.5 text-left"
                    >
                      <span
                        className={cn(
                          "grid h-10 w-10 shrink-0 place-items-center rounded-xl",
                          selected
                            ? "bg-primary text-primary-foreground"
                            : "bg-accent text-primary"
                        )}
                      >
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <strong className="text-sm font-bold text-foreground">
                            {item.title}
                          </strong>
                          {selected && (
                            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                              <Check className="h-3 w-3" aria-hidden="true" />
                            </span>
                          )}
                        </span>
                        <span
                          className={cn(
                            "mt-1 inline-flex rounded-full px-2 py-0.5 text-[10.5px] font-bold tabular-nums",
                            item.badgeTone
                          )}
                        >
                          {item.badge}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                          {item.desc}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="rounded-xl border border-border/70 bg-muted/35 px-3.5 py-2 text-xs leading-relaxed text-muted-foreground">
                {typeof freeRemaining === "number" && freeRemaining > 0 ? (
                  <>
                    Your <strong className="text-foreground">{freeRemaining} remaining free {freeRemaining === 1 ? "group is" : "groups are"} Private-only</strong> (hidden from Discover). Public Discover pools always cost <strong className="text-foreground">₦1,000</strong> and do not use your free private quota.
                  </>
                ) : (
                  <>
                    Private invite-only pools cost <strong className="text-foreground">₦500</strong> after your first 3 free private groups. Public Discover pools cost <strong className="text-foreground">₦1,000</strong> per group.
                  </>
                )}
              </p>
            </div>

            {/* Withdrawal Governance Selector */}
            <div className="space-y-2.5">
              <p id="group-approval-label" className="text-sm font-semibold">
                How are withdrawals approved?
              </p>
              <div
                className="grid gap-3 sm:grid-cols-2"
                role="radiogroup"
                aria-labelledby="group-approval-label"
              >
                {[
                  {
                    value: true,
                    title: "Democratic Member Vote",
                    desc: "Contributors vote before any payout leaves the group pool.",
                    icon: Vote,
                  },
                  {
                    value: false,
                    title: "Group Admin Direct",
                    desc: "Only you (the creator) authorize payouts without a vote.",
                    icon: ShieldCheck,
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  const selected = formData.enableVotingRights === item.value;
                  return (
                    <button
                      key={String(item.value)}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-selected={selected}
                      onClick={() => onVotingChange(item.value)}
                      className="cp-tile-option flex items-start gap-3 p-3.5 text-left"
                    >
                      <span
                        className={cn(
                          "grid h-10 w-10 shrink-0 place-items-center rounded-xl",
                          selected
                            ? "bg-primary text-primary-foreground"
                            : "bg-accent text-primary"
                        )}
                      >
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <strong className="text-sm font-bold text-foreground">
                            {item.title}
                          </strong>
                          {selected && (
                            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                              <Check className="h-3 w-3" aria-hidden="true" />
                            </span>
                          )}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                          {item.desc}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Voting Approval Threshold Picker */}
            {formData.enableVotingRights && (
              <div className="space-y-2.5 rounded-2xl border bg-muted/25 p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">Approval threshold</p>
                  <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary tabular-nums">
                    {formData.votingThreshold}% approval required
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {VOTING_THRESHOLDS.map((item) => {
                    const selected = formData.votingThreshold === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        data-selected={selected}
                        onClick={() => onThresholdChange(item.value)}
                        className="cp-tile-option px-3 py-2.5 text-center"
                      >
                        <span className="block text-base font-extrabold tabular-nums text-foreground">
                          {item.label}
                        </span>
                        <span className="block text-[11px] text-muted-foreground">
                          {item.tag}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  Withdrawals require at least 70% member participation and{" "}
                  <strong className="text-foreground">{formData.votingThreshold}%</strong> approval votes.
                </p>
              </div>
            )}
          </>
        )}

        {/* Live Group Blueprint Summary Card */}
        <div className="overflow-hidden rounded-2xl border border-primary/20 bg-gradient-to-br from-[#0c3027] to-[#084c3d] text-white">
          {coverPreviewUrl && (
            <div className="relative h-32 w-full overflow-hidden">
              <img
                src={coverPreviewUrl}
                alt="Pool cover preview"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0c3027] via-[#0c3027]/35 to-transparent" />
            </div>
          )}
          <div className="p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#dbf5b4] text-[#0c3027]">
                {isAdashe ? <Repeat className="h-5 w-5" aria-hidden="true" /> : <CategoryIcon category={formData.category} size={20} />}
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#b6dcc9]">
                  {isAdashe ? `${t.term} · ${t.privateLabel}` : "Pool Blueprint"}
                </p>
                <p className="truncate text-base font-bold text-white">
                  {formData.name.trim() || (isAdashe ? "Untitled Circle" : "Untitled Group")}
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold capitalize text-[#dbf5b4]">
              {isAdashe ? t.frequencyLabel(formData.adasheFrequency) : formData.frequency}
            </span>
          </div>

          {isAdashe ? (
            <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-3.5 text-xs sm:grid-cols-4">
              <div>
                <span className="block text-[#b6dcc9]">{t.potPerRoundLabel}</span>
                <span className="mt-0.5 block text-sm font-bold tabular-nums text-white">
                  ₦{adashePot.toLocaleString("en-NG")}
                </span>
              </div>
              <div>
                <span className="block text-[#b6dcc9]">{t.eachPersonPays}</span>
                <span className="mt-0.5 block text-sm font-bold tabular-nums text-white">
                  ₦{adasheAmount.toLocaleString("en-NG")} · {adasheMembers} {t.peopleWord}
                </span>
              </div>
              <div>
                <span className="block text-[#b6dcc9]">{t.turnOrderTitle}</span>
                <span className="mt-0.5 block text-sm font-semibold text-white">
                  {t.payoutOrderLabel(formData.payoutOrderMode)} ·{" "}
                  <span className="text-[#dbf5b4]">
                    {adashePayoutBreakdown.fee > 0
                      ? formatAdashePayoutFeeLabel(adashePayoutPercent, adashePayoutFeeCap)
                      : t.freeWalletPayout}
                  </span>
                </span>
              </div>
              <div>
                <span className="block text-[#b6dcc9]">Creation Fee</span>
                <span className="mt-0.5 block text-sm font-semibold tabular-nums text-[#dbf5b4]">
                  {feeDisplay}
                </span>
              </div>
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/15 pt-3.5 text-xs sm:grid-cols-3">
              <div>
                <span className="block text-[#b6dcc9]">Target Goal</span>
                <span className="mt-0.5 block text-sm font-bold tabular-nums text-white">
                  ₦{targetNum.toLocaleString("en-NG")}
                </span>
              </div>
              <div>
                <span className="block text-[#b6dcc9]">Category &amp; Access</span>
                <span className="mt-0.5 block text-sm font-semibold text-white">
                  {getCategoryLabel(formData.category)} ·{" "}
                  <span className="capitalize">{formData.privacy}</span>
                </span>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <span className="block text-[#b6dcc9]">Creation Fee</span>
                <span className="mt-0.5 block text-sm font-semibold tabular-nums text-[#dbf5b4]">
                  {feeDisplay}
                </span>
              </div>
            </div>
          )}
          {isAdashe && (
            <p className="mt-3 rounded-xl bg-white/10 px-3 py-2 text-[11.5px] text-[#d5f0e3]">
              <strong className="text-white">{formatAdasheDuration(adasheMembers, formData.adasheFrequency)}</strong> ({adasheMembers} rounds) · {t.gracePeriodLabel}: <strong className="text-white">{formData.gracePeriodHours}h</strong>
              {adashePayoutBreakdown.fee > 0 && (
                <>
                  {" "}· {t.winnerGets} <strong className="text-[#dbf5b4] tabular-nums">₦{adashePayoutBreakdown.net.toLocaleString("en-NG", { maximumFractionDigits: 2 })}</strong> {t.netWord} (after ₦{adashePayoutBreakdown.fee.toLocaleString("en-NG", { maximumFractionDigits: 2 })} fee)
                </>
              )}
            </p>
          )}
          {hasInsufficientWallet && typeof walletBalance === "number" && (
            <div className="mt-3 rounded-xl border border-amber-300/35 bg-amber-400/15 px-3 py-2 text-xs text-amber-100">
              Wallet balance is <strong className="tabular-nums">₦{walletBalance.toLocaleString("en-NG", { maximumFractionDigits: 2 })}</strong>. You need <strong className="tabular-nums">₦{requiredFee.toLocaleString("en-NG")}</strong> in your wallet to create this {isAdashe ? "Adashe circle" : `${formData.privacy} pool`}.
            </div>
          )}
          </div>
        </div>
      </CardContent>

      <CardFooter className="group-form-actions grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2.5">
        <Button
          type="button"
          variant="outline"
          onClick={onBack}
          disabled={pending}
          className="h-12 gap-1.5 rounded-xl font-semibold"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Back
        </Button>
        <Button
          type="submit"
          disabled={pending}
          className="h-12 rounded-xl font-semibold shadow-sm"
        >
          {submitLabel}
        </Button>
      </CardFooter>
    </form>
  );
}
