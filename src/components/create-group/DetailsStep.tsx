import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CalendarCheck2,
  CalendarDays,
  CalendarRange,
  Camera,
  Check,
  ChevronDown,
  Clock,
  Grid2x2,
  ImagePlus,
  Minus,
  Play,
  Plus,
  Repeat,
  Search,
  Sparkles,
  Sun,
  Target,
  Trash2,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { CardContent, CardFooter, CardHeader, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import CategoryIcon from "@/components/ui/CategoryIcon";
import { CATEGORIES, getCategoryLabel } from "@/services/supabase/groupEnhancementService";
import {
  cleanGroupNameInput,
  getGroupNameError,
  getLiveGroupNameHint,
  GROUP_NAME_MAX_LENGTH,
  GROUP_NAME_SOFT_INPUT_CAP,
  hasGroupNameEmoji,
  toBankAccountGroupName,
  visibleGroupNameLength,
} from "@/lib/groupName";
import {
  cleanGroupDescriptionInput,
  getGroupDescriptionError,
  getLiveGroupDescriptionHint,
  GROUP_DESCRIPTION_MAX_LENGTH,
  GROUP_DESCRIPTION_MAX_LINES,
  GROUP_DESCRIPTION_SOFT_INPUT_CAP,
  visibleDescriptionLength,
} from "@/lib/groupDescription";
import { cn } from "@/lib/utils";
import { applyFormattedAmountChange, formatAmountInputDisplay } from "@/utils/amountInput";
import { AiGroupCopyDialog } from "./AiGroupCopyDialog";
import type { AiCopyTarget } from "@/services/supabase/aiGroupCopyService";
import {
  formatAdasheDuration,
  type AdasheFrequency,
} from "@/services/supabase/adasheService";
import { computeAdashePayoutFee } from "@/services/supabase/pricingService";
import { useAdasheLanguage } from "@/lib/adasheI18n";
import { triggerHaptic } from "@/lib/haptics";
import { AdasheLanguageSwitcher } from "@/components/adashe/AdasheLanguageSwitcher";
import { AdasheHowItWorksVideo } from "@/components/adashe/AdasheHowItWorksVideo";

export type GroupType = "standard" | "adashe";

export type GroupDetails = {
  groupType: GroupType;
  name: string;
  targetAmount: string;
  contributionAmount: string;
  adasheContributionAmount: string;
  memberLimit: number;
  adasheFrequency: AdasheFrequency;
  adasheStartDate: string;
  description: string;
  category: string;
  frequency: string;
  startDate: string;
  endDate: string;
};

const GOAL_PRESETS = [
  { label: "₦50k", value: "50000" },
  { label: "₦100k", value: "100000" },
  { label: "₦250k", value: "250000" },
  { label: "₦500k", value: "500000" },
  { label: "₦1M", value: "1000000" },
];

const ADASHE_AMOUNT_PRESETS = [
  { label: "₦5,000", value: "5000" },
  { label: "₦10,000", value: "10000" },
  { label: "₦20,000", value: "20000" },
  { label: "₦50,000", value: "50000" },
];

const ADASHE_MEMBER_PRESETS = [3, 5, 10, 12];

const ADASHE_FREQUENCY_OPTIONS: Array<{
  value: AdasheFrequency;
  label: string;
  detail: string;
}> = [
  { value: "weekly", label: "Weekly", detail: "Once a week" },
  { value: "biweekly", label: "Every 2 Weeks", detail: "Twice a month" },
  { value: "monthly", label: "Monthly", detail: "Once a month" },
];

const FREQUENCY_OPTIONS = [
  {
    value: "daily",
    label: "Daily",
    detail: "Every day",
    icon: Sun,
  },
  {
    value: "weekly",
    label: "Weekly",
    detail: "Once a week",
    icon: CalendarDays,
  },
  {
    value: "monthly",
    label: "Monthly",
    detail: "Once a month",
    icon: CalendarRange,
  },
  {
    value: "one-time",
    label: "One-time",
    detail: "Single lump sum",
    icon: CalendarCheck2,
  },
] as const;

const FEATURED_CATEGORY_VALUES = [
  "personal",
  "family",
  "community",
  "business",
  "event",
  "travel",
  "investment",
  "emergency",
];

function formatLocalIsoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDaysToIso(baseDate: string, days: number) {
  const base = baseDate ? new Date(`${baseDate}T00:00:00`) : new Date();
  if (Number.isNaN(base.getTime())) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + days);
    return formatLocalIsoDate(fallback);
  }
  base.setDate(base.getDate() + days);
  return formatLocalIsoDate(base);
}

export function todayIsoDate() {
  return formatLocalIsoDate(new Date());
}

function firstOfNextMonthIso(baseIso?: string) {
  const base = baseIso ? new Date(`${baseIso}T00:00:00`) : new Date();
  const ref = Number.isNaN(base.getTime()) ? new Date() : base;
  return formatLocalIsoDate(new Date(ref.getFullYear(), ref.getMonth() + 1, 1));
}

export function getDetailsError(data: GroupDetails) {
  const nameError = getGroupNameError(data.name);
  if (nameError) return { field: "group-name", message: nameError };

  if (data.groupType === "adashe") {
    const amount = Number(data.adasheContributionAmount);
    const members = Number(data.memberLimit);
    if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount < 1000 || amount > 500000) {
      return {
        field: "adashe-amount",
        message: "Choose a whole Naira amount per person between ₦1,000 and ₦500,000.",
      };
    }
    if (!Number.isInteger(members) || members < 2 || members > 20) {
      return {
        field: "adashe-members",
        message: "Choose between 2 and 20 people for your Adashe circle.",
      };
    }
    if (amount * members > 5_000_000) {
      return {
        field: "adashe-amount",
        message: "Each round’s total pot cannot exceed ₦5,000,000. Lower the amount or number of people.",
      };
    }
    if (!data.adasheStartDate) {
      return {
        field: "adashe-start-date",
        message: "Pick the first round due date.",
      };
    }
    if (data.adasheStartDate < todayIsoDate()) {
      return {
        field: "adashe-start-date",
        message: "The first round due date must be today or in the future.",
      };
    }
    const descriptionError = getGroupDescriptionError(data.description);
    if (descriptionError) {
      return { field: "group-description", message: descriptionError };
    }
    return null;
  }

  if (!Number.isFinite(Number(data.targetAmount)) || Number(data.targetAmount) <= 0) {
    return { field: "group-goal", message: "Enter a goal greater than ₦0." };
  }
  if (
    data.contributionAmount &&
    (!Number.isFinite(Number(data.contributionAmount)) || Number(data.contributionAmount) <= 0)
  ) {
    return { field: "group-amount", message: "Enter an amount greater than ₦0, or leave this blank." };
  }
  if (data.startDate && data.endDate && data.endDate < data.startDate) {
    return { field: "group-end", message: "Choose an end date on or after the start date." };
  }
  const descriptionError = getGroupDescriptionError(data.description);
  if (descriptionError) {
    return { field: "group-description", message: descriptionError };
  }
  return null;
}

interface DetailsStepProps {
  formData: GroupDetails;
  handleChange: <K extends keyof GroupDetails>(field: K, value: GroupDetails[K]) => void;
  coverPreviewUrl?: string | null;
  isCompressingCover?: boolean;
  adashePayoutPercent?: number;
  adashePayoutFeeCap?: number;
  onCoverSelect?: (file: File | null) => void;
  onContinue: () => void;
}

export default function DetailsStep({
  formData,
  handleChange,
  coverPreviewUrl,
  isCompressingCover = false,
  adashePayoutPercent = 1,
  adashePayoutFeeCap = 2500,
  onCoverSelect,
  onContinue,
}: DetailsStepProps) {
  const [error, setError] = useState<ReturnType<typeof getDetailsError>>(null);
  const [categorySheetOpen, setCategorySheetOpen] = useState(false);
  const [categoryQuery, setCategoryQuery] = useState("");
  const [aiDialogOpen, setAiDialogOpen] = useState(false);
  const [aiTarget, setAiTarget] = useState<AiCopyTarget>("both");
  const [explainerOpen, setExplainerOpen] = useState(false);
  const { lang, setLang, t } = useAdasheLanguage();
  const advanced = useRef<HTMLDetailsElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const openAiAssistant = (mode: AiCopyTarget) => {
    setAiTarget(mode);
    setAiDialogOpen(true);
  };

  const visibleCategories = useMemo(() => {
    const featured = CATEGORIES.filter((c) => FEATURED_CATEGORY_VALUES.includes(c.value));
    const alreadyVisible = featured.some((c) => c.value === formData.category);
    if (alreadyVisible) return featured;
    const selected = CATEGORIES.find((c) => c.value === formData.category);
    if (!selected) return featured;
    return [selected, ...featured.slice(0, 7)];
  }, [formData.category]);

  const filteredCategories = useMemo(() => {
    const q = categoryQuery.trim().toLowerCase();
    if (!q) return CATEGORIES;
    return CATEGORIES.filter(
      (c) => c.label.toLowerCase().includes(q) || c.value.toLowerCase().includes(q)
    );
  }, [categoryQuery]);

  const isAdashe = formData.groupType === "adashe";
  const adasheAmountNum = Number(formData.adasheContributionAmount || 0);
  const adasheMembers = Math.min(20, Math.max(2, Math.trunc(Number(formData.memberLimit)) || 5));
  const adashePot =
    Number.isFinite(adasheAmountNum) && adasheAmountNum > 0
      ? adasheAmountNum * adasheMembers
      : 0;
  const adashePayoutPreview = computeAdashePayoutFee(
    adashePot,
    adashePayoutPercent,
    adashePayoutFeeCap
  );
  const minToday = todayIsoDate();
  const hasAdasheAmountInput = formData.adasheContributionAmount.trim().length > 0;
  const adasheAmountOutOfRange =
    hasAdasheAmountInput &&
    (!Number.isFinite(adasheAmountNum) || adasheAmountNum < 1000 || adasheAmountNum > 500000);
  const adashePotExceedsLimit = adashePot > 5_000_000;
  const hasAdashePreviewWarning = adasheAmountOutOfRange || adashePotExceedsLimit;

  const [memberDraft, setMemberDraft] = useState<string>(String(adasheMembers));
  const [isMemberFocused, setIsMemberFocused] = useState(false);
  const [tickSeq, setTickSeq] = useState(0);
  const [isCounterTicking, setIsCounterTicking] = useState(false);
  const [isStepperBumping, setIsStepperBumping] = useState(false);
  const [boundaryHint, setBoundaryHint] = useState<"min" | "max" | null>(null);
  const counterTickTimerRef = useRef<number | null>(null);
  const bumpTimerRef = useRef<number | null>(null);
  const boundaryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isMemberFocused) {
      setMemberDraft(String(adasheMembers));
    }
  }, [adasheMembers, isMemberFocused]);

  useEffect(() => {
    return () => {
      if (counterTickTimerRef.current) window.clearTimeout(counterTickTimerRef.current);
      if (bumpTimerRef.current) window.clearTimeout(bumpTimerRef.current);
      if (boundaryTimerRef.current) window.clearTimeout(boundaryTimerRef.current);
    };
  }, []);

  const triggerCounterTick = () => {
    setTickSeq((s) => s + 1);
    setIsCounterTicking(false);
    requestAnimationFrame(() => setIsCounterTicking(true));
    if (counterTickTimerRef.current) window.clearTimeout(counterTickTimerRef.current);
    counterTickTimerRef.current = window.setTimeout(() => setIsCounterTicking(false), 190);
  };

  const triggerStepperBoundary = (side: "min" | "max") => {
    triggerHaptic("boundary");
    setBoundaryHint(side);
    setIsStepperBumping(false);
    requestAnimationFrame(() => setIsStepperBumping(true));
    if (bumpTimerRef.current) window.clearTimeout(bumpTimerRef.current);
    bumpTimerRef.current = window.setTimeout(() => setIsStepperBumping(false), 260);
    if (boundaryTimerRef.current) window.clearTimeout(boundaryTimerRef.current);
    boundaryTimerRef.current = window.setTimeout(() => setBoundaryHint(null), 1500);
  };

  const commitMemberDraft = (rawValue: string, allowBoundaryFeedback = false): number => {
    const trimmed = rawValue.trim();
    if (!trimmed) {
      setMemberDraft(String(adasheMembers));
      return adasheMembers;
    }
    const parsed = Math.trunc(Number(trimmed));
    if (!Number.isFinite(parsed)) {
      setMemberDraft(String(adasheMembers));
      return adasheMembers;
    }
    const clamped = Math.min(20, Math.max(2, parsed));
    setMemberDraft(String(clamped));
    if (clamped !== formData.memberLimit) {
      handleChange("memberLimit", clamped);
      triggerCounterTick();
    }
    if (allowBoundaryFeedback && parsed < 2) {
      triggerStepperBoundary("min");
    } else if (allowBoundaryFeedback && parsed > 20) {
      triggerStepperBoundary("max");
    }
    return clamped;
  };

  const stepMembers = (delta: -1 | 1) => {
    const trimmed = memberDraft.trim();
    const parsedDraft = trimmed ? Math.trunc(Number(trimmed)) : adasheMembers;
    const base = Number.isFinite(parsedDraft)
      ? Math.min(20, Math.max(2, parsedDraft))
      : adasheMembers;
    const next = base + delta;
    if (next < 2) {
      setMemberDraft("2");
      if (formData.memberLimit !== 2) handleChange("memberLimit", 2);
      triggerStepperBoundary("min");
      return;
    }
    if (next > 20) {
      setMemberDraft("20");
      if (formData.memberLimit !== 20) handleChange("memberLimit", 20);
      triggerStepperBoundary("max");
      return;
    }
    setError(null);
    setBoundaryHint(null);
    setMemberDraft(String(next));
    handleChange("memberLimit", next);
    triggerHaptic("step");
    triggerCounterTick();
  };

  const selectMemberPreset = (count: number) => {
    const clamped = Math.min(20, Math.max(2, Math.trunc(count)));
    setError(null);
    setBoundaryHint(null);
    setMemberDraft(String(clamped));
    handleChange("memberLimit", clamped);
    triggerHaptic("tap");
    triggerCounterTick();
  };

  const quickStartDates = useMemo(
    () => [
      { label: "In 3 days", value: addDaysToIso(minToday, 3) },
      { label: "In 1 week", value: addDaysToIso(minToday, 7) },
      { label: "1st of next month", value: firstOfNextMonthIso(minToday) },
    ],
    [minToday]
  );

  const numericGoal = Number(formData.targetAmount);
  const formattedGoal =
    Number.isFinite(numericGoal) && numericGoal > 0
      ? `₦${numericGoal.toLocaleString("en-NG")}`
      : null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const effectiveData = isAdashe
      ? { ...formData, memberLimit: commitMemberDraft(memberDraft, false) }
      : formData;
    const nextError = getDetailsError(effectiveData);
    setError(nextError);
    if (!nextError) {
      onContinue();
      return;
    }
    triggerHaptic("error");
    if (
      (nextError.field === "group-end" ||
        nextError.field === "group-amount" ||
        nextError.field === "group-description") &&
      advanced.current
    ) {
      advanced.current.open = true;
    }
    const field = event.currentTarget.elements.namedItem(nextError.field);
    if (field instanceof HTMLElement) field.focus();
  };

  const coverUploaderSection = onCoverSelect ? (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-sm font-semibold">
          Cover photo <span className="font-normal text-muted-foreground">· Optional</span>
        </Label>
        <span className="text-[11px] font-medium text-primary">
          {isAdashe ? "Shown on your circle card" : "Shown on Discover & Group Card"}
        </span>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        disabled={isCompressingCover}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0] || null;
          if (file) onCoverSelect(file);
          e.target.value = "";
        }}
      />
      {coverPreviewUrl ? (
        <div className="group relative overflow-hidden rounded-2xl border bg-muted">
          <img
            src={coverPreviewUrl}
            alt="Selected group cover preview"
            className="aspect-[16/9] w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-black/15" />
          <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
            <span className="rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
              Cover ready · 16:9 card preview
            </span>
            <div className="flex gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => fileInputRef.current?.click()}
                className="h-8 gap-1 rounded-lg bg-white/90 px-2.5 text-xs font-bold text-[#0b2e24] hover:bg-white"
              >
                <Camera className="h-3.5 w-3.5" />
                Change
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={() => onCoverSelect(null)}
                className="h-8 gap-1 rounded-lg px-2.5 text-xs font-bold"
                aria-label="Remove cover photo"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={isCompressingCover}
          onClick={() => fileInputRef.current?.click()}
          className="flex w-full items-center gap-3.5 rounded-2xl border-2 border-dashed border-primary/25 bg-accent/25 px-4 py-4 text-left transition-all hover:border-primary/50 hover:bg-accent/45 disabled:cursor-wait disabled:opacity-70"
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-primary/12 text-primary">
            <ImagePlus className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-foreground">
              {isCompressingCover ? "Optimizing cover photo…" : "Add a group cover picture"}
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {isCompressingCover
                ? "Compressing in HD without losing clarity…"
                : "Upload any photo up to 25 MB (JPG, PNG, or WebP) — automatically optimized in HD."}
            </span>
          </div>
        </button>
      )}
    </div>
  ) : null;

  const fieldError = (id: string) => ({
    "aria-invalid": error?.field === id,
    "aria-describedby": error?.field === id ? "group-goal-error" : undefined,
  });

  return (
    <>
      <form onSubmit={handleSubmit} onChange={() => setError(null)} noValidate>
        <CardHeader className="group-form-heading pb-3 pt-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold tracking-tight">
                {isAdashe ? t.createAdasheTitle : "Design your group pool"}
              </h2>
              <CardDescription className="mt-1">
                {isAdashe
                  ? t.createAdasheSubtitle
                  : "Choose a clear name, savings target, category, and contribution rhythm."}
              </CardDescription>
            </div>
            {isAdashe && (
              <AdasheLanguageSwitcher lang={lang} onChange={setLang} variant="surface" />
            )}
          </div>
        </CardHeader>

        <CardContent className="group-form-fields space-y-6 pb-6">
          {/* Group Type Switcher */}
          <div className="space-y-2.5">
            <Label className="text-sm font-semibold">What are you creating?</Label>
            <div
              className="grid gap-3 sm:grid-cols-2"
              role="radiogroup"
              aria-label="Choose group type"
            >
              {[
                {
                  value: "standard" as const,
                  title: "Shared Goal Pool",
                  badge: "Crowdfund · Group Goal",
                  desc: "Save together for a goal, project, or event.",
                  icon: Target,
                },
                {
                  value: "adashe" as const,
                  title: "Adashe Circle",
                  badge: "Ajo · Esusu · Rotating Turns",
                  desc: "Everyone pays, one person collects the full pot each round.",
                  icon: Repeat,
                },
              ].map((option) => {
                const Icon = option.icon;
                const selected = formData.groupType === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-selected={selected}
                    onClick={() => {
                      setError(null);
                      triggerHaptic("select");
                      handleChange("groupType", option.value);
                    }}
                    className="cp-tile-option cp-tactile-press flex items-start gap-3 p-3.5 text-left"
                  >
                    <span
                      className={cn(
                        "grid h-10 w-10 shrink-0 place-items-center rounded-xl transition-colors",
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
                          {option.title}
                        </strong>
                        {selected && (
                          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                            <Check className="h-3 w-3" aria-hidden="true" />
                          </span>
                        )}
                      </span>
                      <span className="mt-1 inline-flex rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">
                        {option.badge}
                      </span>
                      <span className="mt-1.5 block text-xs leading-relaxed text-muted-foreground">
                        {option.desc}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Group Cover Photo Uploader (above fold for standard pools; tucked inside Customize for Adashe) */}
          {!isAdashe && coverUploaderSection}

          {/* Group Name */}
          <div className="space-y-2">
            {(() => {
              const nameLen = visibleGroupNameLength(formData.name);
              const liveHint = getLiveGroupNameHint(formData.name);
              const isOverLimit = nameLen > GROUP_NAME_MAX_LENGTH;
              const containsEmoji = !liveHint && hasGroupNameEmoji(formData.name);
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="group-name" className="text-sm font-semibold">
                      {isAdashe ? "Circle name" : "Group name"}
                    </Label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openAiAssistant("title")}
                        className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/8 px-2.5 py-1 text-[11px] font-bold text-primary transition-colors hover:bg-primary/15"
                      >
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                        {formData.name.trim() ? "Optimize with AI" : "AI title"}
                      </button>
                      <span
                        className={cn(
                          "text-xs font-semibold tabular-nums",
                          isOverLimit
                            ? "text-destructive"
                            : nameLen >= GROUP_NAME_MAX_LENGTH - 3
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-muted-foreground"
                        )}
                      >
                        {nameLen}/{GROUP_NAME_MAX_LENGTH}
                      </span>
                    </div>
                  </div>
                  <Input
                    id="group-name"
                    name="group-name"
                    placeholder={isAdashe ? "e.g. Office Monthly Adashe" : "e.g. Umar Sani Wedding Fund"}
                    required
                    maxLength={GROUP_NAME_SOFT_INPUT_CAP * 2}
                    value={formData.name}
                    onChange={(event) => handleChange("name", cleanGroupNameInput(event.target.value))}
                    className={cn(
                      "h-12 rounded-xl text-base md:text-sm",
                      (isOverLimit || liveHint) && "border-amber-500/70 focus-visible:ring-amber-500/40"
                    )}
                    {...fieldError("group-name")}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {isAdashe
                      ? `3–${GROUP_NAME_MAX_LENGTH} characters · Give your savings circle a friendly name everyone recognizes.`
                      : `3–${GROUP_NAME_MAX_LENGTH} characters · Used for your group card and Flutterwave bank account name.`}
                  </p>
                  {containsEmoji && (
                    <p className="text-[11px] text-muted-foreground">
                      Bank account name:{" "}
                      <strong className="font-semibold text-foreground">
                        {toBankAccountGroupName(formData.name)}
                      </strong>{" "}
                      (emojis stay on your group card).
                    </p>
                  )}
                  {liveHint && error?.field !== "group-name" && (
                    <p
                      role="status"
                      className={cn(
                        "text-xs font-medium",
                        isOverLimit ? "text-destructive" : "text-amber-600 dark:text-amber-400"
                      )}
                    >
                      {liveHint}
                    </p>
                  )}
                </>
              );
            })()}
          </div>

          {isAdashe ? (
            <>
              {/* Adashe Amount per Person */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="adashe-amount" className="text-sm font-semibold">
                    {t.amountPerPersonLabel}
                  </Label>
                  {adasheAmountNum > 0 && (
                    <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-primary tabular-nums">
                      ₦{adasheAmountNum.toLocaleString("en-NG")} / round
                    </span>
                  )}
                </div>
                <div className="relative">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-base font-bold text-primary"
                  >
                    ₦
                  </span>
                  <Input
                    id="adashe-amount"
                    name="adashe-amount"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="10,000"
                    required
                    value={formatAmountInputDisplay(formData.adasheContributionAmount)}
                    onChange={(event) =>
                      applyFormattedAmountChange(
                        event.target,
                        (sanitized) => handleChange("adasheContributionAmount", sanitized),
                        { allowDecimals: false, maxIntegerDigits: 6 }
                      )
                    }
                    className="h-12 rounded-xl pl-9 text-base font-semibold tabular-nums"
                    {...fieldError("adashe-amount")}
                  />
                </div>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Quick amount per person">
                  {ADASHE_AMOUNT_PRESETS.map((preset) => {
                    const isSelected = formData.adasheContributionAmount === preset.value;
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => {
                          setError(null);
                          triggerHaptic("tap");
                          handleChange("adasheContributionAmount", preset.value);
                          setTickSeq((s) => s + 1);
                        }}
                        className={cn(
                          "cp-tactile-press rounded-full border px-3.5 py-1.5 text-xs font-bold tabular-nums transition-all",
                          isSelected
                            ? "border-primary bg-primary text-primary-foreground shadow-sm"
                            : "border-border bg-muted/40 text-muted-foreground hover:border-primary/40 hover:bg-accent hover:text-foreground"
                        )}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Between ₦1,000 and ₦500,000 per round (locked once everyone starts).
                </p>
              </div>

              {/* Adashe Number of People Tactile Stepper */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="adashe-members" className="text-sm font-semibold">
                    {t.numberOfPeopleLabel}
                  </Label>
                  <span
                    role="status"
                    aria-live="polite"
                    className={cn(
                      "text-xs font-semibold transition-colors",
                      boundaryHint ? "text-amber-600 dark:text-amber-400" : "font-medium text-muted-foreground"
                    )}
                  >
                    {boundaryHint === "min"
                      ? "Min 2 people"
                      : boundaryHint === "max"
                        ? "Max 20 people"
                        : "Including you · 2 to 20"}
                  </span>
                </div>

                <div className="space-y-3 rounded-2xl border bg-muted/25 p-3">
                  <div
                    className={cn(
                      "flex items-center justify-center gap-4",
                      isStepperBumping && "cp-adashe-bump"
                    )}
                  >
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-disabled={adasheMembers <= 2}
                      onClick={() => stepMembers(-1)}
                      aria-label="Decrease number of people"
                      className={cn(
                        "cp-tactile-press h-11 w-11 shrink-0 rounded-xl",
                        adasheMembers <= 2 && "border-border/60 bg-muted/50 text-muted-foreground opacity-55 hover:bg-muted/50"
                      )}
                    >
                      <Minus className="h-4 w-4" />
                    </Button>
                    <div
                      className={cn(
                        "flex min-w-[6.5rem] flex-col items-center justify-center text-center",
                        isCounterTicking && "cp-adashe-tick"
                      )}
                    >
                      <input
                        id="adashe-members"
                        name="adashe-members"
                        type="text"
                        inputMode="numeric"
                        role="spinbutton"
                        autoComplete="off"
                        maxLength={2}
                        aria-label={t.numberOfPeopleLabel}
                        aria-valuemin={2}
                        aria-valuemax={20}
                        aria-valuenow={adasheMembers}
                        value={memberDraft}
                        onFocus={() => setIsMemberFocused(true)}
                        onBlur={() => {
                          setIsMemberFocused(false);
                          commitMemberDraft(memberDraft, true);
                        }}
                        onChange={(event) => {
                          const digits = event.target.value.replace(/\D/g, "").slice(0, 2);
                          setError(null);
                          setBoundaryHint(null);
                          setMemberDraft(digits);
                          if (digits) {
                            const parsed = Math.trunc(Number(digits));
                            if (parsed >= 2 && parsed <= 20) {
                              handleChange("memberLimit", parsed);
                              setTickSeq((s) => s + 1);
                            }
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "ArrowUp") {
                            event.preventDefault();
                            stepMembers(1);
                          } else if (event.key === "ArrowDown") {
                            event.preventDefault();
                            stepMembers(-1);
                          } else if (event.key === "Home") {
                            event.preventDefault();
                            selectMemberPreset(2);
                          } else if (event.key === "End") {
                            event.preventDefault();
                            selectMemberPreset(20);
                          }
                        }}
                        className="w-16 rounded-lg bg-transparent text-center text-2xl font-extrabold leading-none text-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        {...fieldError("adashe-members")}
                      />
                      <span className="mt-1 block text-[11px] font-medium text-muted-foreground">
                        {t.peopleWord}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-disabled={adasheMembers >= 20}
                      onClick={() => stepMembers(1)}
                      aria-label="Increase number of people"
                      className={cn(
                        "cp-tactile-press h-11 w-11 shrink-0 rounded-xl",
                        adasheMembers >= 20 && "border-border/60 bg-muted/50 text-muted-foreground opacity-55 hover:bg-muted/50"
                      )}
                    >
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>

                  <div className="grid grid-cols-4 gap-2" role="group" aria-label="Quick member counts">
                    {ADASHE_MEMBER_PRESETS.map((count) => {
                      const isSelected = adasheMembers === count;
                      return (
                        <button
                          key={count}
                          type="button"
                          onClick={() => selectMemberPreset(count)}
                          className={cn(
                            "cp-tactile-press rounded-full border py-1.5 text-center text-xs font-bold tabular-nums transition-all",
                            isSelected
                              ? "border-primary bg-primary text-primary-foreground shadow-sm"
                              : "border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground"
                          )}
                        >
                          {count}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Adashe How Often */}
              <div className="space-y-2.5">
                <Label className="text-sm font-semibold">{t.howOftenLabel}</Label>
                <div
                  className="grid grid-cols-3 gap-2"
                  role="radiogroup"
                  aria-label="How often does everyone pay"
                >
                  {ADASHE_FREQUENCY_OPTIONS.map((option) => {
                    const selected = formData.adasheFrequency === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-selected={selected}
                        onClick={() => {
                          triggerHaptic("select");
                          handleChange("adasheFrequency", option.value);
                          setTickSeq((s) => s + 1);
                        }}
                        className="cp-tile-option cp-tactile-press flex flex-col items-center justify-center gap-0.5 px-2 py-3 text-center"
                      >
                        <span className="text-xs font-bold text-foreground sm:text-sm">
                          {t.frequencyLabel(option.value)}
                        </span>
                        <span className="text-[10.5px] text-muted-foreground">
                          {option.detail}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Adashe First Round Due Date */}
              <div className="space-y-2">
                <Label htmlFor="adashe-start-date" className="text-sm font-semibold">
                  {t.firstRoundDueLabel}
                </Label>
                <Input
                  id="adashe-start-date"
                  name="adashe-start-date"
                  type="date"
                  min={minToday}
                  value={formData.adasheStartDate}
                  onChange={(event) => handleChange("adasheStartDate", event.target.value)}
                  className="h-12 rounded-xl"
                  {...fieldError("adashe-start-date")}
                />
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick start dates">
                  {quickStartDates.map((chip) => {
                    const isSelected = formData.adasheStartDate === chip.value;
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => {
                          setError(null);
                          triggerHaptic("tap");
                          handleChange("adasheStartDate", chip.value);
                        }}
                        className={cn(
                          "cp-tactile-press rounded-full border px-3 py-1.5 text-xs font-semibold transition-all",
                          isSelected
                            ? "border-primary bg-primary text-primary-foreground shadow-sm"
                            : "border-border bg-muted/40 text-muted-foreground hover:border-primary/40 hover:bg-accent hover:text-foreground"
                        )}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Round 1 opens as soon as all {adasheMembers} {t.peopleWord} join and turns are set.
                </p>
              </div>

              {/* Live Plain-English Preview Card */}
              <div
                className={cn(
                  "relative overflow-hidden rounded-2xl border p-4 shadow-sm transition-colors",
                  hasAdashePreviewWarning
                    ? "border-amber-500/45 bg-gradient-to-br from-amber-500/12 via-destructive/5 to-card"
                    : "border-emerald-500/30 bg-gradient-to-br from-emerald-500/12 via-primary/8 to-card"
                )}
              >
                <div className="flex items-start gap-3">
                  <span
                    className={cn(
                      "grid h-10 w-10 shrink-0 place-items-center rounded-xl shadow-sm",
                      hasAdashePreviewWarning
                        ? "bg-amber-500 text-white"
                        : "bg-primary text-primary-foreground"
                    )}
                  >
                    {hasAdashePreviewWarning ? (
                      <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <Users className="h-5 w-5" aria-hidden="true" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-primary">
                        {t.howYourCircleWorks}
                      </p>
                      <button
                        type="button"
                        onClick={() => setExplainerOpen(true)}
                        className="cp-tactile-press inline-flex items-center gap-1 rounded-full bg-primary/12 px-2.5 py-1 text-[11px] font-bold text-primary transition-colors hover:bg-primary/20"
                      >
                        <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                        Watch 40s video
                      </button>
                    </div>
                    <p className="mt-1 text-sm font-bold leading-snug text-foreground">
                      {adashePot > 0 ? (
                        <span
                          key={`formula-${tickSeq}-${adasheMembers}-${adasheAmountNum}-${formData.adasheFrequency}`}
                          className="cp-adashe-tick inline-block"
                        >
                          {t.summaryFormula(
                            adasheMembers,
                            `₦${adasheAmountNum.toLocaleString("en-NG")}`,
                            t.frequencyAdverb(formData.adasheFrequency),
                            `₦${adashePayoutPreview.net.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`,
                            formatAdasheDuration(adasheMembers, formData.adasheFrequency)
                          )}
                        </span>
                      ) : (
                        "Enter an amount per person above to see your round pot."
                      )}
                    </p>
                    {hasAdashePreviewWarning ? (
                      <p
                        role="alert"
                        className="mt-2 flex items-start gap-1.5 rounded-xl border border-destructive/25 bg-destructive/10 px-2.5 py-1.5 text-xs font-semibold text-destructive"
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {adasheAmountOutOfRange
                            ? "Amount per person must be between ₦1,000 and ₦500,000."
                            : `Total pot (₦${adashePot.toLocaleString("en-NG")}) exceeds the ₦5,000,000 per-round cap. Lower the amount or number of people.`}
                        </span>
                      </p>
                    ) : (
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        {adashePayoutPreview.fee > 0 ? (
                          <>
                            Gross pot{" "}
                            <strong
                              key={`pot-${tickSeq}-${adashePot}`}
                              className="cp-adashe-tick inline-block text-foreground tabular-nums"
                            >
                              ₦{adashePot.toLocaleString("en-NG")}
                            </strong>{" "}
                            minus{" "}
                            <strong className="text-foreground tabular-nums">
                              {adashePayoutPreview.feePercent}% fee (₦{adashePayoutPreview.fee.toLocaleString("en-NG", { maximumFractionDigits: 2 })}
                              {adashePayoutPreview.isCapped ? " capped" : ""})
                            </strong>{" "}
                            · In-app CollectiPay wallet payments only.
                          </>
                        ) : (
                          "0% payout fee · In-app CollectiPay wallet payments go straight to each round’s recipient wallet the moment everyone pays."
                        )}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Savings Goal + Quick Presets */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="group-goal" className="text-sm font-semibold">
                    Savings goal
                  </Label>
                  {formattedGoal && (
                    <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-primary tabular-nums">
                      {formattedGoal}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-base font-bold text-primary"
                  >
                    ₦
                  </span>
                  <Input
                    id="group-goal"
                    name="group-goal"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="250,000"
                    required
                    value={formatAmountInputDisplay(formData.targetAmount)}
                    onChange={(event) =>
                      applyFormattedAmountChange(event.target, (sanitized) =>
                        handleChange("targetAmount", sanitized)
                      )
                    }
                    className="h-12 rounded-xl pl-9 text-base font-semibold tabular-nums"
                    {...fieldError("group-goal")}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick goal amounts">
                  {GOAL_PRESETS.map((preset) => {
                    const isSelected = formData.targetAmount === preset.value;
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => {
                          setError(null);
                          handleChange("targetAmount", preset.value);
                        }}
                        className={cn(
                          "rounded-full border px-3 py-1.5 text-xs font-semibold tabular-nums transition-all",
                          isSelected
                            ? "border-primary bg-primary text-primary-foreground shadow-sm"
                            : "border-border bg-muted/40 text-muted-foreground hover:border-primary/40 hover:bg-accent hover:text-foreground"
                        )}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom Native Contribution Frequency Selector */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-semibold">Contribution frequency</Label>
                  <span className="text-xs font-medium capitalize text-muted-foreground">
                    {formData.frequency}
                  </span>
                </div>
                <div
                  className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
                  role="radiogroup"
                  aria-label="Contribution frequency"
                >
                  {FREQUENCY_OPTIONS.map((option) => {
                    const Icon = option.icon;
                    const selected = formData.frequency === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-selected={selected}
                        onClick={() => handleChange("frequency", option.value)}
                        className="cp-tile-option flex flex-col items-start gap-2 p-3 text-left"
                      >
                        <div className="flex w-full items-center justify-between">
                          <span
                            className={cn(
                              "grid h-8 w-8 place-items-center rounded-lg",
                              selected
                                ? "bg-primary text-primary-foreground"
                                : "bg-accent text-primary"
                            )}
                          >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          {selected && (
                            <span className="grid h-5 w-5 place-items-center rounded-full bg-primary text-primary-foreground">
                              <Check className="h-3 w-3" aria-hidden="true" />
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="block text-sm font-bold leading-tight text-foreground">
                            {option.label}
                          </span>
                          <span className="mt-0.5 block text-[11px] leading-tight text-muted-foreground">
                            {option.detail}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* Custom Native Category Picker (standard pools only — Adashe circles don't use categories) */}
          {!isAdashe && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-sm font-semibold">Category</Label>
              <button
                type="button"
                onClick={() => {
                  setCategoryQuery("");
                  setCategorySheetOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-xs font-semibold text-primary hover:bg-accent/80"
              >
                <Grid2x2 className="h-3.5 w-3.5" aria-hidden="true" />
                All {CATEGORIES.length} categories
              </button>
            </div>
            <div
              className="grid grid-cols-2 gap-2 sm:grid-cols-4"
              role="radiogroup"
              aria-label="Group category"
            >
              {visibleCategories.map((cat) => {
                const selected = formData.category === cat.value;
                return (
                  <button
                    key={cat.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-selected={selected}
                    onClick={() => handleChange("category", cat.value)}
                    className="cp-tile-option flex items-center gap-2.5 px-3 py-2.5 text-left"
                  >
                    <span
                      className={cn(
                        "grid h-8 w-8 shrink-0 place-items-center rounded-lg",
                        selected
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-foreground"
                      )}
                    >
                      <CategoryIcon category={cat.value} size={16} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">
                      {cat.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          )}

          {/* Smart AI Title & Description Banner (standard pools only — Adashe keeps inline AI title/description buttons) */}
          {!isAdashe && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/20 bg-gradient-to-r from-primary/8 via-accent/35 to-primary/5 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-foreground sm:text-sm">
                    Need help writing your title or description?
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    AI can craft or polish both from your category{coverPreviewUrl ? ", cover photo," : ""} or a short note.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openAiAssistant("both")}
                className="h-9 shrink-0 gap-1.5 rounded-xl border-primary/30 bg-background font-semibold text-primary hover:bg-primary/10"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Write with AI
              </Button>
            </div>
          )}

          {/* Expandable Schedule, Suggested Share & Rules */}
          <details ref={advanced} className="overflow-hidden rounded-2xl border bg-muted/20">
            <summary className="app-disclosure px-4">
              <span className="flex items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent text-primary">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                </span>
                <span>
                  <span className="block font-semibold text-foreground">
                    {isAdashe ? "Customize circle (cover photo & house rules)" : "Per-member amount, timeline & rules"}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {isAdashe
                      ? coverPreviewUrl && formData.description.trim()
                        ? "Cover photo & note added"
                        : coverPreviewUrl
                          ? "Cover photo added"
                          : formData.description.trim()
                            ? "Custom note added"
                            : "Optional · Add a cover photo, welcome note, or house rules"
                      : `Optional · ${
                          formData.contributionAmount
                            ? `₦${Number(formData.contributionAmount).toLocaleString()} / member`
                            : "Flexible amounts"
                        } · ${formData.endDate ? `Ends ${formData.endDate}` : "Open-ended"}`}
                  </span>
                </span>
              </span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>

            <div className="space-y-4 border-t bg-card p-4">
              {isAdashe && coverUploaderSection}
              {!isAdashe && (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="group-amount" className="text-sm font-semibold">
                      Suggested amount per member (₦){" "}
                      <span className="font-normal text-muted-foreground">· Optional</span>
                    </Label>
                    <div className="relative">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-muted-foreground"
                      >
                        ₦
                      </span>
                      <Input
                        id="group-amount"
                        name="group-amount"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="e.g. 25,000"
                        value={formatAmountInputDisplay(formData.contributionAmount)}
                        onChange={(event) =>
                          applyFormattedAmountChange(event.target, (sanitized) =>
                            handleChange("contributionAmount", sanitized)
                          )
                        }
                        className="h-11 rounded-xl pl-8 tabular-nums"
                        {...fieldError("group-amount")}
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="min-w-0 space-y-2">
                      <Label htmlFor="group-start" className="text-sm font-semibold">
                        Start date <span className="font-normal text-muted-foreground">· Optional</span>
                      </Label>
                      <Input
                        id="group-start"
                        type="date"
                        value={formData.startDate}
                        onChange={(event) => handleChange("startDate", event.target.value)}
                        className="h-11 rounded-xl"
                      />
                    </div>
                    <div className="min-w-0 space-y-2">
                      <Label htmlFor="group-end" className="text-sm font-semibold">
                        Target date <span className="font-normal text-muted-foreground">· Optional</span>
                      </Label>
                      <Input
                        id="group-end"
                        name="group-end"
                        type="date"
                        min={formData.startDate || undefined}
                        value={formData.endDate}
                        onChange={(event) => handleChange("endDate", event.target.value)}
                        className="h-11 rounded-xl"
                        {...fieldError("group-end")}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[11px] font-medium text-muted-foreground">
                      Quick target:
                    </span>
                    {[
                      { label: "+30 days", days: 30 },
                      { label: "+90 days", days: 90 },
                      { label: "+6 months", days: 180 },
                      { label: "+1 year", days: 365 },
                    ].map((d) => (
                      <button
                        key={d.label}
                        type="button"
                        onClick={() => handleChange("endDate", addDaysToIso(formData.startDate, d.days))}
                        className="rounded-full border border-border bg-muted/40 px-2.5 py-1 text-[11px] font-semibold text-muted-foreground hover:border-primary/40 hover:bg-accent hover:text-primary"
                      >
                        {d.label}
                      </button>
                    ))}
                    {formData.endDate && (
                      <button
                        type="button"
                        onClick={() => handleChange("endDate", "")}
                        className="rounded-full px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </>
              )}

              <div className="space-y-2">
                {(() => {
                  const descLen = visibleDescriptionLength(formData.description);
                  const liveDescHint = getLiveGroupDescriptionHint(formData.description);
                  const isOverDescLimit = descLen > GROUP_DESCRIPTION_MAX_LENGTH;
                  return (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Label htmlFor="group-description" className="text-sm font-semibold">
                          Description or house rules{" "}
                          <span className="font-normal text-muted-foreground">· Optional</span>
                        </Label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openAiAssistant("description")}
                            className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/8 px-2.5 py-1 text-[11px] font-bold text-primary transition-colors hover:bg-primary/15"
                          >
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                            {formData.description.trim() ? "Optimize with AI" : "AI description"}
                          </button>
                          <span
                            className={cn(
                              "text-xs font-semibold tabular-nums",
                              isOverDescLimit
                                ? "text-destructive"
                                : descLen >= GROUP_DESCRIPTION_MAX_LENGTH - 50
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-muted-foreground"
                            )}
                          >
                            {descLen}/{GROUP_DESCRIPTION_MAX_LENGTH}
                          </span>
                        </div>
                      </div>
                      <Textarea
                        id="group-description"
                        name="group-description"
                        rows={4}
                        maxLength={GROUP_DESCRIPTION_SOFT_INPUT_CAP * 2}
                        placeholder="Share contribution expectations, payout goals, or deadlines for members..."
                        className={cn(
                          "rounded-xl text-base md:text-sm",
                          (isOverDescLimit || liveDescHint) &&
                            "border-amber-500/70 focus-visible:ring-amber-500/40"
                        )}
                        value={formData.description}
                        onChange={(event) =>
                          handleChange("description", cleanGroupDescriptionInput(event.target.value))
                        }
                        {...fieldError("group-description")}
                      />
                      <p className="text-[11px] text-muted-foreground">
                        Up to {GROUP_DESCRIPTION_MAX_LENGTH} characters (max {GROUP_DESCRIPTION_MAX_LINES} lines) · Plain text, numbers, basic punctuation &amp; emojis allowed — no website links or HTML tags.
                      </p>
                      {liveDescHint && error?.field !== "group-description" && (
                        <p
                          role="status"
                          className={cn(
                            "text-xs font-medium",
                            isOverDescLimit ? "text-destructive" : "text-amber-600 dark:text-amber-400"
                          )}
                        >
                          {liveDescHint}
                        </p>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
          </details>

          {error && (
            <p
              id="group-goal-error"
              role="alert"
              className="rounded-xl border border-destructive/25 bg-destructive/10 px-3.5 py-2.5 text-sm font-medium text-destructive"
            >
              {error.message}
            </p>
          )}
        </CardContent>

        <CardFooter className="group-form-actions flex items-center justify-between gap-3">
          <div className="hidden items-center gap-2 text-xs text-muted-foreground sm:flex">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-primary">
              {isAdashe ? <Repeat className="h-3.5 w-3.5" aria-hidden="true" /> : <CategoryIcon category={formData.category} size={14} />}
            </span>
            <span>
              <strong className="text-foreground">{isAdashe ? t.term : getCategoryLabel(formData.category)}</strong> ·{" "}
              <span className="capitalize">
                {isAdashe ? t.frequencyLabel(formData.adasheFrequency) : formData.frequency}
              </span>
            </span>
          </div>
          <Button
            type="submit"
            disabled={isCompressingCover}
            className="cp-tactile-press h-12 w-full gap-2 rounded-xl font-semibold sm:w-auto sm:px-6"
          >
            {isCompressingCover
              ? "Optimizing photo…"
              : isAdashe
                ? "Choose turn order"
                : "Continue to settings"}{" "}
            <ArrowRight size={16} aria-hidden="true" />
          </Button>
        </CardFooter>
      </form>

      {/* Full Native Category Picker Sheet */}
      <Dialog open={categorySheetOpen} onOpenChange={setCategorySheetOpen}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-lg rounded-2xl p-0 overflow-hidden">
          <DialogHeader className="border-b bg-muted/30 px-5 pb-4 pt-5">
            <DialogTitle>Choose group category</DialogTitle>
            <DialogDescription>
              Categorizing helps members understand your pool at a glance.
            </DialogDescription>
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={categoryQuery}
                onChange={(e) => setCategoryQuery(e.target.value)}
                placeholder="Search categories (e.g. Wedding, Housing, Business)..."
                className="h-11 rounded-xl pl-9"
              />
            </div>
          </DialogHeader>
          <div className="grid max-h-[55dvh] grid-cols-2 gap-2 overflow-y-auto p-4 sm:grid-cols-3">
            {filteredCategories.map((cat) => {
              const selected = formData.category === cat.value;
              return (
                <button
                  key={cat.value}
                  type="button"
                  data-selected={selected}
                  onClick={() => {
                    handleChange("category", cat.value);
                    setCategorySheetOpen(false);
                  }}
                  className="cp-tile-option flex items-center gap-2.5 px-3 py-2.5 text-left"
                >
                  <span
                    className={cn(
                      "grid h-8 w-8 shrink-0 place-items-center rounded-lg",
                      selected
                        ? "bg-primary text-primary-foreground"
                        : "bg-accent text-primary"
                    )}
                  >
                    <CategoryIcon category={cat.value} size={16} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">
                    {cat.label}
                  </span>
                  {selected && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                </button>
              );
            })}
            {filteredCategories.length === 0 && (
              <p className="col-span-full py-8 text-center text-sm text-muted-foreground">
                No categories match "{categoryQuery}".
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Interactive 40s Adashe Motion Explainer Modal */}
      <Dialog open={explainerOpen} onOpenChange={setExplainerOpen}>
        <DialogContent className="max-h-[94dvh] w-[calc(100vw-1rem)] max-w-4xl overflow-y-auto rounded-3xl px-3 pb-3 pt-12 sm:px-5 sm:pb-5 sm:pt-12">
          <DialogHeader className="sr-only">
            <DialogTitle>How Adashe Works on CollectiPay</DialogTitle>
            <DialogDescription>
              Watch a 40-second interactive motion explainer on how rotational savings work safely on CollectiPay.
            </DialogDescription>
          </DialogHeader>
          {explainerOpen && (
            <AdasheHowItWorksVideo
              lang={lang}
              onLangChange={setLang}
              allowExpand={false}
              onStartCtaClick={() => setExplainerOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>

      <AiGroupCopyDialog
        open={aiDialogOpen}
        onOpenChange={setAiDialogOpen}
        initialTarget={aiTarget}
        isAdashe={isAdashe}
        category={isAdashe ? "personal" : formData.category}
        draftName={formData.name}
        draftDescription={formData.description}
        targetAmount={isAdashe ? String(adashePot || "") : formData.targetAmount}
        contributionAmount={isAdashe ? formData.adasheContributionAmount : formData.contributionAmount}
        frequency={isAdashe ? formData.adasheFrequency : formData.frequency}
        endDate={isAdashe ? "" : formData.endDate}
        coverPreviewUrl={coverPreviewUrl}
        onApplyTitle={(title) => {
          setError(null);
          handleChange("name", title);
        }}
        onApplyDescription={(description) => {
          setError(null);
          handleChange("description", description);
          if (advanced.current) {
            advanced.current.open = true;
          }
        }}
      />
    </>
  );
}
