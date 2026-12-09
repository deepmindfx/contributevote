-- Migration: 20261209091500_harden_transfer_auto_refund.sql
-- Purpose: Defense-in-depth hardening for automatic bank transfer refunds:
--   1. Remove absence-based (`provider_absent`) automatic refunds completely: a dispatched
--      transfer can ONLY auto-refund on positive `GET /transfers/:id` verification with a
--      valid numeric `flutterwave_id` AND explicit terminal `provider_status` in
--      ('FAILED', 'CANCELLED', 'CANCELED', 'REVERSED').
--   2. Cap every automatic refund strictly to the original verified debit (`balance_before - balance_after`
--      and `amount + fee + vat`) and block if an approved `payout_recovery_reviews` row exists.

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
    'refunded_automatically', 'refunded_at', 'provider_rejected', 'provider_absent'
  ];
  v_fee numeric;
  v_vat numeric;
  v_refund numeric;
  v_provider_status text;
  v_is_never_dispatched boolean := false;
  v_is_provider_failed boolean := false;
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

  -- Always acquire wallet lock first, then transaction row lock (consistent lock order, zero deadlocks/double-refunds)
  PERFORM 1 FROM public.profiles WHERE id = v_owner FOR UPDATE;

  SELECT * INTO v_transfer
  FROM public.transactions
  WHERE type = 'transfer' AND user_id = v_owner AND reference_id = p_reference
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  -- Terminal states are permanently immutable: a completed transfer can NEVER be refunded, and a failed transfer can NEVER refund twice.
  IF v_transfer.status IN ('completed', 'failed') THEN
    RETURN jsonb_build_object('found', true, 'status', v_transfer.status);
  END IF;

  -- Require POSITIVE provider confirmation from GET /v3/transfers/:id (exact 5-field match + terminal provider status).
  -- Never auto-refund on missing/absent listing results or ambiguous HTTP errors.
  v_provider_status := upper(coalesce(p_details->>'provider_status', ''));
  v_is_provider_failed := (
    p_details->>'provider_checked' = 'true'
    AND p_details->>'flutterwave_id' IS NOT NULL
    AND p_details->>'flutterwave_id' ~ '^[1-9][0-9]{0,19}$'
    AND v_provider_status IN ('FAILED', 'CANCELLED', 'CANCELED', 'REVERSED')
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
      ELSIF v_is_provider_failed THEN
        v_failure_msg := coalesce(
          nullif(btrim(left(p_details->>'complete_message', 240)), ''),
          'Bank transfer failed at payout provider. Full debit refunded automatically.'
        );
        v_details := v_details || jsonb_build_object(
          'provider_status', v_provider_status,
          'complete_message', v_failure_msg,
          'refunded_automatically', true,
          'refunded_at', now(),
          'bulk_provider_failure', jsonb_build_object(
            'observed_at', now(),
            'provider_id', left(p_details->>'flutterwave_id', 20),
            'provider_status', v_provider_status,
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
      ELSIF v_is_provider_failed THEN
        v_failure_msg := coalesce(
          nullif(btrim(left(p_details->>'complete_message', 240)), ''),
          'Bank transfer failed at payout provider. Full debit refunded automatically.'
        );
        v_details := v_details || jsonb_build_object(
          'provider_status', v_provider_status,
          'complete_message', v_failure_msg,
          'refunded_automatically', true,
          'refunded_at', now(),
          'transfer_provider_failure', jsonb_build_object(
            'observed_at', now(),
            'provider_id', left(p_details->>'flutterwave_id', 20),
            'provider_status', v_provider_status,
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
    -- Defense in depth: never auto-refund if an approved manual recovery already credited this transfer
    IF EXISTS (
      SELECT 1 FROM public.payout_recovery_reviews r
      WHERE r.transaction_id = v_transfer.id AND r.status = 'approved'
    ) THEN
      RETURN jsonb_build_object('found', true, 'status', v_transfer.status);
    END IF;

    v_refund := coalesce((v_transfer.metadata->>'total_debited')::numeric, v_transfer.amount + v_fee + v_vat);
    -- Hard cap: refund can never exceed principal + fee + VAT or the exact original wallet debit
    IF v_refund IS NULL OR v_refund <= 0 OR v_refund > v_transfer.amount + v_fee + v_vat THEN
      RAISE EXCEPTION 'Invalid refund amount for transfer %', p_reference;
    END IF;
    IF v_transfer.balance_before IS NOT NULL AND v_transfer.balance_after IS NOT NULL
       AND (v_transfer.balance_before - v_transfer.balance_after) < v_refund THEN
      RAISE EXCEPTION 'Refund exceeds original wallet debit for transfer %', p_reference;
    END IF;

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

REVOKE ALL ON FUNCTION public.service_settle_priced_transfer(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_settle_priced_transfer(text, text, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
