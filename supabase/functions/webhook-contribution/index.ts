import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { getFlutterwaveConfig } from "../_shared/flutterwaveConfig.ts";
import { findMatchingProviderIds, reconcileBankTransfer, transferReconciliationFields } from "../_shared/reconcileBankTransfer.ts";
import { applyVerifiedInbound, fetchVerifiedInboundResult } from "../_shared/verifiedInbound.ts";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, verif-hash",
  "Content-Type": "application/json",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { headers, status });

async function timingSafeStringEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers, status: 204 });
  if (req.method === "GET") return json({ success: true, message: "Webhook endpoint is active" });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
    const config = await getFlutterwaveConfig({ supabaseAdmin: db });
    if (!config.webhookHash) return json({ error: "Webhook verification unavailable" }, 503);
    const signature = req.headers.get("verif-hash");
    if (!signature || !(await timingSafeStringEqual(signature, config.webhookHash))) {
      return json({ error: "Invalid signature" }, 401);
    }

    const body = await req.json().catch(() => null);
    const event = body?.event || body?.type;
    const data = body?.data;
    if (!event || !data) return json({ error: "Invalid webhook" }, 400);

    if (["transfer.completed", "transfer.failed", "transfer.reversed"].includes(event)) {
      const reference = data.reference;
      if (typeof reference === "string" && reference.startsWith("TRF_")) {
        const { data: row, error } = await db.from("transactions").select(transferReconciliationFields)
          .eq("type", "transfer").eq("reference_id", reference).maybeSingle();
        if (error) throw error;
        if (row?.metadata?.dispatched_at) {
          const [recordId] = findMatchingProviderIds(row, [data]);
          let conflictingSuccess = false;
          let providerUnavailable = false;
          const settledStatus = await reconcileBankTransfer(db, row, config, {
            recordId,
            auditRecovered: true,
            onUnavailable: () => { providerUnavailable = true; },
            onProviderStatus: status => { conflictingSuccess = status === "SUCCESSFUL" && row.status === "failed"; },
          });
          if (conflictingSuccess) {
            const { error: auditError } = await db.rpc("service_flag_payout_recovery_conflict", { p_reference: reference });
            if (auditError) throw auditError;
          }
          if (providerUnavailable && settledStatus === "pending") {
            return json({ error: "Transfer verification temporarily unavailable" }, 503);
          }
        }
      }
      return json({ received: true });
    }

    if (["charge.completed", "virtual_account_credit", "contribution_received"].includes(event)) {
      if (event === "charge.completed" && typeof data.status === "string" && data.status.toLowerCase() !== "successful") {
        return json({ received: true, ignored: true });
      }
      const verification = await fetchVerifiedInboundResult(config, data.id ?? data.transaction_id, data.tx_ref);
      if (verification.status === "rejected") {
        console.warn("Ignoring deterministically rejected inbound webhook", { event, reason: verification.reason });
        return json({ received: true, ignored: true });
      }
      if (verification.status === "transient") {
        return json({ error: "Payment verification pending" }, 503);
      }
      const result = await applyVerifiedInbound(db, verification.charge);
      return json({ success: true, ...result });
    }
    return json({ received: true });
  } catch {
    console.warn("Flutterwave webhook settlement will be retried");
    return json({ error: "Settlement unavailable" }, 503);
  }
});
