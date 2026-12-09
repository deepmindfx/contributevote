import { supabase } from "@/integrations/supabase/client";

export interface FlutterwaveCurrencyAccount {
  currency: string;
  available_balance: number;
  ledger_balance: number;
  unsettled_balance: number;
}

export type TreasuryMatchStatus =
  | "matched"
  | "status_mismatch"
  | "amount_mismatch"
  | "missing_in_collectipay"
  | "missing_in_flutterwave"
  | "non_successful_flw";

export interface TreasuryReconRow {
  direction: "inbound" | "outbound";
  match_status: TreasuryMatchStatus;
  issue_summary: string | null;
  created_at: string;
  currency: string;
  flw_id: string | null;
  flw_reference: string | null;
  flw_status: string | null;
  flw_amount: number | null;
  flw_fee: number | null;
  flw_settled_amount: number | null;
  flw_party: string | null;
  flw_bank: string | null;
  flw_message: string | null;
  cp_id: string | null;
  cp_reference: string | null;
  cp_status: string | null;
  cp_amount: number | null;
  cp_user: string | null;
  cp_type: string | null;
}

export interface FlutterwaveSettlementRecord {
  id: string;
  currency: string;
  gross_amount: number;
  net_amount: number;
  app_fee: number;
  merchant_fee: number;
  transaction_count: number;
  status: string;
  destination: string;
  due_date: string | null;
  processed_date: string | null;
  created_at: string | null;
}

export interface AdminFlutterwaveTreasurySnapshot {
  success: boolean;
  generated_at: string;
  window_days: number;
  mode: "live" | "test" | string;
  reconciliation_run: Record<string, unknown> | null;
  api_status: {
    balances_ok: boolean;
    inbound_ok: boolean;
    transfers_ok: boolean;
    settlements_ok: boolean;
    warnings: string[];
  };
  flutterwave_accounts: FlutterwaveCurrencyAccount[];
  ngn_reconciliation: {
    verdict: "healthy" | "clearing" | "attention";
    flw_available: number;
    flw_ledger: number;
    flw_unsettled: number;
    cp_user_wallets: number;
    cp_funded_wallets_count: number;
    cp_group_pools: number;
    cp_funded_groups_count: number;
    cp_ice_vault_held: number;
    cp_ice_vault_count: number;
    cp_pending_transfers: number;
    cp_pending_transfers_count: number;
    cp_total_user_liabilities: number;
    cp_platform_fees: number;
    cp_platform_fees_window: number;
    cp_total_book_balance: number;
    coverage_pct: number;
    variance_vs_liabilities: number;
    variance_vs_book: number;
    payout_headroom_vs_wallets: number;
    unmatched_inbound_queue_count: number;
    unmatched_inbound_queue_amount: number;
    open_failed_transfers_count: number;
  };
  money_flow: {
    all_time: {
      cp_inbound: number;
      cp_outbound: number;
      cp_net_external: number;
      cp_transfer_fees: number;
      cp_admin_credits: number;
      cp_admin_debits: number;
    };
    window: {
      days: number;
      cp_inbound: number;
      cp_inbound_count: number;
      cp_outbound: number;
      cp_outbound_count: number;
      cp_net: number;
      flw_inbound_gross: number;
      flw_inbound_fees: number;
      flw_inbound_net: number;
      flw_outbound_principal: number;
      flw_outbound_fees: number;
      flw_net_after_fees: number;
    };
  };
  matching_summary: {
    discrepancies_count: number;
    outbound_total: number;
    outbound_matched: number;
    inbound_total: number;
    inbound_matched: number;
  };
  discrepancies: TreasuryReconRow[];
  outbound_reconciliation: TreasuryReconRow[];
  inbound_reconciliation: TreasuryReconRow[];
  settlements: FlutterwaveSettlementRecord[];
}

export async function fetchAdminFlutterwaveTreasury(options?: {
  action?: "snapshot" | "reconcile";
  days?: number;
}): Promise<AdminFlutterwaveTreasurySnapshot> {
  const { data, error } = await supabase.functions.invoke<AdminFlutterwaveTreasurySnapshot & { error?: string }>(
    "admin-flutterwave-treasury",
    {
      body: {
        action: options?.action ?? "snapshot",
        days: options?.days ?? 30,
      },
    }
  );

  if (error) {
    let message = "Could not load Flutterwave treasury snapshot.";
    try {
      const ctx = (error as { context?: unknown }).context;
      if (ctx instanceof Response) {
        const parsed = await ctx.json().catch(() => null);
        if (typeof parsed?.error === "string" && parsed.error.trim()) {
          message = parsed.error.trim();
        }
      } else if (
        typeof error.message === "string" &&
        error.message.trim() &&
        !error.message.includes("non-2xx")
      ) {
        message = error.message.trim();
      }
    } catch {
      // keep default friendly error
    }
    throw new Error(message);
  }
  if (!data || !data.success) {
    throw new Error(data?.error || "Flutterwave treasury reconciliation returned an invalid response.");
  }
  return data;
}
