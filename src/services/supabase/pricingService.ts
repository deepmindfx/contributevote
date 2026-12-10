import { supabase } from "@/integrations/supabase/client";

export type PlatformPricing = {
  daily_free_transfers: number;
  friday_free: boolean;
  group_withdrawal_percent: number;
  bank_transfer_fees_enabled: boolean;
  bank_transfer_small_fee: number;
  bank_transfer_large_fee: number;
  bank_transfer_threshold: number;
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
  fees_enabled?: boolean;
};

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

export function pricedTransferFee(amount: number, policy: TransferAllowance) {
  return policy.fees_enabled === false || policy.free_today || policy.daily_remaining > 0 ? 0 : amount > policy.threshold ? policy.large_fee : policy.small_fee;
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
