import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BarChart3,
  Calculator,
  CheckCircle2,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  Tag,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AdminProfitAnalytics } from "@/components/admin/AdminProfitAnalytics";
import { getBulkTransferSettings } from "@/services/supabase/bulkTransferService";
import {
  FLW_NIP_COSTS,
  FLW_NIP_EX_VAT_COSTS,
  RECOMMENDED_BULK_MARKUP_PRESET,
  RECOMMENDED_SCALE_PRICING,
  computeAdashePayoutFee,
  getPricingReport,
  naira,
  savePlatformPricing,
} from "@/services/supabase/pricingService";
import type { PricingReport } from "@/services/supabase/pricingService";
import { cn } from "@/lib/utils";

const feeDate = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });
const formatFeeDate = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : feeDate.format(d);
};

type PricingTab = "analytics" | "controls";

type SimScenarioInput = {
  bankEnabled: boolean;
  smallFee: number;
  largeFee: number;
  highFee: number;
  threshold: number;
  highThreshold: number;
  dailyFree: number;
  fridayFree: boolean;
  freeMaxAmount: number;
  groupEnabled: boolean;
  groupPercent: number;
  adashePayoutEnabled: boolean;
  adashePayoutPercent: number;
  adashePayoutFeeCap: number;
  adasheCreationFee: number;
  bulkSmallFee: number;
  bulkMediumFee: number;
  bulkLargeFee: number;
  bulkVatPercent: number;
};

type SimVolumes = {
  monthlyTransfers: number;
  adasheCycles: number;
  groupWithdrawals: number;
  bulkRecipients: number;
};

const SCALE_VOLUME_PRESETS: { label: string; volumes: SimVolumes }[] = [
  { label: "Early (1k tx/mo)", volumes: { monthlyTransfers: 1000, adasheCycles: 8, groupWithdrawals: 2_500_000, bulkRecipients: 250 } },
  { label: "Growth (5k tx/mo)", volumes: { monthlyTransfers: 5000, adasheCycles: 25, groupWithdrawals: 10_000_000, bulkRecipients: 1000 } },
  { label: "Scale (20k tx/mo)", volumes: { monthlyTransfers: 20000, adasheCycles: 100, groupWithdrawals: 50_000_000, bulkRecipients: 4000 } },
];

function simulateMonthlyEconomics(cfg: SimScenarioInput, vol: SimVolumes) {
  const transfers = Math.max(0, vol.monthlyTransfers);
  const t1Count = transfers * 0.45; // <= ₦5,000
  const t2Count = transfers * 0.40; // ₦5,001 - ₦50,000
  const t3Count = transfers * 0.15; // > ₦50,000

  const baseFreeShare =
    !cfg.bankEnabled
      ? 1
      : Math.min(0.65, (cfg.fridayFree ? 0.14 : 0) + (cfg.dailyFree > 0 ? Math.min(0.45, cfg.dailyFree * 0.22) : 0));

  const freeCap = Math.max(0, cfg.freeMaxAmount);
  const t1FreeShare = baseFreeShare;
  const t2FreeShare = !cfg.bankEnabled ? 1 : freeCap <= 0 || freeCap > cfg.threshold ? baseFreeShare : 0;
  const t3FreeShare =
    !cfg.bankEnabled ? 1 : freeCap <= 0 || freeCap > Math.max(cfg.threshold, cfg.highThreshold) ? baseFreeShare : 0;

  const bankRev = cfg.bankEnabled
    ? t1Count * (1 - t1FreeShare) * Math.max(0, cfg.smallFee) +
      t2Count * (1 - t2FreeShare) * Math.max(0, cfg.largeFee) +
      t3Count * (1 - t3FreeShare) * Math.max(0, cfg.highFee)
    : 0;
  const bankNipCost =
    t1Count * FLW_NIP_COSTS.small +
    t2Count * FLW_NIP_COSTS.medium +
    t3Count * FLW_NIP_COSTS.large;

  const groupRev = cfg.groupEnabled ? Math.max(0, vol.groupWithdrawals) * (Math.max(0, cfg.groupPercent) / 100) : 0;

  const avgPot = 250_000;
  const adashePerCycleFee = cfg.adashePayoutEnabled
    ? computeAdashePayoutFee(avgPot, cfg.adashePayoutPercent, cfg.adashePayoutFeeCap).fee
    : 0;
  const paidNewCircles = Math.round(Math.max(0, vol.adasheCycles) * 0.2);
  const adasheRev =
    Math.max(0, vol.adasheCycles) * adashePerCycleFee +
    paidNewCircles * Math.max(0, cfg.adasheCreationFee);

  const bulkRecs = Math.max(0, vol.bulkRecipients);
  const b1 = bulkRecs * 0.20;
  const b2 = bulkRecs * 0.50;
  const b3 = bulkRecs * 0.30;
  // Bulk transfers record ex-VAT fee in platform_fee_ledger while VAT is remitted separately,
  // matching admin_revenue_profit_analytics (ex-VAT NIP: ₦10 / ₦25 / ₦50).
  const bulkRev =
    b1 * Math.max(0, cfg.bulkSmallFee) +
    b2 * Math.max(0, cfg.bulkMediumFee) +
    b3 * Math.max(0, cfg.bulkLargeFee);
  const bulkNipCost =
    b1 * FLW_NIP_EX_VAT_COSTS.small +
    b2 * FLW_NIP_EX_VAT_COSTS.medium +
    b3 * FLW_NIP_EX_VAT_COSTS.large;

  const grossRevenue = Math.round((bankRev + groupRev + adasheRev + bulkRev) * 100) / 100;
  const estNipCost = Math.round((bankNipCost + bulkNipCost) * 100) / 100;
  const netProfit = Math.round((grossRevenue - estNipCost) * 100) / 100;
  const netMarginPct = grossRevenue > 0 ? Math.round((netProfit / grossRevenue) * 1000) / 10 : null;

  return {
    grossRevenue,
    estNipCost,
    netProfit,
    netMarginPct,
    bankNet: Math.round((bankRev - bankNipCost) * 100) / 100,
    bulkNet: Math.round((bulkRev - bulkNipCost) * 100) / 100,
    groupRev: Math.round(groupRev * 100) / 100,
    adasheRev: Math.round(adasheRev * 100) / 100,
  };
}

function TierMarginBadge({ feeValue, nipCost }: { feeValue: string; nipCost: number }) {
  const parsed = Number(feeValue);
  if (!Number.isFinite(parsed) || feeValue.trim() === "") return null;
  const margin = Math.round((parsed - nipCost) * 100) / 100;
  const positive = margin > 0;
  const breakeven = margin === 0;
  return (
    <Badge
      variant="outline"
      className={cn(
        "text-[11px] font-medium tabular-nums",
        positive
          ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
          : breakeven
            ? "border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300"
            : "border-red-500/35 bg-red-500/12 text-red-700 dark:text-red-300"
      )}
    >
      {positive ? `+${naira.format(margin)} profit` : breakeven ? "₦0.00 break-even" : `${naira.format(margin)} loss`}
    </Badge>
  );
}

export function AdminPricingRevenue() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<PricingTab>("analytics");
  const [report, setReport] = useState<PricingReport>();
  const [dailyFree, setDailyFree] = useState("");
  const [fridayFree, setFridayFree] = useState(false);
  const [freeMaxAmount, setFreeMaxAmount] = useState("0");
  const [percent, setPercent] = useState("");
  const [bankEnabled, setBankEnabled] = useState(true);
  const [groupEnabled, setGroupEnabled] = useState(false);
  const [smallFee, setSmallFee] = useState("");
  const [largeFee, setLargeFee] = useState("");
  const [threshold, setThreshold] = useState("");
  const [highThreshold, setHighThreshold] = useState("50000");
  const [highFee, setHighFee] = useState("26.5");
  const [adashePayoutEnabled, setAdashePayoutEnabled] = useState(true);
  const [adashePayoutPercent, setAdashePayoutPercent] = useState("1");
  const [adashePayoutFeeCap, setAdashePayoutFeeCap] = useState("2500");
  const [adasheFreeLimit, setAdasheFreeLimit] = useState("1");
  const [adasheCreationFee, setAdasheCreationFee] = useState("1000");
  const [presetBanner, setPresetBanner] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [version, setVersion] = useState(0);

  // Interactive Scale & Profitability Advisor state
  const [simTransfers, setSimTransfers] = useState("5000");
  const [simAdasheCycles, setSimAdasheCycles] = useState("25");
  const [simGroupWithdrawals, setSimGroupWithdrawals] = useState("10000000");
  const [simBulkRecipients, setSimBulkRecipients] = useState("1000");

  const bulkSettingsQuery = useQuery({
    queryKey: ["admin-pricing-bulk-snapshot"],
    queryFn: getBulkTransferSettings,
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    let active = true;
    setLoadError(false);
    void getPricingReport().then((result) => {
      if (!active) return;
      setReport(result);
      setDailyFree(String(result.pricing.daily_free_transfers));
      setFridayFree(result.pricing.friday_free);
      setFreeMaxAmount(String(result.pricing.free_transfer_max_amount ?? 0));
      setPercent(String(result.pricing.group_withdrawal_percent));
      setBankEnabled(result.pricing.bank_transfer_fees_enabled);
      setGroupEnabled(result.pricing.group_withdrawal_fees_enabled);
      setSmallFee(String(result.pricing.bank_transfer_small_fee));
      setLargeFee(String(result.pricing.bank_transfer_large_fee));
      setThreshold(String(result.pricing.bank_transfer_threshold));
      setHighThreshold(String(result.pricing.bank_transfer_high_threshold ?? 50000));
      setHighFee(String(result.pricing.bank_transfer_high_fee ?? result.pricing.bank_transfer_large_fee));
      setAdashePayoutEnabled(result.pricing.adashe_payout_fees_enabled ?? true);
      setAdashePayoutPercent(String(result.pricing.adashe_payout_percent ?? 1));
      setAdashePayoutFeeCap(String(result.pricing.adashe_payout_fee_cap ?? 2500));
      setAdasheFreeLimit(String(result.pricing.adashe_free_circles_limit ?? 1));
      setAdasheCreationFee(String(result.pricing.adashe_creation_fee ?? 1000));
    }, () => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, [version]);

  const openControlsAndScrollTo = (elementId?: string) => {
    setActiveTab("controls");
    if (!elementId) return;
    window.setTimeout(() => {
      document.getElementById(elementId)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 120);
  };

  const loadProfitableScalePreset = () => {
    setBankEnabled(RECOMMENDED_SCALE_PRICING.bank_transfer_fees_enabled);
    setThreshold(String(RECOMMENDED_SCALE_PRICING.bank_transfer_threshold));
    setHighThreshold(String(RECOMMENDED_SCALE_PRICING.bank_transfer_high_threshold));
    setSmallFee(String(RECOMMENDED_SCALE_PRICING.bank_transfer_small_fee));
    setLargeFee(String(RECOMMENDED_SCALE_PRICING.bank_transfer_large_fee));
    setHighFee(String(RECOMMENDED_SCALE_PRICING.bank_transfer_high_fee));
    setDailyFree(String(RECOMMENDED_SCALE_PRICING.daily_free_transfers));
    setFridayFree(RECOMMENDED_SCALE_PRICING.friday_free);
    setFreeMaxAmount(String(RECOMMENDED_SCALE_PRICING.free_transfer_max_amount));
    setGroupEnabled(RECOMMENDED_SCALE_PRICING.group_withdrawal_fees_enabled);
    setPercent(String(RECOMMENDED_SCALE_PRICING.group_withdrawal_percent));
    setAdashePayoutEnabled(RECOMMENDED_SCALE_PRICING.adashe_payout_fees_enabled);
    setAdashePayoutPercent(String(RECOMMENDED_SCALE_PRICING.adashe_payout_percent));
    setAdashePayoutFeeCap(String(RECOMMENDED_SCALE_PRICING.adashe_payout_fee_cap));
    setAdasheFreeLimit(String(RECOMMENDED_SCALE_PRICING.adashe_free_circles_limit));
    setAdasheCreationFee(String(RECOMMENDED_SCALE_PRICING.adashe_creation_fee));
    setPresetBanner(true);
    toast.info("Profitable Scale Preset loaded into the form. Review the numbers and click Save pricing when ready.");
    window.setTimeout(() => {
      document.getElementById("pricing-settings-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !report) return;
    const parsedThreshold = Number(threshold);
    const parsedHighThreshold = Number(highThreshold);
    if (parsedHighThreshold < parsedThreshold) {
      toast.error("Tier 3 high threshold must be greater than or equal to the Tier 1/2 threshold.");
      return;
    }
    setSaving(true);
    try {
      await savePlatformPricing({
        daily_free_transfers: Number(dailyFree),
        friday_free: fridayFree,
        free_transfer_max_amount: Number(freeMaxAmount),
        bank_transfer_fees_enabled: bankEnabled,
        bank_transfer_small_fee: Number(smallFee),
        bank_transfer_large_fee: Number(largeFee),
        bank_transfer_threshold: parsedThreshold,
        bank_transfer_high_threshold: parsedHighThreshold,
        bank_transfer_high_fee: Number(highFee),
        group_withdrawal_fees_enabled: groupEnabled,
        group_withdrawal_percent: Number(percent),
        adashe_payout_fees_enabled: adashePayoutEnabled,
        adashe_payout_percent: Number(adashePayoutPercent),
        adashe_payout_fee_cap: Number(adashePayoutFeeCap),
        adashe_free_circles_limit: Number(adasheFreeLimit),
        adashe_creation_fee: Number(adasheCreationFee),
      });
      setPresetBanner(false);
      setVersion((count) => count + 1);
      await queryClient.invalidateQueries({ queryKey: ["admin-revenue-profit-analytics"] });
      toast.success("Pricing settings saved.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn’t save pricing.");
    } finally {
      setSaving(false);
    }
  };

  const simVolumes = useMemo<SimVolumes>(
    () => ({
      monthlyTransfers: Math.max(0, Number(simTransfers) || 0),
      adasheCycles: Math.max(0, Number(simAdasheCycles) || 0),
      groupWithdrawals: Math.max(0, Number(simGroupWithdrawals) || 0),
      bulkRecipients: Math.max(0, Number(simBulkRecipients) || 0),
    }),
    [simTransfers, simAdasheCycles, simGroupWithdrawals, simBulkRecipients]
  );

  const currentBulk = bulkSettingsQuery.data;
  const currentSim = useMemo(
    () =>
      simulateMonthlyEconomics(
        {
          bankEnabled,
          smallFee: Number(smallFee) || 0,
          largeFee: Number(largeFee) || 0,
          highFee: Number(highFee) || 0,
          threshold: Number(threshold) || 5000,
          highThreshold: Number(highThreshold) || 50000,
          dailyFree: Number(dailyFree) || 0,
          fridayFree,
          freeMaxAmount: Number(freeMaxAmount) || 0,
          groupEnabled,
          groupPercent: Number(percent) || 0,
          adashePayoutEnabled,
          adashePayoutPercent: Number(adashePayoutPercent) || 0,
          adashePayoutFeeCap: Number(adashePayoutFeeCap) || 0,
          adasheCreationFee: Number(adasheCreationFee) || 0,
          bulkSmallFee: currentBulk?.small_fee ?? RECOMMENDED_BULK_MARKUP_PRESET.small_fee,
          bulkMediumFee: currentBulk?.medium_fee ?? RECOMMENDED_BULK_MARKUP_PRESET.medium_fee,
          bulkLargeFee: currentBulk?.large_fee ?? RECOMMENDED_BULK_MARKUP_PRESET.large_fee,
          bulkVatPercent: currentBulk?.vat_percent ?? RECOMMENDED_BULK_MARKUP_PRESET.vat_percent,
        },
        simVolumes
      ),
    [
      bankEnabled,
      smallFee,
      largeFee,
      highFee,
      threshold,
      highThreshold,
      dailyFree,
      fridayFree,
      freeMaxAmount,
      groupEnabled,
      percent,
      adashePayoutEnabled,
      adashePayoutPercent,
      adashePayoutFeeCap,
      adasheCreationFee,
      currentBulk,
      simVolumes,
    ]
  );

  const recommendedSim = useMemo(
    () =>
      simulateMonthlyEconomics(
        {
          bankEnabled: RECOMMENDED_SCALE_PRICING.bank_transfer_fees_enabled,
          smallFee: RECOMMENDED_SCALE_PRICING.bank_transfer_small_fee,
          largeFee: RECOMMENDED_SCALE_PRICING.bank_transfer_large_fee,
          highFee: RECOMMENDED_SCALE_PRICING.bank_transfer_high_fee,
          threshold: RECOMMENDED_SCALE_PRICING.bank_transfer_threshold,
          highThreshold: RECOMMENDED_SCALE_PRICING.bank_transfer_high_threshold,
          dailyFree: RECOMMENDED_SCALE_PRICING.daily_free_transfers,
          fridayFree: RECOMMENDED_SCALE_PRICING.friday_free,
          freeMaxAmount: RECOMMENDED_SCALE_PRICING.free_transfer_max_amount,
          groupEnabled: RECOMMENDED_SCALE_PRICING.group_withdrawal_fees_enabled,
          groupPercent: RECOMMENDED_SCALE_PRICING.group_withdrawal_percent,
          adashePayoutEnabled: RECOMMENDED_SCALE_PRICING.adashe_payout_fees_enabled,
          adashePayoutPercent: RECOMMENDED_SCALE_PRICING.adashe_payout_percent,
          adashePayoutFeeCap: RECOMMENDED_SCALE_PRICING.adashe_payout_fee_cap,
          adasheCreationFee: RECOMMENDED_SCALE_PRICING.adashe_creation_fee,
          bulkSmallFee: RECOMMENDED_BULK_MARKUP_PRESET.small_fee,
          bulkMediumFee: RECOMMENDED_BULK_MARKUP_PRESET.medium_fee,
          bulkLargeFee: RECOMMENDED_BULK_MARKUP_PRESET.large_fee,
          bulkVatPercent: RECOMMENDED_BULK_MARKUP_PRESET.vat_percent,
        },
        simVolumes
      ),
    [simVolumes]
  );

  const monthlyProfitLift = Math.round((recommendedSim.netProfit - currentSim.netProfit) * 100) / 100;

  const revenueCards = report
    ? ([
        ["Total collected", report.revenue.total],
        ["Last 30 days", report.revenue.last_30_days],
        ["Bank transfer fees", report.revenue.bank_transfer],
        ["Group withdrawal fees", report.revenue.group_withdrawal],
        ["Group creation fees", report.revenue.group_creation ?? 0],
        ["Adashe payout fees", report.revenue.adashe_payout ?? 0],
      ] as const)
    : [];
  const recentCreationFees = report?.recent_group_creation_fees ?? [];

  return (
    <div className="space-y-5">
      <div
        role="tablist"
        aria-label="Pricing and revenue sections"
        className="inline-flex flex-wrap gap-1 rounded-2xl border bg-muted/40 p-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "analytics"}
          onClick={() => setActiveTab("analytics")}
          className={cn(
            "inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-all",
            activeTab === "analytics"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          <TrendingUp className="size-4 text-primary" aria-hidden="true" />
          Profit &amp; Revenue Analytics
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "controls"}
          onClick={() => setActiveTab("controls")}
          className={cn(
            "inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-all",
            activeTab === "controls"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          <SlidersHorizontal className="size-4 text-primary" aria-hidden="true" />
          Fee &amp; Pricing Controls
        </button>
      </div>

      {activeTab === "analytics" ? (
        <AdminProfitAnalytics
          onOpenPricingControls={() => openControlsAndScrollTo("pricing-settings-form")}
          onOpenScaleAdvisor={() => openControlsAndScrollTo("scale-profitability-advisor")}
        />
      ) : loadError || !report ? (
        <Card className="flex flex-wrap items-center justify-between gap-2 rounded-2xl p-4 text-sm">
          <p role="status">{loadError ? "Couldn’t load pricing and revenue." : "Loading pricing and revenue…"}</p>
          {loadError && <Button variant="outline" onClick={() => setVersion((count) => count + 1)}>Retry</Button>}
        </Card>
      ) : (
        <div className="space-y-5">
          {/* Interactive Scale & Profitability Advisor Card */}
          <Card
            id="scale-profitability-advisor"
            className="space-y-5 rounded-2xl border-primary/25 bg-gradient-to-b from-primary/[0.04] to-transparent p-4 sm:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
                  <Calculator className="size-5 text-primary" aria-hidden="true" />
                  Scale &amp; Profitability Advisor
                </h2>
                <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
                  Model CollectiPay’s future monthly scale to see exact Naira &amp; percentage fee adjustments needed to stay profitable above Flutterwave NIP costs (₦10.75 / ₦26.88 / ₦53.75).
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={loadProfitableScalePreset}
                className="gap-1.5"
              >
                <Sparkles className="size-4" aria-hidden="true" />
                Load Profitable Scale Preset
              </Button>
            </div>

            {/* Volume Simulator Controls */}
            <div className="space-y-3 rounded-xl border bg-background p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Simulate Monthly Scale
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {SCALE_VOLUME_PRESETS.map((preset) => (
                    <Button
                      key={preset.label}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => {
                        setSimTransfers(String(preset.volumes.monthlyTransfers));
                        setSimAdasheCycles(String(preset.volumes.adasheCycles));
                        setSimGroupWithdrawals(String(preset.volumes.groupWithdrawals));
                        setSimBulkRecipients(String(preset.volumes.bulkRecipients));
                      }}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="sim-transfers" className="text-xs">Monthly bank transfers</Label>
                  <Input
                    id="sim-transfers"
                    type="number"
                    min="0"
                    step="100"
                    value={simTransfers}
                    onChange={(e) => setSimTransfers(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sim-adashe" className="text-xs">Adashe payouts / mo (avg ₦250k)</Label>
                  <Input
                    id="sim-adashe"
                    type="number"
                    min="0"
                    step="5"
                    value={simAdasheCycles}
                    onChange={(e) => setSimAdasheCycles(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sim-group-wd" className="text-xs">Non-charity group withdrawals (₦/mo)</Label>
                  <Input
                    id="sim-group-wd"
                    type="number"
                    min="0"
                    step="500000"
                    value={simGroupWithdrawals}
                    onChange={(e) => setSimGroupWithdrawals(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sim-bulk" className="text-xs">Bulk payroll recipients / mo</Label>
                  <Input
                    id="sim-bulk"
                    type="number"
                    min="0"
                    step="100"
                    value={simBulkRecipients}
                    onChange={(e) => setSimBulkRecipients(e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* Side-by-Side Projection: Current Form Settings vs Recommended Scale Settings */}
            <div className="grid gap-3 lg:grid-cols-2">
              <div className="space-y-3 rounded-xl border bg-background p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Current Form Settings</h3>
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-xs tabular-nums",
                      currentSim.netProfit >= 0
                        ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                        : "border-red-500/35 bg-red-500/12 text-red-700 dark:text-red-300"
                    )}
                  >
                    {currentSim.netMarginPct !== null ? `${currentSim.netMarginPct.toFixed(1)}% net margin` : "No fee revenue"}
                  </Badge>
                </div>
                <dl className="grid grid-cols-3 gap-2 text-xs">
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <dt className="text-muted-foreground">Gross Revenue</dt>
                    <dd className="mt-1 text-sm font-bold tabular-nums">{naira.format(currentSim.grossRevenue)}</dd>
                  </div>
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <dt className="text-muted-foreground">Est. NIP Costs</dt>
                    <dd className="mt-1 text-sm font-bold tabular-nums text-amber-700 dark:text-amber-300">
                      {naira.format(currentSim.estNipCost)}
                    </dd>
                  </div>
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <dt className="text-muted-foreground">Est. Net Profit</dt>
                    <dd
                      className={cn(
                        "mt-1 text-sm font-bold tabular-nums",
                        currentSim.netProfit >= 0
                          ? "text-emerald-700 dark:text-emerald-300"
                          : "text-red-600 dark:text-red-400"
                      )}
                    >
                      {naira.format(currentSim.netProfit)}
                    </dd>
                  </div>
                </dl>
                <p className="text-[11px] text-muted-foreground tabular-nums">
                  Bank P&amp;L: {naira.format(currentSim.bankNet)} · Group WD: {naira.format(currentSim.groupRev)} · Adashe: {naira.format(currentSim.adasheRev)} · Bulk Net: {naira.format(currentSim.bulkNet)}
                </p>
              </div>

              <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                    Recommended Scale Settings
                  </h3>
                  <Badge
                    variant="outline"
                    className="border-emerald-500/40 bg-emerald-500/15 text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-300"
                  >
                    {recommendedSim.netMarginPct !== null ? `${recommendedSim.netMarginPct.toFixed(1)}% net margin` : "—"}
                  </Badge>
                </div>
                <dl className="grid grid-cols-3 gap-2 text-xs">
                  <div className="rounded-lg bg-background/85 p-2.5">
                    <dt className="text-muted-foreground">Gross Revenue</dt>
                    <dd className="mt-1 text-sm font-bold tabular-nums">{naira.format(recommendedSim.grossRevenue)}</dd>
                  </div>
                  <div className="rounded-lg bg-background/85 p-2.5">
                    <dt className="text-muted-foreground">Est. NIP Costs</dt>
                    <dd className="mt-1 text-sm font-bold tabular-nums text-amber-700 dark:text-amber-300">
                      {naira.format(recommendedSim.estNipCost)}
                    </dd>
                  </div>
                  <div className="rounded-lg bg-background/85 p-2.5">
                    <dt className="text-muted-foreground">Est. Net Profit</dt>
                    <dd className="mt-1 text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                      {naira.format(recommendedSim.netProfit)}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-muted-foreground tabular-nums">
                    Bank P&amp;L: {naira.format(recommendedSim.bankNet)} · Group WD: {naira.format(recommendedSim.groupRev)} · Adashe: {naira.format(recommendedSim.adasheRev)} · Bulk Net: {naira.format(recommendedSim.bulkNet)}
                  </span>
                  {monthlyProfitLift > 0 && (
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                      +{naira.format(monthlyProfitLift)}/mo lift
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Concrete Naira & Percentage Advice Grid */}
            <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-xl border bg-background p-3 text-xs">
                <p className="font-semibold text-foreground">1. Bank Transfers (3 Tiers)</p>
                <p className="mt-1 leading-relaxed text-muted-foreground">
                  Set <strong>₦15</strong> (≤₦5k, <span className="text-emerald-700 dark:text-emerald-300">+₦4.25</span>) /{" "}
                  <strong>₦35</strong> (₦5k–₦50k, <span className="text-emerald-700 dark:text-emerald-300">+₦8.12</span>) /{" "}
                  <strong>₦65</strong> (&gt;₦50k, <span className="text-emerald-700 dark:text-emerald-300">+₦11.25</span>). Cap free daily/Friday transfers at <strong>≤₦5,000</strong> so subsidies cost ₦10.75 instead of ₦53.75.
                </p>
              </div>
              <div className="rounded-xl border bg-background p-3 text-xs">
                <p className="font-semibold text-foreground">2. Non-Charity Group Withdrawals</p>
                <p className="mt-1 leading-relaxed text-muted-foreground">
                  Turn ON at <strong>0.75%–1.0%</strong> (+₦7,500–₦10,000 per ₦1M withdrawn, 0% direct NIP cost). Charity pools stay <strong>0% exempt</strong> automatically.
                </p>
              </div>
              <div className="rounded-xl border bg-background p-3 text-xs">
                <p className="font-semibold text-foreground">3. Adashe Recurring Engine</p>
                <p className="mt-1 leading-relaxed text-muted-foreground">
                  Keep <strong>1.0%</strong> payout fee (capped at <strong>₦2,500</strong>) + <strong>₦1,000</strong> creation fee after the 1st free circle — ~100% gross margin via internal wallet settlement.
                </p>
              </div>
              <div className="rounded-xl border bg-background p-3 text-xs">
                <p className="font-semibold text-foreground">4. Bulk SME Payroll Markup</p>
                <p className="mt-1 leading-relaxed text-muted-foreground">
                  Use <strong>₦25 / ₦45 / ₦75 + 7.5% VAT</strong> under Bulk Transfers (+₦15.00 / +₦20.00 / +₦25.00 ex-VAT net profit per recipient above NIP cost).
                </p>
              </div>
            </div>
          </Card>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
            <Card className="space-y-4 rounded-2xl p-4 sm:p-6">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-semibold"><BarChart3 size={20} className="text-primary" aria-hidden="true" /> Fee revenue</h2>
                <p className="mt-1 text-sm text-muted-foreground">Collected fees from bank transfers, group withdrawals, paid group creation, and Adashe cycle payouts, before provider costs.</p>
              </div>
              <dl className="grid gap-2 sm:grid-cols-2">
                {revenueCards.map(([label, amount]) => (
                  <div key={label} className="rounded-xl border bg-accent/35 p-3">
                    <dt className="text-sm text-muted-foreground">{label}</dt>
                    <dd className="mt-1 break-words text-xl font-semibold tracking-tight tabular-nums">{naira.format(amount)}</dd>
                  </div>
                ))}
              </dl>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Recent group &amp; Adashe creation fees</h3>
                <p className="text-sm text-muted-foreground">{report.revenue.group_creation_count ?? 0} recorded creation fees with a verified wallet debit</p>
                {recentCreationFees.length > 0 && <ul className="divide-y rounded-xl border px-3">
                  {recentCreationFees.map((fee) => (
                    <li key={fee.transaction_id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                      <div className="min-w-0">
                        <p className="break-words font-medium">{fee.group_name || "Group creation"}</p>
                        <time dateTime={fee.earned_at} className="text-xs text-muted-foreground">{formatFeeDate(fee.earned_at)}</time>
                      </div>
                      <span className="shrink-0 font-medium tabular-nums">{naira.format(fee.amount)}</span>
                    </li>
                  ))}
                </ul>}
              </section>
            </Card>

            <Card id="pricing-settings-form" className="rounded-2xl p-4 sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  <Tag size={19} className="text-primary" aria-hidden="true" /> Pricing settings
                </h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1 text-xs text-primary"
                  onClick={loadProfitableScalePreset}
                >
                  Load scale preset <ArrowRight className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
              {presetBanner && (
                <div className="mb-4 rounded-xl border border-primary/30 bg-primary/8 px-3.5 py-2.5 text-xs text-foreground">
                  <strong>Profitable Scale Preset loaded (unsaved).</strong> Review each field and margin badge below, then click <strong>Save pricing</strong> when you are ready to apply it live.
                </div>
              )}
              <form onSubmit={save} className="space-y-4">
                <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
                  <Label htmlFor="pricing-bank-switch">Charge bank transfer fees</Label>
                  <Switch id="pricing-bank-switch" checked={bankEnabled} onCheckedChange={setBankEnabled} />
                </div>

                {/* Tier Thresholds */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pricing-bank-threshold">Tier 1 / Tier 2 threshold (₦)</Label>
                    <Input
                      id="pricing-bank-threshold"
                      type="number"
                      min="100"
                      max="500000"
                      step="0.01"
                      required
                      value={threshold}
                      onChange={(event) => {
                        setThreshold(event.target.value);
                        setPresetBanner(false);
                      }}
                    />
                    <p className="text-[11px] text-muted-foreground">FLW NIP Tier 1 cutoff is ₦5,000.</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pricing-bank-high-threshold">Tier 2 / Tier 3 threshold (₦)</Label>
                    <Input
                      id="pricing-bank-high-threshold"
                      type="number"
                      min="5000"
                      max="10000000"
                      step="0.01"
                      required
                      value={highThreshold}
                      onChange={(event) => {
                        setHighThreshold(event.target.value);
                        setPresetBanner(false);
                      }}
                    />
                    <p className="text-[11px] text-muted-foreground">FLW NIP Tier 3 starts above ₦50,000.</p>
                  </div>
                </div>

                {/* 3-Tier Fees with Live NIP Margin Badges */}
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <Label htmlFor="pricing-small-fee" className="text-xs sm:text-sm">Tier 1 fee (≤ ₦{Number(threshold || 5000).toLocaleString("en-NG")})</Label>
                    </div>
                    <Input
                      id="pricing-small-fee"
                      type="number"
                      min="0"
                      max="500000"
                      step="0.01"
                      required
                      value={smallFee}
                      onChange={(event) => {
                        setSmallFee(event.target.value);
                        setPresetBanner(false);
                      }}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
                      <span className="text-[11px] text-muted-foreground">NIP: ₦10.75</span>
                      <TierMarginBadge feeValue={smallFee} nipCost={FLW_NIP_COSTS.small} />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <Label htmlFor="pricing-large-fee" className="text-xs sm:text-sm">Tier 2 fee (≤ ₦{Number(highThreshold || 50000).toLocaleString("en-NG")})</Label>
                    </div>
                    <Input
                      id="pricing-large-fee"
                      type="number"
                      min="0"
                      max="500000"
                      step="0.01"
                      required
                      value={largeFee}
                      onChange={(event) => {
                        setLargeFee(event.target.value);
                        setPresetBanner(false);
                      }}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
                      <span className="text-[11px] text-muted-foreground">NIP: ₦26.88</span>
                      <TierMarginBadge feeValue={largeFee} nipCost={FLW_NIP_COSTS.medium} />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <Label htmlFor="pricing-high-fee" className="text-xs sm:text-sm">Tier 3 fee (&gt; ₦{Number(highThreshold || 50000).toLocaleString("en-NG")})</Label>
                    </div>
                    <Input
                      id="pricing-high-fee"
                      type="number"
                      min="0"
                      max="500000"
                      step="0.01"
                      required
                      value={highFee}
                      onChange={(event) => {
                        setHighFee(event.target.value);
                        setPresetBanner(false);
                      }}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
                      <span className="text-[11px] text-muted-foreground">NIP: ₦53.75</span>
                      <TierMarginBadge feeValue={highFee} nipCost={FLW_NIP_COSTS.large} />
                    </div>
                  </div>
                </div>

                {/* Free Transfer Allowance & Cap */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pricing-daily-free">Free bank transfers per user per day</Label>
                    <Input
                      id="pricing-daily-free"
                      value={dailyFree}
                      onChange={(event) => {
                        setDailyFree(event.target.value);
                        setPresetBanner(false);
                      }}
                      type="number"
                      min="0"
                      max="100"
                      step="1"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pricing-free-max">Free transfer max amount cap (₦)</Label>
                    <Input
                      id="pricing-free-max"
                      value={freeMaxAmount}
                      onChange={(event) => {
                        setFreeMaxAmount(event.target.value);
                        setPresetBanner(false);
                      }}
                      type="number"
                      min="0"
                      max="10000000"
                      step="0.01"
                      required
                    />
                    <p className="text-[11px] text-muted-foreground">
                      ₦0 = unlimited. Set ₦5,000 at scale so free transfers only subsidize ₦10.75 NIP.
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
                  <div>
                    <Label htmlFor="pricing-friday">Unlimited free transfers on Fridays</Label>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Uses Lagos time for all supported banks{Number(freeMaxAmount) > 0 ? ` (capped at ${naira.format(Number(freeMaxAmount))} per transfer).` : "."}
                    </p>
                  </div>
                  <Switch
                    id="pricing-friday"
                    checked={fridayFree}
                    onCheckedChange={(v) => {
                      setFridayFree(v);
                      setPresetBanner(false);
                    }}
                  />
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
                  <Label htmlFor="pricing-group-switch">Charge group withdrawal fees by default</Label>
                  <Switch
                    id="pricing-group-switch"
                    checked={groupEnabled}
                    onCheckedChange={(v) => {
                      setGroupEnabled(v);
                      setPresetBanner(false);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pricing-group-rate">Group withdrawal fee (%)</Label>
                  <Input
                    id="pricing-group-rate"
                    value={percent}
                    onChange={(event) => {
                      setPercent(event.target.value);
                      setPresetBanner(false);
                    }}
                    type="number"
                    min="0"
                    max="99.99"
                    step="0.01"
                    required
                  />
                  <p className="text-xs text-muted-foreground">
                    Charity groups are exempt. Recommended at scale: 0.75%–1.0%. Set per-group overrides under Transaction analytics.
                  </p>
                </div>

                <div className="space-y-3 rounded-2xl border border-primary/20 bg-primary/[0.03] p-3.5">
                  <div className="flex items-center gap-2">
                    <Repeat size={16} className="text-primary" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-foreground">Adashe circle pricing</h3>
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-xl border bg-background p-3">
                    <div>
                      <Label htmlFor="pricing-adashe-switch">Charge Adashe payout fees</Label>
                      <p className="mt-0.5 text-xs text-muted-foreground">Snapshotted on new circles when created; existing circles keep their agreed fee.</p>
                    </div>
                    <Switch
                      id="pricing-adashe-switch"
                      checked={adashePayoutEnabled}
                      onCheckedChange={(v) => {
                        setAdashePayoutEnabled(v);
                        setPresetBanner(false);
                      }}
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="pricing-adashe-rate">Adashe payout fee (%)</Label>
                      <Input
                        id="pricing-adashe-rate"
                        type="number"
                        min="0"
                        max="10"
                        step="0.01"
                        required
                        value={adashePayoutPercent}
                        onChange={(event) => {
                          setAdashePayoutPercent(event.target.value);
                          setPresetBanner(false);
                        }}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="pricing-adashe-cap">Max payout fee cap (₦)</Label>
                      <Input
                        id="pricing-adashe-cap"
                        type="number"
                        min="0"
                        max="50000"
                        step="1"
                        required
                        value={adashePayoutFeeCap}
                        onChange={(event) => {
                          setAdashePayoutFeeCap(event.target.value);
                          setPresetBanner(false);
                        }}
                      />
                      <p className="text-[11px] text-muted-foreground">Set 0 for no cap.</p>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="pricing-adashe-free">Free Adashe circles per user</Label>
                      <Input
                        id="pricing-adashe-free"
                        type="number"
                        min="0"
                        max="10"
                        step="1"
                        required
                        value={adasheFreeLimit}
                        onChange={(event) => {
                          setAdasheFreeLimit(event.target.value);
                          setPresetBanner(false);
                        }}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="pricing-adashe-creation">Creation fee after free quota (₦)</Label>
                      <Input
                        id="pricing-adashe-creation"
                        type="number"
                        min="0"
                        max="50000"
                        step="1"
                        required
                        value={adasheCreationFee}
                        onChange={(event) => {
                          setAdasheCreationFee(event.target.value);
                          setPresetBanner(false);
                        }}
                      />
                    </div>
                  </div>
                </div>

                <Button type="submit" disabled={saving} className="w-full">{saving ? "Saving…" : "Save pricing"}</Button>
              </form>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
