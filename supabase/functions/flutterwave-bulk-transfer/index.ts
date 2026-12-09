import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  flutterwaveFetch,
  getFlutterwaveConfig,
  getFlutterwaveNgnBalance,
  type FlutterwaveRuntimeConfig,
} from "../_shared/flutterwaveConfig.ts";
import { reconcileBulkTransfers } from "../_shared/reconcileBulkTransfer.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const providerId = /^[1-9][0-9]{0,19}$/;
type Recipient = { account_bank: string; account_number: string; amount: number; narration: string };
type QuotedRecipient = Recipient & { reference: string };

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: cors });
}

function parseRecipients(raw: unknown): Recipient[] {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 50) throw new Error("Enter between 2 and 50 recipients.");
  return raw.map((row, index) => {
    const { account_bank, account_number, amount, narration = "" } = row ?? {};
    if (typeof account_bank !== "string" || !/^[0-9a-z]{2,12}$/i.test(account_bank) ||
      typeof account_number !== "string" || !/^\d{10}$/.test(account_number) ||
      typeof amount !== "number" || !Number.isFinite(amount) || amount < 100 || amount > 500000 ||
      amount !== Math.round(amount * 100) / 100 || typeof narration !== "string" || narration.length > 120) {
      throw new Error(`Review the bank details and amount in row ${index + 1}.`);
    }
    return { account_bank, account_number, amount, narration: narration.trim() };
  });
}

async function verifyRecipients(rows: Recipient[], config: FlutterwaveRuntimeConfig) {
  const verified = [];
  const lookups = new Map<string, Promise<string>>();
  const resolve = async (row: Recipient) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const remote = await flutterwaveFetch("/accounts/resolve", {
        method: "POST", signal: AbortSignal.timeout(6000),
        body: { account_bank: row.account_bank, account_number: row.account_number },
      }, config).catch(() => null);
      if (!remote || remote.response.status === 429 || remote.response.status >= 500) {
        if (!attempt) await new Promise((done) => setTimeout(done, 350));
        continue;
      }
      const payload = await remote.response.json().catch(() => null);
      const name = typeof payload?.data?.account_name === "string" ? payload.data.account_name.trim() : "";
      return remote.response.ok && payload?.status === "success" && String(payload?.data?.account_number) === row.account_number
        ? name.slice(0, 120) : "";
    }
    return "";
  };
  for (let offset = 0; offset < rows.length; offset += 6) {
    const results = await Promise.all(rows.slice(offset, offset + 6).map(async (row, index) => {
      const key = row.account_bank + ":" + row.account_number;
      let account = lookups.get(key);
      if (!account) {
        account = resolve(row);
        lookups.set(key, account);
      }
      const name = await account;
      if (!name) throw new Error(`Couldn’t verify recipient ${offset + index + 1}. Check their bank and account number, then try again.`);
      return { ...row, beneficiary_name: name };
    }));
    verified.push(...results);
  }
  return verified;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const auth = req.headers.get("Authorization");
  if (!auth) return json({ error: "Sign in to continue." }, 401);
  const origin = Deno.env.get("SUPABASE_URL") ?? "";
  const client = createClient(origin, Deno.env.get("SUPABASE_ANON_KEY") ?? "", { global: { headers: { Authorization: auth } } });
  const db = createClient(origin, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");

  try {
    const { data: { user } } = await client.auth.getUser();
    if (!user?.email_confirmed_at) return json({ error: "Sign in with a confirmed email to continue." }, 401);
    const { data: profile } = await db.from("profiles").select("role,status,name").eq("id", user.id).maybeSingle();
    if (!profile || (profile.status ?? "active") !== "active") return json({ error: "Your account is restricted." }, 403);
    const body = await req.json().catch(() => null);
    const action = body?.action;
    if (!["quote", "submit", "reconcile"].includes(action)) return json({ error: "Unknown bulk transfer action." }, 400);
    const config = await getFlutterwaveConfig({ supabaseAdmin: db });
    if (action === "quote") {
      if (!config.secretKey) return json({ error: "Bank transfers are temporarily unavailable." }, 503);
      if (!config.transfersEnabled) return json({ error: "Bank transfers are paused." }, 409);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title || title.length > 80) return json({ error: "Enter a batch name up to 80 characters." }, 400);
      const rows = parseRecipients(body.recipients);
      const { data: settings } = await db.from("bulk_transfer_settings").select("enabled,max_recipients,max_batch_amount").eq("singleton", true).maybeSingle();
      if (!settings?.enabled) return json({ error: "Bulk transfers are paused." }, 409);
      if (rows.length > settings.max_recipients || rows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) > Math.round(Number(settings.max_batch_amount) * 100)) {
        return json({ error: "The batch exceeds the configured recipient or amount limit." }, 400);
      }
      const lookupCount = new Set(rows.map(row => row.account_bank + ":" + row.account_number)).size;
      const { data: allowed, error: quotaError } = await db.rpc("service_claim_bank_lookup_quota", {
        p_user_id: user.id, p_count: lookupCount * 2,
      });
      if (quotaError) return json({ error: "Bank account verification is unavailable." }, 503);
      if (allowed !== true) return json({ error: "Too many account checks. Try again shortly." }, 429);
      const verified = await verifyRecipients(rows, config);
      const { data: batchId, error } = await db.rpc("service_create_bulk_transfer_quote", {
        p_user_id: user.id, p_title: title, p_recipients: verified,
      });
      if (error || !batchId) throw new Error(error?.message || "Couldn’t prepare the quote.");
      return json({ batch_id: batchId });
    }

    const id = body.batch_id;
    if (typeof id !== "string" || !uuid.test(id)) return json({ error: "Choose a valid batch." }, 400);
    if (action === "reconcile") {
      const { data: batch, error } = await db.from("bulk_transfer_batches").select("user_id,authorized_at").eq("id", id).maybeSingle();
      if (error || !batch?.authorized_at || (batch.user_id !== user.id && profile.role !== "admin")) return json({ error: "Batch not found." }, 404);
      const result = await reconcileBulkTransfers(db, config, id);
      if (result.failed) return json({ error: "Couldn’t check every payout. We’ll retry automatically." }, 503);
      if (!result.checked) return json({ error: "No new check ran. If any payouts are pending, we’ll check them automatically." }, 409);
      return json({ batch_id: id });
    }

    if (!config.secretKey) return json({ error: "Bank transfers are temporarily unavailable." }, 503);
    if (!config.transfersEnabled) return json({ error: "Bank transfers are paused." }, 409);

    // Pre-check quote expiry, user auth/PIN/balance, and Flutterwave NGN liquidity before reserving a new batch.
    const { data: preBatch } = await db
      .from("bulk_transfer_batches")
      .select("principal,fee,vat,recipients,recipient_count,authorized_at,expires_at")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (preBatch && !preBatch.authorized_at) {
      const expiresMs = preBatch.expires_at ? Date.parse(preBatch.expires_at) : NaN;
      if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
        return json({ error: "This quote expired. Review the recipients to create a new quote." }, 409);
      }

      const requiredPrincipal = Number(preBatch.principal || 0);
      const quotedFee = Number(preBatch.fee || 0);
      const quotedVat = Number(preBatch.vat || 0);
      const totalWalletDebit = Math.round((requiredPrincipal + quotedFee + quotedVat) * 100) / 100;

      const { data: precheck, error: precheckError } = await db.rpc("service_precheck_transfer_auth", {
        p_user_id: user.id,
        p_pin: typeof body.transaction_pin === "string" ? body.transaction_pin : null,
        p_total_required: totalWalletDebit,
      });
      if (precheckError || precheck?.success !== true) {
        return json({ error: precheck?.error || precheckError?.message || "Couldn’t authorize this batch." }, 409);
      }

      const tieredProviderFee = (amt: number) =>
        amt <= 5000 ? 10.75 : amt <= 50000 ? 26.88 : 53.75;
      const recipientRows = Array.isArray(preBatch.recipients) ? preBatch.recipients : [];
      const feeBuffer = recipientRows.length > 0
        ? Math.round(
            recipientRows.reduce((sum: number, row: any) => sum + tieredProviderFee(Number(row?.amount || 0)), 0) * 100
          ) / 100
        : Math.round(Number(preBatch.recipient_count || 0) * 10.75 * 100) / 100;
      const requiredTotal = Math.round((requiredPrincipal + feeBuffer) * 100) / 100;
      const flwAvailable = await getFlutterwaveNgnBalance(config);
      if (flwAvailable !== null && requiredPrincipal > 0 && flwAvailable < requiredTotal) {
        const userMsg =
          "Bank transfers are temporarily unavailable due to a payment partner service interruption. Your wallet balance is safe and was not debited — please try again shortly.";
        const adminReason =
          `Pre-debit liquidity guard blocked bulk batch (${preBatch.recipient_count} recipients): Flutterwave NGN available balance (₦${flwAvailable.toLocaleString("en-NG", { maximumFractionDigits: 2 })}) is below required ₦${requiredTotal.toLocaleString("en-NG", { maximumFractionDigits: 2 })} (₦${requiredPrincipal.toLocaleString("en-NG", { maximumFractionDigits: 2 })} principal + ₦${feeBuffer.toLocaleString("en-NG", { maximumFractionDigits: 2 })} provider fee buffer). User wallet was not debited.`;
        console.warn("Blocking bulk transfer before debit: Flutterwave NGN balance insufficient", {
          batchId: id,
          requestedPrincipal: requiredPrincipal,
          requiredWithProviderFee: requiredTotal,
          available: flwAvailable,
        });
        try {
          const { error: flagErr } = await db.rpc("service_flag_failed_transfer", {
            p_reference: `BULK_BLOCKED_${id}`,
            p_user_id: user.id,
            p_amount: requiredPrincipal,
            p_fee: Math.round((quotedFee + quotedVat) * 100) / 100,
            p_failure_stage: "pre_debit_blocked",
            p_provider_status: "BLOCKED_PRE_DEBIT",
            p_provider_reason: adminReason,
            p_user_message: userMsg,
            p_wallet_action: "not_debited",
            p_recipient_name: `${preBatch.recipient_count} bulk recipients`,
            p_provider_balance_snapshot: flwAvailable,
            p_bulk_batch_id: id,
            p_metadata: {
              recipient_count: preBatch.recipient_count,
              required_with_provider_fee: requiredTotal,
              provider_fee_buffer: feeBuffer,
            },
          });
          if (flagErr) console.warn("Could not flag pre-debit blocked bulk transfer:", flagErr.message);
        } catch (flagEx) {
          console.warn("Exception flagging pre-debit blocked bulk transfer:", flagEx);
        }
        return json({ error: userMsg }, 503);
      }
    }

    const { data: reservation, error: reserveError } = await db.rpc("service_authorize_bulk_transfer", {
      p_user_id: user.id, p_batch_id: id, p_pin: typeof body.transaction_pin === "string" ? body.transaction_pin : null,
    });
    if (reserveError || !reservation?.success) return json({ error: reservation?.error ?? "Couldn’t reserve this batch." }, 409);

    const { data: claim, error: claimError } = await db.rpc("service_claim_bulk_transfer", { p_user_id: user.id, p_batch_id: id });
    if (claimError) return json({ error: "Your batch is saved. Open it to check the current status." }, 503);
    if (!Array.isArray(claim)) return json({ batch_id: id });
    const senderName = typeof profile?.name === "string" ? profile.name.trim() : "";
    const items: QuotedRecipient[] = claim;
    let relayError = false;
    const { response } = await flutterwaveFetch("/bulk-transfers", {
      method: "POST", signal: AbortSignal.timeout(20_000),
      body: {
        currency: "NGN", title: `CollectiPay ${id}`, error_reporting: true,
        bulk_data: items.map((row) => ({ bank_code: row.account_bank, account_number: row.account_number,
          amount: Number(row.amount), currency: "NGN", reference: row.reference,
          narration: [senderName, "CollectiPay", row.narration].filter(Boolean).join("/").slice(0, 100),
          callback_url: config.webhookUrl })),
      },
    }, config).catch((err) => {
      relayError = true;
      console.error("Flutterwave /bulk-transfers relay/network error", {
        batchId: id,
        error: err instanceof Error ? err.message : String(err),
      });
      return { response: new Response(null, { status: 503 }) };
    });
    const provider = await response.json().catch(() => null);
    const providerBatchId = String(provider?.data?.id ?? "");
    if (response.ok && provider?.status === "success" && providerId.test(providerBatchId)) {
      const { error } = await db.rpc("service_set_bulk_provider_id", { p_batch_id: id, p_provider_id: providerBatchId });
      if (error) console.warn("Couldn’t store the provider bulk batch ID", { code: error.code });
    } else {
      const providerMsg = typeof provider?.message === "string" && provider.message.trim()
        ? provider.message.trim().slice(0, 240)
        : "";
      const reason = relayError
        ? `Relay or network error calling POST /bulk-transfers for batch ${id} (${items.length} recipients).`
        : `HTTP ${response.status} from Flutterwave /bulk-transfers (status=${String(provider?.status ?? "unknown")})${providerMsg ? `: ${providerMsg}` : ""}.`;
      console.warn("Bulk transfer submission did not return a confirmed provider batch ID", {
        batchId: id,
        httpStatus: response.status,
        relayError,
        providerStatus: provider?.status ?? null,
        providerMessage: providerMsg || null,
      });
      const batchPrincipal = Math.round(items.reduce((sum, row) => sum + Number(row.amount || 0), 0) * 100) / 100;
      const batchFee = Math.round((Number(preBatch?.fee || 0) + Number(preBatch?.vat || 0)) * 100) / 100;
      try {
        const { error: flagErr } = await db.rpc("service_flag_failed_transfer", {
          p_reference: `BULK_POST_ERR_${id}`,
          p_user_id: user.id,
          p_amount: batchPrincipal,
          p_fee: batchFee,
          p_failure_stage: "provider_rejected",
          p_provider_status: relayError ? "RELAY_ERROR" : `HTTP_${response.status}`,
          p_provider_reason: reason,
          p_user_message: "This bulk transfer is being verified with our payment partner. Your funds remain protected.",
          p_wallet_action: "manual_recovery_needed",
          p_recipient_name: `${items.length} bulk recipients`,
          p_bulk_batch_id: id,
          p_metadata: {
            http_status: response.status,
            relay_error: relayError,
            recipient_count: items.length,
            provider_status: provider?.status ?? null,
          },
        });
        if (flagErr) console.warn("Could not flag failed bulk transfer submission:", flagErr.message);
      } catch (flagEx) {
        console.warn("Exception flagging failed bulk transfer submission:", flagEx);
      }
    }
    // The provider can accept a batch before an error or timeout reaches us.
    return json({ batch_id: id });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Couldn’t check this batch. Try again." }, 400);
  }
});
