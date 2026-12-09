import { FLUTTERWAVE_BASE_URL, type FlutterwaveRuntimeConfig } from "./flutterwaveConfig.ts";

type VerifiedCharge = {
  id: string;
  amount: number;
  tx_ref: string;
  flw_ref?: string;
  currency: "NGN";
  payment_type?: string;
  account_number?: string;
  meta?: Record<string, unknown>;
  meta_data?: Record<string, unknown>;
  customer?: { name?: string; email?: string };
};

const providerId = /^[1-9][0-9]{0,19}$/;
const bankNumber = /^[0-9]{10}$/;
const metadataText = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 180) : "";

export type InboundVerificationResult =
  | { status: "verified"; charge: VerifiedCharge }
  | { status: "rejected"; reason: string }
  | { status: "transient"; reason: string };

export async function fetchVerifiedInboundResult(
  config: FlutterwaveRuntimeConfig,
  transactionId: unknown,
  merchantRef: unknown = null,
): Promise<InboundVerificationResult> {
  if (!config.secretKey) return { status: "transient", reason: "Payment verification is unavailable" };
  const id = String(transactionId ?? "");
  const reference = metadataText(merchantRef);
  const byId = providerId.test(id);
  // Virtual-account merchant references can repeat. Only a checkout intent is unique per payment.
  if (!byId && !/^CP_CHECKOUT_[a-z0-9-]{10,100}$/i.test(reference)) {
    return { status: "rejected", reason: "invalid_identifier" };
  }
  const endpoint = byId ? "/transactions/" + id + "/verify"
    : "/transactions/verify_by_reference?" + new URLSearchParams({ tx_ref: reference });
  let response: Response;
  try {
    response = await fetch(FLUTTERWAVE_BASE_URL + endpoint, {
      method: "GET", headers: { Authorization: "Bearer " + config.secretKey },
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    return { status: "transient", reason: "provider_network_error" };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 408 || response.status === 429 || response.status >= 500 || response.status === 401 || response.status === 403) {
      return { status: "transient", reason: `provider_http_${response.status}` };
    }
    return { status: "rejected", reason: `provider_http_${response.status}` };
  }
  let result: any;
  try {
    result = await response.json();
  } catch {
    return { status: "transient", reason: "invalid_provider_json" };
  }
  const charge = result?.data;
  if (result?.status !== "success" || !charge) {
    return { status: "rejected", reason: "non_success_response" };
  }
  if (charge.status === "pending") {
    return { status: "transient", reason: "payment_still_pending" };
  }
  if (charge.status !== "successful") {
    return { status: "rejected", reason: "non_successful_status" };
  }
  if (charge.currency !== "NGN") {
    return { status: "rejected", reason: "non_ngn_currency" };
  }
  if (!providerId.test(String(charge.id)) || (byId ? String(charge.id) !== id : charge.tx_ref !== reference)) {
    return { status: "rejected", reason: "identifier_mismatch" };
  }
  const amount = Number(charge.amount);
  if (!Number.isFinite(amount) || amount < 0.01 || amount > 9999999999999.99
    || !/^\d+(?:\.\d{1,2})?$/.test(String(charge.amount))) {
    return { status: "rejected", reason: "invalid_amount" };
  }
  const chargedAmount = charge.charged_amount != null ? Number(charge.charged_amount) : NaN;
  if (charge.charged_amount == null || !Number.isFinite(chargedAmount) || chargedAmount < amount) {
    return { status: "rejected", reason: "underpaid_charged_amount" };
  }
  if (charge.amount_settled != null) {
    const settledAmount = Number(charge.amount_settled);
    if (!Number.isFinite(settledAmount) || settledAmount <= 0) {
      return { status: "rejected", reason: "invalid_amount_settled" };
    }
  }
  return {
    status: "verified",
    charge: { ...charge, id: String(charge.id), amount, tx_ref: metadataText(charge.tx_ref) },
  };
}

export async function fetchVerifiedInbound(
  config: FlutterwaveRuntimeConfig,
  transactionId: unknown,
  merchantRef: unknown = null,
): Promise<VerifiedCharge | null> {
  const res = await fetchVerifiedInboundResult(config, transactionId, merchantRef);
  if (res.status === "verified") return res.charge;
  if (res.status === "transient") throw new Error(res.reason);
  return null;
}

type InboundReviewReason = "destination_unresolved" | "settlement_failed" | "missing_checkout_intent";

export async function findSettledInbound(db: any, charge: VerifiedCharge, expectedUser?: string) {
  const { data, error } = await db.rpc("service_find_settled_inbound", {
    p_provider_id: charge.id,
    p_reference: metadataText(charge.flw_ref),
    p_amount: charge.amount,
    p_expected_user: expectedUser ?? null,
  });
  if (error) throw error;
  return data;
}

export async function queueInboundReview(db: any, charge: VerifiedCharge, reason: InboundReviewReason, attempt = 0) {
  const { error } = await db.from("inbound_payment_review").upsert({
    provider_id: charge.id, provider_reference: metadataText(charge.flw_ref) || charge.id, amount: charge.amount, reason,
    next_attempt_at: new Date(Date.now() + Math.min(60, 2 ** Math.min(attempt, 6)) * 60_000).toISOString(),
    ...(attempt > 0 ? { attempts: attempt } : {}),
  }, { onConflict: "provider_id", ignoreDuplicates: attempt === 0 });
  if (error) throw error;
  return { queued: true };
}

export async function applyVerifiedInbound(db: any, charge: VerifiedCharge, attempt = 0): Promise<{ queued: boolean; data?: unknown }> {
  const reference = metadataText(charge.flw_ref) || charge.id;
  const track = (reason: InboundReviewReason) => queueInboundReview(db, charge, reason, attempt);
  const complete = async (data: unknown) => {
    const { error } = await db.from("inbound_payment_review").update({ resolved_at: new Date().toISOString() })
      .eq("provider_id", charge.id).is("resolved_at", null);
    if (error) throw error;
    return { queued: false, data };
  };

  if (charge.tx_ref.startsWith("CP_CHECKOUT_")) {
    const checkoutMeta = {
      paymentType: charge.payment_type || null,
      // Preserve the customer's real name so the receipt FROM field shows the payer
      customerName: metadataText(charge.customer?.name) || null,
      flwRef: metadataText(charge.flw_ref) || null,
    };
    const { data, error } = await db.rpc("service_apply_checkout", {
      p_reference: charge.tx_ref, p_provider_reference: charge.id, p_amount: charge.amount,
      p_currency: charge.currency, p_method: charge.payment_type || null,
      p_metadata: checkoutMeta,
    });
    return error || !data ? track("settlement_failed") : complete(data);
  }

  const method = metadataText(charge.payment_type).toLowerCase();
  const meta = { ...charge.meta_data, ...charge.meta };
  if (method !== "bank_transfer") {
    const existing = await findSettledInbound(db, charge);
    return existing ? complete(existing) : track("missing_checkout_intent");
  }

  const account = [
    meta.virtualaccountnumber, meta.virtual_account_number, meta.accountNumber, meta.account_number, charge.account_number,
  ].map(metadataText).find(value => bankNumber.test(value));
  const { data: recipient, error: lookupError } = await db.rpc("service_resolve_virtual_account_payment", {
    p_account: account ?? null, p_reference: charge.tx_ref || null,
  });
  if (lookupError) throw lookupError;
  if (!recipient) return track("destination_unresolved");

  const senderAccount = metadataText(meta.originatoraccountnumber);
  const rawOriginator = metadataText(meta.originatorname || charge.customer?.name);
  // Flutterwave reports "CollectiPay" as the originator for card-funded
  // virtual-account deposits. Fall back to customer.name in that case.
  const platformNames = new Set(["collectipay", "flutterwave", "paystack"]);
  const senderName = rawOriginator && platformNames.has(rawOriginator.toLowerCase())
    ? metadataText(charge.customer?.name) || rawOriginator
    : rawOriginator;
  const details = {
    senderName: senderName || null,
    senderBank: metadataText(meta.bankname) || null,
    senderAccount: senderAccount ? "••••" + senderAccount.slice(-4) : null,
    txRef: charge.tx_ref,
  };
  const args = { p_provider_id: charge.id, p_reference: reference, p_amount: charge.amount, p_currency: charge.currency,
    p_destination: recipient.account, p_metadata: details };
  const { data, error } = recipient.kind === "group"
    ? await db.rpc("service_apply_verified_group_bank_payment", { ...args, p_group_id: recipient.id })
    : await db.rpc("service_apply_verified_inbound", { ...args, p_user_id: recipient.id, p_group_id: null, p_method: "bank_transfer" });
  return error || !data ? track("settlement_failed") : complete(data);
}
