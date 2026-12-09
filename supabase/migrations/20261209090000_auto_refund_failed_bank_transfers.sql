-- Migration: 20261209090000_auto_refund_failed_bank_transfers.sql
-- Purpose: Automatically mark bank transfers (single and bulk) as `failed` and refund the full
--          debited amount (principal + fee + VAT) to the user's wallet whenever Flutterwave
--          confirms a terminal failure (FAILED / CANCELLED / CANCELED / REVERSED) via verified
--          provider lookup or confirmed 4xx rejection before creation.
--          Also fixes Naira symbol encoding (chr(8358)) in notifications and broadens conflict
--          alerting if Flutterwave ever later reports SUCCESSFUL on an auto-refunded payout.

BEGIN;

CREATE OR REPLACE FUNCTION public.service_settle_priced_transfer(
  p_reference text,
  p_status text,
  p_details jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner uuid;
  v_transfer public.transactions%ROWTYPE;
  v_batch public.bulk_transfer_batches%ROWTYPE;
  v_details jsonb := coalesce(p_details, '{}'::jsonb) - ARRAY[
    'pricing_reserved', 'total_debited', 'fee', 'fee_reason',
    'dispatch_guard', 'dispatched_at', 'account_number', 'account_bank',
    'beneficiary_name', 'narration', 'vat', 'vat_percent',
    'row_number', 'bulk_provider_failure', 'transfer_provider_failure',
    'refunded_automatically', 'refunded_at'
  ];
  v_fee numeric;
  v_vat numeric;
  v_refund numeric;
  v_is_never_dispatched boolean := false;
  v_is_provider_failed boolean := false;
  v_is_provider_rejected boolean := false;
  v_failure_msg text;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('pending', 'completed', 'failed') THEN
    RAISE EXCEPTION 'Invalid transfer status';
  END IF;

  SELECT user_id INTO v_owner
  FROM public.transactions
  WHERE type = 'transfer' AND reference_id = p_reference;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = v_owner FOR UPDATE;

  SELECT * INTO v_transfer
  FROM public.transactions
  WHERE type = 'transfer' AND user_id = v_owner AND reference_id = p_reference
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  IF v_transfer.status IN ('completed', 'failed') THEN
    RETURN jsonb_build_object('found', true, 'status', v_transfer.status);
  END IF;

  -- Provider-verified terminal failure from GET /transfers/:id (exact reference + amount + account match)
  v_is_provider_failed := (
    p_details->>'provider_checked' = 'true'
    AND p_details->>'flutterwave_id' IS NOT NULL
    AND p_details->>'flutterwave_id' ~ '^[1-9][0-9]{0,19}$'
  );

  -- Confirmed deterministic 4xx rejection from POST /transfers after verifying no transfer exists at provider
  v_is_provider_rejected := (
    p_details->>'provider_checked' = 'true'
    AND p_details->>'provider_rejected' = 'true'
    AND p_details->>'provider_absent' = 'true'
  );

  IF v_transfer.bulk_batch_id IS NOT NULL THEN
    SELECT * INTO v_batch
    FROM public.bulk_transfer_batches
    WHERE id = v_transfer.bulk_batch_id AND user_id = v_owner AND authorized_at IS NOT NULL
    FOR UPDATE;
    IF NOT FOUND OR v_transfer.metadata->>'dispatch_guard' IS DISTINCT FROM 'true' THEN
      RETURN jsonb_build_object('found', true, 'status', v_transfer.status);
    END IF;

    IF p_status = 'failed' THEN
      v_is_never_dispatched := (
        v_batch.dispatch_started_at IS NULL
        AND v_batch.provider_batch_id IS NULL
        AND NOT (v_transfer.metadata ? 'dispatched_at')
        AND p_details->>'reason' IS NOT DISTINCT FROM 'never_dispatched'
        AND v_transfer.created_at IS NOT NULL
        AND v_transfer.created_at < now() - interval '2 minutes'
        AND NOT EXISTS (
          SELECT 1 FROM public.transactions t
          WHERE t.bulk_batch_id = v_batch.id
            AND (t.metadata ? 'dispatched_at' OR t.status = 'completed')
        )
      );

      IF v_is_never_dispatched THEN
        v_details := jsonb_build_object(
          'reason', 'never_dispatched',
          'complete_message', 'The payout was never sent. The full debit was returned.',
          'refunded_automatically', true,
          'refunded_at', now()
        );
      ELSIF v_is_provider_failed OR v_is_provider_rejected THEN
        v_failure_msg := coalesce(
          nullif(btrim(left(p_details->>'complete_message', 240)), ''),
          'Bank transfer failed at payout provider. Full debit refunded automatically.'
        );
        v_details := v_details || jsonb_build_object(
          'complete_message', v_failure_msg,
          'refunded_automatically', true,
          'refunded_at', now(),
          'bulk_provider_failure', jsonb_build_object(
            'observed_at', now(),
            'provider_id', left(coalesce(p_details->>'flutterwave_id', ''), 20),
            'message', v_failure_msg
          )
        );
      ELSE
        UPDATE public.transactions SET updated_at = now() WHERE id = v_transfer.id;
        RETURN jsonb_build_object('found', true, 'status', v_transfer.status);
      END IF;
    ELSIF v_batch.dispatch_started_at IS NULL OR NOT (v_transfer.metadata ? 'dispatched_at') THEN
      RETURN jsonb_build_object('found', true, 'status', v_transfer.status);
    END IF;

    IF p_status = 'pending' THEN
      v_details := v_details - 'flutterwave_id';
    ELSIF p_status = 'completed' AND (p_details->>'flutterwave_id' IS NULL OR p_details->>'flutterwave_id' !~ '^[1-9][0-9]{0,19}$') THEN
      RETURN jsonb_build_object('found', true, 'status', v_transfer.status);
    END IF;
  ELSE
    IF p_status = 'failed' THEN
      v_is_never_dispatched := (
        v_transfer.metadata->>'dispatch_guard' IS NOT DISTINCT FROM 'true'
        AND NOT (v_transfer.metadata ? 'dispatched_at')
        AND v_transfer.created_at IS NOT NULL
        AND v_transfer.created_at < now() - interval '2 minutes'
        AND p_details->>'reason' IS NOT DISTINCT FROM 'never_dispatched'
      );

      IF v_is_never_dispatched THEN
        v_details := jsonb_build_object(
          'reason', 'never_dispatched',
          'complete_message', 'The payout was never sent. The full debit was returned.',
          'refunded_automatically', true,
          'refunded_at', now()
        );
      ELSIF v_is_provider_failed OR v_is_provider_rejected THEN
        v_failure_msg := coalesce(
          nullif(btrim(left(p_details->>'complete_message', 240)), ''),
          'Bank transfer failed at payout provider. Full debit refunded automatically.'
        );
        v_details := v_details || jsonb_build_object(
          'complete_message', v_failure_msg,
          'refunded_automatically', true,
          'refunded_at', now(),
          'transfer_provider_failure', jsonb_build_object(
            'observed_at', now(),
            'provider_id', left(coalesce(p_details->>'flutterwave_id', ''), 20),
            'message', v_failure_msg
          )
        );
      ELSE
        UPDATE public.transactions SET updated_at = now() WHERE id = v_transfer.id;
        RETURN jsonb_build_object('found', true, 'status', v_transfer.status);
      END IF;
    ELSIF v_transfer.metadata->>'dispatch_guard' = 'true' AND NOT (v_transfer.metadata ? 'dispatched_at') THEN
      RETURN jsonb_build_object('found', true, 'status', v_transfer.status);
    ELSIF p_status = 'pending' THEN
      v_details := v_details - 'flutterwave_id';
    ELSIF p_details->>'flutterwave_id' IS NULL OR p_details->>'flutterwave_id' !~ '^[1-9][0-9]{0,19}$' THEN
      RETURN jsonb_build_object('found', true, 'status', v_transfer.status);
    END IF;
  END IF;

  v_fee := coalesce((v_transfer.metadata->>'fee')::numeric, 0);
  v_vat := coalesce((v_transfer.metadata->>'vat')::numeric, 0);
  IF p_status = 'failed' THEN
    v_refund := coalesce((v_transfer.metadata->>'total_debited')::numeric, v_transfer.amount + v_fee + v_vat);
    UPDATE public.profiles
    SET wallet_balance = coalesce(wallet_balance, 0) + v_refund,
        updated_at = now()
    WHERE id = v_owner;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Transfer refund account not found';
    END IF;

    INSERT INTO public.notifications (user_id, type, title, message, is_read)
    VALUES (
      v_owner,
      'transfer_failed',
      'Transfer failed and refunded',
      format(
        '%s%s was returned to your wallet.',
        chr(8358),
        CASE
          WHEN v_refund = trunc(v_refund) THEN to_char(v_refund, 'FM999,999,999,990')
          ELSE to_char(v_refund, 'FM999,999,999,990.00')
        END
      ),
      false
    );
  ELSIF p_status = 'completed' AND v_fee > 0 AND v_transfer.metadata ? 'pricing_reserved' THEN
    INSERT INTO public.platform_fee_ledger (transaction_id, source, amount)
    VALUES (v_transfer.id, 'bank_transfer', v_fee)
    ON CONFLICT DO NOTHING;
  END IF;

  UPDATE public.transactions
  SET status = p_status,
      metadata = coalesce(metadata, '{}'::jsonb) || v_details,
      updated_at = now()
  WHERE id = v_transfer.id;

  RETURN jsonb_build_object('found', true, 'status', p_status);
END;
$$;

-- Also flag a critical AML/ops alert if Flutterwave ever reports SUCCESSFUL after an automatic refund
CREATE OR REPLACE FUNCTION public.service_flag_payout_recovery_conflict(p_reference text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.aml_alerts(alert_key, user_id, transaction_id, alert_type, severity, status, risk_score, amount, title, description)
  SELECT
    'payout_recovery_conflict:' || t.id,
    t.user_id,
    t.id,
    'external_payment_risk',
    'critical',
    'open',
    99,
    t.amount,
    'Provider status changed after payout refund',
    'Flutterwave reported success for a payout that was already refunded to the user wallet.'
  FROM public.transactions t
  WHERE t.reference_id = p_reference
    AND t.type = 'transfer'
    AND t.status = 'failed'
    AND (
      coalesce(t.metadata->>'refunded_automatically', 'false') = 'true'
      OR EXISTS (
        SELECT 1 FROM public.payout_recovery_reviews r
        WHERE r.transaction_id = t.id AND r.status = 'approved'
      )
    )
  ON CONFLICT (alert_key) DO NOTHING;
$$;

REVOKE ALL ON FUNCTION public.service_settle_priced_transfer(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_settle_priced_transfer(text, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.service_flag_payout_recovery_conflict(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_flag_payout_recovery_conflict(text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
