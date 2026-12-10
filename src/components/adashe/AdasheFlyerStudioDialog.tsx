import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Palette,
  Share2,
  SlidersHorizontal,
  Sparkles,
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
  ADASHE_FLYER_HEADLINE_PRESETS,
  ADASHE_FLYER_TEMPLATES,
  buildAdashePromoCaption,
  exportAdasheFlyerPdf,
  renderAdasheFlyer,
  type AdasheFlyerAspectId,
  type AdasheFlyerConfig,
  type AdasheFlyerTemplateId,
  type RenderedAdasheFlyer,
} from "./adasheFlyerRenderer";
import { triggerAdasheHaptic } from "./AdasheCelebrationBanner";
import { cn } from "@/lib/utils";

interface AdasheFlyerStudioDialogProps {
  group: AdasheGroupSummary;
  circle: AdasheCircle;
  spotsFilled: number;
  organizerName?: string;
  triggerLabel?: string;
  triggerVariant?: "default" | "outline" | "secondary" | "ghost";
  triggerClassName?: string;
}

export function AdasheFlyerStudioDialog({
  group,
  circle,
  spotsFilled,
  organizerName,
  triggerLabel = "Design Promo Flyer",
  triggerVariant = "outline",
  triggerClassName,
}: AdasheFlyerStudioDialogProps) {
  const [open, setOpen] = useState(false);
  const [template, setTemplate] = useState<AdasheFlyerTemplateId>("evergreen");
  // Phone 9:16 is the default aspect ratio for WhatsApp Status & phone sharing
  const [aspect, setAspect] = useState<AdasheFlyerAspectId>("story");
  const [headline, setHeadline] = useState<string>(ADASHE_FLYER_HEADLINE_PRESETS[0]);
  const [ctaNote, setCtaNote] = useState<string>("");
  const [showSpotsBadge, setShowSpotsBadge] = useState<boolean>(true);
  const [showOrganizer, setShowOrganizer] = useState<boolean>(Boolean(organizerName));
  const [useCoverPhoto, setUseCoverPhoto] = useState<boolean>(Boolean(group.cover_image_url));
  const [exportingPdf, setExportingPdf] = useState(false);
  const [copiedCaption, setCopiedCaption] = useState(false);

  const { url: coverUrl, loading: coverLoading } = useGroupCoverState(
    open ? group.cover_image_url : null
  );

  const [rendered, setRendered] = useState<RenderedAdasheFlyer | null>(null);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState(false);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  const joinLink = useMemo(
    () => `${window.location.origin}/join/${group.id}`,
    [group.id]
  );

  const config = useMemo<AdasheFlyerConfig>(
    () => ({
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
      headline,
      ctaNote,
      showSpotsBadge,
      showOrganizer,
      useCoverPhoto: useCoverPhoto && Boolean(coverUrl),
    }),
    [
      aspect,
      circle.contribution_amount,
      circle.fee_cap_snapshot,
      circle.fee_percent_snapshot,
      circle.frequency,
      circle.grace_period_hours,
      circle.member_limit,
      circle.payout_order_mode,
      circle.pot_amount,
      circle.start_date,
      coverUrl,
      ctaNote,
      group.category,
      group.description,
      group.id,
      group.name,
      headline,
      joinLink,
      organizerName,
      showOrganizer,
      showSpotsBadge,
      spotsFilled,
      template,
      useCoverPhoto,
    ]
  );

  const promoCaption = useMemo(() => buildAdashePromoCaption(config), [config]);

  useEffect(() => {
    if (!open) return;
    if (useCoverPhoto && group.cover_image_url && coverLoading) return;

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
    }, 90);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [config, coverLoading, group.cover_image_url, open, useCoverPhoto]);

  useEffect(() => {
    if (!rendered || !previewCanvasRef.current) return;
    const preview = previewCanvasRef.current;
    preview.width = rendered.width;
    preview.height = rendered.height;
    const ctx = preview.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, preview.width, preview.height);
    ctx.drawImage(rendered.canvas, 0, 0);
  }, [rendered]);

  const handleSavePng = () => {
    if (!rendered) return;
    triggerAdasheHaptic(14);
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
    triggerAdasheHaptic(14);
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
    if (!rendered) return;
    triggerAdasheHaptic(14);
    const files = [rendered.file];
    if (navigator.share && navigator.canShare?.({ files })) {
      try {
        await navigator.share({
          files,
          title: `${group.name} — Adashe Circle`,
          text: promoCaption,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    handleSavePng();
    try {
      await navigator.clipboard.writeText(promoCaption);
      toast.info("PNG saved & ad caption copied — paste it straight into WhatsApp or Instagram!");
    } catch {
      // PNG already downloaded above.
    }
  };

  const handleCopyCaption = async () => {
    try {
      await navigator.clipboard.writeText(promoCaption);
      setCopiedCaption(true);
      toast.success("Promo caption copied!");
      window.setTimeout(() => setCopiedCaption(false), 2000);
    } catch {
      toast.error("Couldn’t copy caption.");
    }
  };

  const activeAspectMeta =
    ADASHE_FLYER_ASPECTS.find((a) => a.id === aspect) || ADASHE_FLYER_ASPECTS[0];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={triggerVariant}
          className={cn("gap-2 rounded-xl font-bold", triggerClassName)}
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          {triggerLabel}
        </Button>
      </DialogTrigger>

      <DialogContent className="max-h-[94dvh] w-[calc(100%-1.25rem)] max-w-4xl overflow-y-auto rounded-3xl p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-extrabold tracking-tight sm:text-xl">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
              <Palette className="h-4 w-4" aria-hidden="true" />
            </span>
            Adashe Promo Flyer Studio
          </DialogTitle>
          <DialogDescription>
            Create a ready-to-post flyer to attract trusted members on WhatsApp Status, Instagram, or print.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
          {/* LEFT: Live Flyer Preview & Export Buttons */}
          <div className="space-y-3.5">
            <div className="relative flex min-h-[260px] flex-col items-center justify-center overflow-hidden rounded-2xl border bg-muted/35 p-3 sm:min-h-[380px] sm:p-4">
              {renderError ? (
                <p className="text-sm text-muted-foreground">Couldn’t render flyer preview.</p>
              ) : (
                <canvas
                  ref={previewCanvasRef}
                  role="img"
                  aria-label={`Promotional flyer preview for ${group.name}`}
                  className={cn(
                    "cp-adashe-pop max-h-[46dvh] w-auto max-w-full rounded-2xl object-contain shadow-xl ring-1 ring-black/10 transition-opacity duration-200 lg:max-h-[54dvh]",
                    rendering && "opacity-75"
                  )}
                />
              )}

              <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                <span className="rounded-full bg-background/90 px-2.5 py-0.5 tabular-nums shadow-sm ring-1 ring-border">
                  {activeAspectMeta.label} · {activeAspectMeta.ratioText} ({activeAspectMeta.width}×{activeAspectMeta.height}px)
                </span>
                {rendering && (
                  <span className="rounded-full bg-primary/12 px-2.5 py-0.5 text-primary">
                    Updating…
                  </span>
                )}
              </div>
            </div>

            {/* Export Actions: PNG, PDF, Share */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Button
                type="button"
                variant="outline"
                disabled={!rendered || rendering}
                onClick={handleSavePng}
                className="h-11 gap-1.5 rounded-xl font-bold"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Save PNG
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!rendered || rendering || exportingPdf}
                onClick={handleSavePdf}
                className="h-11 gap-1.5 rounded-xl font-bold"
              >
                <FileText className="h-4 w-4" aria-hidden="true" />
                {exportingPdf ? "Exporting…" : "Save PDF"}
              </Button>
              <Button
                type="button"
                disabled={!rendered || rendering}
                onClick={() => void handleShareFlyer()}
                className="col-span-2 h-11 gap-1.5 rounded-xl font-bold shadow-sm sm:col-span-1"
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
                Share Flyer
              </Button>
            </div>
          </div>

          {/* RIGHT: Templates, Aspect Ratios, Custom Copy & WhatsApp Caption */}
          <div className="min-w-0">
            <Tabs defaultValue="design" className="w-full">
              <TabsList className="app-segmented grid w-full grid-cols-2 bg-muted/60 p-1">
                <TabsTrigger value="design" className="gap-1.5 text-xs font-bold sm:text-sm">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Design &amp; Size
                </TabsTrigger>
                <TabsTrigger value="caption" className="gap-1.5 text-xs font-bold sm:text-sm">
                  <Copy className="h-3.5 w-3.5" />
                  Ad Caption
                </TabsTrigger>
              </TabsList>

              <TabsContent value="design" className="mt-4 space-y-4">
                {/* Aspect Ratio Selector (Phone 9:16 default) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Aspect Ratio
                    </Label>
                    <span className="text-[11px] font-medium text-primary">
                      {activeAspectMeta.hint}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Flyer aspect ratio">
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
                            triggerAdasheHaptic(8);
                            setAspect(item.id);
                          }}
                          className="cp-tile-option px-2.5 py-2.5 text-center"
                        >
                          <span className="block text-sm font-extrabold text-foreground tabular-nums">
                            {item.ratioText}
                          </span>
                          <span className="block truncate text-[11px] font-semibold text-muted-foreground">
                            {item.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Template Picker */}
                <div className="space-y-2">
                  <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Flyer Template
                  </Label>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Flyer template">
                    {ADASHE_FLYER_TEMPLATES.map((tpl) => {
                      const selected = template === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          data-selected={selected}
                          onClick={() => {
                            triggerAdasheHaptic(8);
                            setTemplate(tpl.id);
                          }}
                          className="cp-tile-option flex items-center gap-2.5 p-2.5 text-left"
                        >
                          <span
                            className="relative grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-black/10 shadow-inner"
                            style={{ backgroundColor: tpl.swatchBg }}
                          >
                            <span
                              className="h-3.5 w-3.5 rounded-full"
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
                            <span className="block truncate text-[10.5px] text-muted-foreground">
                              {tpl.vibe}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Promo Headline */}
                <div className="space-y-2">
                  <Label htmlFor="adashe-flyer-headline" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Headline Hook
                  </Label>
                  <Input
                    id="adashe-flyer-headline"
                    value={headline}
                    maxLength={42}
                    onChange={(e) => setHeadline(e.target.value)}
                    placeholder="e.g. LIMITED SPOTS OPEN"
                    className="h-10 rounded-xl text-sm font-semibold"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {ADASHE_FLYER_HEADLINE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setHeadline(preset)}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-[10.5px] font-bold transition-colors",
                          headline === preset
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-muted/40 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                        )}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Custom CTA / Contact Note */}
                <div className="space-y-1.5">
                  <Label htmlFor="adashe-flyer-cta" className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Call-to-action note <span className="font-normal normal-case">· Optional</span>
                  </Label>
                  <Input
                    id="adashe-flyer-cta"
                    value={ctaNote}
                    maxLength={78}
                    onChange={(e) => setCtaNote(e.target.value)}
                    placeholder="e.g. DM on WhatsApp 0803... or tap link to reserve your slot!"
                    className="h-10 rounded-xl text-sm"
                  />
                </div>

                {/* Quick Toggles */}
                <div className="space-y-2 rounded-2xl border bg-muted/25 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="flyer-toggle-spots" className="text-xs font-semibold text-foreground">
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
                      <Label htmlFor="flyer-toggle-organizer" className="text-xs font-semibold text-foreground">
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
                      <Label htmlFor="flyer-toggle-cover" className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <ImageIcon className="h-3.5 w-3.5 text-primary" />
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
              </TabsContent>

              <TabsContent value="caption" className="mt-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Ready-to-post WhatsApp &amp; Social Caption
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleCopyCaption()}
                    className="h-8 gap-1.5 rounded-lg text-xs font-bold"
                  >
                    {copiedCaption ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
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
                        `${headline} — ${group.name} on CollectiPay`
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
        </div>
      </DialogContent>
    </Dialog>
  );
}
