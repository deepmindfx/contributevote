import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Flame,
  Image as ImageIcon,
  Maximize2,
  Megaphone,
  Palette,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useGroupCoverState } from "@/hooks/useGroupCoverUrl";
import { getCategoryLabel } from "@/services/supabase/groupEnhancementService";
import type {
  AdasheCircle,
  AdasheGroupSummary,
} from "@/services/supabase/adasheService";
import {
  ADASHE_FLYER_ASPECTS,
  ADASHE_FLYER_PACKS,
  ADASHE_FLYER_TEMPLATES,
  buildAdashePromoCaption,
  createBrandAdFlyerConfig,
  exportAdasheFlyerPdf,
  getTemplatesByPack,
  isViralFlyerTemplate,
  renderAdasheFlyer,
  type AdasheFlyerAspectId,
  type AdasheFlyerConfig,
  type AdasheFlyerMode,
  type AdasheFlyerPackId,
  type AdasheFlyerTemplateId,
  type RenderedAdasheFlyer,
} from "./adasheFlyerRenderer";
import { triggerHaptic } from "@/lib/haptics";
import { AdasheLanguageSwitcher } from "./AdasheLanguageSwitcher";
import { useAdasheLanguage, type AdasheLanguageCode } from "@/lib/adasheI18n";
import { cn } from "@/lib/utils";

interface AdasheFlyerStudioInnerProps {
  mode: AdasheFlyerMode;
  group?: AdasheGroupSummary;
  circle?: AdasheCircle;
  spotsFilled?: number;
  organizerName?: string;
  defaultPack?: AdasheFlyerPackId;
  defaultTemplate?: AdasheFlyerTemplateId;
  defaultAspect?: AdasheFlyerAspectId;
  initialLanguage?: AdasheLanguageCode;
  triggerLabel?: string;
  triggerVariant?: "default" | "outline" | "secondary" | "ghost";
  triggerClassName?: string;
  triggerIcon?: "sparkles" | "megaphone";
}

function AdasheFlyerStudioBase({
  mode,
  group,
  circle,
  spotsFilled = 1,
  organizerName,
  defaultPack,
  defaultTemplate,
  defaultAspect = "story",
  initialLanguage,
  triggerLabel,
  triggerVariant = "outline",
  triggerClassName,
  triggerIcon = "sparkles",
}: AdasheFlyerStudioInnerProps) {
  const { lang, setLang, t } = useAdasheLanguage(mode === "circle" ? group?.id : null);
  const [open, setOpen] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);

  const resolvedInitialTemplate: AdasheFlyerTemplateId =
    defaultTemplate ||
    (defaultPack === "luxe"
      ? "evergreen"
      : defaultPack === "viral"
        ? "december_japa"
        : mode === "brand"
          ? "december_japa"
          : "evergreen");

  const resolvedInitialPack: AdasheFlyerPackId =
    defaultPack || (isViralFlyerTemplate(resolvedInitialTemplate) ? "viral" : "luxe");

  const [pack, setPack] = useState<AdasheFlyerPackId>(resolvedInitialPack);
  const [template, setTemplate] = useState<AdasheFlyerTemplateId>(resolvedInitialTemplate);
  // Phone 9:16 is the default aspect ratio for WhatsApp Status & phone sharing
  const [aspect, setAspect] = useState<AdasheFlyerAspectId>(defaultAspect);
  const [presetIndex, setPresetIndex] = useState<number>(0);
  const [luxeCustomHeadline, setLuxeCustomHeadline] = useState<string>("");
  const [viralCustomHook, setViralCustomHook] = useState<string>("");
  const [ctaNote, setCtaNote] = useState<string>("");

  const [showSpotsBadge, setShowSpotsBadge] = useState<boolean>(true);
  const [showOrganizer, setShowOrganizer] = useState<boolean>(Boolean(organizerName));
  const prevOrganizerRef = useRef<string | undefined>(organizerName);
  useEffect(() => {
    const prev = prevOrganizerRef.current;
    if (organizerName && !prev) {
      setShowOrganizer(true);
    } else if (!organizerName && prev) {
      setShowOrganizer(false);
    }
    prevOrganizerRef.current = organizerName;
  }, [organizerName]);
  const [useCoverPhoto, setUseCoverPhoto] = useState<boolean>(Boolean(group?.cover_image_url));
  const prevCoverRef = useRef<string | null | undefined>(group?.cover_image_url);
  useEffect(() => {
    const nextCover = group?.cover_image_url || null;
    if (nextCover !== (prevCoverRef.current || null)) {
      prevCoverRef.current = nextCover;
      setUseCoverPhoto(Boolean(nextCover));
    }
  }, [group?.cover_image_url]);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [sharing, setSharing] = useState(false);
  const sharingRef = useRef(false);
  const [copiedCaption, setCopiedCaption] = useState(false);
  const copiedCaptionTimerRef = useRef<number | null>(null);
  const lastSyncedInitialLangRef = useRef<AdasheLanguageCode | undefined>(initialLanguage);

  useEffect(() => {
    return () => {
      if (copiedCaptionTimerRef.current !== null) {
        window.clearTimeout(copiedCaptionTimerRef.current);
        copiedCaptionTimerRef.current = null;
      }
    };
  }, []);

  // Sync only if parent explicitly switched initialLanguage prop before opening (never clobber user's saved language on reopen)
  useEffect(() => {
    if (
      open &&
      initialLanguage &&
      initialLanguage !== lastSyncedInitialLangRef.current &&
      initialLanguage !== lang
    ) {
      lastSyncedInitialLangRef.current = initialLanguage;
      setLang(initialLanguage);
    } else if (!open && initialLanguage) {
      // Keep tracking when closed so parent changes while closed still apply on next open
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialLanguage]);

  const { url: coverUrl, loading: coverLoading } = useGroupCoverState(
    open && mode === "circle" ? group?.cover_image_url || null : null
  );

  const [rendered, setRendered] = useState<RenderedAdasheFlyer | null>(null);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState(false);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const isViral = isViralFlyerTemplate(template);
  const activeViralCopy = isViral ? t.flyerViralPacks[template] : null;
  const activeCustomOverride = isViral ? viralCustomHook : luxeCustomHeadline;

  const defaultLuxeHeadline = useMemo(() => {
    if (mode === "brand") return t.flyerBrandHeadline;
    return t.flyerHeadlines[presetIndex] || t.flyerHeadlines[0];
  }, [mode, presetIndex, t.flyerBrandHeadline, t.flyerHeadlines]);

  const effectiveLuxeHeadline = luxeCustomHeadline.trim() || defaultLuxeHeadline;

  const joinLink = useMemo(() => {
    const origin =
      typeof window !== "undefined" ? window.location.origin : "https://collectipay.com.ng";
    if (mode === "brand" || !group) {
      return `${origin}/create-group?type=adashe`;
    }
    return `${origin}/join/${group.id}`;
  }, [group, mode]);

  const config = useMemo<AdasheFlyerConfig>(() => {
    const resolvedHeadline = isViral ? viralCustomHook.trim() : effectiveLuxeHeadline;
    if (mode === "brand" || !group || !circle) {
      return createBrandAdFlyerConfig({
        template,
        aspect,
        language: lang,
        headline: resolvedHeadline,
        ctaNote,
      });
    }

    return {
      mode: "circle",
      groupId: group.id,
      groupName: group.name,
      description: group.description,
      categoryLabel: getCategoryLabel(group.category),
      organizerName: organizerName || undefined,
      coverUrl,
      joinLink,
      contributionAmount: Number(circle.contribution_amount || 0),
      memberLimit: Number(circle.member_limit || 5),
      spotsFilled,
      potAmount: Number(circle.pot_amount || 0),
      frequency: circle.frequency,
      startDate: circle.start_date,
      gracePeriodHours: Number(circle.grace_period_hours || 48),
      payoutOrderMode: circle.payout_order_mode,
      feePercent: Number(circle.fee_percent_snapshot ?? 0),
      feeCap: Number(circle.fee_cap_snapshot ?? 0),
      template,
      aspect,
      language: lang,
      headline: resolvedHeadline,
      ctaNote,
      showSpotsBadge,
      showOrganizer,
      useCoverPhoto: useCoverPhoto && Boolean(coverUrl),
    };
  }, [
    aspect,
    circle,
    coverUrl,
    ctaNote,
    effectiveLuxeHeadline,
    group,
    isViral,
    joinLink,
    lang,
    mode,
    organizerName,
    showOrganizer,
    showSpotsBadge,
    spotsFilled,
    template,
    useCoverPhoto,
    viralCustomHook,
  ]);

  const promoCaption = useMemo(() => buildAdashePromoCaption(config), [config]);

  useEffect(() => {
    if (!open) return;
    if (mode === "circle" && useCoverPhoto && group?.cover_image_url && coverLoading) return;

    let cancelled = false;
    setRendering(true);
    setRenderError(false);

    const timer = window.setTimeout(() => {
      void renderAdasheFlyer(config)
        .then((result) => {
          if (cancelled) return;
          setRendered(result);
          setRendering(false);
        })
        .catch((err) => {
          console.error("Failed to render Adashe flyer:", err);
          if (cancelled) return;
          setRenderError(true);
          setRendering(false);
        });
    }, 70);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [config, coverLoading, group?.cover_image_url, mode, open, useCoverPhoto]);

  const drawPreviewToCanvas = useCallback(
    (preview: HTMLCanvasElement | null, flyer: RenderedAdasheFlyer | null) => {
      if (!preview || !flyer) return;
      preview.width = flyer.width;
      preview.height = flyer.height;
      const ctx = preview.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, preview.width, preview.height);
      ctx.drawImage(flyer.canvas, 0, 0);
    },
    []
  );

  const handlePreviewCanvasRef = useCallback(
    (node: HTMLCanvasElement | null) => {
      previewCanvasRef.current = node;
      drawPreviewToCanvas(node, rendered);
    },
    [drawPreviewToCanvas, rendered]
  );

  useEffect(() => {
    if (!open) return;
    drawPreviewToCanvas(previewCanvasRef.current, rendered);
  }, [drawPreviewToCanvas, open, rendered]);

  const handlePackSelect = (nextPack: AdasheFlyerPackId) => {
    triggerHaptic("tap");
    setPack(nextPack);
    const list = getTemplatesByPack(nextPack);
    if (!list.some((item) => item.id === template) && list[0]) {
      setTemplate(list[0].id);
    }
  };

  const handleTemplateSelect = (nextTemplate: AdasheFlyerTemplateId) => {
    triggerHaptic("tap");
    setTemplate(nextTemplate);
    setPack(isViralFlyerTemplate(nextTemplate) ? "viral" : "luxe");
  };

  const handleLanguageChange = (nextLang: AdasheLanguageCode) => {
    setLang(nextLang);
  };

  const handleSavePng = () => {
    if (!rendered) return;
    triggerHaptic("confirm");
    const url = URL.createObjectURL(rendered.file);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = rendered.file.name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    toast.success(`Saved HD PNG (${rendered.aspect.label} ${rendered.aspect.ratioText})`);
  };

  const handleSavePdf = () => {
    if (!rendered || exportingPdf) return;
    setExportingPdf(true);
    triggerHaptic("confirm");
    try {
      exportAdasheFlyerPdf(rendered);
      toast.success(`Saved PDF Flyer (${rendered.aspect.label} ${rendered.aspect.ratioText})`);
    } catch (err) {
      console.error("Failed to export flyer PDF:", err);
      toast.error("Couldn’t generate PDF flyer. Try again.");
    } finally {
      setExportingPdf(false);
    }
  };

  const handleShareFlyer = async () => {
    if (!rendered || sharingRef.current) return;
    sharingRef.current = true;
    setSharing(true);
    try {
      triggerHaptic("confirm");
      const files = [rendered.file];
      const shareTitle =
        mode === "brand" ? `${t.flyerBrandTitle} — CollectiPay` : `${group?.name || t.term} — Adashe Circle`;
      if (navigator.share && navigator.canShare?.({ files })) {
        try {
          await navigator.share({
            files,
            title: shareTitle,
            text: promoCaption,
          });
          return;
        } catch (err) {
          if (
            err instanceof DOMException &&
            (err.name === "AbortError" || err.name === "InvalidStateError")
          ) {
            return;
          }
        }
      }
      handleSavePng();
      try {
        await navigator.clipboard.writeText(promoCaption);
        toast.info("PNG saved & ad caption copied — paste it straight into WhatsApp or Instagram!");
      } catch {
        // PNG already downloaded above.
      }
    } finally {
      sharingRef.current = false;
      setSharing(false);
    }
  };

  const handleCopyCaption = async () => {
    try {
      await navigator.clipboard.writeText(promoCaption);
      triggerHaptic("confirm");
      setCopiedCaption(true);
      toast.success("Promo caption copied!");
      if (copiedCaptionTimerRef.current !== null) {
        window.clearTimeout(copiedCaptionTimerRef.current);
      }
      copiedCaptionTimerRef.current = window.setTimeout(() => {
        copiedCaptionTimerRef.current = null;
        setCopiedCaption(false);
      }, 2000);
    } catch {
      toast.error("Couldn’t copy caption.");
    }
  };

  const activeAspectMeta =
    ADASHE_FLYER_ASPECTS.find((a) => a.id === aspect) || ADASHE_FLYER_ASPECTS[0];
  const activeTemplateMeta =
    ADASHE_FLYER_TEMPLATES.find((tpl) => tpl.id === template) || ADASHE_FLYER_TEMPLATES[0];
  const visibleTemplates = useMemo(() => getTemplatesByPack(pack), [pack]);

  const resolvedTriggerLabel =
    triggerLabel || (mode === "brand" ? "Download Viral Ad Flyers" : t.designPromoFlyer);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setZoomOpen(false);
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={triggerVariant}
          className={cn("gap-2 rounded-xl font-bold", triggerClassName)}
        >
          {triggerIcon === "megaphone" ? (
            <Megaphone className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{resolvedTriggerLabel}</span>
        </Button>
      </DialogTrigger>

      <DialogContent
        onEscapeKeyDown={(e) => {
          if (zoomOpen) {
            e.preventDefault();
            setZoomOpen(false);
          }
        }}
        className={cn(
          // Explicitly override DialogContent's mobile bottom-sheet & sm:max-w-lg / sm:p-6 defaults
          "fixed left-1/2 top-1/2 inset-x-auto bottom-auto mx-0 -translate-x-1/2 -translate-y-1/2",
          "w-[calc(100vw-1rem)] sm:w-[calc(100vw-2.5rem)] max-w-6xl sm:max-w-6xl",
          "h-[92dvh] max-h-[92dvh]",
          "flex flex-col gap-0 overflow-hidden p-0 pb-0 sm:p-0",
          "rounded-2xl sm:rounded-3xl"
        )}
      >
        {/* ── 1. FIXED COMPACT TOP HEADER (NEVER OBSCURED BY CLOSE X) ────── */}
        <DialogHeader className="shrink-0 space-y-0 border-b bg-card px-4 py-3 pr-14 sm:px-6 sm:py-3.5 sm:pr-16">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm">
                <Palette className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <DialogTitle className="flex flex-wrap items-center gap-2 text-sm font-extrabold tracking-tight sm:text-lg">
                  <span className="truncate">{t.flyerStudioTitle}</span>
                  <span className="hidden rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-primary sm:inline-flex">
                    {mode === "brand" ? "10 Ad Templates" : "10 Pro Templates"}
                  </span>
                </DialogTitle>
                <DialogDescription className="mt-0.5 hidden truncate text-xs sm:block">
                  {t.flyerStudioDesc}
                </DialogDescription>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <AdasheLanguageSwitcher
                lang={lang}
                onChange={handleLanguageChange}
                variant="surface"
              />
            </div>
          </div>
        </DialogHeader>

        {/* ── 2. RESPONSIVE SPLIT WORKSPACE ──────────────────────────────── */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden lg:grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
          {/* LEFT (DESKTOP) / TOP (MOBILE): LIVE CANVAS PREVIEW STAGE */}
          <div className="flex h-[30dvh] min-h-[120px] max-h-[30dvh] shrink-0 flex-col border-b bg-muted/30 px-3 py-2.5 sm:h-[32dvh] sm:max-h-none lg:h-full lg:max-h-none lg:min-h-0 lg:border-b-0 lg:border-r lg:bg-muted/25 lg:p-6">
            {/* Concrete-height relative box so canvas scales perfectly in all 4 ratios */}
            <div className="relative min-h-0 w-full flex-1">
              <div className="absolute inset-0 flex items-center justify-center">
                {renderError ? (
                  <p className="text-sm text-muted-foreground">Couldn’t render flyer preview.</p>
                ) : (
                  <button
                    type="button"
                    onClick={() => rendered && setZoomOpen(true)}
                    disabled={!rendered}
                    aria-label="Inspect full-screen flyer preview"
                    className="group relative flex h-full w-full items-center justify-center focus-visible:outline-none"
                  >
                    <canvas
                      ref={handlePreviewCanvasRef}
                      role="img"
                      aria-label={`Promotional flyer preview — ${activeTemplateMeta.name}`}
                      style={{
                        aspectRatio: `${activeAspectMeta.width} / ${activeAspectMeta.height}`,
                      }}
                      className={cn(
                        "cp-adashe-pop h-auto max-h-full w-auto max-w-full rounded-xl object-contain shadow-xl ring-1 ring-black/15 transition-opacity duration-200 sm:rounded-2xl lg:shadow-2xl",
                        rendering && "opacity-70"
                      )}
                    />
                    {rendered && (
                      <span className="pointer-events-none absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-1 text-[10px] font-bold text-white opacity-85 shadow backdrop-blur-sm transition-opacity group-hover:opacity-100 lg:bottom-3 lg:right-3 lg:px-2.5 lg:text-[11px]">
                        <Maximize2 className="h-3 w-3" aria-hidden="true" />
                        <span className="hidden sm:inline">Preview Full</span>
                      </span>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Compact Live Spec Strip */}
            <div className="mt-2 flex shrink-0 flex-wrap items-center justify-center gap-1.5 text-[10.5px] font-semibold text-muted-foreground lg:mt-3 lg:text-[11px]">
              <span className="rounded-full bg-background/90 px-2.5 py-0.5 tabular-nums shadow-xs ring-1 ring-border">
                {activeTemplateMeta.name} · {activeAspectMeta.ratioText} ({activeAspectMeta.width}×{activeAspectMeta.height})
              </span>
              {rendering && (
                <span className="rounded-full bg-primary/12 px-2.5 py-0.5 text-primary">
                  Updating…
                </span>
              )}
            </div>

            {/* Desktop Export Actions (right below preview stage) */}
            <div className="mt-3.5 hidden shrink-0 grid-cols-3 gap-2.5 lg:grid">
              <Button
                type="button"
                variant="outline"
                disabled={!rendered || rendering}
                onClick={handleSavePng}
                className="h-11 gap-1.5 rounded-xl bg-background font-bold"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Save PNG
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!rendered || rendering || exportingPdf}
                onClick={handleSavePdf}
                className="h-11 gap-1.5 rounded-xl bg-background font-bold"
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                {exportingPdf ? "Exporting…" : "Save PDF"}
              </Button>
              <Button
                type="button"
                disabled={!rendered || rendering || sharing}
                onClick={() => void handleShareFlyer()}
                className="h-11 gap-1.5 rounded-xl font-bold shadow-sm"
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
                {sharing ? "Sharing…" : "Share Flyer"}
              </Button>
            </div>
          </div>

          {/* RIGHT (DESKTOP) / BOTTOM (MOBILE): INDEPENDENTLY SCROLLABLE CONTROLS */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3.5 sm:px-5 lg:h-full lg:p-6">
            <Tabs defaultValue="design" className="w-full">
              <TabsList className="app-segmented grid w-full grid-cols-2 bg-muted/60 p-1">
                <TabsTrigger value="design" className="gap-1.5 text-xs font-bold sm:text-sm">
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  Design &amp; Templates
                </TabsTrigger>
                <TabsTrigger value="caption" className="gap-1.5 text-xs font-bold sm:text-sm">
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Ad Caption
                </TabsTrigger>
              </TabsList>

              <TabsContent value="design" className="mt-4 space-y-4 pb-2">
                {/* 1. PACK SWITCHER: Viral Anti-Japa (5) vs Luxe Studio (5) */}
                <div className="space-y-2">
                  <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Flyer Pack
                  </Label>
                  <div
                    className="grid grid-cols-2 gap-2"
                    role="radiogroup"
                    aria-label="Flyer template pack"
                  >
                    {ADASHE_FLYER_PACKS.map((p) => {
                      const selected = pack === p.id;
                      const Icon = p.id === "viral" ? Flame : Sparkles;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          data-selected={selected}
                          onClick={() => handlePackSelect(p.id)}
                          className="cp-tile-option flex items-start gap-2.5 p-2.5 text-left"
                        >
                          <span
                            className={cn(
                              "mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl",
                              p.id === "viral"
                                ? selected
                                  ? "bg-rose-500 text-white"
                                  : "bg-rose-500/12 text-rose-600 dark:text-rose-400"
                                : selected
                                  ? "bg-primary text-primary-foreground"
                                  : "bg-primary/12 text-primary"
                            )}
                          >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-1">
                              <span className="truncate text-xs font-extrabold text-foreground">
                                {p.shortLabel}
                              </span>
                              <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[9.5px] font-extrabold text-muted-foreground">
                                {p.badge}
                              </span>
                            </span>
                            <span className="mt-0.5 line-clamp-1 block text-[10.5px] text-muted-foreground">
                              {p.id === "viral"
                                ? "Funny Anti-Japa sarcasm + BVN lock"
                                : "Clean executive & print-ready"}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. TEMPLATE GRID (5 templates for selected pack) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      {pack === "viral" ? "Viral Sarcastic Templates" : "Studio Luxe Templates"}
                    </Label>
                    <span className="text-[10.5px] font-semibold text-primary">
                      Translates in all 5 languages
                    </span>
                  </div>
                  <div
                    className="grid grid-cols-2 gap-2 sm:grid-cols-3"
                    role="radiogroup"
                    aria-label="Flyer template"
                  >
                    {visibleTemplates.map((tpl) => {
                      const selected = template === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          data-selected={selected}
                          onClick={() => handleTemplateSelect(tpl.id)}
                          className="cp-tile-option flex items-center gap-2.5 p-2 text-left"
                        >
                          <span
                            className="relative grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-black/15 shadow-inner"
                            style={{ backgroundColor: tpl.swatchBg }}
                          >
                            <span
                              className="h-3.5 w-3.5 rounded-full ring-2 ring-white/25"
                              style={{ backgroundColor: tpl.swatchAccent }}
                            />
                            {selected && (
                              <span className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-primary text-primary-foreground shadow">
                                <Check className="h-2.5 w-2.5" />
                              </span>
                            )}
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-xs font-bold text-foreground">
                              {tpl.name}
                            </span>
                            <span className="block truncate text-[10px] text-muted-foreground">
                              {tpl.vibe}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 3. ASPECT RATIO SELECTOR (Phone 9:16 default) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Aspect Ratio
                    </Label>
                    <span className="truncate text-[11px] font-medium text-primary">
                      {activeAspectMeta.hint}
                    </span>
                  </div>
                  <div
                    className="grid grid-cols-4 gap-1.5 sm:gap-2"
                    role="radiogroup"
                    aria-label="Flyer aspect ratio"
                  >
                    {ADASHE_FLYER_ASPECTS.map((item) => {
                      const selected = aspect === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          data-selected={selected}
                          onClick={() => {
                            triggerHaptic("tap");
                            setAspect(item.id);
                          }}
                          className="cp-tile-option px-2 py-2 text-center"
                        >
                          <span className="block text-xs font-extrabold text-foreground tabular-nums sm:text-sm">
                            {item.ratioText}
                          </span>
                          <span className="block truncate text-[10px] font-semibold text-muted-foreground sm:text-[11px]">
                            {item.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 4. HEADLINE / VIRAL QUOTE CUSTOMIZATION */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label
                      htmlFor="adashe-flyer-headline"
                      className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground"
                    >
                      {isViral ? "Viral Quote Override (Optional)" : "Headline Hook"}
                    </Label>
                    {activeCustomOverride.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isViral) {
                            setViralCustomHook("");
                          } else {
                            setLuxeCustomHeadline("");
                          }
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-primary hover:underline"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        Reset to {lang.toUpperCase()} copy
                      </button>
                    )}
                  </div>

                  {isViral && activeViralCopy ? (
                    <>
                      <div className="rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-xs">
                        <p className="font-bold text-foreground">“{activeViralCopy.memeHook}”</p>
                        <p className="mt-0.5 text-[11px] font-semibold text-primary">
                          {activeViralCopy.memeSub} · {activeViralCopy.shieldBadge}
                        </p>
                      </div>
                      <Input
                        id="adashe-flyer-headline"
                        value={viralCustomHook}
                        maxLength={110}
                        onChange={(e) => setViralCustomHook(e.target.value)}
                        placeholder="Leave blank to keep auto-translated viral quote, or type custom hook…"
                        className="h-10 rounded-xl text-xs sm:text-sm"
                      />
                    </>
                  ) : (
                    <>
                      <Input
                        id="adashe-flyer-headline"
                        value={luxeCustomHeadline}
                        maxLength={54}
                        onChange={(e) => setLuxeCustomHeadline(e.target.value)}
                        placeholder={defaultLuxeHeadline}
                        className="h-10 rounded-xl text-sm font-semibold"
                      />
                      {mode === "circle" && (
                        <div className="flex flex-wrap gap-1.5">
                          {t.flyerHeadlines.map((preset, idx) => {
                            const active = !luxeCustomHeadline.trim() && presetIndex === idx;
                            return (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => {
                                  setPresetIndex(idx);
                                  setLuxeCustomHeadline("");
                                }}
                                className={cn(
                                  "rounded-full border px-2.5 py-1 text-[10.5px] font-bold transition-colors",
                                  active
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border bg-muted/40 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                                )}
                              >
                                {preset}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* 5. CUSTOM CTA / CONTACT NOTE */}
                <div className="space-y-1.5">
                  <Label
                    htmlFor="adashe-flyer-cta"
                    className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground"
                  >
                    Call-to-action note <span className="font-normal normal-case">· Optional</span>
                  </Label>
                  <Input
                    id="adashe-flyer-cta"
                    value={ctaNote}
                    maxLength={82}
                    onChange={(e) => setCtaNote(e.target.value)}
                    placeholder="e.g. DM on WhatsApp 0803… or tap link to join safely!"
                    className="h-10 rounded-xl text-sm"
                  />
                </div>

                {/* 6. CIRCLE DISPLAY TOGGLES (Circle Mode only) */}
                {mode === "circle" && group && (
                  <div className="space-y-2.5 rounded-2xl border bg-muted/25 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <Label
                        htmlFor="flyer-toggle-spots"
                        className="text-xs font-semibold text-foreground"
                      >
                        Show spots remaining badge
                      </Label>
                      <Switch
                        id="flyer-toggle-spots"
                        checked={showSpotsBadge}
                        onCheckedChange={setShowSpotsBadge}
                      />
                    </div>
                    {organizerName && (
                      <div className="flex items-center justify-between gap-3">
                        <Label
                          htmlFor="flyer-toggle-organizer"
                          className="text-xs font-semibold text-foreground"
                        >
                          Show organizer name ({organizerName})
                        </Label>
                        <Switch
                          id="flyer-toggle-organizer"
                          checked={showOrganizer}
                          onCheckedChange={setShowOrganizer}
                        />
                      </div>
                    )}
                    {group.cover_image_url && (
                      <div className="flex items-center justify-between gap-3">
                        <Label
                          htmlFor="flyer-toggle-cover"
                          className="flex items-center gap-1.5 text-xs font-semibold text-foreground"
                        >
                          <ImageIcon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                          Blend circle cover photo into backdrop
                        </Label>
                        <Switch
                          id="flyer-toggle-cover"
                          checked={useCoverPhoto}
                          onCheckedChange={setUseCoverPhoto}
                        />
                      </div>
                    )}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="caption" className="mt-4 space-y-3.5 pb-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Localized WhatsApp &amp; Social Caption
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleCopyCaption()}
                    className="h-8 gap-1.5 rounded-lg text-xs font-bold"
                  >
                    {copiedCaption ? (
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {copiedCaption ? "Copied" : "Copy caption"}
                  </Button>
                </div>

                <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-2xl border bg-muted/35 p-3.5 font-sans text-xs leading-relaxed text-foreground">
                  {promoCaption}
                </pre>

                <div className="grid grid-cols-2 gap-2">
                  <Button asChild variant="outline" className="h-11 gap-1.5 rounded-xl font-bold">
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(promoCaption)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      WhatsApp <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </Button>
                  <Button asChild variant="outline" className="h-11 gap-1.5 rounded-xl font-bold">
                    <a
                      href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(
                        isViral && activeViralCopy
                          ? `${viralCustomHook.trim() || activeViralCopy.memeHook} ${activeViralCopy.memeSub} — ${activeViralCopy.shieldBadge}`
                          : `${effectiveLuxeHeadline} — ${mode === "brand" ? t.flyerBrandTitle : group?.name || t.term} on CollectiPay`
                      )}&url=${encodeURIComponent(joinLink)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Share on X <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </Button>
                </div>
              </TabsContent>
            </Tabs>
          </div>

          {/* FULL-SCREEN HD FLYER INSPECTION OVERLAY */}
          {zoomOpen && rendered && (
            <div
              className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/85 p-4 backdrop-blur-md"
              onClick={() => setZoomOpen(false)}
            >
              <button
                type="button"
                onClick={() => setZoomOpen(false)}
                aria-label="Close full preview"
                className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"
              >
                <X className="h-5 w-5" />
              </button>
              <img
                src={rendered.dataUrl}
                alt={`Full-resolution preview of ${activeTemplateMeta.name}`}
                onClick={(e) => e.stopPropagation()}
                className="max-h-[82%] max-w-full rounded-2xl object-contain shadow-2xl ring-1 ring-white/20"
              />
              <p className="mt-3 text-xs font-semibold text-white/80">
                {activeTemplateMeta.name} · {activeAspectMeta.label} ({activeAspectMeta.width}×{activeAspectMeta.height}px)
              </p>
            </div>
          )}
        </div>

        {/* ── 3. MOBILE STICKY BOTTOM ACTION BAR (ALWAYS THUMB-REACHABLE) ── */}
        <div className="grid shrink-0 grid-cols-3 gap-2 border-t bg-background/95 px-3.5 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
          <Button
            type="button"
            variant="outline"
            disabled={!rendered || rendering}
            onClick={handleSavePng}
            className="h-11 gap-1.5 rounded-xl px-2 text-xs font-bold sm:text-sm"
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>PNG</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!rendered || rendering || exportingPdf}
            onClick={handleSavePdf}
            className="h-11 gap-1.5 rounded-xl px-2 text-xs font-bold sm:text-sm"
          >
            <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{exportingPdf ? "PDF…" : "PDF"}</span>
          </Button>
          <Button
            type="button"
            disabled={!rendered || rendering || sharing}
            onClick={() => void handleShareFlyer()}
            className="h-11 gap-1.5 rounded-xl px-2 text-xs font-bold shadow-sm sm:text-sm"
          >
            <Share2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{sharing ? "Sharing…" : "Share"}</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export interface AdasheFlyerStudioDialogProps {
  group: AdasheGroupSummary;
  circle: AdasheCircle;
  spotsFilled: number;
  organizerName?: string;
  triggerLabel?: string;
  triggerVariant?: "default" | "outline" | "secondary" | "ghost";
  triggerClassName?: string;
  defaultPack?: AdasheFlyerPackId;
  defaultTemplate?: AdasheFlyerTemplateId;
}

export function AdasheFlyerStudioDialog({
  group,
  circle,
  spotsFilled,
  organizerName,
  triggerLabel = "Design Promo Flyer",
  triggerVariant = "outline",
  triggerClassName,
  defaultPack,
  defaultTemplate,
}: AdasheFlyerStudioDialogProps) {
  return (
    <AdasheFlyerStudioBase
      mode="circle"
      group={group}
      circle={circle}
      spotsFilled={spotsFilled}
      organizerName={organizerName}
      triggerLabel={triggerLabel}
      triggerVariant={triggerVariant}
      triggerClassName={triggerClassName}
      defaultPack={defaultPack}
      defaultTemplate={defaultTemplate}
    />
  );
}

export interface AdasheBrandPromoStudioButtonProps {
  triggerLabel?: string;
  triggerVariant?: "default" | "outline" | "secondary" | "ghost";
  triggerClassName?: string;
  defaultPack?: AdasheFlyerPackId;
  defaultTemplate?: AdasheFlyerTemplateId;
  defaultAspect?: AdasheFlyerAspectId;
  language?: AdasheLanguageCode;
}

/**
 * Reusable standalone Promo Flyer Studio launcher in CollectiPay Brand Ad Mode —
 * pre-loaded with all 5 viral sarcastic "Anti-Japa" flyers + 5 studio luxe flyers
 * across all 5 Nigerian languages and all 4 aspect ratios (PNG + lossless PDF).
 */
export function AdasheBrandPromoStudioButton({
  triggerLabel = "Download Viral Ad Flyers",
  triggerVariant = "outline",
  triggerClassName,
  defaultPack = "viral",
  defaultTemplate = "december_japa",
  defaultAspect = "story",
  language,
}: AdasheBrandPromoStudioButtonProps) {
  return (
    <AdasheFlyerStudioBase
      mode="brand"
      triggerLabel={triggerLabel}
      triggerVariant={triggerVariant}
      triggerClassName={triggerClassName}
      defaultPack={defaultPack}
      defaultTemplate={defaultTemplate}
      defaultAspect={defaultAspect}
      initialLanguage={language}
      triggerIcon="megaphone"
    />
  );
}
