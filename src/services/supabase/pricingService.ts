import { supabase } from "@/integrations/supabase/client";

export type PlatformPricing = {
  daily_free_transfers: number;
  friday_free: boolean;
  group_withdrawal_percent: number;
  bank_transfer_fees_enabled: boolean;
  bank_transfer_small_fee: number;
  bank_transfer_large_fee: number;
  bank_transfer_threshold: number;
  bank_transfer_high_threshold: number;
  bank_transfer_high_fee: number;
  free_transfer_max_amount: number;
  group_withdrawal_fees_enabled: boolean;
  adashe_payout_fees_enabled: boolean;
  adashe_payout_percent: number;
  adashe_payout_fee_cap: number;
  adashe_free_circles_limit: number;
  adashe_creation_fee: number;
  updated_at: string;
};

export type TransferAllowance = {
  daily_limit: number;
  daily_remaining: number;
  friday_free: boolean;
  free_today: boolean;
  small_fee: number;
  large_fee: number;
  threshold: number;
  high_fee?: number;
  high_threshold?: number;
  free_transfer_max_amount?: number;
  fees_enabled?: boolean;
};

export const FLW_NIP_COSTS = {
  small: 10.75,
  medium: 26.88,
  large: 53.75,
} as const;

export const FLW_NIP_EX_VAT_COSTS = {
  small: 10.0,
  medium: 25.0,
  large: 50.0,
} as const;

export const RECOMMENDED_SCALE_PRICING = {
  bank_transfer_fees_enabled: true,
  bank_transfer_threshold: 5000,
  bank_transfer_high_threshold: 50000,
  bank_transfer_small_fee: 15,
  bank_transfer_large_fee: 35,
  bank_transfer_high_fee: 65,
  daily_free_transfers: 1,
  friday_free: true,
  free_transfer_max_amount: 5000,
  group_withdrawal_fees_enabled: true,
  group_withdrawal_percent: 0.75,
  adashe_payout_fees_enabled: true,
  adashe_payout_percent: 1,
  adashe_payout_fee_cap: 2500,
  adashe_free_circles_limit: 1,
  adashe_creation_fee: 1000,
} as const;

export const RECOMMENDED_BULK_MARKUP_PRESET = {
  small_fee: 25,
  medium_fee: 45,
  large_fee: 75,
  vat_percent: 7.5,
} as const;

export type PricingReport = {
  pricing: PlatformPricing;
  revenue: {
    bank_transfer: number;
    group_withdrawal: number;
    group_creation: number;
    group_creation_count: number;
    adashe_payout?: number;
    adashe_payout_count?: number;
    last_30_days: number;
    total: number;
  };
  recent_group_creation_fees: { transaction_id: string; group_name: string; amount: number; earned_at: string }[];
};

export const naira = new Intl.NumberFormat("en-NG", {
  style: "currency", currency: "NGN", currencyDisplay: "narrowSymbol",
});

export function isFreeTransferEligibleForAmount(amount: number, policy: TransferAllowance): boolean {
  if (policy.fees_enabled === false) return true;
  if (!(policy.free_today || policy.daily_remaining > 0)) return false;
  const maxFree = Number(policy.free_transfer_max_amount ?? 0);
  return maxFree <= 0 || amount <= maxFree;
}

export function pricedTransferFee(amount: number, policy: TransferAllowance): number {
  if (policy.fees_enabled === false) return 0;
  if (isFreeTransferEligibleForAmount(amount, policy)) return 0;
  const threshold = Number(policy.threshold ?? 5000);
  const highThreshold = Math.max(threshold, Number(policy.high_threshold ?? 50000));
  if (amount <= threshold) return Number(policy.small_fee ?? 0);
  if (amount <= highThreshold) return Number(policy.large_fee ?? 0);
  return Number(policy.high_fee ?? policy.large_fee ?? 0);
}

export function withdrawalFee(amount: number, rate: number) {
  const cents = Math.round(amount * 100);
  return Math.max(0, Math.min(cents - 1, Math.round((cents * Math.round(rate * 100)) / 10_000))) / 100;
}

export function computeAdashePayoutFee(grossPot: number, feePercent: number, feeCap?: number | null) {
  const grossCents = Math.round(Math.max(0, Number(grossPot) || 0) * 100);
  const gross = grossCents / 100;
  const pct = Math.max(0, Number(feePercent) || 0);
  const capCents = Math.round(Math.max(0, Number(feeCap) || 0) * 100);
  const cap = capCents / 100;
  if (grossCents <= 0 || pct <= 0) {
    return { gross, fee: 0, net: gross, feePercent: 0, feeCap: cap, isCapped: false };
  }
  const pctBps = Math.round(pct * 100);
  const rawFeeCents = Math.floor((grossCents * pctBps + 5000) / 10_000);
  const cappedFeeCents = capCents > 0 ? Math.min(rawFeeCents, capCents) : rawFeeCents;
  const finalFeeCents = Math.min(cappedFeeCents, Math.max(grossCents - 1, 0));
  const netCents = grossCents - finalFeeCents;
  return {
    gross,
    fee: finalFeeCents / 100,
    net: netCents / 100,
    feePercent: pct,
    feeCap: cap,
    isCapped: capCents > 0 && rawFeeCents > capCents,
  };
}

export function formatAdashePayoutFeeLabel(feePercent: number, feeCap?: number | null) {
  const pct = Math.max(0, Number(feePercent) || 0);
  const cap = Math.max(0, Number(feeCap) || 0);
  if (pct <= 0) return "0% payout fee";
  const pctText = Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2).replace(/\.?0+$/, "")}%`;
  return cap > 0
    ? `${pctText} payout fee (max ₦${cap.toLocaleString("en-NG")})`
    : `${pctText} payout fee`;
}

export async function getTransferAllowance(): Promise<TransferAllowance> {
  const { data, error } = await supabase.rpc("get_wallet_transfer_allowance");
  if (error || !data) throw new Error(error?.message || "Transfer pricing is unavailable.");
  return data as TransferAllowance;
}

export async function getPlatformPricing(): Promise<PlatformPricing> {
  const { data, error } = await supabase.rpc("get_platform_pricing");
  if (error || !data) throw new Error(error?.message || "Pricing is unavailable.");
  return data as PlatformPricing;
}

export async function getPricingReport(): Promise<PricingReport> {
  const { data, error } = await supabase.rpc("admin_platform_pricing_report");
  if (error || !data) throw new Error(error?.message || "Pricing report is unavailable.");
  return data as PricingReport;
}

export async function savePlatformPricing(settings: Omit<PlatformPricing, "updated_at">) {
  const { error } = await supabase.rpc("admin_save_transfer_pricing", { p_settings: settings });
  if (error) throw new Error(error.message);
}

export async function getGroupWithdrawalPolicy(groupId: string) {
  const { data, error } = await supabase.rpc("get_group_withdrawal_policy", { p_group_id: groupId });
  if (error || !data) throw new Error(error?.message || "Group pricing is unavailable.");
  return data as { percent: number; override: boolean | null };
}

export async function setGroupWithdrawalOverride(groupId: string, enabled: boolean | null) {
  const { error } = await supabase.rpc("admin_set_group_withdrawal_fee", { p_group_id: groupId, p_enabled: enabled });
  if (error) throw new Error(error.message);
}

export type RevenuePeriodDays = 7 | 30 | 90 | 0;

export type RevenueStreamKey =
  | "bank_transfer"
  | "group_creation_public"
  | "group_creation_private"
  | "adashe_creation"
  | "adashe_payout"
  | "group_withdrawal";

export type RevenueStreamMetrics = {
  key: RevenueStreamKey;
  label: string;
  category: string;
  revenue: number;
  prev_revenue: number;
  tx_count: number;
  volume: number;
  avg_fee: number;
  share_pct: number;
  est_direct_cost: number;
  est_net_profit: number;
  margin_pct: number | null;
};

export type RevenueDailyPoint = {
  date: string;
  bank_transfer: number;
  group_creation: number;
  adashe_payout: number;
  group_withdrawal: number;
  total_revenue: number;
  est_cost: number;
  net_profit: number;
};

export type RevenueUnitEconomics = {
  total_users: number;
  bvn_verified_users: number;
  active_users_30d: number;
  paying_users: number;
  arpu: number;
  active_arpu: number;
  arppu: number;
  standard_groups_total: number;
  standard_groups_public: number;
  standard_groups_private: number;
  standard_groups_paid_private: number;
  free_to_paid_group_conversion_pct: number;
  paid_standard_group_share_pct: number;
  adashe_circles_total: number;
  adashe_circles_active_or_forming: number;
  adashe_circles_completed: number;
  adashe_paid_circles: number;
  adashe_projected_pipeline_fees: number;
  adashe_projected_pot_volume: number;
  ice_vault_active_plans: number;
  ice_vault_tvl: number;
  ice_vault_avg_lock_days: number;
  platform_wallet_float: number;
  platform_group_liquidity: number;
  total_treasury_float: number;
  bulk_transfer_batches: number;
  bulk_transfer_recipients: number;
  bulk_transfer_volume: number;
  bulk_transfer_fees: number;
  bulk_transfer_vat: number;
};

export type RevenuePricingSnapshot = {
  daily_free_transfers?: number;
  friday_free?: boolean;
  bank_transfer_fees_enabled?: boolean;
  bank_transfer_small_fee?: number;
  bank_transfer_large_fee?: number;
  bank_transfer_threshold?: number;
  bank_transfer_high_fee?: number;
  bank_transfer_high_threshold?: number;
  free_transfer_max_amount?: number;
  group_withdrawal_fees_enabled?: boolean;
  group_withdrawal_percent?: number;
  adashe_payout_fees_enabled?: boolean;
  adashe_payout_percent?: number;
  adashe_payout_fee_cap?: number;
  adashe_free_circles_limit?: number;
  adashe_creation_fee?: number;
  bulk_enabled?: boolean;
  bulk_small_fee?: number;
  bulk_medium_fee?: number;
  bulk_large_fee?: number;
  bulk_vat_percent?: number;
};

export type RevenueFeeEvent = {
  transaction_id: string;
  earned_at: string;
  source: string;
  stream_key: string;
  stream_label: string;
  amount: number;
  gross_amount: number;
  user_name: string;
  user_email: string | null;
  group_name: string | null;
  description: string | null;
};

export type RevenueProfitAnalytics = {
  period_days: RevenuePeriodDays;
  generated_at: string;
  summary: {
    gross_revenue: number;
    prev_gross_revenue: number;
    growth_pct: number | null;
    all_time_revenue: number;
    est_flutterwave_transfer_cost: number;
    free_transfer_count: number;
    paid_transfer_count: number;
    free_transfer_cost: number;
    outbound_transfer_count: number;
    outbound_gt50k_count: number;
    bank_bonus_subsidy: number;
    bank_bonus_claims_count: number;
    total_est_costs: number;
    est_net_profit: number;
    net_margin_pct: number | null;
    total_processed_volume: number;
    blended_take_rate_pct: number;
  };
  streams: RevenueStreamMetrics[];
  daily_series: RevenueDailyPoint[];
  unit_economics: RevenueUnitEconomics;
  pricing_snapshot: RevenuePricingSnapshot;
  recent_fee_events: RevenueFeeEvent[];
};

export async function getRevenueProfitAnalytics(
  days: RevenuePeriodDays = 30,
  signal?: AbortSignal
): Promise<RevenueProfitAnalytics> {
  const rpcCall = (supabase.rpc as unknown as (
    fn: string,
    args?: Record<string, unknown>
  ) => {
    abortSignal: (sig: AbortSignal) => Promise<{ data: unknown; error: { message: string } | null }>;
  } & Promise<{ data: unknown; error: { message: string } | null }>)(
    "admin_revenue_profit_analytics",
    { p_days: days }
  );

  const { data, error } = signal ? await rpcCall.abortSignal(signal) : await rpcCall;
  if (error || !data) {
    throw new Error(error?.message || "Revenue & profit analytics are unavailable.");
  }
  return data as RevenueProfitAnalytics;
}
