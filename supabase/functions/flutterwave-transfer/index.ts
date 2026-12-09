import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { flutterwaveFetch, getFlutterwaveConfig, getFlutterwaveNgnBalance } from "../_shared/flutterwaveConfig.ts";

import {
  reconcileBankTransfer,
  rememberPayoutId,
  transferReconciliationFields,
} from "../_shared/reconcileBankTransfer.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface TransferRequest {
  account_bank: string;
  bank_name?: string;
  account_number: string;
  amount: number;
  narration?: string;
  currency: string;
  beneficiary_name: string;
  transaction_pin?: string;
  expected_fee: number;
  attempt_id: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    if (req.method !== 'POST') {
      throw new Error('Method not allowed');
    }

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      throw new Error('Missing authorization header');
    }

    const supabaseUserClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user }, error: userError } = await supabaseUserClient.auth.getUser();
    if (userError || !user?.email_confirmed_at) {
      throw new Error('Unauthorized');
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const config = await getFlutterwaveConfig({ supabaseAdmin });
    // Fetch sender's display name so the recipient's bank shows who sent the money
    const { data: senderProfile } = await supabaseAdmin.from('profiles').select('name').eq('id', user.id).maybeSingle();
    const senderName = typeof senderProfile?.name === 'string' ? senderProfile.name.trim() : '';

    const body: TransferRequest & { action?: string; reference?: string } = await req.json();
    if (body.action === 'status') {
      const reference = String(body.reference || '');
      if (!/^TRF_[a-z0-9_]{8,90}$/i.test(reference)) throw new Error('Invalid transfer reference');
      const { data: row, error } = await supabaseAdmin.from('transactions').select(transferReconciliationFields)
        .eq('type', 'transfer').eq('user_id', user.id).eq('reference_id', reference).maybeSingle();
      if (error || !row) throw new Error('Transfer is unavailable');
      let status = row.status;
      let completeMessage =
        typeof (row.metadata as Record<string, unknown> | null)?.complete_message === 'string'
          ? String((row.metadata as Record<string, unknown>).complete_message)
          : undefined;
      const updatedMs = row.updated_at ? Date.parse(row.updated_at) : NaN;
      const createdMs = Date.parse(row.created_at);
      const recentlyPolled = Number.isFinite(updatedMs) && (Date.now() - updatedMs < 5_000);
      if (status === 'pending' && Number.isFinite(createdMs) && Date.now() - createdMs > 2_000 && !recentlyPolled) {
        status = await reconcileBankTransfer(supabaseAdmin, row, config).catch(() => row.status);
        if (status !== row.status) {
          const { data: refreshed } = await supabaseAdmin
            .from('transactions')
            .select('status,metadata')
            .eq('type', 'transfer')
            .eq('user_id', user.id)
            .eq('reference_id', reference)
            .maybeSingle();
          if (refreshed?.status) status = refreshed.status;
          const refreshedMeta = refreshed?.metadata as Record<string, unknown> | null;
          if (typeof refreshedMeta?.complete_message === 'string') {
            completeMessage = refreshedMeta.complete_message;
          }
        }
      }
      return new Response(JSON.stringify({ status, complete_message: completeMessage }), {
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }
    if (!config.transfersEnabled) {
      throw new Error('Bank transfers are temporarily paused by platform administrators.');
    }
    if (!config.secretKey) {
      throw new Error('Bank transfers are temporarily unavailable. Please try again shortly.');
    }

    const { account_bank, bank_name, account_number, amount, narration, currency, beneficiary_name, transaction_pin } = body;
    const cleanBankName = typeof bank_name === 'string' ? bank_name.trim().slice(0, 120) : '';

    if (typeof account_number !== 'string' || !/^\d{10}$/.test(account_number)
      || typeof account_bank !== 'string' || !/^[a-z0-9]{2,12}$/i.test(account_bank)
      || typeof beneficiary_name !== 'string' || !beneficiary_name.trim() || beneficiary_name.length > 120
      || (narration != null && (typeof narration !== 'string' || narration.length > 120))) {
      throw new Error('Review the bank account details before sending.');
    }

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount < 100) {
      throw new Error('Minimum transfer amount is ₦100');
    }

    if (numericAmount > 500000) {
      throw new Error('Maximum transfer amount is ₦500,000');
    }

    const expectedFee = Number(body.expected_fee);
    if (currency !== 'NGN' || !Number.isFinite(expectedFee) || expectedFee < 0) throw new Error('Review the transfer fee before sending.');
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.attempt_id || '')) throw new Error('Review this transfer again.');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(user.id + ':' + body.attempt_id.toLowerCase()));
    const reference = 'TRF_' + Array.from(new Uint8Array(digest, 0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');

    // Pre-check user auth, PIN, and wallet balance BEFORE probing Flutterwave NGN payout liquidity
    // so unauthorized/unfunded/wrong-PIN callers cannot use liquidity checks as a balance oracle or spam admin reviews.
    const { data: existingAttempt } = await supabaseAdmin
      .from('transactions')
      .select('id')
      .eq('type', 'transfer')
      .eq('reference_id', reference)
      .maybeSingle();
    if (!existingAttempt) {
      const requiredDebit = Math.round((numericAmount + expectedFee) * 100) / 100;
      const { data: precheck, error: precheckError } = await supabaseAdmin.rpc('service_precheck_transfer_auth', {
        p_user_id: user.id,
        p_pin: typeof transaction_pin === 'string' ? transaction_pin : null,
        p_total_required: requiredDebit,
      });
      if (precheckError || precheck?.success !== true) {
        throw new Error(precheck?.error || precheckError?.message || 'Unable to authorize this transfer.');
      }

      const flwAvailable = await getFlutterwaveNgnBalance(config);
      const flwFeeBuffer = numericAmount <= 5000 ? 11 : numericAmount <= 50000 ? 27 : 54;
      if (flwAvailable !== null && flwAvailable < numericAmount + flwFeeBuffer) {
        const requiredWithFee = numericAmount + flwFeeBuffer;
        const userMsg =
          'Bank transfers are temporarily unavailable due to a payment partner service interruption. Your wallet balance is safe and was not debited — please try again shortly.';
        const adminReason =
          `Pre-debit liquidity guard blocked transfer: Flutterwave NGN available balance (₦${flwAvailable.toLocaleString('en-NG', { maximumFractionDigits: 2 })}) is below required ₦${requiredWithFee.toLocaleString('en-NG', { maximumFractionDigits: 2 })} (₦${numericAmount.toLocaleString('en-NG', { maximumFractionDigits: 2 })} + ₦${flwFeeBuffer} provider fee buffer). User wallet was not debited.`;
        console.warn('Blocking bank transfer before debit: Flutterwave NGN balance insufficient', {
          requested: numericAmount,
          requiredWithProviderFee: requiredWithFee,
          available: flwAvailable,
        });
        try {
          const { error: flagErr } = await supabaseAdmin.rpc('service_flag_failed_transfer', {
            p_reference: reference,
            p_user_id: user.id,
            p_amount: numericAmount,
            p_fee: Number(body.expected_fee) || 0,
            p_failure_stage: 'pre_debit_blocked',
            p_provider_status: 'BLOCKED_PRE_DEBIT',
            p_provider_reason: adminReason,
            p_user_message: userMsg,
            p_wallet_action: 'not_debited',
            p_recipient_name: beneficiary_name,
            p_recipient_account: account_number,
            p_recipient_bank: cleanBankName || account_bank,
            p_provider_balance_snapshot: flwAvailable,
            p_metadata: {
              required_with_provider_fee: requiredWithFee,
              provider_fee_buffer: flwFeeBuffer,
            },
          });
          if (flagErr) console.warn('Could not flag pre-debit blocked transfer:', flagErr.message);
        } catch (flagEx) {
          console.warn('Exception flagging pre-debit blocked transfer:', flagEx);
        }
        throw new Error(userMsg);
      }
    }

    const { data: reserved, error: reserveError } = await supabaseAdmin.rpc('service_authorize_bank_transfer', {
      p_user_id: user.id, p_reference: reference, p_amount: numericAmount, p_expected_fee: body.expected_fee,
      p_metadata: {
        account_number,
        account_bank,
        ...(cleanBankName ? { bank_name: cleanBankName } : {}),
        beneficiary_name,
        narration: narration || '',
        dispatch_guard: true,
      },
      p_pin: typeof transaction_pin === 'string' ? transaction_pin : null,
    });
    if (reserveError || !reserved?.success) throw new Error(reserveError?.message || reserved?.error || 'Could not reserve the transfer');
    const fee = Number(reserved.fee);
    const transferReceipt = (status: string, transactionId?: string, completeMessage?: string) =>
      new Response(JSON.stringify({
        status: 'success',
        data: {
          id: transactionId, reference, amount: numericAmount, fee, fee_reason: reserved.fee_reason, status,
          created_at: reserved.created_at || new Date().toISOString(), full_name: beneficiary_name, account_number,
          bank_name: reserved.bank_name || cleanBankName || account_bank, narration,
          ...(completeMessage ? { complete_message: completeMessage } : {}),
        },
      }), { headers: { 'Content-Type': 'application/json', ...corsHeaders } });
    const currentReceipt = async (fallbackStatus = 'pending') => {
      const { data } = await supabaseAdmin.from('transactions').select('id,status,metadata')
        .eq('user_id', user.id).eq('reference_id', reference).maybeSingle();
      const meta = data?.metadata as Record<string, unknown> | null;
      const msg = typeof meta?.complete_message === 'string' ? meta.complete_message : undefined;
      return transferReceipt(data?.status || fallbackStatus, data?.id, msg);
    };

    if (reserved.replayed && reserved.status !== 'pending') return await currentReceipt(reserved.status);
    const { data: claimed } = await supabaseAdmin.rpc('service_claim_transfer_dispatch', {
      p_reference: reference, p_user_id: user.id,
    });
    if (!claimed) return await currentReceipt();

    const submitted = await flutterwaveFetch('/transfers', {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      body: {
        account_bank, account_number, amount: numericAmount, beneficiary_name, reference, currency,
        debit_currency: currency,
        narration: [senderName, 'CollectiPay', narration].filter(Boolean).join('/').slice(0, 100),
        callback_url: config.webhookUrl,
      },
    }, config).catch(() => null);
    const transferRowSnapshot = {
      user_id: user.id,
      reference_id: reference,
      amount: numericAmount,
      status: "pending",
      created_at: reserved.created_at || new Date().toISOString(),
      metadata: { account_bank, account_number, dispatch_guard: true, dispatched_at: new Date().toISOString() },
    };

    if (submitted?.response.ok) {
      const acknowledgement = await submitted.response.json().catch(() => null);
      if (acknowledgement?.status === "success") {
        await rememberPayoutId(supabaseAdmin, transferRowSnapshot, acknowledgement.data).catch(() => {});
        const ackId = String(acknowledgement.data?.id || "");
        const ackStatus = String(acknowledgement.data?.status || "").toUpperCase();
        const isTerminalAck = ["SUCCESSFUL", "FAILED", "CANCELLED", "CANCELED", "REVERSED"].includes(ackStatus);
        if (/^[1-9][0-9]{0,19}$/.test(ackId)) {
          const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
          // Fast synchronous confirmation: most Nigerian bank transfers settle in 2-5s on Flutterwave.
          // Check immediately on terminal ack, or poll twice (1.8s + 2.2s) so users see "Sent!" right away.
          const delays = isTerminalAck ? [0] : [1800, 2200];
          for (const delay of delays) {
            if (delay > 0) await sleep(delay);
            const settled = await reconcileBankTransfer(supabaseAdmin, transferRowSnapshot, config, {
              recordId: ackId,
            }).catch(() => "pending");
            if (settled !== "pending") break;
          }
        }
      } else {
        // HTTP 200 with non-success acknowledgement: keep transaction pending (never auto-refund)
        // and flag failed_transfer_reviews so ops can investigate immediately.
        const ackStatus = typeof acknowledgement?.status === "string" && acknowledgement.status.trim()
          ? acknowledgement.status.trim().toUpperCase().slice(0, 40)
          : "NON_SUCCESS_ACK";
        const ackMsg = typeof acknowledgement?.message === "string" && acknowledgement.message.trim()
          ? `HTTP ${submitted.response.status} non-success acknowledgement (${ackStatus}) from Flutterwave /transfers: ${acknowledgement.message.trim().slice(0, 240)}`
          : `Payout provider returned HTTP ${submitted.response.status} with non-success acknowledgement (${ackStatus}) on POST /transfers.`;
        try {
          const { error: flagErr } = await supabaseAdmin.rpc("service_flag_failed_transfer", {
            p_reference: reference,
            p_user_id: user.id,
            p_amount: numericAmount,
            p_fee: fee,
            p_failure_stage: "provider_rejected",
            p_provider_status: `HTTP_${submitted.response.status}_${ackStatus}`.slice(0, 60),
            p_provider_reason: ackMsg,
            p_user_message: "This transfer is being verified with our payment partner. Your funds remain protected.",
            p_wallet_action: "manual_recovery_needed",
            p_recipient_name: beneficiary_name,
            p_recipient_account: account_number,
            p_recipient_bank: cleanBankName || account_bank,
            p_metadata: { http_status: submitted.response.status, ack_status: ackStatus },
          });
          if (flagErr) console.warn("Could not flag non-success ack transfer:", flagErr.message);
        } catch (flagEx) {
          console.warn("Exception flagging non-success ack transfer:", flagEx);
        }
        try {
          await supabaseAdmin.rpc("service_settle_priced_transfer", {
            p_reference: reference,
            p_status: "pending",
            p_details: { provider_post_rejected: true, provider_http_status: submitted.response.status },
          });
        } catch (settleEx) {
          console.warn("Exception recording non-success ack on transfer:", settleEx);
        }
      }
    } else if (submitted && submitted.response.status >= 400 && submitted.response.status < 500) {
      // Never auto-refund on an unverified HTTP 4xx response (e.g. duplicate reference or proxy error).
      // Record the full diagnostic exclusively in admin-only failed_transfer_reviews while keeping the debit protected.
      const errPayload = await submitted.response.json().catch(() => null);
      const rejectionMsg =
        typeof errPayload?.message === "string" && errPayload.message.trim()
          ? `HTTP ${submitted.response.status} from Flutterwave /transfers: ${errPayload.message.trim().slice(0, 240)}`
          : `Payout provider returned HTTP ${submitted.response.status} on POST /transfers.`;
      try {
        const { error: flagErr } = await supabaseAdmin.rpc("service_flag_failed_transfer", {
          p_reference: reference,
          p_user_id: user.id,
          p_amount: numericAmount,
          p_fee: fee,
          p_failure_stage: "provider_rejected",
          p_provider_status: `HTTP_${submitted.response.status}`,
          p_provider_reason: rejectionMsg,
          p_user_message: "This transfer is being verified with our payment partner. Your funds remain protected.",
          p_wallet_action: "manual_recovery_needed",
          p_recipient_name: beneficiary_name,
          p_recipient_account: account_number,
          p_recipient_bank: cleanBankName || account_bank,
          p_metadata: { http_status: submitted.response.status },
        });
        if (flagErr) console.warn("Could not flag provider-rejected transfer:", flagErr.message);
      } catch (flagEx) {
        console.warn("Exception flagging provider-rejected transfer:", flagEx);
      }
      try {
        await supabaseAdmin.rpc("service_settle_priced_transfer", {
          p_reference: reference,
          p_status: "pending",
          p_details: { provider_post_rejected: true, provider_http_status: submitted.response.status },
        });
      } catch (settleEx) {
        console.warn("Exception recording provider post rejection:", settleEx);
      }
    } else {
      await submitted?.response.body?.cancel().catch(() => {});
    }

    // A response may be lost after acceptance. Only reconciliation can settle this debit.
    return await currentReceipt();
  } catch (error) {
    console.error('Error processing transfer:', error);
    const isInternalRuntimeError =
      error instanceof TypeError || error instanceof ReferenceError || error instanceof RangeError;
    const safeMessage = isInternalRuntimeError
      ? 'We couldn’t process this transfer right now. Your wallet balance is safe — please try again shortly.'
      : error instanceof Error
        ? error.message
        : String(error);

    return new Response(JSON.stringify({
      status: 'error',
      message: safeMessage,
    }), {
      status: 400,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    });
  }
});
