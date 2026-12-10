import { useEffect, useState } from "react";
import {
  Check,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Sparkles,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  cleanGroupNameInput,
  GROUP_NAME_MAX_LENGTH,
  visibleGroupNameLength,
} from "@/lib/groupName";
import {
  cleanGroupDescriptionInput,
  GROUP_DESCRIPTION_MAX_LENGTH,
  visibleDescriptionLength,
} from "@/lib/groupDescription";
import { getCategoryLabel } from "@/services/supabase/groupEnhancementService";
import {
  generateAiGroupCopy,
  type AiCopyTarget,
  type AiCopyTone,
  type AiGroupCopyResponse,
} from "@/services/supabase/aiGroupCopyService";

const TONE_OPTIONS: Array<{ value: AiCopyTone; label: string }> = [
  { value: "warm", label: "Warm & friendly" },
  { value: "professional", label: "Professional" },
  { value: "faith", label: "Faith & community" },
  { value: "celebratory", label: "Celebratory" },
];

interface AiGroupCopyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTarget: AiCopyTarget;
  isAdashe?: boolean;
  category: string;
  draftName: string;
  draftDescription: string;
  targetAmount: string;
  contributionAmount: string;
  frequency: string;
  endDate: string;
  coverPreviewUrl?: string | null;
  onApplyTitle: (title: string) => void;
  onApplyDescription: (description: string) => void;
}

export function AiGroupCopyDialog({
  open,
  onOpenChange,
  initialTarget,
  isAdashe = false,
  category,
  draftName,
  draftDescription,
  targetAmount,
  contributionAmount,
  frequency,
  endDate,
  coverPreviewUrl,
  onApplyTitle,
  onApplyDescription,
}: AiGroupCopyDialogProps) {
  const [target, setTarget] = useState<AiCopyTarget>(initialTarget);
  const [tone, setTone] = useState<AiCopyTone>("warm");
  const [hint, setHint] = useState("");
  const [useCoverPhoto, setUseCoverPhoto] = useState(Boolean(coverPreviewUrl));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AiGroupCopyResponse | null>(null);
  const [appliedTitle, setAppliedTitle] = useState<string | null>(null);
  const [appliedDescription, setAppliedDescription] = useState<string | null>(null);
  const [seenTitles, setSeenTitles] = useState<string[]>([]);
  const [seenDescriptions, setSeenDescriptions] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setTarget(initialTarget);
    setUseCoverPhoto(Boolean(coverPreviewUrl));
    setError(null);
    setResult(null);
    setAppliedTitle(null);
    setAppliedDescription(null);
    setSeenTitles([]);
    setSeenDescriptions([]);
  }, [open, initialTarget, coverPreviewUrl]);

  // Reset unseen-history whenever context controls change so the user gets top options for the new angle
  useEffect(() => {
    setSeenTitles([]);
    setSeenDescriptions([]);
  }, [category, tone, target, hint]);

  const categoryLabel = getCategoryLabel(category);
  const numericGoal = Number(targetAmount);
  const formattedGoal =
    Number.isFinite(numericGoal) && numericGoal > 0
      ? `₦${numericGoal.toLocaleString("en-NG")}`
      : null;

  const hasDraft = Boolean(
    (target !== "description" && draftName.trim()) ||
      (target !== "title" && draftDescription.trim())
  );

  const runGenerate = async (overrideTarget?: AiCopyTarget) => {
    if (loading) return;
    const activeTarget = overrideTarget ?? target;
    setLoading(true);
    setError(null);
    try {
      const response = await generateAiGroupCopy({
        target: activeTarget,
        category,
        categoryLabel,
        draftName: draftName.trim() || undefined,
        draftDescription: draftDescription.trim() || undefined,
        hint: hint.trim() || undefined,
        tone,
        targetAmount: targetAmount || undefined,
        contributionAmount: contributionAmount || undefined,
        frequency: frequency || undefined,
        endDate: endDate || undefined,
        coverImageDataUrl: useCoverPhoto && coverPreviewUrl ? coverPreviewUrl : undefined,
        excludeTitles: seenTitles.length > 0 ? seenTitles : undefined,
        excludeDescriptions: seenDescriptions.length > 0 ? seenDescriptions : undefined,
      });
      setResult(response);
      if (response.titles.length > 0) {
        setSeenTitles((prev) => [...new Set([...prev, ...response.titles])].slice(-24));
      }
      if (response.descriptions.length > 0) {
        setSeenDescriptions((prev) => [...new Set([...prev, ...response.descriptions])].slice(-18));
      }
      setAppliedTitle(null);
      setAppliedDescription(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Couldn’t generate suggestions right now.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectTitle = (title: string) => {
    const clean = cleanGroupNameInput(title);
    onApplyTitle(clean);
    setAppliedTitle(title);
    toast.success("Group title applied");
    if (target === "title") {
      onOpenChange(false);
    }
  };

  const handleSelectDescription = (description: string) => {
    const clean = cleanGroupDescriptionInput(description);
    onApplyDescription(clean);
    setAppliedDescription(description);
    toast.success("Group description applied");
    if (target === "description") {
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1.25rem)] max-w-xl overflow-y-auto rounded-2xl p-0">
        <DialogHeader className="border-b bg-gradient-to-br from-emerald-500/10 via-accent/30 to-background px-5 pb-4 pt-5 text-left">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <DialogTitle className="text-base font-bold">
                {isAdashe ? "AI Circle Writing Assistant" : "AI Group Writing Assistant"}
              </DialogTitle>
              <DialogDescription className="text-xs">
                {isAdashe
                  ? "Generate or polish your Adashe circle title and house rules from your circle details, photo, or notes."
                  : "Generate or optimize your group title and description from your category, photo, or quick notes."}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 p-5">
          {/* Target Mode Switcher */}
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-muted/60 p-1" role="group" aria-label="What to generate">
            {(
              [
                ["both", "Title & Description"],
                ["title", "Title only"],
                ["description", "Description only"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                disabled={loading}
                onClick={() => setTarget(mode)}
                className={cn(
                  "rounded-lg px-2 py-2 text-xs font-semibold transition-all",
                  target === mode
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Active Context Badges */}
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {isAdashe ? (
              <span className="rounded-full border border-border bg-muted/40 px-2.5 py-1 font-semibold text-foreground">
                Adashe Circle
              </span>
            ) : (
              <span className="rounded-full border border-border bg-muted/40 px-2.5 py-1 font-semibold text-foreground">
                Category: {categoryLabel}
              </span>
            )}
            {formattedGoal && (
              <span className="rounded-full border border-border bg-muted/40 px-2.5 py-1 font-semibold text-foreground tabular-nums">
                {isAdashe ? "Pot per round:" : "Goal:"} {formattedGoal}
              </span>
            )}
            {coverPreviewUrl && (
              <button
                type="button"
                onClick={() => setUseCoverPhoto((prev) => !prev)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold transition-colors",
                  useCoverPhoto
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border bg-muted/30 text-muted-foreground"
                )}
              >
                <ImageIcon className="h-3 w-3" aria-hidden="true" />
                {useCoverPhoto ? "Using cover photo ✓" : "Include cover photo"}
              </button>
            )}
          </div>

          {/* Optional Organizer Info */}
          <div className="space-y-1.5">
            <Label htmlFor="ai-group-hint" className="text-xs font-semibold">
              What is this pool for?{" "}
              <span className="font-normal text-muted-foreground">· Optional quick info</span>
            </Label>
            <Textarea
              id="ai-group-hint"
              rows={2}
              maxLength={300}
              disabled={loading}
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              placeholder={
                hasDraft
                  ? "Optional extra details (AI will also optimize what you already typed)…"
                  : "e.g. Umar & Aisha's wedding in Kano, borehole project for our street, staff retreat…"
              }
              className="rounded-xl text-sm"
            />
          </div>

          {/* Tone Selector */}
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-foreground">Tone</span>
            <div className="flex flex-wrap gap-1.5">
              {TONE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={loading}
                  onClick={() => setTone(opt.value)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
                    tone === opt.value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Action Button */}
          <Button
            type="button"
            disabled={loading}
            onClick={() => void runGenerate()}
            className="h-11 w-full gap-2 rounded-xl font-semibold"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {useCoverPhoto && coverPreviewUrl
                  ? "Reading your cover photo & writing…"
                  : "Writing suggestions…"}
              </>
            ) : result ? (
              <>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Generate fresh options
              </>
            ) : (
              <>
                <Wand2 className="h-4 w-4" aria-hidden="true" />
                {hasDraft ? "Optimize with AI" : "Generate with AI"}
              </>
            )}
          </Button>

          {error && (
            <p
              role="alert"
              className="rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive"
            >
              {error}
            </p>
          )}

          {/* Suggestions Output */}
          {result && (
            <div className="space-y-4 border-t pt-4">
              {result.notice && (
                <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                  {result.notice}
                </p>
              )}

              {result.titles.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Suggested Titles
                    </h4>
                    <span className="text-[11px] text-muted-foreground">
                      Tap one to use · Max {GROUP_NAME_MAX_LENGTH} chars
                    </span>
                  </div>
                  <div className="space-y-2">
                    {result.titles.map((title, idx) => {
                      const isApplied = appliedTitle === title;
                      const len = visibleGroupNameLength(title);
                      return (
                        <div
                          key={`title-${idx}-${title}`}
                          className={cn(
                            "flex items-center justify-between gap-3 rounded-xl border p-3 transition-colors",
                            isApplied
                              ? "border-primary bg-primary/5"
                              : "border-border bg-card hover:border-primary/40"
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-foreground">{title}</p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                              {len}/{GROUP_NAME_MAX_LENGTH} characters
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant={isApplied ? "default" : "outline"}
                            className="h-8 shrink-0 gap-1 rounded-lg px-3 text-xs font-semibold"
                            onClick={() => handleSelectTitle(title)}
                          >
                            {isApplied ? (
                              <>
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                Applied
                              </>
                            ) : (
                              "Use"
                            )}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {result.descriptions.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Suggested Descriptions
                    </h4>
                    <span className="text-[11px] text-muted-foreground">
                      Tap one to use · Max {GROUP_DESCRIPTION_MAX_LENGTH} chars
                    </span>
                  </div>
                  <div className="space-y-2">
                    {result.descriptions.map((desc, idx) => {
                      const isApplied = appliedDescription === desc;
                      const len = visibleDescriptionLength(desc);
                      return (
                        <div
                          key={`desc-${idx}`}
                          className={cn(
                            "space-y-2 rounded-xl border p-3 transition-colors",
                            isApplied
                              ? "border-primary bg-primary/5"
                              : "border-border bg-card hover:border-primary/40"
                          )}
                        >
                          <p className="whitespace-pre-line text-xs leading-relaxed text-foreground">
                            {desc}
                          </p>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-muted-foreground tabular-nums">
                              {len}/{GROUP_DESCRIPTION_MAX_LENGTH} characters
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              variant={isApplied ? "default" : "outline"}
                              className="h-7 shrink-0 gap-1 rounded-lg px-3 text-xs font-semibold"
                              onClick={() => handleSelectDescription(desc)}
                            >
                              {isApplied ? (
                                <>
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                  Applied
                                </>
                              ) : (
                                "Use description"
                              )}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-muted-foreground">
                <span>
                  {result.source === "gemini"
                    ? `Powered by Gemini AI${result.usedImage ? " · Cover photo analyzed" : ""}`
                    : result.quotaReached
                      ? "Curated CollectiPay suggestions · Hourly live AI limit reached"
                      : "Curated CollectiPay suggestions"}
                </span>
                {appliedTitle || appliedDescription ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 rounded-lg px-3 text-xs font-semibold"
                    onClick={() => onOpenChange(false)}
                  >
                    Done
                  </Button>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
