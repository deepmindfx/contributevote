import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Clock3,
  Download,
  Globe,
  Landmark,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  Snowflake,
  Wallet,
} from "lucide-react";
import { format, isValid } from "date-fns";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import {
  fetchAdminFlutterwaveTreasury,
  type AdminFlutterwaveTreasurySnapshot,
  type FlutterwaveCurrencyAccount,
  type TreasuryMatchStatus,
  type TreasuryReconRow,
} from "@/services/supabase/adminTreasuryService";
import { cn } from "@/lib/utils";

type ReconTab = "discrepancies" | "outbound" | "inbound" | "settlements";

const CURRENCY_SYMBOLS: Record<string, string> = {
  NGN: "₦",
  USD: "$",
  GBP: "£",
  EUR: "€",
  GHS: "GH₵",
  KES: "KSh",
  ZAR: "R",
  UGX: "USh",
  TZS: "TSh",
  RWF: "RF",
  XOF: "CFA ",
  XAF: "FCFA ",
  CAD: "CA$",
};

function fmtCurrency(amount: number | null | undefined, currency = "NGN") {
  const num = Number(amount ?? 0);
  const code = (currency || "NGN").toUpperCase();
  const sym = CURRENCY_SYMBOLS[code];
  const sign = num < 0 ? "-" : "";
  const formatted = Math.abs(num).toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return sym ? `${sign}${sym}${formatted}` : `${sign}${code} ${formatted}`;
}

function fmtSignedNaira(amount: number) {
  const prefix = amount > 0 ? "+" : amount < 0 ? "-" : "";
  return `${prefix}₦${Math.abs(amount).toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function safeDate(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  return isValid(d) ? format(d, "MMM d, yyyy · h:mm a") : value;
}

function matchBadge(status: TreasuryMatchStatus) {
  switch (status) {
    case "matched":
      return (
        <Badge variant="outline" className="border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
          Matched
        </Badge>
      );
    case "status_mismatch":
      return (
        <Badge variant="outline" className="border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300">
          Status mismatch
        </Badge>
      );
    case "amount_mismatch":
      return (
        <Badge variant="outline" className="border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300">
          Amount mismatch
        </Badge>
      );
    case "missing_in_collectipay":
      return (
        <Badge variant="outline" className="border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300">
          Missing in CollectiPay
        </Badge>
      );
    case "missing_in_flutterwave":
      return (
        <Badge variant="outline" className="border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300">
          Missing in Flutterwave
        </Badge>
      );
    case "non_successful_flw":
      return (
        <Badge variant="outline" className="border-border bg-muted text-muted-foreground">
          FLW not settled
        </Badge>
      );
  }
}

function csvEscape(value: unknown) {
  let str = String(value ?? "");
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function exportTreasuryCsv(data: AdminFlutterwaveTreasurySnapshot) {
  const lines: string[] = [];
  const r = data.ngn_reconciliation;
  lines.push("SECTION,METRIC,VALUE");
  lines.push(`SUMMARY,Generated At,${csvEscape(data.generated_at)}`);
  lines.push(`SUMMARY,Mode,${csvEscape(data.mode)}`);
  lines.push(`SUMMARY,Window Days,${data.window_days}`);
  lines.push(`SUMMARY,Verdict,${csvEscape(r.verdict)}`);
  lines.push(`NGN_POSITION,Flutterwave Available Payout,${r.flw_available}`);
  lines.push(`NGN_POSITION,Flutterwave Ledger Balance,${r.flw_ledger}`);
  lines.push(`NGN_POSITION,Flutterwave Unsettled Clearing,${r.flw_unsettled}`);
  lines.push(`COLLECTIPAY_BOOK,User Wallets,${r.cp_user_wallets}`);
  lines.push(`COLLECTIPAY_BOOK,Active Group Pools,${r.cp_group_pools}`);
  lines.push(`COLLECTIPAY_BOOK,Ice Vault Held,${r.cp_ice_vault_held}`);
  lines.push(`COLLECTIPAY_BOOK,Pending Transfers,${r.cp_pending_transfers}`);
  lines.push(`COLLECTIPAY_BOOK,Total User Liabilities,${r.cp_total_user_liabilities}`);
  lines.push(`COLLECTIPAY_BOOK,Platform Earned Fees,${r.cp_platform_fees}`);
  lines.push(`COLLECTIPAY_BOOK,Total Book Balance,${r.cp_total_book_balance}`);
  lines.push(`RECONCILIATION,Coverage Pct,${r.coverage_pct}%`);
  lines.push(`RECONCILIATION,Variance vs Liabilities,${r.variance_vs_liabilities}`);
  lines.push(`RECONCILIATION,Variance vs Full Book,${r.variance_vs_book}`);
  lines.push(`RECONCILIATION,Payout Headroom vs User Wallets,${r.payout_headroom_vs_wallets}`);
  lines.push("");
  lines.push("CURRENCY,AVAILABLE_BALANCE,LEDGER_BALANCE,UNSETTLED_CLEARING");
  for (const acc of data.flutterwave_accounts) {
    lines.push(`${acc.currency},${acc.available_balance},${acc.ledger_balance},${acc.unsettled_balance}`);
  }
  lines.push("");
  lines.push(
    "DIRECTION,MATCH_STATUS,DATE,CURRENCY,FLW_ID,FLW_REF,FLW_STATUS,FLW_AMOUNT,FLW_FEE,CP_ID,CP_REF,CP_STATUS,CP_AMOUNT,PARTY,ISSUE"
  );
  for (const row of [...data.outbound_reconciliation, ...data.inbound_reconciliation]) {
    lines.push(
      [
        row.direction,
        row.match_status,
        row.created_at,
        row.currency,
        row.flw_id ?? "",
        row.flw_reference ?? "",
        row.flw_status ?? "",
        row.flw_amount ?? "",
        row.flw_fee ?? "",
        row.cp_id ?? "",
        row.cp_reference ?? "",
        row.cp_status ?? "",
        row.cp_amount ?? "",
        row.cp_user ?? row.flw_party ?? "",
        row.issue_summary ?? "",
      ]
        .map(csvEscape)
        .join(",")
    );
  }

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `collectipay-flutterwave-treasury-${format(new Date(), "yyyyMMdd-HHmm")}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function AdminFlutterwaveTreasury({
  onOpenFailedTransfers,
  onOpenGateway,
}: {
  onOpenFailedTransfers: () => void;
  onOpenGateway: () => void;
}) {
  const { user } = useSupabaseUser();
  const queryClient = useQueryClient();
  const [windowDays, setWindowDays] = useState<7 | 30 | 90>(30);
  const [activeTab, setActiveTab] = useState<ReconTab>("discrepancies");
  const [search, setSearch] = useState("");
  const [showZeroAccounts, setShowZeroAccounts] = useState(false);
  const [reconciling, setReconciling] = useState(false);

  const treasuryQuery = useQuery({
    queryKey: ["admin-flutterwave-treasury", user?.id, windowDays],
    queryFn: () => fetchAdminFlutterwaveTreasury({ action: "snapshot", days: windowDays }),
    enabled: Boolean(user?.id),
    staleTime: 30_000,
    refetchInterval: 90_000,
  });

  const data = treasuryQuery.data;

  const handleSyncAndReconcile = async () => {
    setReconciling(true);
    try {
      const fresh = await fetchAdminFlutterwaveTreasury({ action: "reconcile", days: windowDays });
      queryClient.setQueryData(["admin-flutterwave-treasury", user?.id, windowDays], fresh);
      toast.success("Synced live Flutterwave balances and reconciled pending bank payouts.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not run live reconciliation.");
    } finally {
      setReconciling(false);
    }
  };

  const { ngnAccount, otherAccounts, hiddenZeroCount } = useMemo(() => {
    const accounts = data?.flutterwave_accounts ?? [];
    const ngn = accounts.find((a) => a.currency === "NGN") ?? null;
    const others = accounts.filter((a) => a.currency !== "NGN");
    const nonZero = others.filter((a) => Math.abs(a.available_balance) > 0 || Math.abs(a.ledger_balance) > 0);
    return {
      ngnAccount: ngn,
      otherAccounts: showZeroAccounts ? others : nonZero,
      hiddenZeroCount: others.length - nonZero.length,
    };
  }, [data?.flutterwave_accounts, showZeroAccounts]);

  const filteredReconRows = useMemo(() => {
    if (!data) return [];
    const source: TreasuryReconRow[] =
      activeTab === "discrepancies"
        ? data.discrepancies
        : activeTab === "outbound"
          ? data.outbound_reconciliation
          : activeTab === "inbound"
            ? data.inbound_reconciliation
            : [];
    const q = search.trim().toLowerCase();
    if (!q) return source;
    return source.filter((row) =>
      [
        row.flw_id,
        row.flw_reference,
        row.flw_status,
        row.flw_party,
        row.flw_bank,
        row.flw_message,
        row.cp_id,
        row.cp_reference,
        row.cp_status,
        row.cp_user,
        row.issue_summary,
        row.match_status,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [data, activeTab, search]);

  const filteredSettlements = useMemo(() => {
    const list = data?.settlements ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((s) =>
      [s.id, s.currency, s.status, s.destination, s.due_date, s.processed_date]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [data?.settlements, search]);

  if (treasuryQuery.isPending && !data) {
    return (
      <div className="cp-card-native flex items-center gap-3 p-6 text-sm text-muted-foreground" role="status">
        <RefreshCw className="size-4 animate-spin text-primary" aria-hidden="true" />
        Fetching live Flutterwave account balances and matching CollectiPay ledger…
      </div>
    );
  }

  if (treasuryQuery.isError && !data) {
    return (
      <div className="cp-card-native space-y-3 p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="font-semibold text-foreground">Couldn&apos;t load Flutterwave treasury snapshot</h2>
            <p className="text-sm text-muted-foreground">
              {treasuryQuery.error instanceof Error
                ? treasuryQuery.error.message
                : "Please check your Flutterwave API credentials in Gateway & AI keys."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void treasuryQuery.refetch()}>
            <RefreshCw className="mr-1.5 size-4" aria-hidden="true" /> Retry
          </Button>
          <Button size="sm" variant="outline" onClick={onOpenGateway}>
            Open Gateway settings
          </Button>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const r = data.ngn_reconciliation;
  const verdictMeta =
    r.verdict === "healthy"
      ? {
          title: "Treasury balanced & fully covered",
          detail:
            "Flutterwave NGN ledger covers all CollectiPay user liabilities with zero unresolved transaction mismatches in this window.",
          icon: ShieldCheck,
          tone: "border-emerald-500/35 bg-emerald-500/8 text-emerald-900 dark:text-emerald-100",
          iconTone: "text-emerald-600 dark:text-emerald-400",
        }
      : r.verdict === "clearing"
        ? {
            title: "Total funds covered — bank clearing in progress",
            detail:
              "Flutterwave ledger covers all liabilities, but part of your balance is still settling into the Available Payout wallet.",
            icon: Clock3,
            tone: "border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-100",
            iconTone: "text-amber-600 dark:text-amber-400",
          }
        : {
            title: "Reconciliation attention needed",
            detail:
              r.variance_vs_liabilities < -1
                ? `Flutterwave NGN ledger is ${fmtCurrency(Math.abs(r.variance_vs_liabilities))} below CollectiPay user liabilities, or mismatches require review below.`
                : `${data.matching_summary.discrepancies_count} transaction mismatch(es) or ${r.unmatched_inbound_queue_count} unmatched incoming payment(s) need review.`,
            icon: AlertTriangle,
            tone: "border-red-500/40 bg-red-500/10 text-red-950 dark:text-red-100",
            iconTone: "text-red-600 dark:text-red-400",
          };
  const VerdictIcon = verdictMeta.icon;

  return (
    <div className="space-y-5">
      {/* Top Health Verdict + Action Bar */}
      <section className={cn("cp-card-native rounded-2xl border p-4 sm:p-5", verdictMeta.tone)}>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <VerdictIcon className={cn("mt-0.5 size-6 shrink-0", verdictMeta.iconTone)} aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold tracking-tight sm:text-lg">{verdictMeta.title}</h2>
                <Badge
                  variant="outline"
                  className={cn(
                    "text-[11px] font-semibold uppercase",
                    data.mode === "live"
                      ? "border-emerald-600/35 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                      : "border-amber-600/35 bg-amber-500/15 text-amber-800 dark:text-amber-200"
                  )}
                >
                  Flutterwave {data.mode}
                </Badge>
              </div>
              <p className="text-xs leading-relaxed opacity-90 sm:text-sm">{verdictMeta.detail}</p>
              <p className="text-[11px] opacity-75">
                Last synced: {safeDate(data.generated_at)} · Window: Last {data.window_days} days
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border/70 bg-background/80 p-0.5">
              {([7, 30, 90] as const).map((days) => (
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
                  {days}d
                </button>
              ))}
            </div>
            <Button
              size="sm"
              variant="default"
              disabled={reconciling || treasuryQuery.isFetching}
              onClick={() => void handleSyncAndReconcile()}
            >
              <RefreshCw className={cn("mr-1.5 size-3.5", reconciling && "animate-spin")} aria-hidden="true" />
              {reconciling ? "Syncing…" : "Sync & reconcile"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="bg-background/80"
              disabled={treasuryQuery.isFetching}
              onClick={() => void treasuryQuery.refetch()}
            >
              Refresh
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="bg-background/80"
              onClick={() => {
                exportTreasuryCsv(data);
                toast.success("Treasury reconciliation CSV downloaded.");
              }}
            >
              <Download className="mr-1.5 size-3.5" aria-hidden="true" /> Export CSV
            </Button>
          </div>
        </div>

        {data.api_status.warnings.length > 0 && (
          <div className="mt-3 rounded-lg border border-amber-500/35 bg-background/85 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            <strong className="font-semibold">Partial Flutterwave API notice: </strong>
            {data.api_status.warnings.join(" · ")}
          </div>
        )}
      </section>

      {/* SECTION 1: ALL FLUTTERWAVE CURRENCY & PAYOUT ACCOUNTS */}
      <section className="space-y-3" aria-labelledby="flw-accounts-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 id="flw-accounts-heading" className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <Landmark className="size-4 text-primary" aria-hidden="true" />
              Flutterwave Wallet &amp; Payout Accounts
            </h3>
            <p className="text-xs text-muted-foreground">
              Live balances across your primary NGN payout wallet and all other Flutterwave currency accounts.
            </p>
          </div>
          {hiddenZeroCount > 0 && (
            <Button
              size="sm"
              variant="ghost"
              className="h-8 text-xs"
              onClick={() => setShowZeroAccounts((v) => !v)}
            >
              <Globe className="mr-1.5 size-3.5" aria-hidden="true" />
              {showZeroAccounts
                ? "Hide zero-balance currencies"
                : `Show ${hiddenZeroCount} zero-balance ${hiddenZeroCount === 1 ? "currency" : "currencies"}`}
            </Button>
          )}
        </div>

        {/* Primary NGN Payout & Clearing Highlight */}
        {ngnAccount ? (
          <div className="grid gap-3 md:grid-cols-3">
            <div className="cp-card-native rounded-xl border-primary/30 bg-primary/[0.03] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">NGN Available Payout Balance</span>
                <Badge variant="secondary" className="text-[10px] font-semibold">
                  Instant Payouts
                </Badge>
              </div>
              <p className="mt-2 text-2xl font-bold tracking-tight tabular-nums text-foreground">
                {fmtCurrency(ngnAccount.available_balance, "NGN")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Funds ready right now for CollectiPay bank transfers &amp; bulk payouts.
              </p>
            </div>

            <div className="cp-card-native rounded-xl p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">NGN Ledger Balance (Total Held)</span>
                <Badge variant="outline" className="text-[10px]">
                  NGN
                </Badge>
              </div>
              <p className="mt-2 text-2xl font-bold tracking-tight tabular-nums text-foreground">
                {fmtCurrency(ngnAccount.ledger_balance, "NGN")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Total Naira in Flutterwave including unsettled deposits awaiting clearing.
              </p>
            </div>

            <div className="cp-card-native rounded-xl p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">NGN Unsettled / Clearing</span>
                <Clock3 className="size-4 text-amber-500" aria-hidden="true" />
              </div>
              <p className="mt-2 text-2xl font-bold tracking-tight tabular-nums text-foreground">
                {fmtCurrency(ngnAccount.unsettled_balance, "NGN")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Ledger minus Available. Moves into Available automatically on Flutterwave settlement.
              </p>
            </div>
          </div>
        ) : (
          <div className="cp-card-native flex items-center justify-between gap-3 rounded-xl border-amber-500/35 bg-amber-500/8 p-4 text-xs text-amber-900 dark:text-amber-200">
            <span>Flutterwave NGN balance could not be fetched right now. Check your Gateway credentials or click Refresh.</span>
            <Button size="sm" variant="outline" onClick={onOpenGateway}>
              Check Gateway
            </Button>
          </div>
        )}

        {/* Other Flutterwave Currency Accounts */}
        {otherAccounts.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {otherAccounts.map((acc: FlutterwaveCurrencyAccount) => (
              <div key={acc.currency} className="cp-card-native rounded-xl p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold tracking-wide text-foreground">
                    {acc.currency} Account
                  </span>
                  <Badge variant="outline" className="text-[10px]">
                    {acc.available_balance > 0 || acc.ledger_balance > 0 ? "Active" : "Empty"}
                  </Badge>
                </div>
                <p className="mt-2 text-lg font-semibold tabular-nums">
                  {fmtCurrency(acc.available_balance, acc.currency)}
                </p>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                  <span>Ledger: {fmtCurrency(acc.ledger_balance, acc.currency)}</span>
                  {acc.unsettled_balance > 0 && (
                    <span className="text-amber-600 dark:text-amber-400">
                      +{fmtCurrency(acc.unsettled_balance, acc.currency)} clearing
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* SECTION 2: COMPLETE BALANCE SHEET & MONEY FLOW MATCHER */}
      <section className="grid gap-4 xl:grid-cols-2" aria-labelledby="balance-match-heading">
        {/* Left: Flutterwave vs CollectiPay Balance Sheet */}
        <div className="cp-card-native space-y-4 rounded-2xl p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 id="balance-match-heading" className="flex items-center gap-2 text-base font-semibold">
                <Scale className="size-4 text-primary" aria-hidden="true" />
                CollectiPay Book vs Flutterwave NGN
              </h3>
              <p className="text-xs text-muted-foreground">
                Real-time proof that Flutterwave holds every Naira owed across wallets, groups, and Ice Vault.
              </p>
            </div>
            <Badge
              variant="outline"
              className={cn(
                "shrink-0 text-xs font-semibold tabular-nums",
                r.coverage_pct >= 100
                  ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : "border-red-500/40 bg-red-500/12 text-red-700 dark:text-red-300"
              )}
            >
              {r.coverage_pct.toFixed(1)}% covered
            </Badge>
          </div>

          <dl className="divide-y divide-border/70 text-sm">
            <div className="flex items-center justify-between py-2">
              <dt className="flex items-center gap-2 text-muted-foreground">
                <Wallet className="size-3.5 text-primary" aria-hidden="true" />
                User Wallets ({r.cp_funded_wallets_count} funded)
              </dt>
              <dd className="font-semibold tabular-nums">{fmtCurrency(r.cp_user_wallets)}</dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="flex items-center gap-2 text-muted-foreground">
                <Building2 className="size-3.5 text-primary" aria-hidden="true" />
                Active Group Pools ({r.cp_funded_groups_count} funded)
              </dt>
              <dd className="font-semibold tabular-nums">{fmtCurrency(r.cp_group_pools)}</dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="flex items-center gap-2 text-muted-foreground">
                <Snowflake className="size-3.5 text-sky-500" aria-hidden="true" />
                Ice Vault Held Principal ({r.cp_ice_vault_count} active)
              </dt>
              <dd className="font-semibold tabular-nums">{fmtCurrency(r.cp_ice_vault_held)}</dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="flex items-center gap-2 text-muted-foreground">
                <Clock3 className="size-3.5 text-amber-500" aria-hidden="true" />
                Pending Bank Transfers ({r.cp_pending_transfers_count})
              </dt>
              <dd className="font-semibold tabular-nums">{fmtCurrency(r.cp_pending_transfers)}</dd>
            </div>
            <div className="flex items-center justify-between bg-muted/35 px-2 py-2.5 font-semibold">
              <dt>Total User Liabilities</dt>
              <dd className="tabular-nums">{fmtCurrency(r.cp_total_user_liabilities)}</dd>
            </div>
            <div className="flex items-center justify-between py-2">
              <dt className="text-muted-foreground">
                Platform Earned Fees (all-time · {fmtCurrency(r.cp_platform_fees_window)} in {data.window_days}d)
              </dt>
              <dd className="font-semibold tabular-nums">{fmtCurrency(r.cp_platform_fees)}</dd>
            </div>
            <div className="flex items-center justify-between py-2.5 font-semibold">
              <dt>Total CollectiPay Book (Liabilities + Fees)</dt>
              <dd className="tabular-nums">{fmtCurrency(r.cp_total_book_balance)}</dd>
            </div>
          </dl>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <div
              className={cn(
                "rounded-xl border p-3",
                r.variance_vs_liabilities >= -1
                  ? "border-emerald-500/30 bg-emerald-500/8"
                  : "border-red-500/35 bg-red-500/10"
              )}
            >
              <p className="text-[11px] font-medium text-muted-foreground">FLW Ledger vs User Liabilities</p>
              <p className="mt-1 text-base font-bold tabular-nums">{fmtSignedNaira(r.variance_vs_liabilities)}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {r.variance_vs_liabilities >= 0 ? "Surplus cushion held at Flutterwave" : "Shortfall vs user funds owed"}
              </p>
            </div>

            <div
              className={cn(
                "rounded-xl border p-3",
                r.payout_headroom_vs_wallets >= 0
                  ? "border-emerald-500/30 bg-emerald-500/8"
                  : "border-amber-500/35 bg-amber-500/10"
              )}
            >
              <p className="text-[11px] font-medium text-muted-foreground">Available Payout vs User Wallets</p>
              <p className="mt-1 text-base font-bold tabular-nums">{fmtSignedNaira(r.payout_headroom_vs_wallets)}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {r.payout_headroom_vs_wallets >= 0
                  ? "Can cover 100% of instant wallet transfers"
                  : "Top up or wait for clearing before large payouts"}
              </p>
            </div>
          </div>

          {(r.open_failed_transfers_count > 0 || r.unmatched_inbound_queue_count > 0) && (
            <div className="flex flex-wrap gap-2 pt-1">
              {r.open_failed_transfers_count > 0 && (
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={onOpenFailedTransfers}>
                  <AlertTriangle className="mr-1.5 size-3.5 text-destructive" aria-hidden="true" />
                  {r.open_failed_transfers_count} open failed transfer(s)
                  <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
                </Button>
              )}
              {r.unmatched_inbound_queue_count > 0 && (
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={onOpenGateway}>
                  {r.unmatched_inbound_queue_count} unmatched incoming ({fmtCurrency(r.unmatched_inbound_queue_amount)})
                  <ArrowUpRight className="ml-1 size-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Right: Money Flow Comparison (Window & All-Time) */}
        <div className="cp-card-native space-y-4 rounded-2xl p-4 sm:p-5">
          <div>
            <h3 className="text-base font-semibold">Complete Money Flow Matching</h3>
            <p className="text-xs text-muted-foreground">
              Compare external Naira entering and leaving Flutterwave against CollectiPay&apos;s ledger.
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Last {data.money_flow.window.days} Days — Flutterwave vs CollectiPay
            </p>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
                <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  <ArrowDownLeft className="size-3.5" aria-hidden="true" /> Inbound Collections
                </div>
                <div className="mt-2 space-y-1 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">CollectiPay ({data.money_flow.window.cp_inbound_count})</span>
                    <span className="font-semibold">{fmtCurrency(data.money_flow.window.cp_inbound)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Flutterwave Gross</span>
                    <span className="font-semibold">{fmtCurrency(data.money_flow.window.flw_inbound_gross)}</span>
                  </div>
                  <div className="flex justify-between text-[11px] text-muted-foreground">
                    <span>FLW Collection Fees</span>
                    <span>-{fmtCurrency(data.money_flow.window.flw_inbound_fees)}</span>
                  </div>
                  <div className="flex justify-between border-t border-border/60 pt-1 font-medium">
                    <span>FLW Net Settled</span>
                    <span>{fmtCurrency(data.money_flow.window.flw_inbound_net)}</span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
                <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <ArrowUpRight className="size-3.5 text-primary" aria-hidden="true" /> Outbound Payouts
                </div>
                <div className="mt-2 space-y-1 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">CollectiPay ({data.money_flow.window.cp_outbound_count})</span>
                    <span className="font-semibold">{fmtCurrency(data.money_flow.window.cp_outbound)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">FLW Principal Disbursed</span>
                    <span className="font-semibold">{fmtCurrency(data.money_flow.window.flw_outbound_principal)}</span>
                  </div>
                  <div className="flex justify-between text-[11px] text-muted-foreground">
                    <span>FLW Transfer Fees</span>
                    <span>{fmtCurrency(data.money_flow.window.flw_outbound_fees)}</span>
                  </div>
                  <div className="flex justify-between border-t border-border/60 pt-1 font-medium">
                    <span>FLW Net Window Flow</span>
                    <span>{fmtSignedNaira(data.money_flow.window.flw_net_after_fees)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2 border-t border-border/70 pt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              All-Time CollectiPay External Cash Flow
            </p>
            <dl className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3">
              <div className="rounded-lg bg-muted/30 p-2.5">
                <dt className="text-muted-foreground">Total External Inflow</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {fmtCurrency(data.money_flow.all_time.cp_inbound)}
                </dd>
              </div>
              <div className="rounded-lg bg-muted/30 p-2.5">
                <dt className="text-muted-foreground">Total External Outflow</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums">
                  {fmtCurrency(data.money_flow.all_time.cp_outbound)}
                </dd>
              </div>
              <div className="rounded-lg bg-muted/30 p-2.5">
                <dt className="text-muted-foreground">Net External Retained</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums">
                  {fmtCurrency(data.money_flow.all_time.cp_net_external)}
                </dd>
              </div>
              <div className="rounded-lg bg-muted/30 p-2.5">
                <dt className="text-muted-foreground">Transfer Fees Charged</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums">
                  {fmtCurrency(data.money_flow.all_time.cp_transfer_fees)}
                </dd>
              </div>
              <div className="rounded-lg bg-muted/30 p-2.5">
                <dt className="text-muted-foreground">Admin Manual Credits</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums">
                  {fmtCurrency(data.money_flow.all_time.cp_admin_credits)}
                </dd>
              </div>
              <div className="rounded-lg bg-muted/30 p-2.5">
                <dt className="text-muted-foreground">Admin Manual Debits</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums">
                  {fmtCurrency(data.money_flow.all_time.cp_admin_debits)}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      {/* SECTION 3: LIVE TRANSACTION-BY-TRANSACTION MATCHER */}
      <section className="cp-card-native space-y-4 rounded-2xl p-4 sm:p-5" aria-labelledby="tx-matcher-heading">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 id="tx-matcher-heading" className="text-base font-semibold">
              Live Transaction-by-Transaction Matcher
            </h3>
            <p className="text-xs text-muted-foreground">
              Every Flutterwave collection, payout, and settlement matched directly against CollectiPay records.
            </p>
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search reconciliation records"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ref, ID, user, bank…"
              className="h-9 pl-9 text-sm"
            />
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-border/70 pb-3">
          {(
            [
              {
                id: "discrepancies",
                label: "Discrepancies Only",
                count: data.matching_summary.discrepancies_count,
                alert: data.matching_summary.discrepancies_count > 0,
              },
              {
                id: "outbound",
                label: "Outbound Payouts (FLW ↔ CP)",
                count: `${data.matching_summary.outbound_matched}/${data.matching_summary.outbound_total}`,
                alert: false,
              },
              {
                id: "inbound",
                label: "Inbound Collections (FLW ↔ CP)",
                count: `${data.matching_summary.inbound_matched}/${data.matching_summary.inbound_total}`,
                alert: false,
              },
              {
                id: "settlements",
                label: "Flutterwave Settlements",
                count: data.settlements.length,
                alert: false,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                activeTab === tab.id
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <span>{tab.label}</span>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
                  activeTab === tab.id
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : tab.alert
                      ? "bg-red-500/15 text-red-700 dark:text-red-300"
                      : "bg-background text-foreground"
                )}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Tab Contents */}
        {activeTab !== "settlements" ? (
          filteredReconRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
              <CheckCircle2 className="size-8 text-emerald-600" aria-hidden="true" />
              <p className="text-sm font-semibold">
                {activeTab === "discrepancies" && !search
                  ? "Zero discrepancies found"
                  : "No matching transactions in this view"}
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                {activeTab === "discrepancies" && !search
                  ? `All Flutterwave collections and outbound payouts in the last ${data.window_days} days match CollectiPay's ledger.`
                  : "Try switching tabs, expanding the timeframe, or clearing your search filter."}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead>
                  <tr className="border-b border-border/70 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <th className="py-2 pr-3">Match</th>
                    <th className="py-2 pr-3">Date &amp; Direction</th>
                    <th className="py-2 pr-3">Flutterwave Side</th>
                    <th className="py-2 pr-3">CollectiPay Side</th>
                    <th className="py-2">Party / Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredReconRows.map((row, idx) => (
                    <tr
                      key={`${row.direction}-${row.flw_id ?? "none"}-${row.cp_id ?? idx}`}
                      className={cn(
                        "align-top",
                        row.match_status !== "matched" &&
                          row.match_status !== "non_successful_flw" &&
                          "bg-red-500/[0.03]"
                      )}
                    >
                      <td className="py-3 pr-3 whitespace-nowrap">{matchBadge(row.match_status)}</td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        <div className="flex items-center gap-1 font-medium">
                          {row.direction === "inbound" ? (
                            <ArrowDownLeft className="size-3.5 text-emerald-600" aria-hidden="true" />
                          ) : (
                            <ArrowUpRight className="size-3.5 text-primary" aria-hidden="true" />
                          )}
                          <span className="capitalize">{row.direction}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                          {safeDate(row.created_at)}
                        </div>
                      </td>
                      <td className="py-3 pr-3">
                        {row.flw_amount != null ? (
                          <div className="space-y-0.5">
                            <div className="font-semibold tabular-nums">
                              {fmtCurrency(row.flw_amount, row.currency)}{" "}
                              <span className="font-normal text-muted-foreground">({row.flw_status})</span>
                            </div>
                            {row.flw_fee != null && row.flw_fee > 0 && (
                              <div className="text-[11px] text-muted-foreground tabular-nums">
                                FLW fee: {fmtCurrency(row.flw_fee, row.currency)}
                              </div>
                            )}
                            <div className="font-mono text-[10px] text-muted-foreground break-all">
                              {row.flw_reference || (row.flw_id ? `ID #${row.flw_id}` : "—")}
                            </div>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Not in Flutterwave list</span>
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        {row.cp_amount != null ? (
                          <div className="space-y-0.5">
                            <div className="font-semibold tabular-nums">
                              {fmtCurrency(row.cp_amount, "NGN")}{" "}
                              <span className="font-normal capitalize text-muted-foreground">
                                ({row.cp_status})
                              </span>
                            </div>
                            <div className="text-[11px] capitalize text-muted-foreground">
                              {row.cp_type || "transaction"}
                            </div>
                            <div className="font-mono text-[10px] text-muted-foreground break-all">
                              {row.cp_reference || row.cp_id || "—"}
                            </div>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">No CollectiPay row</span>
                        )}
                      </td>
                      <td className="py-3 max-w-[260px]">
                        <div className="font-medium text-foreground">
                          {row.cp_user || row.flw_party || "—"}
                        </div>
                        {row.flw_bank && (
                          <div className="text-[11px] text-muted-foreground">{row.flw_bank}</div>
                        )}
                        {row.issue_summary && (
                          <p className="mt-1 rounded bg-red-500/10 px-2 py-1 text-[11px] leading-snug text-red-700 dark:text-red-300">
                            {row.issue_summary}
                          </p>
                        )}
                        {!row.issue_summary && row.flw_message && (
                          <p className="mt-0.5 text-[11px] text-muted-foreground">{row.flw_message}</p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredSettlements.length === 0 ? (
          <div className="py-10 text-center text-xs text-muted-foreground">
            No Flutterwave settlement batches returned for the last {data.window_days} days.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-border/70 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <th className="py-2 pr-3">Batch ID</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Gross</th>
                  <th className="py-2 pr-3">Fees</th>
                  <th className="py-2 pr-3">Net Settled</th>
                  <th className="py-2 pr-3">Txns</th>
                  <th className="py-2">Destination / Dates</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredSettlements.map((s) => (
                  <tr key={s.id} className="align-top">
                    <td className="py-2.5 pr-3 font-mono text-[11px]">#{s.id}</td>
                    <td className="py-2.5 pr-3">
                      <Badge variant="outline" className="capitalize">
                        {s.status}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-3 font-medium tabular-nums">{fmtCurrency(s.gross_amount, s.currency)}</td>
                    <td className="py-2.5 pr-3 text-muted-foreground tabular-nums">
                      {fmtCurrency(s.app_fee + s.merchant_fee, s.currency)}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold tabular-nums">{fmtCurrency(s.net_amount, s.currency)}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{s.transaction_count}</td>
                    <td className="py-2.5">
                      <div className="font-medium">{s.destination}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {s.processed_date ? `Processed: ${safeDate(s.processed_date)}` : `Due: ${safeDate(s.due_date || s.created_at)}`}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
