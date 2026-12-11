import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Building2,
  Calculator,
  Download,
  Landmark,
  Layers,
  Lightbulb,
  PiggyBank,
  RefreshCw,
  Repeat,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import {
  getRevenueProfitAnalytics,
  naira,
  type RevenuePeriodDays,
  type RevenueProfitAnalytics,
} from "@/services/supabase/pricingService";
import { cn } from "@/lib/utils";

const PERIOD_OPTIONS: { value: RevenuePeriodDays; label: string; longLabel: string }[] = [
  { value: 7, label: "7D", longLabel: "Last 7 days" },
  { value: 30, label: "30D", longLabel: "Last 30 days" },
  { value: 90, label: "90D", longLabel: "Last 90 days" },
  { value: 0, label: "All Time", longLabel: "All time" },
];

const lagosDateTime = new Intl.DateTimeFormat("en-NG", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Lagos",
});

const compactNaira = (value: number) => {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}₦${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}₦${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${sign}₦${(abs / 1_000).toFixed(1)}k`;
  return naira.format(value);
};

const shortDayLabel = (isoDate: string) => {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return d.toLocaleDateString("en-NG", { month: "short", day: "numeric" });
};

const formatLagosDateTime = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : lagosDateTime.format(d);
};

const csvCell = (value: unknown) => {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
};

type StrategyInsight = {
  id: string;
  priority: "Quick Win" | "High Impact" | "Float & Yield" | "B2B & Scale";
  title: string;
  diagnosis: string;
  recommendation: string;
  estimatedUpside: string;
  canAdjustInPricing?: boolean;
};

function buildStrategyInsights(data: RevenueProfitAnalytics): StrategyInsight[] {
  const { summary, unit_economics: ue, pricing_snapshot: ps, streams } = data;
  const insights: StrategyInsight[] = [];

  const bankStream = streams.find((s) => s.key === "bank_transfer");
  const groupWithdrawalStream = streams.find((s) => s.key === "group_withdrawal");
  const bankFeesEnabled = ps.bank_transfer_fees_enabled !== false;
  const largeFee = Number(ps.bank_transfer_large_fee ?? 26.5);
  const highFee = Number(ps.bank_transfer_high_fee ?? largeFee);
  const highThreshold = Number(ps.bank_transfer_high_threshold ?? 50000);
  const freeMaxAmount = Number(ps.free_transfer_max_amount ?? 0);
  const freeDaily = Number(ps.daily_free_transfers ?? 1);
  const fridayFree = Boolean(ps.friday_free);

  // 1. Outbound Transfer Margin & NIP Cost Leakage
  const losingOnLarge = !bankFeesEnabled || highFee < 53.75;
  const freeUncapped = !bankFeesEnabled || (freeMaxAmount <= 0 && (fridayFree || freeDaily > 0));
  const freeSubsidy = summary.free_transfer_cost;
  insights.push({
    id: "transfer-margin",
    priority: "Quick Win",
    title: !bankFeesEnabled
      ? "Enable Tiered Bank Transfer Fees to Stop Full NIP Cost Subsidy"
      : losingOnLarge || freeUncapped
        ? "Close Outbound NIP Transfer Margin Leakage"
        : "Outbound Bank Transfer Tiers Are Margin-Positive",
    diagnosis: !bankFeesEnabled
      ? `Bank transfer fees are currently OFF (₦0 collected on outbound transfers), so CollectiPay absorbs 100% of Flutterwave NIP costs (₦10.75 / ₦26.88 / ₦53.75; est. ${naira.format(summary.est_flutterwave_transfer_cost)} this period).`
      : summary.outbound_transfer_count > 0
        ? `CollectiPay paid an est. ${naira.format(summary.est_flutterwave_transfer_cost)} in Flutterwave NIP fees across ${summary.outbound_transfer_count.toLocaleString("en-NG")} outbound transfers (${summary.free_transfer_count.toLocaleString("en-NG")} free transfers cost ${naira.format(freeSubsidy)}). Current Tier 3 (>₦${highThreshold.toLocaleString("en-NG")}) fee is ₦${highFee.toFixed(2)} and free cap is ${freeMaxAmount > 0 ? naira.format(freeMaxAmount) : "unlimited"}.`
        : `Current transfer pricing charges ₦${largeFee.toFixed(2)} (Tier 2) and ₦${highFee.toFixed(2)} (>₦${highThreshold.toLocaleString("en-NG")}), while Flutterwave NIP charges ₦53.75 above ₦50,000${losingOnLarge ? ` — creating a ₦${Math.max(0, 53.75 - highFee).toFixed(2)} direct loss on every >₦50k payout` : ""}.`,
    recommendation:
      losingOnLarge || freeUncapped
        ? `Use the Scale & Profitability Advisor to load ₦15 / ₦35 / ₦65 across the 3 NIP tiers (covering ₦10.75 / ₦26.88 / ₦53.75 NIP + profit) and cap daily/Friday free transfers at ≤₦5,000 when ready to scale.`
        : `Your 3-tier bank fees (₦${Number(ps.bank_transfer_small_fee ?? 10).toFixed(2)} / ₦${largeFee.toFixed(2)} / ₦${highFee.toFixed(2)}) and ${naira.format(freeMaxAmount)} free cap protect gross margin against NIP costs.`,
    estimatedUpside:
      freeSubsidy > 0 && (losingOnLarge || freeUncapped)
        ? `Save ${naira.format(freeSubsidy * 0.6)}–${naira.format(freeSubsidy * 0.85)} / period`
        : losingOnLarge || freeUncapped
          ? "Turns Bank Transfers from negative to +15–25% gross margin"
          : "Healthy per-transfer margin active",
    canAdjustInPricing: true,
  });

  // 2. Group Withdrawal Fee Activation (Charity remains 0% exempt)
  const withdrawalEnabled = Boolean(ps.group_withdrawal_fees_enabled);
  const withdrawalPct = Number(ps.group_withdrawal_percent ?? 0);
  const withdrawalVol = groupWithdrawalStream?.volume ?? 0;
  insights.push({
    id: "group-withdrawal",
    priority: "Quick Win",
    title: withdrawalEnabled && withdrawalPct > 0
      ? "Optimize Standard Group Withdrawal Fee Cap & Tiering"
      : "Activate Modest Non-Charity Group Withdrawal Fee (0.5%–1%)",
    diagnosis:
      withdrawalEnabled && withdrawalPct > 0
        ? `Group withdrawal fees are active at ${withdrawalPct}% (generated ${naira.format(groupWithdrawalStream?.revenue ?? 0)} on ${naira.format(withdrawalVol)} withdrawn).`
        : `Standard group withdrawal fees are currently OFF (${withdrawalPct}%). ${naira.format(withdrawalVol)} was withdrawn from groups in this period at ₦0 platform take, while Charity pools are already auto-exempt.`,
    recommendation:
      withdrawalEnabled && withdrawalPct > 0
        ? `Maintain 0% exemption for Charity pools and consider a ₦2,500–₦5,000 fee cap on high-value non-charity pools (matching Adashe) to encourage larger event & estate collections.`
        : `Turn on a transparent 0.75%–1.0% withdrawal fee for non-charity Standard Groups (e.g., events, business, travel) while keeping Charity pools 100% fee-free as a brand trust differentiator.`,
    estimatedUpside:
      withdrawalVol > 0
        ? `${naira.format(withdrawalVol * 0.0075)}–${naira.format(withdrawalVol * 0.01)} on current period volume`
        : "+₦7,500–₦10,000 per ₦1M withdrawn from non-charity pools",
    canAdjustInPricing: true,
  });

  // 3. Ice Vault & Platform Treasury Float Yield
  const floatBase = ue.total_treasury_float;
  const estAnnualYieldLow = floatBase * 0.14;
  const estAnnualYieldHigh = floatBase * 0.18;
  insights.push({
    id: "treasury-float",
    priority: "Float & Yield",
    title: "Monetize Ice Vault TVL & Idle Float via Licensed Treasury Yield",
    diagnosis: `Platform holds ${naira.format(floatBase)} in total NGN float (${naira.format(ue.ice_vault_tvl)} locked in ${ue.ice_vault_active_plans} Ice Vault plans averaging ${ue.ice_vault_avg_lock_days || 0}d, ${naira.format(ue.platform_group_liquidity)} in group pools, ${naira.format(ue.platform_wallet_float)} in wallets). Ice Vault currently earns ₦0 direct revenue.`,
    recommendation: `Activate Ice Vault's built-in partner_api custodian mode with a CBN/SEC-licensed MFB or Money Market Fund (NGN T-Bills/MMF yield ~15–19% p.a.), pass 8–10% to savers as "Ice Rewards" to 5x TVL, and keep a 5–8% net interest spread — plus offer an optional 2.5% early-liquidation fee for emergency unlocks.`,
    estimatedUpside:
      floatBase > 0
        ? `${naira.format(estAnnualYieldLow)}–${naira.format(estAnnualYieldHigh)} / yr gross yield on current float`
        : "+₦500k–₦800k/yr net spread per ₦10M locked TVL",
  });

  // 4. Discover Featured Boosts & Verified Organizer Pro
  insights.push({
    id: "discover-pro",
    priority: "High Impact",
    title: "Monetize Built-in Discover Spotlight, Pinning & Verified Organizer Badges",
    diagnosis: `${ue.standard_groups_public.toLocaleString("en-NG")} public Discover pools exist today. CollectiPay already built is_pinned, featured_priority, spotlight_label, and is_verified_organizer in the schema, but they are currently granted manually for ₦0.`,
    recommendation: `Launch self-serve "Discover Boost" packs (₦2,500 for 7-day Featured Spotlight / ₦5,000 for Top Pinned slot) and a "Verified Organizer Pro" subscription (₦3,500/mo: Verified badge, unlimited free private pools, 2 free public pools/mo, custom share links & CSV donor exports).`,
    estimatedUpside: "100% gross margin SaaS/ads layer; ₦350k/mo per 100 Pro organizers",
  });

  // 5. Adashe High-Margin Recurring Engine
  const adashePct = Number(ps.adashe_payout_percent ?? 1);
  const adasheCap = Number(ps.adashe_payout_fee_cap ?? 2500);
  insights.push({
    id: "adashe-scale",
    priority: "High Impact",
    title: "Scale Adashe Recurring Payouts & Premium Host Tiers",
    diagnosis: `${ue.adashe_circles_active_or_forming} active/forming Adashe circles represent ${naira.format(ue.adashe_projected_pipeline_fees)} in locked-in upcoming payout fees (${adashePct}% capped at ${adasheCap > 0 ? naira.format(adasheCap) : "uncapped"}) across ${naira.format(ue.adashe_projected_pot_volume)} in scheduled pots.`,
    recommendation: `Adashe payout fees carry ~100% gross margin (internal wallet settlement, ₦0 NIP cost). Grow velocity by adding an optional "Adashe Host Pro" unlock (up to 6 concurrent circles & 30 members vs current 3-circle/20-member cap) and an optional ₦150 instant-to-bank auto-sweep on payout day.`,
    estimatedUpside:
      ue.adashe_projected_pipeline_fees > 0
        ? `${naira.format(ue.adashe_projected_pipeline_fees)} already in pipeline; 2–3x via repeat cycles`
        : "₦25,000–₦50,000 high-margin revenue per completed 10-member ₦250k circle",
    canAdjustInPricing: true,
  });

  // 6. Bulk Transfer B2B Payroll Markup (ex-VAT fee vs ex-VAT NIP ₦10 / ₦25 / ₦50 — matching platform_fee_ledger)
  const bulkSmall = Number(ps.bulk_small_fee ?? 25);
  const bulkMed = Number(ps.bulk_medium_fee ?? 45);
  const bulkLarge = Number(ps.bulk_large_fee ?? 75);
  const bulkSmallProfit = bulkSmall - 10;
  const bulkMedProfit = bulkMed - 25;
  const bulkLargeProfit = bulkLarge - 50;
  const bulkMinProfit = Math.min(bulkSmallProfit, bulkMedProfit, bulkLargeProfit);
  const hasBulkMarkup = bulkMinProfit >= 10;
  insights.push({
    id: "bulk-payroll",
    priority: "B2B & Scale",
    title: hasBulkMarkup
      ? "Scale SME Payroll Batches on Healthy Per-Recipient Margin"
      : "Add SME Payroll Markup to Bulk Transfers",
    diagnosis: hasBulkMarkup
      ? `${ue.bulk_transfer_batches} authorized batches disbursed ${naira.format(ue.bulk_transfer_volume)} across ${ue.bulk_transfer_recipients} recipients. Bulk tiers (₦${bulkSmall} / ₦${bulkMed} / ₦${bulkLarge} + ${Number(ps.bulk_vat_percent ?? 7.5)}% VAT) earn +₦${bulkSmallProfit.toFixed(2)} / +₦${bulkMedProfit.toFixed(2)} / +₦${bulkLargeProfit.toFixed(2)} ex-VAT net profit per recipient.`
      : `${ue.bulk_transfer_batches} authorized batches disbursed ${naira.format(ue.bulk_transfer_volume)} across ${ue.bulk_transfer_recipients} recipients in this period. Current bulk fees (₦${bulkSmall} / ₦${bulkMed} / ₦${bulkLarge} + VAT) sit almost flat at Flutterwave NIP cost.`,
    recommendation: hasBulkMarkup
      ? `Promote Bulk Transfers to SMEs, churches, and cooperatives with recurring monthly payroll templates, scheduled runs, and branded PDF payout receipts to multiply recipient volume.`
      : `Apply the SME Markup Preset (₦25 / ₦45 / ₦75 + 7.5% VAT) under Bulk Transfers to earn +₦15–₦25 ex-VAT net profit per recipient while staying cheaper than manual bank fees.`,
    estimatedUpside: hasBulkMarkup
      ? "₦15k–₦25k net profit per 1,000 monthly payroll recipients"
      : "+₦15–₦25 ex-VAT net profit/recipient (33–60% net margin on SME payouts)",
  });

  return insights;
}

const PRIORITY_BADGE_STYLES: Record<StrategyInsight["priority"], string> = {
  "Quick Win": "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  "High Impact": "border-primary/35 bg-primary/12 text-primary",
  "Float & Yield": "border-sky-500/35 bg-sky-500/12 text-sky-700 dark:text-sky-300",
  "B2B & Scale": "border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300",
};

export function AdminProfitAnalytics({
  onOpenPricingControls,
  onOpenScaleAdvisor,
}: {
  onOpenPricingControls?: () => void;
  onOpenScaleAdvisor?: () => void;
}) {
  const { user } = useSupabaseUser();
  const [period, setPeriod] = useState<RevenuePeriodDays>(30);
  const [chartMode, setChartMode] = useState<"streams" | "profit">("streams");

  const analyticsQuery = useQuery({
    queryKey: ["admin-revenue-profit-analytics", user?.id, period],
    queryFn: ({ signal }) => getRevenueProfitAnalytics(period, signal),
    enabled: Boolean(user?.id),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  const data = analyticsQuery.data;
  const periodMeta = PERIOD_OPTIONS.find((opt) => opt.value === period) ?? PERIOD_OPTIONS[1];

  const insights = useMemo(() => (data ? buildStrategyInsights(data) : []), [data]);

  const hasChartActivity = useMemo(() => {
    if (!data?.daily_series?.length) return false;
    return data.daily_series.some((pt) => pt.total_revenue > 0 || pt.est_cost > 0);
  }, [data]);

  const chartData = useMemo(() => {
    if (!data?.daily_series) return [];
    return data.daily_series.map((pt) => ({
      ...pt,
      label: shortDayLabel(pt.date),
    }));
  }, [data]);

  const handleExportCsv = () => {
    if (!data) return;
    const lines: string[] = [];
    lines.push(["CollectiPay Revenue & Profit Analytics Report", periodMeta.longLabel, data.generated_at].map(csvCell).join(","));
    lines.push("");

    // Summary section
    lines.push("EXECUTIVE SUMMARY");
    lines.push(["Metric", "Value"].join(","));
    lines.push(["Gross Revenue (NGN)", data.summary.gross_revenue].map(csvCell).join(","));
    lines.push(["Previous Period Revenue (NGN)", data.summary.prev_gross_revenue].map(csvCell).join(","));
    lines.push(["Growth %", data.summary.growth_pct ?? "N/A"].map(csvCell).join(","));
    lines.push(["All-Time Revenue (NGN)", data.summary.all_time_revenue].map(csvCell).join(","));
    lines.push(["Est. Flutterwave NIP Transfer Cost (NGN)", data.summary.est_flutterwave_transfer_cost].map(csvCell).join(","));
    lines.push(["Free Transfer Subsidy Cost (NGN)", data.summary.free_transfer_cost].map(csvCell).join(","));
    lines.push(["Bank Setup Bonus Subsidy (NGN)", data.summary.bank_bonus_subsidy].map(csvCell).join(","));
    lines.push(["Total Est. Costs (NGN)", data.summary.total_est_costs].map(csvCell).join(","));
    lines.push(["Est. Net Profit (NGN)", data.summary.est_net_profit].map(csvCell).join(","));
    lines.push(["Net Margin %", data.summary.net_margin_pct ?? "N/A"].map(csvCell).join(","));
    lines.push(["Total Processed Volume (NGN)", data.summary.total_processed_volume].map(csvCell).join(","));
    lines.push(["Blended Take Rate %", data.summary.blended_take_rate_pct].map(csvCell).join(","));
    lines.push("");

    // Streams P&L
    lines.push("BUSINESS MODEL P&L BY STREAM");
    lines.push(["Stream", "Category", "Revenue", "Prev Revenue", "Tx Count", "Volume", "Avg Fee", "Est Direct Cost", "Est Net Profit", "Margin %", "Revenue Share %"].join(","));
    for (const s of data.streams) {
      lines.push([
        s.label,
        s.category,
        s.revenue,
        s.prev_revenue,
        s.tx_count,
        s.volume,
        s.avg_fee,
        s.est_direct_cost,
        s.est_net_profit,
        s.margin_pct ?? "N/A",
        s.share_pct,
      ].map(csvCell).join(","));
    }
    lines.push("");

    // Daily Series
    lines.push("DAILY REVENUE, COST & NET PROFIT (AFRICA/LAGOS)");
    lines.push(["Date", "Bank Transfer", "Group & Adashe Creation", "Adashe Payout", "Group Withdrawal", "Total Revenue", "Est Cost", "Net Profit"].join(","));
    for (const d of data.daily_series) {
      lines.push([
        d.date,
        d.bank_transfer,
        d.group_creation,
        d.adashe_payout,
        d.group_withdrawal,
        d.total_revenue,
        d.est_cost,
        d.net_profit,
      ].map(csvCell).join(","));
    }
    lines.push("");

    // Unit Economics
    lines.push("UNIT ECONOMICS & FLOAT");
    lines.push(["Metric", "Value"].join(","));
    lines.push(["Total Users", data.unit_economics.total_users].map(csvCell).join(","));
    lines.push(["Active Users (30D)", data.unit_economics.active_users_30d].map(csvCell).join(","));
    lines.push(["Paying Users (Period)", data.unit_economics.paying_users].map(csvCell).join(","));
    lines.push(["ARPU (All Users)", data.unit_economics.arpu].map(csvCell).join(","));
    lines.push(["ARPPU (Paying Users)", data.unit_economics.arppu].map(csvCell).join(","));
    lines.push(["Adashe Projected Pipeline Fees", data.unit_economics.adashe_projected_pipeline_fees].map(csvCell).join(","));
    lines.push(["Ice Vault TVL", data.unit_economics.ice_vault_tvl].map(csvCell).join(","));
    lines.push(["Total Treasury Float", data.unit_economics.total_treasury_float].map(csvCell).join(","));
    lines.push(["Bulk Transfer Volume", data.unit_economics.bulk_transfer_volume].map(csvCell).join(","));

    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    const stamp = new Date().toISOString().slice(0, 10);
    link.download = `collectipay-revenue-pnl-${period === 0 ? "all-time" : `${period}d`}-${stamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success("Revenue & P&L CSV exported.");
  };

  if (analyticsQuery.isPending) {
    return (
      <Card className="rounded-2xl p-6 text-sm text-muted-foreground" role="status">
        Loading revenue, cost &amp; profit analytics…
      </Card>
    );
  }

  if (analyticsQuery.isError || !data) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-5 text-sm">
        <div>
          <p className="font-medium text-foreground">Couldn’t load deep revenue &amp; profit analytics.</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {analyticsQuery.error instanceof Error
              ? analyticsQuery.error.message
              : "Verify that the latest revenue analytics migration has been applied."}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void analyticsQuery.refetch()}>
          <RefreshCw className="mr-2 size-4" aria-hidden="true" /> Retry
        </Button>
      </Card>
    );
  }

  const { summary, streams, unit_economics: ue, recent_fee_events: recentEvents } = data;
  const totalStreamTx = streams.reduce((acc, s) => acc + s.tx_count, 0);
  const netPositive = summary.est_net_profit >= 0;

  // Float breakdown percentages for visual bar (0% across all segments when float is ₦0)
  const hasFloat = ue.total_treasury_float > 0;
  const walletFloatPct = hasFloat ? Math.round((ue.platform_wallet_float / ue.total_treasury_float) * 100) : 0;
  const groupFloatPct = hasFloat ? Math.round((ue.platform_group_liquidity / ue.total_treasury_float) * 100) : 0;
  const iceVaultFloatPct = hasFloat ? Math.max(0, 100 - walletFloatPct - groupFloatPct) : 0;

  return (
    <div className={cn("space-y-5 transition-opacity", analyticsQuery.isPlaceholderData && "opacity-75")}>
      {/* Controls bar */}
      <Card className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 sm:px-5">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <TrendingUp className="size-5 text-primary" aria-hidden="true" />
            Business Model P&amp;L &amp; Revenue Intelligence
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
            Track gross fee revenue, estimated Flutterwave NIP costs, promo subsidies, net profit, and monetization opportunities.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Analytics time period"
            className="inline-flex rounded-xl border bg-muted/40 p-1"
          >
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setPeriod(opt.value)}
                aria-pressed={period === opt.value}
                className={cn(
                  "rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
                  period === opt.value
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={analyticsQuery.isFetching}
            onClick={() => void analyticsQuery.refetch()}
          >
            <RefreshCw className={cn("mr-1.5 size-3.5", analyticsQuery.isFetching && "animate-spin")} aria-hidden="true" />
            Refresh
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
            <Download className="mr-1.5 size-3.5" aria-hidden="true" />
            Export CSV
          </Button>
        </div>
      </Card>

      {/* 5 Executive KPI Cards */}
      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" aria-label="Executive financial KPIs">
        {/* 1. Gross Revenue */}
        <div className="cp-card-native min-w-0 rounded-2xl p-4">
          <dt className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
            <span>Gross Revenue ({periodMeta.label})</span>
            <BarChart3 className="size-4 shrink-0 text-primary" aria-hidden="true" />
          </dt>
          <dd className="mt-2 break-words text-xl font-bold tracking-tight tabular-nums sm:text-2xl">
            {naira.format(summary.gross_revenue)}
          </dd>
          <dd className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {summary.growth_pct !== null ? (
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-medium tabular-nums",
                  summary.growth_pct >= 0
                    ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                    : "bg-red-500/12 text-red-700 dark:text-red-300"
                )}
              >
                {summary.growth_pct >= 0 ? (
                  <ArrowUpRight className="size-3" aria-hidden="true" />
                ) : (
                  <ArrowDownRight className="size-3" aria-hidden="true" />
                )}
                {Math.abs(summary.growth_pct).toFixed(1)}%
              </span>
            ) : (
              <span className="text-[11px]">All-time: {compactNaira(summary.all_time_revenue)}</span>
            )}
            <span className="truncate">
              Take rate: {summary.blended_take_rate_pct.toFixed(2)}%
            </span>
          </dd>
        </div>

        {/* 2. Est. Provider & Promo Costs */}
        <div className="cp-card-native min-w-0 rounded-2xl p-4">
          <dt className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
            <span>Est. Provider &amp; Promo Costs</span>
            <Landmark className="size-4 shrink-0 text-amber-500" aria-hidden="true" />
          </dt>
          <dd className="mt-2 break-words text-xl font-bold tracking-tight tabular-nums sm:text-2xl">
            {naira.format(summary.total_est_costs)}
          </dd>
          <dd className="mt-1.5 space-y-0.5 text-[11px] text-muted-foreground">
            <p className="tabular-nums">
              FLW NIP: {naira.format(summary.est_flutterwave_transfer_cost)} ({summary.free_transfer_count} free)
            </p>
            <p className="tabular-nums">
              Bank bonuses: {naira.format(summary.bank_bonus_subsidy)} ({summary.bank_bonus_claims_count} claims)
            </p>
          </dd>
        </div>

        {/* 3. Est. Net Profit & Margin % */}
        <div
          className={cn(
            "cp-card-native min-w-0 rounded-2xl border p-4",
            netPositive
              ? "border-emerald-500/25 bg-emerald-500/[0.04]"
              : "border-red-500/30 bg-red-500/[0.04]"
          )}
        >
          <dt className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
            <span>Est. Net Profit</span>
            <PiggyBank
              className={cn("size-4 shrink-0", netPositive ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}
              aria-hidden="true"
            />
          </dt>
          <dd
            className={cn(
              "mt-2 break-words text-xl font-bold tracking-tight tabular-nums sm:text-2xl",
              netPositive ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"
            )}
          >
            {naira.format(summary.est_net_profit)}
          </dd>
          <dd className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
            <Badge
              variant="outline"
              className={cn(
                "text-[11px] font-medium tabular-nums",
                netPositive
                  ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : "border-red-500/35 bg-red-500/12 text-red-700 dark:text-red-300"
              )}
            >
              {summary.net_margin_pct !== null ? `${summary.net_margin_pct.toFixed(1)}% margin` : "No fee rev"}
            </Badge>
            <span className="text-[11px] text-muted-foreground">
              Vol: {compactNaira(summary.total_processed_volume)}
            </span>
          </dd>
        </div>

        {/* 4. Adashe Pipeline Fees */}
        <div className="cp-card-native min-w-0 rounded-2xl p-4">
          <dt className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
            <span>Adashe Pipeline Fees</span>
            <Repeat className="size-4 shrink-0 text-violet-500" aria-hidden="true" />
          </dt>
          <dd className="mt-2 break-words text-xl font-bold tracking-tight tabular-nums sm:text-2xl">
            {naira.format(ue.adashe_projected_pipeline_fees)}
          </dd>
          <dd className="mt-1.5 space-y-0.5 text-[11px] text-muted-foreground">
            <p>{ue.adashe_circles_active_or_forming} active or forming circles</p>
            <p className="tabular-nums">Scheduled pots: {compactNaira(ue.adashe_projected_pot_volume)}</p>
          </dd>
        </div>

        {/* 5. Ice Vault TVL (Float) */}
        <div className="cp-card-native min-w-0 rounded-2xl p-4">
          <dt className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
            <span>Ice Vault TVL (Float)</span>
            <Snowflake className="size-4 shrink-0 text-sky-500" aria-hidden="true" />
          </dt>
          <dd className="mt-2 break-words text-xl font-bold tracking-tight tabular-nums sm:text-2xl">
            {naira.format(ue.ice_vault_tvl)}
          </dd>
          <dd className="mt-1.5 space-y-0.5 text-[11px] text-muted-foreground">
            <p>
              {ue.ice_vault_active_plans} active lock{ue.ice_vault_active_plans === 1 ? "" : "s"}
              {ue.ice_vault_avg_lock_days > 0 ? ` · avg ${ue.ice_vault_avg_lock_days}d` : ""}
            </p>
            <p className="tabular-nums">Total float: {compactNaira(ue.total_treasury_float)}</p>
          </dd>
        </div>
      </dl>

      {/* Interactive Recharts Daily Trend Chart */}
      <Card className="space-y-4 rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold tracking-tight">
              Daily Revenue by Stream &amp; Net Profit
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {period === 0
                ? "Showing up to the last 90 Lagos calendar days for chart clarity."
                : `Daily Africa/Lagos breakdown for ${periodMeta.longLabel.toLowerCase()}.`}
            </p>
          </div>
          <div className="inline-flex rounded-xl border bg-muted/40 p-1">
            <button
              type="button"
              onClick={() => setChartMode("streams")}
              aria-pressed={chartMode === "streams"}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                chartMode === "streams"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Streams &amp; Net Profit
            </button>
            <button
              type="button"
              onClick={() => setChartMode("profit")}
              aria-pressed={chartMode === "profit"}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                chartMode === "profit"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Gross Rev vs Costs
            </button>
          </div>
        </div>

        {!hasChartActivity ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-muted/20 px-4 py-12 text-center">
            <BarChart3 className="mb-2 size-8 text-muted-foreground/60" aria-hidden="true" />
            <p className="text-sm font-medium">No fee revenue or outbound transfer costs recorded in this window</p>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              Once bank transfer fees, group/Adashe creation fees, or Adashe cycle payout fees settle, daily stacked trends and net profit lines will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="h-72 w-full sm:h-80">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={18}
                  className="fill-muted-foreground"
                />
                <YAxis
                  tick={{ fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: number) => compactNaira(v)}
                  width={68}
                  className="fill-muted-foreground"
                />
                <Tooltip
                  formatter={(value: number, name: string) => [naira.format(Number(value) || 0), name]}
                  labelFormatter={(_, payload) => {
                    const iso = payload?.[0]?.payload?.date;
                    return iso ? `Date: ${iso} (Lagos)` : "";
                  }}
                  contentStyle={{
                    borderRadius: "12px",
                    border: "1px solid hsl(var(--border))",
                    backgroundColor: "hsl(var(--popover))",
                    color: "hsl(var(--popover-foreground))",
                    fontSize: "12px",
                  }}
                />
                <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }} />
                {chartMode === "streams" ? (
                  <>
                    <Bar dataKey="bank_transfer" name="Bank Transfers" stackId="rev" fill="#0ea5e9" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="group_creation" name="Group & Adashe Creation" stackId="rev" fill="#10b981" />
                    <Bar dataKey="adashe_payout" name="Adashe Payouts" stackId="rev" fill="#8b5cf6" />
                    <Bar dataKey="group_withdrawal" name="Group Withdrawals" stackId="rev" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                    <Line
                      type="monotone"
                      dataKey="net_profit"
                      name="Est. Net Profit"
                      stroke="#14b8a6"
                      strokeWidth={2.25}
                      dot={false}
                      activeDot={{ r: 4 }}
                    />
                  </>
                ) : (
                  <>
                    <Bar dataKey="total_revenue" name="Gross Revenue" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="est_cost" name="Est. NIP + Bonus Costs" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                    <Line
                      type="monotone"
                      dataKey="net_profit"
                      name="Est. Net Profit"
                      stroke="#0ea5e9"
                      strokeWidth={2.25}
                      dot={false}
                      activeDot={{ r: 4 }}
                    />
                  </>
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      {/* Full Business Model P&L Table */}
      <Card className="space-y-4 rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <Layers className="size-4 text-primary" aria-hidden="true" />
              Business Model P&amp;L Breakdown ({periodMeta.longLabel})
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Direct NIP payout costs (₦10.75 / ₦26.88 / ₦53.75) are attributed to Bank Transfers. Internal wallet fees (Group &amp; Adashe) carry ₦0 direct payout cost.
            </p>
          </div>
          <Badge variant="outline" className="text-xs tabular-nums">
            {totalStreamTx.toLocaleString("en-NG")} fee-bearing txns
          </Badge>
        </div>

        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b bg-muted/45 text-xs font-medium text-muted-foreground">
              <tr>
                <th className="px-3.5 py-2.5">Revenue Stream</th>
                <th className="px-3 py-2.5 text-right">Revenue</th>
                <th className="px-3 py-2.5 text-right">Txns</th>
                <th className="px-3 py-2.5 text-right">Volume</th>
                <th className="px-3 py-2.5 text-right">Avg Fee</th>
                <th className="px-3 py-2.5 text-right">Est. Cost</th>
                <th className="px-3 py-2.5 text-right">Est. Net Profit</th>
                <th className="px-3 py-2.5 text-right">Margin</th>
                <th className="px-3.5 py-2.5">Rev Share</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {streams.map((s) => {
                const isLoss = s.est_net_profit < 0;
                return (
                  <tr key={s.key} className="hover:bg-muted/25">
                    <td className="px-3.5 py-3">
                      <p className="font-medium text-foreground">{s.label}</p>
                      <span className="text-[11px] text-muted-foreground">{s.category}</span>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums">
                      {naira.format(s.revenue)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">
                      {s.tx_count.toLocaleString("en-NG")}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">
                      {compactNaira(s.volume)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">
                      {s.tx_count > 0 ? naira.format(s.avg_fee) : "—"}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">
                      {s.est_direct_cost > 0 ? naira.format(s.est_direct_cost) : "₦0.00"}
                    </td>
                    <td
                      className={cn(
                        "px-3 py-3 text-right font-semibold tabular-nums",
                        isLoss
                          ? "text-red-600 dark:text-red-400"
                          : s.est_net_profit > 0
                            ? "text-emerald-700 dark:text-emerald-300"
                            : "text-muted-foreground"
                      )}
                    >
                      {naira.format(s.est_net_profit)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {s.margin_pct !== null ? (
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-medium",
                            s.margin_pct >= 50
                              ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                              : s.margin_pct >= 0
                                ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                                : "bg-red-500/12 text-red-700 dark:text-red-300"
                          )}
                        >
                          {s.margin_pct.toFixed(1)}%
                        </span>
                      ) : s.est_direct_cost > 0 ? (
                        <span className="rounded-full bg-red-500/12 px-2 py-0.5 text-xs font-medium text-red-700 dark:text-red-300">
                          Subsidized
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-20 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary transition-all"
                            style={{ width: `${Math.min(100, Math.max(0, s.share_pct))}%` }}
                          />
                        </div>
                        <span className="w-11 text-right text-xs tabular-nums text-muted-foreground">
                          {s.share_pct.toFixed(1)}%
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {/* Bank Bonus Promo Line */}
              <tr className="bg-muted/20 text-xs">
                <td className="px-3.5 py-2.5">
                  <p className="font-medium text-foreground">Bank Account Setup Bonus Subsidy</p>
                  <span className="text-[11px] text-muted-foreground">Acquisition Promo ({summary.bank_bonus_claims_count} claims)</span>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">₦0.00</td>
                <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{summary.bank_bonus_claims_count}</td>
                <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">—</td>
                <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">—</td>
                <td className="px-3 py-2.5 text-right font-medium tabular-nums text-amber-700 dark:text-amber-300">
                  {naira.format(summary.bank_bonus_subsidy)}
                </td>
                <td className="px-3 py-2.5 text-right font-medium tabular-nums text-red-600 dark:text-red-400">
                  {summary.bank_bonus_subsidy > 0 ? naira.format(-summary.bank_bonus_subsidy) : "₦0.00"}
                </td>
                <td className="px-3 py-2.5 text-right text-muted-foreground">Promo</td>
                <td className="px-3.5 py-2.5 text-muted-foreground">—</td>
              </tr>
            </tbody>
            <tfoot className="border-t-2 bg-accent/35 font-semibold">
              <tr>
                <td className="px-3.5 py-3">Total Platform P&amp;L</td>
                <td className="px-3 py-3 text-right tabular-nums">{naira.format(summary.gross_revenue)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{totalStreamTx.toLocaleString("en-NG")}</td>
                <td className="px-3 py-3 text-right tabular-nums">{compactNaira(summary.total_processed_volume)}</td>
                <td className="px-3 py-3 text-right tabular-nums">
                  {totalStreamTx > 0 ? naira.format(summary.gross_revenue / totalStreamTx) : "—"}
                </td>
                <td className="px-3 py-3 text-right tabular-nums">{naira.format(summary.total_est_costs)}</td>
                <td
                  className={cn(
                    "px-3 py-3 text-right tabular-nums",
                    netPositive ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"
                  )}
                >
                  {naira.format(summary.est_net_profit)}
                </td>
                <td className="px-3 py-3 text-right tabular-nums">
                  {summary.net_margin_pct !== null ? `${summary.net_margin_pct.toFixed(1)}%` : "—"}
                </td>
                <td className="px-3.5 py-3 text-xs tabular-nums">100.0%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {/* Unit Economics & Treasury Float / Bulk Payroll Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Left: Unit Economics & Conversion Funnel */}
        <Card className="space-y-4 rounded-2xl p-4 sm:p-6">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <Users className="size-4 text-primary" aria-hidden="true" />
              Unit Economics &amp; Conversion Funnel
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              User monetization efficiency and free-to-paid conversion across Standard Pools &amp; Adashe.
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {[
              { label: "Total Users", value: ue.total_users.toLocaleString("en-NG"), sub: `${ue.bvn_verified_users.toLocaleString("en-NG")} BVN verified` },
              { label: "Active Users (30D)", value: ue.active_users_30d.toLocaleString("en-NG"), sub: `${ue.paying_users.toLocaleString("en-NG")} paid fees (${periodMeta.label})` },
              { label: "ARPU / Active ARPU", value: naira.format(ue.arpu), sub: `Active: ${naira.format(ue.active_arpu)}` },
              { label: "ARPPU (Paying)", value: naira.format(ue.arppu), sub: `Per fee-paying user` },
              {
                label: "Pool Free→Paid Conv.",
                value: `${ue.free_to_paid_group_conversion_pct.toFixed(1)}%`,
                sub: `${ue.standard_groups_public} public · ${ue.standard_groups_paid_private} paid private`,
              },
              {
                label: "Adashe Circles",
                value: ue.adashe_circles_total.toLocaleString("en-NG"),
                sub: `${ue.adashe_paid_circles} paid · ${ue.adashe_circles_completed} completed`,
              },
            ].map((item) => (
              <div key={item.label} className="rounded-xl border bg-muted/30 p-3">
                <dt className="text-[11px] font-medium text-muted-foreground">{item.label}</dt>
                <dd className="mt-1 break-words text-base font-semibold tabular-nums">{item.value}</dd>
                <dd className="mt-0.5 text-[11px] text-muted-foreground">{item.sub}</dd>
              </div>
            ))}
          </dl>

          <div className="rounded-xl border bg-accent/25 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">Standard Pools Inventory</span>
              <span className="tabular-nums text-muted-foreground">
                {ue.standard_groups_total.toLocaleString("en-NG")} total ({ue.paid_standard_group_share_pct.toFixed(1)}% paid)
              </span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-background/80 p-2">
                <p className="text-[11px] text-muted-foreground">Public (₦1k)</p>
                <p className="mt-0.5 font-semibold tabular-nums">{ue.standard_groups_public.toLocaleString("en-NG")}</p>
              </div>
              <div className="rounded-lg bg-background/80 p-2">
                <p className="text-[11px] text-muted-foreground">Private Total</p>
                <p className="mt-0.5 font-semibold tabular-nums">{ue.standard_groups_private.toLocaleString("en-NG")}</p>
              </div>
              <div className="rounded-lg bg-background/80 p-2">
                <p className="text-[11px] text-muted-foreground">Paid Private (₦500)</p>
                <p className="mt-0.5 font-semibold tabular-nums">{ue.standard_groups_paid_private.toLocaleString("en-NG")}</p>
              </div>
            </div>
          </div>
        </Card>

        {/* Right: Treasury Float & Bulk Payroll */}
        <Card className="space-y-4 rounded-2xl p-4 sm:p-6">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <Wallet className="size-4 text-primary" aria-hidden="true" />
              Treasury Float Opportunity &amp; Bulk Payroll
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Total NGN balances held across CollectiPay wallets, active pools, and Ice Vault locks.
            </p>
          </div>

          <div className="space-y-2.5 rounded-xl border bg-muted/25 p-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">Total Platform Float</span>
              <span className="text-lg font-bold tabular-nums">{naira.format(ue.total_treasury_float)}</span>
            </div>
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="bg-emerald-500" style={{ width: `${walletFloatPct}%` }} title={`Wallet float: ${walletFloatPct}%`} />
              <div className="bg-violet-500" style={{ width: `${groupFloatPct}%` }} title={`Group liquidity: ${groupFloatPct}%`} />
              <div className="bg-sky-500" style={{ width: `${iceVaultFloatPct}%` }} title={`Ice Vault TVL: ${iceVaultFloatPct}%`} />
            </div>
            <div className="grid gap-2 pt-1 text-xs sm:grid-cols-3">
              <div className="flex items-center gap-1.5">
                <span className="size-2.5 shrink-0 rounded-full bg-emerald-500" />
                <div className="min-w-0">
                  <p className="text-[11px] text-muted-foreground">Wallets</p>
                  <p className="truncate font-semibold tabular-nums">{compactNaira(ue.platform_wallet_float)}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="size-2.5 shrink-0 rounded-full bg-violet-500" />
                <div className="min-w-0">
                  <p className="text-[11px] text-muted-foreground">Group Pools</p>
                  <p className="truncate font-semibold tabular-nums">{compactNaira(ue.platform_group_liquidity)}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="size-2.5 shrink-0 rounded-full bg-sky-500" />
                <div className="min-w-0">
                  <p className="text-[11px] text-muted-foreground">Ice Vault TVL</p>
                  <p className="truncate font-semibold tabular-nums">{compactNaira(ue.ice_vault_tvl)}</p>
                </div>
              </div>
            </div>
            <p className="border-t pt-2 text-[11px] text-muted-foreground">
              Illustrative annualized NGN T-Bill/MMF treasury yield at 16% p.a.:{" "}
              <strong className="text-foreground tabular-nums">
                {naira.format(ue.total_treasury_float * 0.16)}/yr
              </strong>{" "}
              ({naira.format((ue.total_treasury_float * 0.16) / 12)}/mo) via a licensed custodian partner.
            </p>
          </div>

          <div className="rounded-xl border bg-muted/25 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                <Building2 className="size-3.5 text-primary" aria-hidden="true" />
                Bulk Transfers &amp; Payroll ({periodMeta.label})
              </span>
              <Badge variant="outline" className="text-[11px]">
                {ue.bulk_transfer_batches} batch{ue.bulk_transfer_batches === 1 ? "" : "es"}
              </Badge>
            </div>
            <dl className="mt-2.5 grid grid-cols-3 gap-2 text-xs">
              <div>
                <dt className="text-[11px] text-muted-foreground">Disbursed Vol</dt>
                <dd className="mt-0.5 font-semibold tabular-nums">{compactNaira(ue.bulk_transfer_volume)}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">Recipients</dt>
                <dd className="mt-0.5 font-semibold tabular-nums">{ue.bulk_transfer_recipients.toLocaleString("en-NG")}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted-foreground">Fees + VAT</dt>
                <dd className="mt-0.5 font-semibold tabular-nums">
                  {naira.format(ue.bulk_transfer_fees + ue.bulk_transfer_vat)}
                </dd>
              </div>
            </dl>
          </div>
        </Card>
      </div>

      {/* Actionable Revenue Maximization Insights Panel */}
      <Card className="space-y-4 rounded-2xl border-primary/20 bg-gradient-to-b from-primary/[0.03] to-transparent p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <Sparkles className="size-4 text-primary" aria-hidden="true" />
              Revenue Maximization Opportunities
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
              Actionable monetization levers derived from CollectiPay’s live pricing config, fee ledger, NIP payout costs, and under-monetized product features.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenScaleAdvisor && (
              <Button type="button" size="sm" onClick={onOpenScaleAdvisor}>
                <Calculator className="mr-1.5 size-3.5" aria-hidden="true" />
                Scale &amp; Profitability Advisor
              </Button>
            )}
            {onOpenPricingControls && (
              <Button type="button" variant="outline" size="sm" onClick={onOpenPricingControls}>
                <SlidersHorizontal className="mr-1.5 size-3.5" aria-hidden="true" />
                Open Fee &amp; Pricing Controls
              </Button>
            )}
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {insights.map((insight) => (
            <article
              key={insight.id}
              className="flex flex-col justify-between gap-3 rounded-xl border bg-background p-4 shadow-sm"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Badge variant="outline" className={cn("text-[11px] font-medium", PRIORITY_BADGE_STYLES[insight.priority])}>
                    {insight.priority}
                  </Badge>
                  <Lightbulb className="size-4 text-muted-foreground/70" aria-hidden="true" />
                </div>
                <h4 className="text-sm font-semibold leading-snug text-foreground">{insight.title}</h4>
                <p className="text-xs leading-relaxed text-muted-foreground">{insight.diagnosis}</p>
                <p className="rounded-lg bg-muted/45 p-2.5 text-xs leading-relaxed text-foreground">
                  <strong className="font-semibold">Action:</strong> {insight.recommendation}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs">
                <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Upside: {insight.estimatedUpside}
                </span>
                {insight.canAdjustInPricing && onOpenPricingControls && (
                  <button
                    type="button"
                    onClick={onOpenPricingControls}
                    className="text-xs font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Adjust now →
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      </Card>

      {/* Recent Fee Ledger Events */}
      <Card className="space-y-3 rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold tracking-tight">Recent Fee Ledger Events</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Latest 15 verified fee entries recorded in <code className="rounded bg-muted px-1 py-0.5 text-[11px]">platform_fee_ledger</code> for {periodMeta.longLabel.toLowerCase()}.
            </p>
          </div>
          <Badge variant="outline" className="text-xs tabular-nums">
            {recentEvents.length} shown
          </Badge>
        </div>

        {recentEvents.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            No fee events recorded during {periodMeta.longLabel.toLowerCase()}.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[640px] text-left text-xs sm:text-sm">
              <thead className="border-b bg-muted/45 text-xs font-medium text-muted-foreground">
                <tr>
                  <th className="px-3.5 py-2.5">Stream</th>
                  <th className="px-3 py-2.5">User / Context</th>
                  <th className="px-3 py-2.5 text-right">Gross Amt</th>
                  <th className="px-3 py-2.5 text-right">Fee Earned</th>
                  <th className="px-3.5 py-2.5 text-right">Earned At (Lagos)</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {recentEvents.map((ev) => (
                  <tr key={ev.transaction_id} className="hover:bg-muted/25">
                    <td className="px-3.5 py-2.5">
                      <Badge variant="secondary" className="text-[11px] font-medium">
                        {ev.stream_label}
                      </Badge>
                    </td>
                    <td className="max-w-[260px] px-3 py-2.5">
                      <p className="truncate font-medium text-foreground">
                        {ev.group_name || ev.description || "Platform fee"}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {ev.user_name}
                        {ev.user_email && ev.user_email !== ev.user_name ? ` · ${ev.user_email}` : ""}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {naira.format(ev.gross_amount)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                      +{naira.format(ev.amount)}
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs text-muted-foreground">
                      {formatLagosDateTime(ev.earned_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
