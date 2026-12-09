import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  flutterwaveFetch,
  getFlutterwaveConfig,
  type FlutterwaveRuntimeConfig,
} from "../_shared/flutterwaveConfig.ts";
import { runPayoutReconciliation } from "../_shared/runPayoutReconciliation.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

async function flwReadGet(
  path: string,
  config: FlutterwaveRuntimeConfig,
  timeoutMs = 7000
): Promise<{ ok: boolean; status: number; payload: any; error?: string }> {
  const tryFetch = async (useRelay: boolean) => {
    const cfg = useRelay
      ? config
      : { ...config, staticIpProxyUrl: "", staticIpProxySecret: "" };
    const res = await flutterwaveFetch(
      path,
      { method: "GET", signal: AbortSignal.timeout(timeoutMs) },
      cfg
    ).catch(() => null);
    if (!res) return { ok: false, status: 0, payload: null, error: "Network timeout" };
    const payload = await res.response.json().catch(() => null);
    if (!res.response.ok) {
      return {
        ok: false,
        status: res.response.status,
        payload,
        error: typeof payload?.message === "string" ? payload.message : `HTTP ${res.response.status}`,
      };
    }
    return { ok: true, status: res.response.status, payload };
  };

  const hasRelay = Boolean(config.staticIpProxyUrl && config.staticIpProxySecret);
  if (!hasRelay) {
    return tryFetch(false);
  }

  // Try direct first for read-only list/balance endpoints (fast & avoids relay rejections on query strings),
  // falling back to static-IP relay if direct is rejected or fails.
  const direct = await tryFetch(false);
  if (direct.ok && direct.payload?.status === "success") return direct;
  const relayed = await tryFetch(true);
  if (relayed.ok && relayed.payload?.status === "success") return relayed;
  return direct.status ? direct : relayed;
}

function isoDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function normalizeFlwTransferStatus(raw?: unknown): "completed" | "failed" | "pending" {
  const s = String(raw || "").toUpperCase();
  if (s === "SUCCESSFUL") return "completed";
  if (["FAILED", "CANCELLED", "CANCELED", "REVERSED"].includes(s)) return "failed";
  return "pending";
}

function normalizeCpStatus(raw?: unknown): "completed" | "failed" | "pending" {
  const s = String(raw || "").toLowerCase();
  if (["completed", "successful", "success"].includes(s)) return "completed";
  if (["failed", "cancelled", "canceled", "rejected", "error"].includes(s)) return "failed";
  return "pending";
}

async function fetchPaginatedFlw(
  basePath: string,
  extraParams: Record<string, string>,
  config: FlutterwaveRuntimeConfig,
  options?: { maxPages?: number; stopBeforeMs?: number }
): Promise<{ ok: boolean; items: any[]; truncated: boolean; oldestTimestampMs: number | null; error?: string }> {
  const maxPages = options?.maxPages ?? 10;
  const stopBeforeMs = options?.stopBeforeMs;
  const all: any[] = [];

  const firstParams = new URLSearchParams({ ...extraParams, page: "1" });
  const firstRes = await flwReadGet(`${basePath}?${firstParams.toString()}`, config, 7500);
  if (!firstRes.ok || firstRes.payload?.status !== "success") {
    return {
      ok: false,
      items: [],
      truncated: false,
      oldestTimestampMs: null,
      error: firstRes.error || "Flutterwave API unavailable",
    };
  }

  const page1Items = Array.isArray(firstRes.payload?.data) ? firstRes.payload.data : [];
  all.push(...page1Items);

  const totalPages = Math.max(1, Number(firstRes.payload?.meta?.page_info?.total_pages ?? 1));
  const pagesToFetch = Math.min(totalPages, maxPages);
  let stoppedEarlyByWindow = false;

  const pageOldestMs = (items: any[]) => {
    let min = Infinity;
    for (const it of items) {
      const ts = Date.parse(String(it?.created_at || ""));
      if (Number.isFinite(ts) && ts < min) min = ts;
    }
    return Number.isFinite(min) ? min : null;
  };

  if (stopBeforeMs != null) {
    const p1Oldest = pageOldestMs(page1Items);
    if (p1Oldest != null && p1Oldest < stopBeforeMs) {
      stoppedEarlyByWindow = true;
    }
  }

  // Fetch remaining pages in small parallel waves of 3 for speed without rate-limiting Flutterwave
  if (!stoppedEarlyByWindow && pagesToFetch > 1 && page1Items.length > 0) {
    for (let startPage = 2; startPage <= pagesToFetch; startPage += 3) {
      const wavePages: number[] = [];
      for (let p = startPage; p < startPage + 3 && p <= pagesToFetch; p++) {
        wavePages.push(p);
      }
      const waveResults = await Promise.all(
        wavePages.map((page) => {
          const params = new URLSearchParams({ ...extraParams, page: String(page) });
          return flwReadGet(`${basePath}?${params.toString()}`, config, 7500);
        })
      );

      let hitEnd = false;
      for (const res of waveResults) {
        if (!res.ok || res.payload?.status !== "success") {
          hitEnd = true;
          break;
        }
        const items = Array.isArray(res.payload?.data) ? res.payload.data : [];
        if (items.length === 0) {
          hitEnd = true;
          break;
        }
        all.push(...items);
        if (stopBeforeMs != null) {
          const oldest = pageOldestMs(items);
          if (oldest != null && oldest < stopBeforeMs) {
            stoppedEarlyByWindow = true;
            hitEnd = true;
            break;
          }
        }
      }
      if (hitEnd) break;
    }
  }

  let oldestTimestampMs: number | null = null;
  for (const it of all) {
    const ts = Date.parse(String(it?.created_at || ""));
    if (Number.isFinite(ts) && (oldestTimestampMs === null || ts < oldestTimestampMs)) {
      oldestTimestampMs = ts;
    }
  }

  const truncated = !stoppedEarlyByWindow && totalPages > maxPages;
  return { ok: true, items: all, truncated, oldestTimestampMs };
}

async function fetchAllRows<T = any>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  pageSize = 1000,
  maxPages = 10
): Promise<{ data: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error || !Array.isArray(data)) break;
    rows.push(...data);
    if (data.length < pageSize) {
      return { data: rows, truncated: false };
    }
  }
  return { data: rows, truncated: true };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return json({ error: "Administrator authentication required." }, 401);
    }

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const token = authHeader.slice(7).trim();
    const {
      data: { user },
      error: authError,
    } = await supabaseAdmin.auth.getUser(token);
    if (authError || !user) {
      return json({ error: "Invalid session." }, 401);
    }

    const { data: adminProfile } = await supabaseAdmin
      .from("profiles")
      .select("role, status")
      .eq("id", user.id)
      .maybeSingle();
    if (adminProfile?.role !== "admin" || (adminProfile?.status && adminProfile.status !== "active")) {
      return json({ error: "Active administrator access required." }, 403);
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: "snapshot" | "reconcile";
      days?: number;
    };
    const windowDays = Math.min(90, Math.max(1, Number(body?.days) || 30));

    let reconciliationRun: unknown = null;
    if (body?.action === "reconcile") {
      reconciliationRun = await runPayoutReconciliation(supabaseAdmin).catch((err) => ({
        error: err instanceof Error ? err.message : "Reconciliation could not complete",
      }));
    }

    const config = await getFlutterwaveConfig({ supabaseAdmin, forceRefresh: true });
    if (!config.secretKey) {
      return json({ error: "Flutterwave secret key is not configured." }, 503);
    }

    const now = new Date();
    const windowStart = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
    const dbBufferStart = new Date(windowStart.getTime() - 3 * 24 * 60 * 60 * 1000);
    const fromDate = isoDateOnly(windowStart);
    const toDate = isoDateOnly(now);

    // Fetch ALL live Flutterwave data + CollectiPay database balance sheet in parallel
    const [
      balancesRes,
      ngnBalanceRes,
      flwInboundRes,
      flwTransfersRes,
      flwSettlementsRes,
      profilesRes,
      groupsRes,
      savingsRes,
      feeLedgerRes,
      inboundReviewRes,
      failedReviewsRes,
      allExternalTxRes,
      windowTxRes,
    ] = await Promise.all([
      flwReadGet("/balances", config, 6500),
      flwReadGet("/balances/NGN", config, 5000),
      fetchPaginatedFlw("/transactions", { from: fromDate, to: toDate }, config, {
        maxPages: 10,
        stopBeforeMs: windowStart.getTime(),
      }),
      fetchPaginatedFlw("/transfers", {}, config, {
        maxPages: 10,
        stopBeforeMs: windowStart.getTime(),
      }),
      flwReadGet(`/settlements?from=${fromDate}&to=${toDate}`, config, 6500),
      fetchAllRows((from, to) =>
        supabaseAdmin.from("profiles").select("id, wallet_balance, name, email").range(from, to)
      ),
      fetchAllRows((from, to) =>
        supabaseAdmin
          .from("contribution_groups")
          .select("id, name, current_amount, status, archived")
          .range(from, to)
      ),
      supabaseAdmin
        .from("fixed_savings")
        .select("id, amount, status")
        .in("status", ["pending", "locked", "matured", "releasing"])
        .is("credited_at", null),
      fetchAllRows((from, to) =>
        supabaseAdmin.from("platform_fee_ledger").select("amount, source, earned_at").range(from, to)
      ),
      supabaseAdmin
        .from("inbound_payment_review")
        .select("provider_id, amount, reason, created_at")
        .is("resolved_at", null),
      supabaseAdmin
        .from("failed_transfer_reviews")
        .select("id, amount, failure_category, review_status")
        .eq("review_status", "open"),
      fetchAllRows((from, to) =>
        supabaseAdmin
          .from("transactions")
          .select("id, type, payment_method, status, amount, created_at, metadata")
          .in("type", ["deposit", "contribution", "transfer", "withdrawal", "payment"])
          .range(from, to)
      ),
      supabaseAdmin
        .from("transactions")
        .select(
          "id, user_id, contribution_id, type, payment_method, status, amount, reference_id, description, created_at, updated_at, metadata"
        )
        .gte("created_at", dbBufferStart.toISOString())
        .order("created_at", { ascending: false })
        .limit(800),
    ]);

    // 1. Parse ALL Flutterwave currency balances (Payout Available + Ledger + Unsettled Clearing)
    const balancesMap = new Map<
      string,
      { currency: string; available_balance: number; ledger_balance: number; unsettled_balance: number }
    >();

    const rawBalances = Array.isArray(balancesRes.payload?.data) ? balancesRes.payload.data : [];
    for (const item of rawBalances) {
      const currency = String(item?.currency || "").trim().toUpperCase();
      if (!currency) continue;
      const available = round2(Number(item?.available_balance || 0));
      const ledger = round2(Number(item?.ledger_balance || 0));
      balancesMap.set(currency, {
        currency,
        available_balance: available,
        ledger_balance: ledger,
        unsettled_balance: round2(Math.max(0, ledger - available)),
      });
    }

    if (ngnBalanceRes.ok && ngnBalanceRes.payload?.status === "success" && ngnBalanceRes.payload?.data) {
      const d = ngnBalanceRes.payload.data;
      const available = round2(Number(d.available_balance || 0));
      const ledger = round2(Number(d.ledger_balance || 0));
      balancesMap.set("NGN", {
        currency: "NGN",
        available_balance: available,
        ledger_balance: ledger,
        unsettled_balance: round2(Math.max(0, ledger - available)),
      });
    }

    const flutterwaveAccounts = Array.from(balancesMap.values()).sort((a, b) => {
      if (a.currency === "NGN") return -1;
      if (b.currency === "NGN") return 1;
      const aTotal = Math.abs(a.ledger_balance) + Math.abs(a.available_balance);
      const bTotal = Math.abs(b.ledger_balance) + Math.abs(b.available_balance);
      if (bTotal !== aTotal) return bTotal - aTotal;
      return a.currency.localeCompare(b.currency);
    });

    const ngnAccount = balancesMap.get("NGN") ?? null;

    // 2. Build CollectiPay Internal Balance Sheet & Money Flow
    const profiles = profilesRes.data ?? [];
    const profileMap = new Map<string, { name: string | null; email: string | null }>();
    let userWalletsTotal = 0;
    let fundedWalletsCount = 0;
    for (const p of profiles) {
      profileMap.set(p.id, { name: p.name, email: p.email });
      const bal = Number(p.wallet_balance || 0);
      if (Number.isFinite(bal)) {
        userWalletsTotal += bal;
        if (bal > 0) fundedWalletsCount++;
      }
    }

    const groups = groupsRes.data ?? [];
    const groupMap = new Map<string, string>();
    let groupPoolsTotal = 0;
    let fundedGroupsCount = 0;
    for (const g of groups) {
      groupMap.set(g.id, g.name);
      const amt = Number(g.current_amount || 0);
      if (Number.isFinite(amt)) {
        groupPoolsTotal += amt;
        if (amt > 0) fundedGroupsCount++;
      }
    }

    const activeSavings = savingsRes.data ?? [];
    const iceVaultHeldTotal = round2(
      activeSavings.reduce((sum, s) => sum + Number(s.amount || 0), 0)
    );

    const feeRows = feeLedgerRes.data ?? [];
    const platformFeesTotal = round2(
      feeRows.reduce((sum, f) => sum + Number(f.amount || 0), 0)
    );
    const platformFeesWindow = round2(
      feeRows
        .filter((f) => f.earned_at && Date.parse(f.earned_at) >= windowStart.getTime())
        .reduce((sum, f) => sum + Number(f.amount || 0), 0)
    );

    const allExternalTx = allExternalTxRes.data ?? [];
    let allTimeInbound = 0;
    let allTimeOutbound = 0;
    let allTimeTransferFees = 0;
    let allTimeAdminCredits = 0;
    let allTimeAdminDebits = 0;
    let pendingTransfersTotal = 0;
    let pendingTransfersCount = 0;
    let windowInbound = 0;
    let windowOutbound = 0;
    let windowInboundCount = 0;
    let windowOutboundCount = 0;

    const externalMethods = new Set(["bank_transfer", "card", "flutterwave", "ussd", "account"]);
    for (const tx of allExternalTx) {
      const amt = Number(tx.amount || 0);
      const meta = (tx.metadata && typeof tx.metadata === "object" ? tx.metadata : {}) as Record<string, unknown>;
      const inWindow = tx.created_at && Date.parse(tx.created_at) >= windowStart.getTime();
      const status = normalizeCpStatus(tx.status);

      if ((tx.type === "deposit" || tx.type === "contribution") && status === "completed") {
        if (tx.payment_method === "admin") {
          allTimeAdminCredits += amt;
        } else if (externalMethods.has(String(tx.payment_method || "").toLowerCase())) {
          allTimeInbound += amt;
          if (inWindow) {
            windowInbound += amt;
            windowInboundCount++;
          }
        }
      } else if (tx.type === "payment" && tx.payment_method === "admin_debit" && status === "completed") {
        allTimeAdminDebits += amt;
      } else if (
        tx.type === "transfer" ||
        (tx.type === "withdrawal" && externalMethods.has(String(tx.payment_method || "").toLowerCase()))
      ) {
        if (status === "completed") {
          allTimeOutbound += amt;
          allTimeTransferFees += Number(meta.fee || 0) + Number(meta.vat || 0);
          if (inWindow) {
            windowOutbound += amt;
            windowOutboundCount++;
          }
        } else if (status === "pending") {
          pendingTransfersCount++;
          pendingTransfersTotal += Number(meta.total_debited ?? amt);
        }
      }
    }

    userWalletsTotal = round2(userWalletsTotal);
    groupPoolsTotal = round2(groupPoolsTotal);
    pendingTransfersTotal = round2(pendingTransfersTotal);
    const totalUserLiabilities = round2(
      userWalletsTotal + groupPoolsTotal + iceVaultHeldTotal + pendingTransfersTotal
    );
    const totalBookBalance = round2(totalUserLiabilities + platformFeesTotal);

    const unmatchedInboundRows = inboundReviewRes.data ?? [];
    const openFailedRows = failedReviewsRes.data ?? [];

    // 3. Transaction-by-Transaction Matching (Flutterwave <-> CollectiPay)
    const windowTx = windowTxRes.data ?? [];
    const cpOutboundByRef = new Map<string, any>();
    const cpOutboundByFlwId = new Map<string, any>();
    const cpInboundByRef = new Map<string, any>();
    const cpInboundByFlwId = new Map<string, any>();
    const matchedCpIds = new Set<string>();

    for (const tx of windowTx) {
      const meta = (tx.metadata && typeof tx.metadata === "object" ? tx.metadata : {}) as Record<string, unknown>;
      if (
        tx.type === "transfer" ||
        (tx.type === "withdrawal" && externalMethods.has(String(tx.payment_method || "").toLowerCase()))
      ) {
        if (tx.reference_id) cpOutboundByRef.set(String(tx.reference_id), tx);
        const flwId = meta.flutterwave_id ?? meta.payout_lookup_id;
        if (flwId != null && String(flwId).trim()) {
          cpOutboundByFlwId.set(String(flwId).trim(), tx);
        }
      } else if (tx.type === "deposit" || tx.type === "contribution") {
        if (tx.reference_id) cpInboundByRef.set(String(tx.reference_id), tx);
        for (const key of ["flwRef", "flw_ref", "provider_reference", "transactionReference"]) {
          const val = meta[key];
          if (typeof val === "string" && val.trim()) {
            cpInboundByRef.set(val.trim(), tx);
          }
        }
        const txRef = meta.txRef;
        if (typeof txRef === "string" && txRef.startsWith("CP_CHECKOUT_")) {
          cpInboundByRef.set(txRef.trim(), tx);
        }
        for (const idKey of ["flutterwave_id", "flutterwaveId", "provider_id", "transactionId"]) {
          const val = meta[idKey];
          if (val != null && /^[1-9][0-9]{0,19}$/.test(String(val).trim())) {
            cpInboundByFlwId.set(String(val).trim(), tx);
          }
        }
      }
    }

    // Match Flutterwave Outbound Transfers
    const flwTransfersAll = flwTransfersRes.items;
    const flwTransfersInWindow = flwTransfersAll.filter((t) => {
      const ts = Date.parse(String(t?.created_at || ""));
      return !Number.isFinite(ts) || ts >= windowStart.getTime();
    });

    type ReconRow = {
      direction: "inbound" | "outbound";
      match_status:
        | "matched"
        | "status_mismatch"
        | "amount_mismatch"
        | "missing_in_collectipay"
        | "missing_in_flutterwave"
        | "non_successful_flw";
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
    };

    const outboundRows: ReconRow[] = [];
    let flwWindowOutboundTotal = 0;
    let flwWindowOutboundFees = 0;

    for (const tr of flwTransfersInWindow) {
      const flwId = tr?.id != null ? String(tr.id) : null;
      const flwRef = typeof tr?.reference === "string" ? tr.reference : null;
      const flwStatusRaw = String(tr?.status || "PENDING").toUpperCase();
      const flwNormStatus = normalizeFlwTransferStatus(flwStatusRaw);
      const flwAmount = round2(Number(tr?.amount || 0));
      const flwFee = round2(Number(tr?.fee || 0));
      const currency = String(tr?.currency || "NGN").toUpperCase();

      if (currency === "NGN" && flwNormStatus === "completed") {
        flwWindowOutboundTotal += flwAmount;
        flwWindowOutboundFees += flwFee;
      }

      const cpTx = (flwRef && cpOutboundByRef.get(flwRef)) || (flwId && cpOutboundByFlwId.get(flwId)) || null;
      let matchStatus: ReconRow["match_status"] = "matched";
      let issue: string | null = null;

      if (!cpTx) {
        if (flwNormStatus === "failed") {
          matchStatus = "non_successful_flw";
          issue = null;
        } else {
          matchStatus = "missing_in_collectipay";
          issue = `Flutterwave payout (${flwStatusRaw}) has no matching CollectiPay transfer record — possibly initiated directly from Flutterwave Dashboard.`;
        }
      } else {
        matchedCpIds.add(cpTx.id);
        const cpNormStatus = normalizeCpStatus(cpTx.status);
        const cpAmount = round2(Number(cpTx.amount || 0));
        if (Math.abs(cpAmount - flwAmount) > 0.01) {
          matchStatus = "amount_mismatch";
          issue = `Amount mismatch: Flutterwave disbursed ₦${flwAmount.toLocaleString("en-NG")} vs CollectiPay ₦${cpAmount.toLocaleString("en-NG")}.`;
        } else if (cpNormStatus !== flwNormStatus) {
          matchStatus = "status_mismatch";
          issue = `Status mismatch: Flutterwave says ${flwStatusRaw} while CollectiPay shows ${cpTx.status}.`;
        }
      }

      const prof = cpTx?.user_id ? profileMap.get(cpTx.user_id) : null;
      outboundRows.push({
        direction: "outbound",
        match_status: matchStatus,
        issue_summary: issue,
        created_at: String(tr?.created_at || cpTx?.created_at || now.toISOString()),
        currency,
        flw_id: flwId,
        flw_reference: flwRef,
        flw_status: flwStatusRaw,
        flw_amount: flwAmount,
        flw_fee: flwFee,
        flw_settled_amount: round2(flwAmount + flwFee),
        flw_party: typeof tr?.full_name === "string" ? tr.full_name : null,
        flw_bank: typeof tr?.bank_name === "string" ? tr.bank_name : null,
        flw_message: typeof tr?.complete_message === "string" ? tr.complete_message : null,
        cp_id: cpTx?.id ?? null,
        cp_reference: cpTx?.reference_id ?? null,
        cp_status: cpTx?.status ?? null,
        cp_amount: cpTx ? round2(Number(cpTx.amount || 0)) : null,
        cp_user: prof ? prof.name || prof.email : null,
        cp_type: cpTx?.type ?? null,
      });
    }

    // Reverse check: CollectiPay transfers/external withdrawals in window not found in Flutterwave list.
    // If Flutterwave pagination hit maxPages, only check items newer than the oldest fetched Flutterwave transfer.
    if (flwTransfersRes.ok) {
      const outboundFloorMs =
        flwTransfersRes.truncated && flwTransfersRes.oldestTimestampMs != null
          ? Math.max(windowStart.getTime(), flwTransfersRes.oldestTimestampMs)
          : windowStart.getTime();
      for (const tx of windowTx) {
        const isExternalOutbound =
          tx.type === "transfer" ||
          (tx.type === "withdrawal" && externalMethods.has(String(tx.payment_method || "").toLowerCase()));
        if (!isExternalOutbound) continue;
        if (matchedCpIds.has(tx.id)) continue;
        if (!tx.created_at || Date.parse(tx.created_at) < outboundFloorMs) continue;
        const cpNorm = normalizeCpStatus(tx.status);
        if (cpNorm === "failed") continue; // Historical/never-dispatched failed transfers might not exist on FLW
        const prof = tx.user_id ? profileMap.get(tx.user_id) : null;
        const meta = (tx.metadata && typeof tx.metadata === "object" ? tx.metadata : {}) as Record<string, unknown>;
        outboundRows.push({
          direction: "outbound",
          match_status: "missing_in_flutterwave",
          issue_summary: `CollectiPay shows transfer as ${tx.status}, but it was not found in Flutterwave's recent payout list.`,
          created_at: tx.created_at,
          currency: "NGN",
          flw_id: meta.flutterwave_id ? String(meta.flutterwave_id) : null,
          flw_reference: null,
          flw_status: null,
          flw_amount: null,
          flw_fee: null,
          flw_settled_amount: null,
          flw_party: typeof meta.beneficiary_name === "string" ? meta.beneficiary_name : null,
          flw_bank: typeof meta.bank_name === "string" ? meta.bank_name : null,
          flw_message: null,
          cp_id: tx.id,
          cp_reference: tx.reference_id,
          cp_status: tx.status,
          cp_amount: round2(Number(tx.amount || 0)),
          cp_user: prof ? prof.name || prof.email : null,
          cp_type: tx.type,
        });
      }
    }

    // Match Flutterwave Inbound Collections
    const inboundRows: ReconRow[] = [];
    let flwWindowInboundGross = 0;
    let flwWindowInboundFees = 0;
    let flwWindowInboundNet = 0;

    for (const ch of flwInboundRes.items) {
      const flwId = ch?.id != null ? String(ch.id) : null;
      const flwRef = typeof ch?.flw_ref === "string" && ch.flw_ref.trim() ? ch.flw_ref.trim() : null;
      const txRef = typeof ch?.tx_ref === "string" && ch.tx_ref.trim() ? ch.tx_ref.trim() : null;
      const flwStatusRaw = String(ch?.status || "pending").toUpperCase();
      const isFlwSuccess = flwStatusRaw === "SUCCESSFUL";
      const flwAmount = round2(Number(ch?.amount || 0));
      const flwFee = round2(Number(ch?.app_fee || 0));
      const flwSettled = round2(
        ch?.amount_settled != null ? Number(ch.amount_settled) : Math.max(0, flwAmount - flwFee)
      );
      const currency = String(ch?.currency || "NGN").toUpperCase();

      if (currency === "NGN" && isFlwSuccess) {
        flwWindowInboundGross += flwAmount;
        flwWindowInboundFees += flwFee;
        flwWindowInboundNet += flwSettled;
      }

      const cpTx =
        (flwRef && cpInboundByRef.get(flwRef)) ||
        (flwId && cpInboundByFlwId.get(flwId)) ||
        (flwId && cpInboundByRef.get(flwId)) ||
        (txRef?.startsWith("CP_CHECKOUT_") ? cpInboundByRef.get(txRef) : null) ||
        null;

      let matchStatus: ReconRow["match_status"] = "matched";
      let issue: string | null = null;

      if (!isFlwSuccess) {
        if (cpTx && normalizeCpStatus(cpTx.status) === "completed") {
          matchedCpIds.add(cpTx.id);
          matchStatus = "status_mismatch";
          issue = `CollectiPay credited this payment, but Flutterwave status is ${flwStatusRaw}.`;
        } else {
          matchStatus = "non_successful_flw";
        }
      } else if (!cpTx) {
        matchStatus = "missing_in_collectipay";
        issue = `Successful Flutterwave collection (₦${flwAmount.toLocaleString("en-NG")}) has no matching CollectiPay credit — check Unmatched Incoming Payments or webhook delivery.`;
      } else {
        matchedCpIds.add(cpTx.id);
        const cpAmount = round2(Number(cpTx.amount || 0));
        if (Math.abs(cpAmount - flwAmount) > 0.01) {
          matchStatus = "amount_mismatch";
          issue = `Amount mismatch: Flutterwave received ₦${flwAmount.toLocaleString("en-NG")} vs CollectiPay credited ₦${cpAmount.toLocaleString("en-NG")}.`;
        }
      }

      const prof = cpTx?.user_id ? profileMap.get(cpTx.user_id) : null;
      const groupName = cpTx?.contribution_id ? groupMap.get(cpTx.contribution_id) : null;
      inboundRows.push({
        direction: "inbound",
        match_status: matchStatus,
        issue_summary: issue,
        created_at: String(ch?.created_at || cpTx?.created_at || now.toISOString()),
        currency,
        flw_id: flwId,
        flw_reference: flwRef || txRef,
        flw_status: flwStatusRaw,
        flw_amount: flwAmount,
        flw_fee: flwFee,
        flw_settled_amount: flwSettled,
        flw_party: typeof ch?.customer?.name === "string" ? ch.customer.name : null,
        flw_bank: typeof ch?.payment_type === "string" ? ch.payment_type : null,
        flw_message: typeof ch?.processor_response === "string" ? ch.processor_response : null,
        cp_id: cpTx?.id ?? null,
        cp_reference: cpTx?.reference_id ?? null,
        cp_status: cpTx?.status ?? null,
        cp_amount: cpTx ? round2(Number(cpTx.amount || 0)) : null,
        cp_user: groupName ? `Group: ${groupName}` : prof ? prof.name || prof.email : null,
        cp_type: cpTx?.type ?? null,
      });
    }

    // Reverse check: CollectiPay external deposits/bank contributions in window not found on Flutterwave
    if (flwInboundRes.ok) {
      const inboundFloorMs =
        flwInboundRes.truncated && flwInboundRes.oldestTimestampMs != null
          ? Math.max(windowStart.getTime(), flwInboundRes.oldestTimestampMs)
          : windowStart.getTime();
      for (const tx of windowTx) {
        if (tx.type !== "deposit" && tx.type !== "contribution") continue;
        if (!externalMethods.has(String(tx.payment_method || "").toLowerCase())) continue;
        if (normalizeCpStatus(tx.status) !== "completed") continue;
        if (matchedCpIds.has(tx.id)) continue;
        if (!tx.created_at || Date.parse(tx.created_at) < inboundFloorMs) continue;
        const prof = tx.user_id ? profileMap.get(tx.user_id) : null;
        const groupName = tx.contribution_id ? groupMap.get(tx.contribution_id) : null;
        inboundRows.push({
          direction: "inbound",
          match_status: "missing_in_flutterwave",
          issue_summary: "CollectiPay credited this external payment, but it did not appear in Flutterwave's recent collections window.",
          created_at: tx.created_at,
          currency: "NGN",
          flw_id: null,
          flw_reference: null,
          flw_status: null,
          flw_amount: null,
          flw_fee: null,
          flw_settled_amount: null,
          flw_party: null,
          flw_bank: tx.payment_method,
          flw_message: null,
          cp_id: tx.id,
          cp_reference: tx.reference_id,
          cp_status: tx.status,
          cp_amount: round2(Number(tx.amount || 0)),
          cp_user: groupName ? `Group: ${groupName}` : prof ? prof.name || prof.email : null,
          cp_type: tx.type,
        });
      }
    }

    outboundRows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    inboundRows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

    const discrepancies = [...outboundRows, ...inboundRows]
      .filter((r) => r.match_status !== "matched" && r.match_status !== "non_successful_flw")
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

    const rawSettlements = Array.isArray(flwSettlementsRes.payload?.data)
      ? flwSettlementsRes.payload.data.slice(0, 30)
      : [];
    const settlements = rawSettlements.map((s: any) => ({
      id: String(s?.id ?? ""),
      currency: String(s?.currency || "NGN").toUpperCase(),
      gross_amount: round2(Number(s?.gross_amount || 0)),
      net_amount: round2(Number(s?.net_amount || 0)),
      app_fee: round2(Number(s?.app_fee || 0)),
      merchant_fee: round2(Number(s?.merchant_fee || 0)),
      transaction_count: Number(s?.transaction_count || 0),
      status: String(s?.status || "unknown"),
      destination: String(s?.destination || s?.bank_code || "Flutterwave wallet"),
      due_date: s?.due_date || null,
      processed_date: s?.processed_date || null,
      created_at: s?.created_at || null,
    }));

    // 4. Reconciliation Verdict & Coverage Metrics
    const flwNgnAvailable = ngnAccount?.available_balance ?? 0;
    const flwNgnLedger = ngnAccount?.ledger_balance ?? 0;
    const flwNgnUnsettled = ngnAccount?.unsettled_balance ?? 0;
    const varianceVsLiabilities = round2(flwNgnLedger - totalUserLiabilities);
    const varianceVsBook = round2(flwNgnLedger - totalBookBalance);
    const payoutHeadroomVsWallets = round2(flwNgnAvailable - userWalletsTotal);
    const coveragePct =
      totalUserLiabilities > 0
        ? Math.round((flwNgnLedger / totalUserLiabilities) * 1000) / 10
        : 100;

    let healthVerdict: "healthy" | "clearing" | "attention" = "healthy";
    if (!ngnAccount || varianceVsLiabilities < -1 || discrepancies.length > 0 || unmatchedInboundRows.length > 0) {
      healthVerdict = "attention";
    } else if (flwNgnAvailable < userWalletsTotal && flwNgnUnsettled > 0) {
      healthVerdict = "clearing";
    }

    return json({
      success: true,
      generated_at: now.toISOString(),
      window_days: windowDays,
      mode: config.mode,
      reconciliation_run: reconciliationRun,
      api_status: {
        balances_ok: balancesRes.ok || ngnBalanceRes.ok,
        inbound_ok: flwInboundRes.ok,
        transfers_ok: flwTransfersRes.ok,
        settlements_ok: flwSettlementsRes.ok,
        warnings: [
          !balancesRes.ok && !ngnBalanceRes.ok ? `Balances API: ${balancesRes.error || ngnBalanceRes.error}` : null,
          !flwInboundRes.ok ? `Collections API: ${flwInboundRes.error}` : null,
          !flwTransfersRes.ok ? `Transfers API: ${flwTransfersRes.error}` : null,
          !flwSettlementsRes.ok ? `Settlements API: ${flwSettlementsRes.error}` : null,
          flwInboundRes.truncated
            ? "Showing the latest 10 pages of Flutterwave collections — switch to 7d for complete per-item coverage."
            : null,
          flwTransfersRes.truncated
            ? "Showing the latest 10 pages of Flutterwave payouts — switch to 7d for complete per-item coverage."
            : null,
        ].filter(Boolean),
      },
      flutterwave_accounts: flutterwaveAccounts,
      ngn_reconciliation: {
        verdict: healthVerdict,
        flw_available: flwNgnAvailable,
        flw_ledger: flwNgnLedger,
        flw_unsettled: flwNgnUnsettled,
        cp_user_wallets: userWalletsTotal,
        cp_funded_wallets_count: fundedWalletsCount,
        cp_group_pools: groupPoolsTotal,
        cp_funded_groups_count: fundedGroupsCount,
        cp_ice_vault_held: iceVaultHeldTotal,
        cp_ice_vault_count: activeSavings.length,
        cp_pending_transfers: pendingTransfersTotal,
        cp_pending_transfers_count: pendingTransfersCount,
        cp_total_user_liabilities: totalUserLiabilities,
        cp_platform_fees: platformFeesTotal,
        cp_platform_fees_window: platformFeesWindow,
        cp_total_book_balance: totalBookBalance,
        coverage_pct: coveragePct,
        variance_vs_liabilities: varianceVsLiabilities,
        variance_vs_book: varianceVsBook,
        payout_headroom_vs_wallets: payoutHeadroomVsWallets,
        unmatched_inbound_queue_count: unmatchedInboundRows.length,
        unmatched_inbound_queue_amount: round2(
          unmatchedInboundRows.reduce((s, r) => s + Number(r.amount || 0), 0)
        ),
        open_failed_transfers_count: openFailedRows.length,
      },
      money_flow: {
        all_time: {
          cp_inbound: round2(allTimeInbound),
          cp_outbound: round2(allTimeOutbound),
          cp_net_external: round2(allTimeInbound - allTimeOutbound),
          cp_transfer_fees: round2(allTimeTransferFees),
          cp_admin_credits: round2(allTimeAdminCredits),
          cp_admin_debits: round2(allTimeAdminDebits),
        },
        window: {
          days: windowDays,
          cp_inbound: round2(windowInbound),
          cp_inbound_count: windowInboundCount,
          cp_outbound: round2(windowOutbound),
          cp_outbound_count: windowOutboundCount,
          cp_net: round2(windowInbound - windowOutbound),
          flw_inbound_gross: round2(flwWindowInboundGross),
          flw_inbound_fees: round2(flwWindowInboundFees),
          flw_inbound_net: round2(flwWindowInboundNet),
          flw_outbound_principal: round2(flwWindowOutboundTotal),
          flw_outbound_fees: round2(flwWindowOutboundFees),
          flw_net_after_fees: round2(flwWindowInboundNet - (flwWindowOutboundTotal + flwWindowOutboundFees)),
        },
      },
      matching_summary: {
        discrepancies_count: discrepancies.length,
        outbound_total: outboundRows.length,
        outbound_matched: outboundRows.filter((r) => r.match_status === "matched").length,
        inbound_total: inboundRows.length,
        inbound_matched: inboundRows.filter((r) => r.match_status === "matched").length,
      },
      discrepancies: discrepancies.slice(0, 100),
      outbound_reconciliation: outboundRows.slice(0, 100),
      inbound_reconciliation: inboundRows.slice(0, 100),
      settlements,
    });
  } catch (error) {
    console.error("admin-flutterwave-treasury error:", error);
    return json(
      {
        success: false,
        error: "Could not load Flutterwave treasury reconciliation right now.",
      },
      500
    );
  }
});
