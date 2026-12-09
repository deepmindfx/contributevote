import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Copy,
  Download,
  Eye,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { naira } from "@/services/supabase/pricingService";
import { AdminPageControls, useAdminRecordPage, useAdminSearch } from "./AdminRecordPage";

type ReviewStatus = "open" | "acknowledged" | "resolved";
type FailureCategory =
  | "provider_insufficient_funds"
  | "recipient_account_issue"
  | "bank_network_error"
  | "provider_rejected"
  | "never_dispatched"
  | "other";
type QueueFilter = "all" | FailureCategory | "manual_recovery_needed" | "pre_debit_blocked";
type PeriodWindow = 7 | 30 | 90 | 0;

type FailedTransferReview = {
  id: string;
  transaction_id: string | null;
  reference_id: string;
  user_id: string;
  bulk_batch_id: string | null;
  amount: number;
  fee: number;
  refunded_amount: number;
  failure_stage: "pre_debit_blocked" | "provider_failed" | "never_dispatched" | "provider_rejected";
  failure_category: FailureCategory;
  provider_status: string | null;
  provider_transfer_id: string | null;
  provider_reason: string;
  user_message: string | null;
  wallet_action: "not_debited" | "auto_refunded" | "manual_recovery_needed" | "manual_recovered";
  recipient_name: string | null;
  recipient_account: string | null;
  recipient_bank: string | null;
  provider_balance_snapshot: number | null;
  review_status: ReviewStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  admin_note: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  user_profile?: {
    name: string | null;
    email: string | null;
    wallet_balance?: number | null;
    status?: string | null;
  } | null;
  reviewer_profile?: { name: string | null; email: string | null } | null;
  tx_details?: {
    id: string;
    status: string | null;
    balance_before: number | null;
    balance_after: number | null;
    created_at: string | null;
    updated_at: string | null;
    dispatched_at: string | null;
    refunded_at: string | null;
    narration: string | null;
    total_debited: string | null;
    payout_recovery_id: string | null;
  } | null;
};

type FailedTransferAnalytics = {
  window_days: number | null;
  generated_at: string;
  summary: {
    total_flagged: number;
    open_count: number;
    acknowledged_count: number;
    resolved_count: number;
    all_time_open: number;
    manual_recovery_open: number;
    total_attempted_amount: number;
    total_principal_amount: number;
    total_refunded_amount: number;
    auto_refunded_count: number;
    pre_debit_blocked_count: number;
    pre_debit_blocked_amount: number;
    low_balance_count: number;
    low_balance_amount: number;
    latest_flw_balance_snapshot: number | null;
    latest_flw_balance_at: string | null;
    total_transfers_in_period: number;
    completed_transfers_in_period: number;
    pending_transfers_now: number;
  };
  by_category: Array<{
    category: FailureCategory;
    count: number;
    open_count: number;
    total_amount: number;
    refunded_amount: number;
    share_pct: number;
  }>;
  by_stage: Array<{
    stage: FailedTransferReview["failure_stage"];
    count: number;
    total_amount: number;
  }>;
  by_wallet_action: Array<{
    wallet_action: FailedTransferReview["wallet_action"];
    count: number;
    total_amount: number;
    refunded_amount: number;
  }>;
  top_banks: Array<{
    bank: string;
    count: number;
    total_amount: number;
    low_balance_count: number;
  }>;
  top_users: Array<{
    user_id: string;
    name: string | null;
    email: string | null;
    count: number;
    open_count: number;
    total_amount: number;
    refunded_amount: number;
  }>;
  top_reasons: Array<{
    reason: string;
    category: FailureCategory;
    count: number;
    total_amount: number;
    last_seen_at: string;
  }>;
  daily_trend: Array<{
    day: string;
    count: number;
    total_amount: number;
    low_balance_count: number;
    other_count: number;
  }>;
};

const timestampFormat = new Intl.DateTimeFormat("en-NG", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Lagos",
});

const dayLabelFormat = new Intl.DateTimeFormat("en-NG", {
  month: "short",
  day: "numeric",
  timeZone: "Africa/Lagos",
});

const categoryLabels: Record<FailureCategory, string> = {
  provider_insufficient_funds: "Flutterwave wallet low",
  recipient_account_issue: "Recipient account issue",
  bank_network_error: "Bank network error",
  provider_rejected: "Provider rejected (4xx)",
  never_dispatched: "Never dispatched",
  other: "Other provider failure",
};

const categoryPlaybook: Record<FailureCategory, { why: string; nextStep: string }> = {
  provider_insufficient_funds: {
    why: "CollectiPay's Flutterwave NGN payout/settlement wallet did not have enough available balance to fund this transfer.",
    nextStep:
      "Top up CollectiPay's Flutterwave NGN wallet (or wait for incoming settlement clearing). User funds are already protected or auto-refunded.",
  },
  recipient_account_issue: {
    why: "The receiving bank rejected the transfer due to the beneficiary account (invalid, closed, dormant, restricted, or mismatched).",
    nextStep:
      "No platform liquidity issue. If the user contacts support, ask them to verify the recipient's bank account status and retry.",
  },
  bank_network_error: {
    why: "The destination bank or NIBSS/NIP switch timed out or was temporarily unavailable during disbursement.",
    nextStep:
      "Check the Failing Destination Banks panel above for bank-wide spikes. Once confirmed settled/refunded, mark resolved.",
  },
  provider_rejected: {
    why: "Flutterwave returned an HTTP 4xx rejection on POST /transfers. Funds were kept protected until positively verified.",
    nextStep:
      "Verify this exact Reference in the Flutterwave Dashboard. If Flutterwave never debited the payout, submit a Payout Recovery review in Payment Gateway.",
  },
  never_dispatched: {
    why: "The transfer debit was reserved, but dispatch to Flutterwave did not start before the 2-minute safety window expired.",
    nextStep:
      "User wallet was auto-refunded safely. Check Edge Function logs if this occurs repeatedly.",
  },
  other: {
    why: "Flutterwave reported a terminal failure state that does not match standard liquidity or recipient account patterns.",
    nextStep:
      "Inspect the raw Flutterwave message and Flutterwave Transfer ID in your merchant dashboard before marking resolved.",
  },
};

const categoryStyles: Record<FailureCategory, string> = {
  provider_insufficient_funds: "border-red-500/35 bg-red-500/12 text-red-700 dark:text-red-300",
  provider_rejected: "border-red-500/35 bg-red-500/12 text-red-700 dark:text-red-300",
  recipient_account_issue: "border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300",
  bank_network_error: "border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300",
  never_dispatched: "border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300",
  other: "border-border bg-muted text-muted-foreground",
};

const categoryBarColors: Record<FailureCategory, string> = {
  provider_insufficient_funds: "bg-red-500",
  provider_rejected: "bg-rose-500",
  recipient_account_issue: "bg-amber-500",
  bank_network_error: "bg-orange-500",
  never_dispatched: "bg-slate-500",
  other: "bg-muted-foreground",
};

const stageLabels: Record<FailedTransferReview["failure_stage"], string> = {
  pre_debit_blocked: "Blocked before wallet debit",
  provider_failed: "Failed at Flutterwave",
  provider_rejected: "Rejected on API submit (4xx)",
  never_dispatched: "Never dispatched (2m guard)",
};

const walletActionMeta: Record<
  FailedTransferReview["wallet_action"],
  { label: (row: FailedTransferReview) => string; shortLabel: string; className: string }
> = {
  auto_refunded: {
    label: (row) => `Auto-refunded ${naira.format(Number(row.refunded_amount || row.amount || 0))}`,
    shortLabel: "Auto-refunded to user wallet",
    className: "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  },
  not_debited: {
    label: () => "Blocked pre-debit · Wallet untouched",
    shortLabel: "Blocked before debit (no charge)",
    className: "border-sky-500/30 bg-sky-500/12 text-sky-700 dark:text-sky-300",
  },
  manual_recovery_needed: {
    label: () => "Needs manual recovery check",
    shortLabel: "Needs manual verification",
    className: "border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300",
  },
  manual_recovered: {
    label: (row) => `Manually recovered ${naira.format(Number(row.refunded_amount || row.amount || 0))}`,
    shortLabel: "Manually recovered",
    className: "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  },
};

function formatElapsed(startIso?: string | null, endIso?: string | null): string | null {
  if (!startIso || !endIso) return null;
  const diffMs = Date.parse(endIso) - Date.parse(startIso);
  if (!Number.isFinite(diffMs) || diffMs < 0) return null;
  const secs = Math.round(diffMs / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function csvSafeCell(val: unknown): string {
  let s = val == null ? "" : String(val);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function AdminFailedTransferReviews({ onOpenGateway }: { onOpenGateway?: () => void }) {
  const { user, isAdmin } = useSupabaseUser();
  const queryClient = useQueryClient();
  const [windowDays, setWindowDays] = useState<PeriodWindow>(30);
  const [statusFilter, setStatusFilter] = useState<"open" | "acknowledged" | "resolved" | "all">("open");
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const search = useAdminSearch(searchInput);

  const analytics = useQuery({
    queryKey: ["admin-failed-transfer-analytics", user?.id, windowDays],
    enabled: Boolean(user?.id && isAdmin),
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .rpc("admin_failed_transfer_analytics", { p_days: windowDays })
        .abortSignal(signal);
      if (error || !data) throw new Error(error?.message || "Failed transfer analytics unavailable");
      return data as unknown as FailedTransferAnalytics;
    },
  });

  const listing = useAdminRecordPage<FailedTransferReview>(user?.id, "failed_transfers", {
    status: statusFilter,
    filter: queueFilter,
    search,
    enabled: isAdmin,
  });

  const refreshAll = async () => {
    await Promise.all([analytics.refetch(), listing.retry()]);
  };

  const updateReviewStatus = async (row: FailedTransferReview, nextStatus: ReviewStatus) => {
    if (busyId) return;
    setBusyId(row.id);
    try {
      const noteText = (notes[row.id] ?? "").trim();
      const { error } = await supabase.rpc("admin_review_failed_transfer", {
        p_review_id: row.id,
        p_status: nextStatus,
        p_note: noteText || undefined,
      });
      if (error) throw new Error(error.message);
      setNotes((prev) => {
        const copy = { ...prev };
        delete copy[row.id];
        return copy;
      });
      toast.success(
        nextStatus === "resolved"
          ? "Failed transfer marked resolved."
          : nextStatus === "acknowledged"
          ? "Failed transfer acknowledged."
          : "Failed transfer reopened for review."
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-record-page", user?.id, "failed_transfers"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-failed-transfer-analytics", user?.id] }),
        queryClient.invalidateQueries({ queryKey: ["admin-operations-overview", user?.id] }),
      ]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update failed transfer review.");
    } finally {
      setBusyId(null);
    }
  };

  const copyReference = async (ref: string) => {
    try {
      await navigator.clipboard.writeText(ref);
      toast.success("Reference copied");
    } catch {
      toast.error("Could not copy reference");
    }
  };

  const exportCsv = () => {
    if (!listing.rows.length) {
      toast.info("No rows on this page to export.");
      return;
    }
    const headers = [
      "Created At",
      "Reference",
      "Flutterwave ID",
      "User Name",
      "User Email",
      "Recipient",
      "Bank",
      "Account",
      "Principal (NGN)",
      "Fee (NGN)",
      "Refunded (NGN)",
      "Stage",
      "Category",
      "Wallet Action",
      "Review Status",
      "FLW Balance Snapshot (NGN)",
      "Admin Provider Reason",
      "Admin Note",
    ];
    const lines = [
      headers.map(csvSafeCell).join(","),
      ...listing.rows.map((r) =>
        [
          r.created_at,
          r.reference_id,
          r.provider_transfer_id ?? "",
          r.user_profile?.name ?? "",
          r.user_profile?.email ?? "",
          r.recipient_name ?? "",
          r.recipient_bank ?? "",
          r.recipient_account ?? "",
          r.amount,
          r.fee,
          r.refunded_amount,
          r.failure_stage,
          r.failure_category,
          r.wallet_action,
          r.review_status,
          r.provider_balance_snapshot ?? "",
          r.provider_reason,
          r.admin_note ?? "",
        ]
          .map(csvSafeCell)
          .join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `collectipay-failed-transfers-page-${listing.page}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${listing.rows.length} failed transfer diagnostics`);
  };

  const summary = analytics.data?.summary;
  const totalTxWindow = summary?.total_transfers_in_period ?? 0;
  const failureRatePct =
    summary && totalTxWindow > 0
      ? Math.min(100, Math.round((summary.total_flagged / totalTxWindow) * 1000) / 10)
      : 0;
  const maxDailyCount = Math.max(1, ...(analytics.data?.daily_trend.map((d) => d.count) ?? [1]));

  return (
    <div className="space-y-5">
      {/* Header & Period Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <ShieldAlert size={20} className="text-destructive" aria-hidden="true" />
            Failed transfers &amp; root-cause analysis
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Admin-only payout failure intelligence. Inspect exact Flutterwave errors, low-balance blocks,
            failing destination banks, impacted users, and wallet refund reconciliation — while end users
            only see calm, reassuring messaging.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border bg-card p-0.5" role="group" aria-label="Analytics timeframe">
            {(
              [
                [7, "7d"],
                [30, "30d"],
                [90, "90d"],
                [0, "All time"],
              ] as const
            ).map(([days, label]) => (
              <button
                key={days}
                type="button"
                onClick={() => setWindowDays(days)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  windowDays === days
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <Button type="button" variant="outline" size="sm" onClick={exportCsv} disabled={!listing.rows.length}>
            <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            CSV
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={analytics.isFetching || listing.refreshing}
            onClick={() => void refreshAll()}
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Priority Operational Banners */}
      {summary && summary.manual_recovery_open > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-3.5 text-sm"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="font-semibold text-red-800 dark:text-red-200">
                {summary.manual_recovery_open}{" "}
                {summary.manual_recovery_open === 1 ? "transfer needs" : "transfers need"} manual recovery check
              </p>
              <p className="text-xs text-red-700/90 dark:text-red-300/90">
                This transfer was not marked as auto-refunded. Verify its outcome on Flutterwave before settling or marking resolved.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={() => {
                setStatusFilter("all");
                setQueueFilter("manual_recovery_needed");
              }}
            >
              Filter manual checks
            </Button>
            {onOpenGateway && (
              <Button type="button" size="sm" variant="outline" onClick={onOpenGateway}>
                Payout recovery
                <ArrowUpRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      )}

      {summary && summary.low_balance_count > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-sm">
          <div className="flex min-w-0 items-start gap-2.5">
            <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="font-semibold text-foreground">
                Flutterwave NGN settlement wallet caused {summary.low_balance_count}{" "}
                {summary.low_balance_count === 1 ? "failure" : "failures"} ({naira.format(summary.low_balance_amount)})
                {windowDays ? ` in the last ${windowDays} days` : ""}
              </p>
              <p className="text-xs text-muted-foreground">
                {summary.latest_flw_balance_snapshot != null
                  ? `Latest recorded Flutterwave NGN available balance: ${naira.format(summary.latest_flw_balance_snapshot)} (${summary.latest_flw_balance_at ? timestampFormat.format(new Date(summary.latest_flw_balance_at)) : "recent"}). `
                  : ""}
                Fund your Flutterwave NGN payout balance so outgoing user bank transfers succeed smoothly.
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setQueueFilter("provider_insufficient_funds");
            }}
          >
            Inspect low-balance incidents
          </Button>
        </div>
      )}

      {/* KPI Summary Strip */}
      {analytics.isPending && (
        <p className="text-sm text-muted-foreground" role="status">
          Loading failed transfer analytics…
        </p>
      )}
      {analytics.isError && (
        <p className="text-sm text-destructive" role="alert">
          Couldn’t load failed transfer analytics. Click Refresh to retry.
        </p>
      )}

      {summary && (
        <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Failed transfer KPIs">
          <div className="cp-card-native min-w-0 rounded-xl p-3.5 sm:p-4">
            <dt className="flex items-center justify-between gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm">
              Open reviews
              <ShieldAlert className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
            </dt>
            <dd className="mt-2 text-2xl font-bold tracking-tight tabular-nums">
              {summary.all_time_open.toLocaleString("en-NG")}
            </dd>
            <dd className="mt-1 text-xs text-muted-foreground">
              {summary.acknowledged_count} acknowledged · {summary.resolved_count} resolved{" "}
              {windowDays ? `(${windowDays}d)` : "(all)"}
            </dd>
          </div>

          <div className="cp-card-native min-w-0 rounded-xl p-3.5 sm:p-4">
            <dt className="flex items-center justify-between gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm">
              Failed / blocked transfers
              <Activity className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            </dt>
            <dd className="mt-2 text-2xl font-bold tracking-tight tabular-nums">
              {summary.total_flagged.toLocaleString("en-NG")}
              {totalTxWindow > 0 && (
                <span className="ml-1.5 text-sm font-semibold text-muted-foreground">
                  ({failureRatePct}%)
                </span>
              )}
            </dd>
            <dd className="mt-1 text-xs text-muted-foreground tabular-nums">
              {naira.format(summary.total_attempted_amount)} attempted · {summary.completed_transfers_in_period} succeeded
            </dd>
          </div>

          <div className="cp-card-native min-w-0 rounded-xl p-3.5 sm:p-4">
            <dt className="flex items-center justify-between gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm">
              Safely returned to wallets
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            </dt>
            <dd className="mt-2 break-words text-2xl font-bold tracking-tight text-emerald-700 tabular-nums dark:text-emerald-300">
              {naira.format(summary.total_refunded_amount)}
            </dd>
            <dd className="mt-1 text-xs text-muted-foreground">
              {summary.auto_refunded_count} auto-refunded · {summary.pre_debit_blocked_count} blocked pre-debit
            </dd>
          </div>

          <div className="cp-card-native min-w-0 rounded-xl p-3.5 sm:p-4">
            <dt className="flex items-center justify-between gap-1.5 text-xs font-medium text-muted-foreground sm:text-sm">
              Flutterwave low balance
              <Wallet className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
            </dt>
            <dd className="mt-2 text-2xl font-bold tracking-tight tabular-nums">
              {summary.low_balance_count.toLocaleString("en-NG")}
            </dd>
            <dd className="mt-1 text-xs text-muted-foreground tabular-nums">
              {naira.format(summary.low_balance_amount)} impacted · {summary.pending_transfers_now} pending now
            </dd>
          </div>
        </dl>
      )}

      {/* Root-Cause Breakdown + Top Raw Provider Errors */}
      {analytics.data && (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Root Causes */}
          <section className="cp-card-native space-y-3.5 p-4 sm:p-5" aria-labelledby="root-cause-heading">
            <div className="flex items-center justify-between gap-2">
              <h3 id="root-cause-heading" className="flex items-center gap-2 text-sm font-semibold">
                <BarChart3 size={16} className="text-primary" aria-hidden="true" />
                Root-cause breakdown
              </h3>
              <span className="text-xs text-muted-foreground">Click a cause to filter</span>
            </div>

            {analytics.data.by_category.length === 0 ? (
              <p className="text-sm text-muted-foreground">No failures recorded in this timeframe.</p>
            ) : (
              <div className="space-y-3">
                {analytics.data.by_category.map((item) => {
                  const active = queueFilter === item.category;
                  return (
                    <button
                      key={item.category}
                      type="button"
                      onClick={() => setQueueFilter(active ? "all" : item.category)}
                      className={cn(
                        "block w-full rounded-xl border p-3 text-left transition-colors hover:border-primary/50",
                        active ? "border-primary bg-primary/5" : "border-border/70 bg-card/40"
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
                        <span className="font-semibold text-foreground">
                          {categoryLabels[item.category] ?? item.category}
                        </span>
                        <span className="font-semibold tabular-nums text-foreground">
                          {item.count} ({item.share_pct}%) · {naira.format(Number(item.total_amount || 0))}
                        </span>
                      </div>
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn("h-full rounded-full transition-all", categoryBarColors[item.category])}
                          style={{ width: `${Math.max(4, item.share_pct)}%` }}
                        />
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                        {categoryPlaybook[item.category]?.why}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Stage & Wallet Impact Compact Matrix */}
            {(analytics.data.by_stage.length > 0 || analytics.data.by_wallet_action.length > 0) && (
              <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    By failure stage
                  </p>
                  <ul className="space-y-1 text-xs">
                    {analytics.data.by_stage.map((s) => (
                      <li key={s.stage} className="flex items-center justify-between gap-2">
                        <span className="truncate text-muted-foreground">
                          {stageLabels[s.stage] ?? s.stage}
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums">
                          {s.count} · {naira.format(Number(s.total_amount || 0))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    By wallet outcome
                  </p>
                  <ul className="space-y-1 text-xs">
                    {analytics.data.by_wallet_action.map((w) => (
                      <li key={w.wallet_action} className="flex items-center justify-between gap-2">
                        <span className="truncate text-muted-foreground">
                          {walletActionMeta[w.wallet_action]?.shortLabel ?? w.wallet_action}
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums">
                          {w.count} · {naira.format(Number(w.refunded_amount || w.total_amount || 0))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </section>

          {/* Top Recurring Provider Errors & Daily Timeline */}
          <div className="space-y-4">
            <section className="cp-card-native space-y-3 p-4 sm:p-5" aria-labelledby="top-errors-heading">
              <div className="flex items-center justify-between gap-2">
                <h3 id="top-errors-heading" className="flex items-center gap-2 text-sm font-semibold">
                  <Lock size={15} className="text-destructive" aria-hidden="true" />
                  Top Flutterwave error messages (admin-only)
                </h3>
              </div>

              {analytics.data.top_reasons.length === 0 ? (
                <p className="text-sm text-muted-foreground">No provider errors in this period.</p>
              ) : (
                <ul className="space-y-2">
                  {analytics.data.top_reasons.map((err, idx) => (
                    <li key={`${err.category}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => setSearchInput(err.reason.slice(0, 60))}
                        className="w-full rounded-lg border border-destructive/20 bg-destructive/5 p-2.5 text-left transition-colors hover:border-destructive/45"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="break-words font-mono text-xs text-foreground">
                            {err.reason}
                          </span>
                          <Badge variant="outline" className="shrink-0 tabular-nums text-[11px]">
                            {err.count}×
                          </Badge>
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                          {categoryLabels[err.category]} · {naira.format(Number(err.total_amount || 0))} · Last seen{" "}
                          {timestampFormat.format(new Date(err.last_seen_at))}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Daily Trend */}
            <section className="cp-card-native space-y-3 p-4 sm:p-5" aria-labelledby="daily-trend-heading">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="daily-trend-heading" className="flex items-center gap-2 text-sm font-semibold">
                  <Clock3 size={15} className="text-primary" aria-hidden="true" />
                  Failure timeline (Africa/Lagos)
                </h3>
                <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-red-500" /> FLW low balance
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-amber-500" /> Other
                  </span>
                </div>
              </div>

              {analytics.data.daily_trend.length === 0 ? (
                <p className="text-sm text-muted-foreground">No failure spikes in this timeframe.</p>
              ) : (
                <div className="space-y-2">
                  {analytics.data.daily_trend.slice(-10).map((d) => {
                    const lowPct = (d.low_balance_count / maxDailyCount) * 100;
                    const otherPct = (d.other_count / maxDailyCount) * 100;
                    return (
                      <div key={d.day} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2.5 text-xs">
                        <span className="font-medium text-muted-foreground tabular-nums">
                          {dayLabelFormat.format(new Date(`${d.day}T12:00:00Z`))}
                        </span>
                        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
                          {d.low_balance_count > 0 && (
                            <div
                              className="h-full bg-red-500"
                              style={{ width: `${Math.max(4, lowPct)}%` }}
                              title={`${d.low_balance_count} low balance`}
                            />
                          )}
                          {d.other_count > 0 && (
                            <div
                              className="h-full bg-amber-500"
                              style={{ width: `${Math.max(4, otherPct)}%` }}
                              title={`${d.other_count} other`}
                            />
                          )}
                        </div>
                        <span className="text-right font-semibold tabular-nums">
                          {d.count} · {naira.format(Number(d.total_amount || 0))}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* Failing Destination Banks & Most Affected Users */}
      {analytics.data && (analytics.data.top_banks.length > 0 || analytics.data.top_users.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="cp-card-native space-y-3 p-4 sm:p-5" aria-labelledby="failing-banks-heading">
            <h3 id="failing-banks-heading" className="flex items-center gap-2 text-sm font-semibold">
              <Building2 size={15} className="text-primary" aria-hidden="true" />
              Destination banks on failed transfers
            </h3>
            <ul className="divide-y divide-border/60 text-xs sm:text-sm">
              {analytics.data.top_banks.map((b) => (
                <li key={b.bank} className="flex items-center justify-between gap-2 py-2">
                  <button
                    type="button"
                    onClick={() => setSearchInput(b.bank === "Unspecified bank" ? "" : b.bank)}
                    className="min-w-0 truncate text-left font-medium hover:text-primary hover:underline"
                  >
                    {b.bank}
                    {b.low_balance_count > 0 && (
                      <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                        ({b.low_balance_count} low FLW bal)
                      </span>
                    )}
                  </button>
                  <span className="shrink-0 font-semibold tabular-nums">
                    {b.count} · {naira.format(Number(b.total_amount || 0))}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="cp-card-native space-y-3 p-4 sm:p-5" aria-labelledby="affected-users-heading">
            <h3 id="affected-users-heading" className="flex items-center gap-2 text-sm font-semibold">
              <Users size={15} className="text-primary" aria-hidden="true" />
              Most impacted users
            </h3>
            <ul className="divide-y divide-border/60 text-xs sm:text-sm">
              {analytics.data.top_users.map((u) => (
                <li key={u.user_id} className="flex items-center justify-between gap-2 py-2">
                  <button
                    type="button"
                    onClick={() => setSearchInput(u.email || u.name || u.user_id)}
                    className="min-w-0 text-left hover:text-primary"
                  >
                    <span className="block truncate font-medium">{u.name || u.email || u.user_id}</span>
                    {u.email && u.name && (
                      <span className="block truncate text-[11px] text-muted-foreground">{u.email}</span>
                    )}
                  </button>
                  <div className="shrink-0 text-right tabular-nums">
                    <span className="block font-semibold">
                      {u.count} {u.count === 1 ? "failure" : "failures"} · {naira.format(Number(u.total_amount || 0))}
                    </span>
                    <span className="block text-[11px] text-emerald-700 dark:text-emerald-300">
                      {naira.format(Number(u.refunded_amount || 0))} refunded
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      {/* Flagged Transfer Diagnostic Review Queue */}
      <section
        id="failed-transfer-reviews"
        className="cp-card-native min-w-0 space-y-4 p-4 sm:p-5"
        aria-labelledby="failed-transfers-queue-title"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 id="failed-transfers-queue-title" className="font-semibold">
              Flagged transfers review queue
            </h3>
            <p className="text-xs text-muted-foreground">
              Expand any row for full financial reconciliation, lifecycle timing, and recommended admin action.
            </p>
          </div>
          {(queueFilter !== "all" || searchInput.trim() !== "") && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setQueueFilter("all");
                setSearchInput("");
              }}
            >
              Clear filters
            </Button>
          )}
        </div>

        {/* Queue Filters */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Review status filter">
            {(
              [
                ["open", "Open"],
                ["acknowledged", "Acknowledged"],
                ["resolved", "Resolved"],
                ["all", "All"],
              ] as const
            ).map(([val, label]) => (
              <Button
                key={val}
                type="button"
                size="sm"
                variant={statusFilter === val ? "default" : "outline"}
                onClick={() => setStatusFilter(val)}
              >
                {label}
              </Button>
            ))}
          </div>

          <select
            aria-label="Failure cause filter"
            value={queueFilter}
            onChange={(e) => setQueueFilter(e.target.value as QueueFilter)}
            className="h-9 rounded-md border bg-background px-3 text-xs font-medium sm:text-sm"
          >
            <option value="all">All causes &amp; stages</option>
            <option value="provider_insufficient_funds">Flutterwave wallet low</option>
            <option value="manual_recovery_needed">Needs manual recovery check</option>
            <option value="pre_debit_blocked">Blocked before debit</option>
            <option value="recipient_account_issue">Recipient account issue</option>
            <option value="bank_network_error">Bank network error</option>
            <option value="provider_rejected">Provider rejected (4xx)</option>
            <option value="never_dispatched">Never dispatched</option>
            <option value="other">Other</option>
          </select>

          <div className="relative min-w-0 flex-1 sm:min-w-[14rem]">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              maxLength={140}
              placeholder="Search user, reference, bank, recipient, or Flutterwave reason…"
              className="h-9 pl-8 text-xs sm:text-sm"
            />
          </div>
        </div>

        {listing.loaded && listing.rows.length === 0 && (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            {statusFilter === "open"
              ? "No open failed transfers awaiting review."
              : "No failed transfer flags match your current filters."}
          </p>
        )}

        <div className="space-y-3">
          {listing.rows.map((row) => {
            const walletBadge = walletActionMeta[row.wallet_action];
            const playbook = categoryPlaybook[row.failure_category];
            const attemptCount =
              typeof row.metadata?.attempt_count === "number" ? row.metadata.attempt_count : null;
            const isExpanded = expandedId === row.id;
            const isBusy = busyId === row.id;
            const elapsed = formatElapsed(
              row.tx_details?.created_at ?? row.created_at,
              row.tx_details?.refunded_at ?? row.tx_details?.updated_at ?? row.updated_at
            );

            return (
              <article
                key={row.id}
                className="space-y-3 rounded-xl border bg-card/60 p-3.5 text-sm sm:p-4"
              >
                {/* Top Summary */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-base font-bold tabular-nums">
                        {naira.format(Number(row.amount || 0))}
                      </span>
                      {Number(row.fee || 0) > 0 && (
                        <span className="text-xs text-muted-foreground tabular-nums">
                          + {naira.format(Number(row.fee))} fee
                        </span>
                      )}
                      <Badge
                        variant="outline"
                        className={cn("text-[11px] font-semibold", categoryStyles[row.failure_category])}
                      >
                        {categoryLabels[row.failure_category]}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={cn("text-[11px] font-semibold", walletBadge.className)}
                      >
                        {walletBadge.label(row)}
                      </Badge>
                      {row.bulk_batch_id && (
                        <Badge variant="secondary" className="text-[11px]">
                          Bulk transfer
                        </Badge>
                      )}
                      {attemptCount && attemptCount > 1 && (
                        <Badge variant="outline" className="text-[11px]">
                          {attemptCount} attempts
                        </Badge>
                      )}
                    </div>

                    <p className="text-xs text-muted-foreground">
                      Sender:{" "}
                      <span className="font-medium text-foreground">
                        {row.user_profile?.name || row.user_profile?.email || row.user_id}
                      </span>
                      {row.user_profile?.email && row.user_profile?.name
                        ? ` (${row.user_profile.email})`
                        : ""}
                      {" · "}
                      {timestampFormat.format(new Date(row.created_at))}
                    </p>

                    {(row.recipient_name || row.recipient_account || row.recipient_bank) && (
                      <p className="text-xs text-muted-foreground">
                        Recipient:{" "}
                        <span className="font-medium text-foreground">
                          {[row.recipient_name, row.recipient_bank, row.recipient_account]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                      <span className="break-all">Ref: {row.reference_id}</span>
                      <button
                        type="button"
                        onClick={() => void copyReference(row.reference_id)}
                        className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-sans text-[10px] font-medium hover:bg-muted"
                      >
                        <Copy size={11} aria-hidden="true" />
                        Copy
                      </button>
                      {row.provider_transfer_id && <span>· FLW ID: {row.provider_transfer_id}</span>}
                      {row.provider_status && <span>· {row.provider_status}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <Badge
                      variant={row.review_status === "resolved" ? "secondary" : "outline"}
                      className={cn(
                        "capitalize",
                        row.review_status === "open" && "border-destructive/40 text-destructive",
                        row.review_status === "acknowledged" &&
                          "border-amber-500/40 text-amber-700 dark:text-amber-300"
                      )}
                    >
                      {row.review_status}
                    </Badge>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-xs"
                      onClick={() => setExpandedId(isExpanded ? null : row.id)}
                      aria-expanded={isExpanded}
                    >
                      {isExpanded ? (
                        <>
                          Hide details <ChevronUp className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                        </>
                      ) : (
                        <>
                          Full analysis <ChevronDown className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                        </>
                      )}
                    </Button>
                  </div>
                </div>

                {/* Admin-Only Raw Provider Diagnostics */}
                <div className="space-y-1.5 rounded-lg border border-destructive/25 bg-destructive/5 p-3">
                  <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-destructive">
                    <Lock size={12} aria-hidden="true" />
                    Admin-only provider reason (hidden from user)
                  </p>
                  <p className="break-words font-mono text-xs leading-relaxed text-foreground">
                    {row.provider_reason}
                  </p>
                  {row.provider_balance_snapshot != null && (
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                      <AlertTriangle size={13} aria-hidden="true" />
                      Flutterwave NGN balance at attempt:{" "}
                      {naira.format(Number(row.provider_balance_snapshot))}
                    </p>
                  )}
                </div>

                {/* Expandable Deep Diagnostic Inspector */}
                {isExpanded && (
                  <div className="space-y-3 rounded-xl border bg-muted/30 p-3.5 text-xs">
                    {/* Diagnosis & Playbook */}
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="space-y-1">
                        <p className="font-semibold uppercase tracking-wide text-[11px] text-muted-foreground">
                          Why it failed
                        </p>
                        <p className="leading-relaxed text-foreground">{playbook.why}</p>
                      </div>
                      <div className="space-y-1">
                        <p className="font-semibold uppercase tracking-wide text-[11px] text-muted-foreground">
                          Recommended admin action
                        </p>
                        <p className="leading-relaxed text-foreground">{playbook.nextStep}</p>
                        {row.wallet_action === "manual_recovery_needed" && onOpenGateway && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="mt-1.5 h-7 text-xs"
                            onClick={onOpenGateway}
                          >
                            Open Payout Recovery
                            <ArrowUpRight className="ml-1 h-3 w-3" aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Financial Reconciliation & Lifecycle Grid */}
                    <div className="grid gap-3 border-t border-border/70 pt-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <p className="text-[11px] text-muted-foreground">Debit breakdown</p>
                        <p className="mt-0.5 font-semibold tabular-nums text-foreground">
                          Principal {naira.format(Number(row.amount || 0))}
                        </p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          Fee {naira.format(Number(row.fee || 0))} · Refunded{" "}
                          {naira.format(Number(row.refunded_amount || 0))}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] text-muted-foreground">Wallet balance snapshot</p>
                        {row.tx_details?.balance_before != null && row.tx_details?.balance_after != null ? (
                          <p className="mt-0.5 font-semibold tabular-nums text-foreground">
                            {naira.format(Number(row.tx_details.balance_before))} →{" "}
                            {naira.format(Number(row.tx_details.balance_after))}
                          </p>
                        ) : (
                          <p className="mt-0.5 font-medium text-foreground">Not debited</p>
                        )}
                        {row.user_profile?.wallet_balance != null && (
                          <p className="text-[11px] text-muted-foreground tabular-nums">
                            Current wallet: {naira.format(Number(row.user_profile.wallet_balance))}
                          </p>
                        )}
                      </div>

                      <div>
                        <p className="text-[11px] text-muted-foreground">Failure stage &amp; timing</p>
                        <p className="mt-0.5 font-semibold text-foreground">
                          {stageLabels[row.failure_stage]}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {elapsed ? `Settled in ${elapsed}` : "Blocked instantaneously"}
                          {row.tx_details?.dispatched_at
                            ? ` · Dispatched ${timestampFormat.format(new Date(row.tx_details.dispatched_at))}`
                            : ""}
                        </p>
                      </div>

                      <div>
                        <p className="text-[11px] text-muted-foreground">Narration &amp; recovery</p>
                        <p className="mt-0.5 truncate font-medium text-foreground">
                          {row.tx_details?.narration || "No remark"}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {row.tx_details?.payout_recovery_id
                            ? `Recovery ID: ${row.tx_details.payout_recovery_id.slice(0, 8)}…`
                            : `Tx status: ${row.tx_details?.status ?? "no_tx_row"}`}
                        </p>
                      </div>
                    </div>

                    {/* User-Facing Audit */}
                    {row.user_message && (
                      <div className="border-t border-border/70 pt-2.5 text-[11px] text-muted-foreground">
                        <span className="font-semibold text-foreground">Message shown to user:</span>{" "}
                        {row.user_message}
                      </div>
                    )}
                  </div>
                )}

                {/* Previous admin note / reviewer audit */}
                {(row.admin_note || row.reviewed_at) && (
                  <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                    {row.admin_note && (
                      <p className="text-foreground">
                        <span className="font-semibold">Admin note:</span> {row.admin_note}
                      </p>
                    )}
                    {row.reviewed_at && (
                      <p className="mt-0.5">
                        Last updated by{" "}
                        <span className="font-medium text-foreground">
                          {row.reviewer_profile?.name || row.reviewer_profile?.email || "Admin"}
                        </span>{" "}
                        on {timestampFormat.format(new Date(row.reviewed_at))}
                      </p>
                    )}
                  </div>
                )}

                {/* Actions */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Input
                    value={notes[row.id] ?? ""}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [row.id]: e.target.value }))}
                    maxLength={500}
                    disabled={isBusy}
                    placeholder="Optional review note (e.g. topped up Flutterwave NGN wallet, verified user balance)…"
                    className="h-9 flex-1 text-xs"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {row.review_status === "open" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void updateReviewStatus(row, "acknowledged")}
                      >
                        <Eye size={14} className="mr-1.5" aria-hidden="true" />
                        Acknowledge
                      </Button>
                    )}
                    {row.review_status !== "resolved" ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => void updateReviewStatus(row, "resolved")}
                      >
                        <CheckCircle2 size={14} className="mr-1.5" aria-hidden="true" />
                        Mark resolved
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void updateReviewStatus(row, "open")}
                      >
                        <RotateCcw size={14} className="mr-1.5" aria-hidden="true" />
                        Reopen
                      </Button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        <AdminPageControls listing={listing} label="failed transfer reviews" />
      </section>
    </div>
  );
}
