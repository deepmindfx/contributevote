-- Migration: 20261209100000_failed_transfer_admin_reviews.sql
-- Purpose:
--   1. Create strictly admin-only table `public.failed_transfer_reviews` so EVERY failed
--      or pre-debit blocked bank transfer (single or bulk) is automatically flagged for
--      admin review with the exact raw Flutterwave/provider reason, balance snapshot,
--      and wallet outcome — never exposed to end users.
--   2. Sanitize user-facing `transactions.metadata->>'complete_message'` and failure
--      notifications so users only see calm, professional, reassuring messaging.
--   3. Expose failed transfer review queues in `admin_operations_overview`,
--      `admin_page_records` (`failed_transfers`, plus admin-only diagnostics on `ledger`),
--      `get_bulk_transfer_batch` (admin mode), and `admin_review_failed_transfer`.
--   4. Backfill existing failed transfers into `failed_transfer_reviews` and sanitize
--      internal provider wording on historical user-visible transaction rows.

BEGIN;

CREATE TABLE IF NOT EXISTS public.failed_transfer_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  reference_id text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  bulk_batch_id uuid REFERENCES public.bulk_transfer_batches(id) ON DELETE SET NULL,
  amount numeric NOT NULL DEFAULT 0 CHECK (amount >= 0),
  fee numeric NOT NULL DEFAULT 0 CHECK (fee >= 0),
  refunded_amount numeric NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0),
  failure_stage text NOT NULL CHECK (
    failure_stage IN ('pre_debit_blocked', 'provider_failed', 'never_dispatched', 'provider_rejected')
  ),
  failure_category text NOT NULL CHECK (
    failure_category IN (
      'provider_insufficient_funds',
      'recipient_account_issue',
      'bank_network_error',
      'provider_rejected',
      'never_dispatched',
      'other'
    )
  ),
  provider_status text,
  provider_transfer_id text,
  provider_reason text NOT NULL,
  user_message text,
  wallet_action text NOT NULL CHECK (
    wallet_action IN ('not_debited', 'auto_refunded', 'manual_recovery_needed', 'manual_recovered')
  ),
  recipient_name text,
  recipient_account text,
  recipient_bank text,
  provider_balance_snapshot numeric,
  review_status text NOT NULL DEFAULT 'open' CHECK (
    review_status IN ('open', 'acknowledged', 'resolved')
  ),
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  admin_note text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS failed_transfer_reviews_page_idx
  ON public.failed_transfer_reviews ((coalesce(created_at, '-infinity'::timestamptz)), id);
CREATE INDEX IF NOT EXISTS failed_transfer_reviews_status_idx
  ON public.failed_transfer_reviews (review_status, created_at DESC);
CREATE INDEX IF NOT EXISTS failed_transfer_reviews_category_idx
  ON public.failed_transfer_reviews (failure_category, created_at DESC);
CREATE INDEX IF NOT EXISTS failed_transfer_reviews_user_idx
  ON public.failed_transfer_reviews (user_id, created_at DESC);

-- Strictly admin/service-only table: zero direct access for anon or authenticated clients.
ALTER TABLE public.failed_transfer_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.failed_transfer_reviews FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.failed_transfer_reviews TO service_role;

CREATE OR REPLACE FUNCTION public.classify_transfer_failure_category(
  p_stage text,
  p_raw_reason text
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_low text := lower(coalesce(p_raw_reason, ''));
BEGIN
  IF p_stage = 'never_dispatched' THEN
    RETURN 'never_dispatched';
  END IF;
  IF p_stage = 'pre_debit_blocked' THEN
    RETURN 'provider_insufficient_funds';
  END IF;
  IF v_low ~ '(insufficient\s+funds|insufficient\s+balance|customer\s+wallet|low\s+balance|settlement\s+liquidity|not\s+enough\s+funds)' THEN
    RETURN 'provider_insufficient_funds';
  END IF;
  IF p_stage = 'provider_rejected' THEN
    RETURN 'provider_rejected';
  END IF;
  IF v_low ~ '(invalid\s+account|account\s+not\s+found|no\s+account|account\s+closed|closed\s+account|dormant|frozen|restricted|beneficiary|name\s+mismatch|invalid\s+bank|unknown\s+account)' THEN
    RETURN 'recipient_account_issue';
  END IF;
  IF v_low ~ '(timeout|timed\s+out|network|switch|nip|temporarily|unavailable|bank\s+down|connection|service\s+error)' THEN
    RETURN 'bank_network_error';
  END IF;
  RETURN 'other';
END;
$$;

CREATE OR REPLACE FUNCTION public.user_safe_transfer_failure_message(
  p_category text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_category
    WHEN 'recipient_account_issue' THEN
      'The receiving bank could not accept this transfer for the provided account details. Your full amount has been safely returned to your CollectiPay wallet.'
    WHEN 'bank_network_error' THEN
      'The receiving bank network could not complete this transfer at the moment. Your full amount has been safely returned to your CollectiPay wallet.'
    WHEN 'never_dispatched' THEN
      'This transfer could not be submitted to the bank network. Your full amount has been safely returned to your CollectiPay wallet.'
    ELSE
      'This transfer could not be completed by the bank network right now. Your full amount has been safely returned to your CollectiPay wallet.'
  END;
$$;

REVOKE ALL ON FUNCTION public.classify_transfer_failure_category(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.user_safe_transfer_failure_message(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.classify_transfer_failure_category(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.user_safe_transfer_failure_message(text) TO service_role;

CREATE OR REPLACE FUNCTION public.service_flag_failed_transfer(
  p_reference text,
  p_user_id uuid,
  p_amount numeric,
  p_fee numeric DEFAULT 0,
  p_failure_stage text DEFAULT 'pre_debit_blocked',
  p_provider_status text DEFAULT NULL,
  p_provider_reason text DEFAULT '',
  p_user_message text DEFAULT NULL,
  p_wallet_action text DEFAULT 'not_debited',
  p_recipient_name text DEFAULT NULL,
  p_recipient_account text DEFAULT NULL,
  p_recipient_bank text DEFAULT NULL,
  p_provider_balance_snapshot numeric DEFAULT NULL,
  p_transaction_id uuid DEFAULT NULL,
  p_bulk_batch_id uuid DEFAULT NULL,
  p_provider_transfer_id text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_category text;
  v_reason text;
  v_id uuid;
BEGIN
  IF p_reference IS NULL OR btrim(p_reference) = '' OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'Reference and user_id are required to flag a failed transfer';
  END IF;

  v_reason := coalesce(nullif(btrim(left(p_provider_reason, 1000)), ''), 'Unspecified provider failure');
  v_category := public.classify_transfer_failure_category(p_failure_stage, v_reason);

  INSERT INTO public.failed_transfer_reviews (
    transaction_id,
    reference_id,
    user_id,
    bulk_batch_id,
    amount,
    fee,
    refunded_amount,
    failure_stage,
    failure_category,
    provider_status,
    provider_transfer_id,
    provider_reason,
    user_message,
    wallet_action,
    recipient_name,
    recipient_account,
    recipient_bank,
    provider_balance_snapshot,
    review_status,
    metadata
  )
  VALUES (
    p_transaction_id,
    left(btrim(p_reference), 120),
    p_user_id,
    p_bulk_batch_id,
    greatest(0, coalesce(p_amount, 0)),
    greatest(0, coalesce(p_fee, 0)),
    0,
    p_failure_stage,
    v_category,
    nullif(left(btrim(coalesce(p_provider_status, '')), 60), ''),
    nullif(left(btrim(coalesce(p_provider_transfer_id, '')), 40), ''),
    v_reason,
    nullif(left(btrim(coalesce(p_user_message, '')), 400), ''),
    p_wallet_action,
    nullif(left(btrim(coalesce(p_recipient_name, '')), 120), ''),
    nullif(left(btrim(coalesce(p_recipient_account, '')), 32), ''),
    nullif(left(btrim(coalesce(p_recipient_bank, '')), 120), ''),
    p_provider_balance_snapshot,
    'open',
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('attempt_count', 1, 'last_flagged_at', now())
  )
  ON CONFLICT (reference_id) DO UPDATE SET
    transaction_id = coalesce(public.failed_transfer_reviews.transaction_id, EXCLUDED.transaction_id),
    bulk_batch_id = coalesce(public.failed_transfer_reviews.bulk_batch_id, EXCLUDED.bulk_batch_id),
    provider_status = CASE
      WHEN public.failed_transfer_reviews.wallet_action IN ('auto_refunded', 'manual_recovered')
        THEN public.failed_transfer_reviews.provider_status
      ELSE coalesce(EXCLUDED.provider_status, public.failed_transfer_reviews.provider_status)
    END,
    provider_reason = CASE
      WHEN public.failed_transfer_reviews.wallet_action IN ('auto_refunded', 'manual_recovered')
        THEN public.failed_transfer_reviews.provider_reason
      ELSE EXCLUDED.provider_reason
    END,
    failure_stage = CASE
      WHEN public.failed_transfer_reviews.wallet_action IN ('auto_refunded', 'manual_recovered')
        THEN public.failed_transfer_reviews.failure_stage
      ELSE EXCLUDED.failure_stage
    END,
    failure_category = CASE
      WHEN public.failed_transfer_reviews.wallet_action IN ('auto_refunded', 'manual_recovered')
        THEN public.failed_transfer_reviews.failure_category
      ELSE EXCLUDED.failure_category
    END,
    wallet_action = CASE
      WHEN public.failed_transfer_reviews.wallet_action IN ('auto_refunded', 'manual_recovered')
        THEN public.failed_transfer_reviews.wallet_action
      ELSE EXCLUDED.wallet_action
    END,
    provider_balance_snapshot = coalesce(EXCLUDED.provider_balance_snapshot, public.failed_transfer_reviews.provider_balance_snapshot),
    review_status = CASE
      WHEN public.failed_transfer_reviews.wallet_action IN ('auto_refunded', 'manual_recovered')
        THEN public.failed_transfer_reviews.review_status
      ELSE 'open'
    END,
    metadata = coalesce(public.failed_transfer_reviews.metadata, '{}'::jsonb)
      || coalesce(p_metadata, '{}'::jsonb)
      || jsonb_build_object(
        'attempt_count', coalesce((public.failed_transfer_reviews.metadata->>'attempt_count')::integer, 1) + 1,
        'last_flagged_at', now()
      ),
    updated_at = now()
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.service_flag_failed_transfer(
  text, uuid, numeric, numeric, text, text, text, text, text, text, text, text, numeric, uuid, uuid, text, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_flag_failed_transfer(
  text, uuid, numeric, numeric, text, text, text, text, text, text, text, text, numeric, uuid, uuid, text, jsonb
) TO service_role;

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
  v_raw_failure_msg text;
  v_failure_category text;
  v_user_safe_msg text;
  v_failure_stage text;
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
        v_failure_stage := 'never_dispatched';
        v_raw_failure_msg := 'Bulk transfer batch was never dispatched to Flutterwave before the 2-minute guard expired.';
        v_failure_category := 'never_dispatched';
        v_user_safe_msg := public.user_safe_transfer_failure_message(v_failure_category);
        v_details := jsonb_build_object(
          'reason', 'never_dispatched',
          'complete_message', v_user_safe_msg,
          'refunded_automatically', true,
          'refunded_at', now()
        );
      ELSIF v_is_provider_failed THEN
        v_failure_stage := 'provider_failed';
        v_raw_failure_msg := coalesce(
          nullif(btrim(left(p_details->>'complete_message', 500)), ''),
          format('Flutterwave reported %s for bulk payout item.', v_provider_status)
        );
        v_failure_category := public.classify_transfer_failure_category(v_failure_stage, v_raw_failure_msg);
        v_user_safe_msg := public.user_safe_transfer_failure_message(v_failure_category);
        -- Never expose raw internal Flutterwave errors in user-readable transactions.metadata
        v_details := (v_details - 'complete_message') || jsonb_build_object(
          'provider_status', v_provider_status,
          'complete_message', v_user_safe_msg,
          'refunded_automatically', true,
          'refunded_at', now(),
          'bulk_provider_failure', jsonb_build_object(
            'observed_at', now(),
            'provider_id', left(p_details->>'flutterwave_id', 20),
            'provider_status', v_provider_status,
            'message', v_user_safe_msg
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
        v_failure_stage := 'never_dispatched';
        v_raw_failure_msg := 'Single bank transfer was never dispatched to Flutterwave before the 2-minute guard expired.';
        v_failure_category := 'never_dispatched';
        v_user_safe_msg := public.user_safe_transfer_failure_message(v_failure_category);
        v_details := jsonb_build_object(
          'reason', 'never_dispatched',
          'complete_message', v_user_safe_msg,
          'refunded_automatically', true,
          'refunded_at', now()
        );
      ELSIF v_is_provider_failed THEN
        v_failure_stage := 'provider_failed';
        v_raw_failure_msg := coalesce(
          nullif(btrim(left(p_details->>'complete_message', 500)), ''),
          format('Flutterwave reported %s for bank transfer.', v_provider_status)
        );
        v_failure_category := public.classify_transfer_failure_category(v_failure_stage, v_raw_failure_msg);
        v_user_safe_msg := public.user_safe_transfer_failure_message(v_failure_category);
        -- Never expose raw internal Flutterwave errors in user-readable transactions.metadata
        v_details := (v_details - 'complete_message') || jsonb_build_object(
          'provider_status', v_provider_status,
          'complete_message', v_user_safe_msg,
          'refunded_automatically', true,
          'refunded_at', now(),
          'transfer_provider_failure', jsonb_build_object(
            'observed_at', now(),
            'provider_id', left(p_details->>'flutterwave_id', 20),
            'provider_status', v_provider_status,
            'message', v_user_safe_msg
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
      'Transfer could not be completed',
      format(
        'Your bank transfer could not be completed by the bank network. %s%s has been safely returned to your CollectiPay wallet.',
        chr(8358),
        CASE
          WHEN v_refund = trunc(v_refund) THEN to_char(v_refund, 'FM999,999,999,990')
          ELSE to_char(v_refund, 'FM999,999,999,990.00')
        END
      ),
      false
    );

    -- Flag EVERY failed transfer in admin-only failed_transfer_reviews with the exact raw provider reason
    INSERT INTO public.failed_transfer_reviews (
      transaction_id,
      reference_id,
      user_id,
      bulk_batch_id,
      amount,
      fee,
      refunded_amount,
      failure_stage,
      failure_category,
      provider_status,
      provider_transfer_id,
      provider_reason,
      user_message,
      wallet_action,
      recipient_name,
      recipient_account,
      recipient_bank,
      review_status,
      metadata
    )
    VALUES (
      v_transfer.id,
      v_transfer.reference_id,
      v_owner,
      v_transfer.bulk_batch_id,
      greatest(0, coalesce(v_transfer.amount, 0)),
      greatest(0, coalesce(v_fee + v_vat, 0)),
      v_refund,
      coalesce(v_failure_stage, 'provider_failed'),
      coalesce(v_failure_category, 'other'),
      CASE WHEN v_is_never_dispatched THEN 'NEVER_DISPATCHED' ELSE nullif(v_provider_status, '') END,
      CASE WHEN v_is_provider_failed THEN left(p_details->>'flutterwave_id', 20) ELSE NULL END,
      coalesce(v_raw_failure_msg, 'Bank transfer failed at payout provider.'),
      v_user_safe_msg,
      'auto_refunded',
      nullif(left(btrim(coalesce(v_transfer.metadata->>'beneficiary_name', '')), 120), ''),
      nullif(left(btrim(coalesce(v_transfer.metadata->>'account_number', '')), 32), ''),
      nullif(left(btrim(coalesce(v_transfer.metadata->>'bank_name', v_transfer.metadata->>'account_bank', '')), 120), ''),
      'open',
      jsonb_build_object(
        'transfer_created_at', v_transfer.created_at,
        'bulk', v_transfer.bulk_batch_id IS NOT NULL,
        'auto_refunded_at', now()
      )
    )
    ON CONFLICT (reference_id) DO UPDATE SET
      transaction_id = EXCLUDED.transaction_id,
      bulk_batch_id = coalesce(EXCLUDED.bulk_batch_id, public.failed_transfer_reviews.bulk_batch_id),
      amount = EXCLUDED.amount,
      fee = EXCLUDED.fee,
      refunded_amount = EXCLUDED.refunded_amount,
      failure_stage = EXCLUDED.failure_stage,
      failure_category = EXCLUDED.failure_category,
      provider_status = EXCLUDED.provider_status,
      provider_transfer_id = coalesce(EXCLUDED.provider_transfer_id, public.failed_transfer_reviews.provider_transfer_id),
      provider_reason = EXCLUDED.provider_reason,
      user_message = EXCLUDED.user_message,
      wallet_action = 'auto_refunded',
      recipient_name = coalesce(EXCLUDED.recipient_name, public.failed_transfer_reviews.recipient_name),
      recipient_account = coalesce(EXCLUDED.recipient_account, public.failed_transfer_reviews.recipient_account),
      recipient_bank = coalesce(EXCLUDED.recipient_bank, public.failed_transfer_reviews.recipient_bank),
      review_status = 'open',
      updated_at = now();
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

CREATE OR REPLACE FUNCTION public.get_bulk_transfer_batch(p_batch_id uuid, p_admin boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_batch public.bulk_transfer_batches%ROWTYPE;
  v_recipients jsonb;
BEGIN
  IF v_uid IS NULL OR (p_admin IS TRUE AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND role = 'admin' AND coalesce(status, 'active') = 'active')) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_batch FROM public.bulk_transfer_batches WHERE id = p_batch_id
    AND (user_id = v_uid OR (p_admin IS TRUE AND authorized_at IS NOT NULL));
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT coalesce(jsonb_agg((r.item - 'account_number') || jsonb_build_object(
    'account_number', CASE WHEN p_admin IS NOT TRUE AND v_batch.user_id = v_uid THEN r.item->>'account_number' ELSE '••••••' || right(r.item->>'account_number', 4) END,
    'status', coalesce(t.status, 'quoted'),
    'message', CASE
      WHEN p_admin IS TRUE AND t.status = 'failed' AND f.provider_reason IS NOT NULL THEN f.provider_reason
      WHEN t.status = 'pending' AND t.metadata ? 'bulk_provider_failure' THEN 'This transfer is still being verified with the bank network. Your funds remain protected.'
      ELSE coalesce(t.metadata->>'complete_message', CASE WHEN t.status = 'pending' THEN t.metadata->>'provider_batch_issue' END)
    END
  ) ORDER BY r.ordinality), '[]') INTO v_recipients
  FROM jsonb_array_elements(v_batch.recipients) WITH ORDINALITY AS r(item, ordinality)
  LEFT JOIN public.transactions t ON t.bulk_batch_id = v_batch.id AND t.reference_id = r.item->>'reference'
  LEFT JOIN public.failed_transfer_reviews f ON p_admin IS TRUE AND f.reference_id = t.reference_id;

  RETURN public.bulk_transfer_batch_summary(v_batch.id) || jsonb_build_object('recipients', v_recipients);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_operations_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Active admin access required' USING ERRCODE = '42501'; END IF;

  RETURN jsonb_build_object(
    'payout_health', public.admin_get_payout_reconciliation_health(),
    'wallet_approvals', (SELECT count(*) FROM public.wallet_adjustment_requests WHERE status = 'pending' AND direction = 'debit'),
    'payout_approvals', (SELECT count(*) FROM public.payout_recovery_reviews WHERE status = 'pending'),
    'failed_transfers_open', (SELECT count(*) FROM public.failed_transfer_reviews WHERE review_status = 'open'),
    'failed_transfers_low_balance', (SELECT count(*) FROM public.failed_transfer_reviews WHERE review_status = 'open' AND failure_category = 'provider_insufficient_funds'),
    'incoming_review', (SELECT count(*) FROM public.inbound_payment_review WHERE resolved_at IS NULL),
    'legacy_card_review', (SELECT count(*) FROM public.inbound_payment_review
      WHERE resolved_at IS NULL AND reason = 'missing_checkout_intent'),
    'support_work', (SELECT count(*) FROM public.support_tickets WHERE status IN ('open', 'in_review')),
    'platform', (SELECT jsonb_build_object(
      'users', p.total, 'verified_bvn', p.verified_bvn, 'restricted_users', p.restricted, 'wallet_float', p.wallet_float,
      'groups', g.total, 'group_liquidity', g.liquidity, 'aml_alerts', a.total, 'high_aml_alerts', a.high,
      'outside_payments', (SELECT count(*) FROM public.external_payment_tracks
        WHERE source_channel IN ('group_bank_transfer', 'wallet_bank_transfer')))
      FROM (
        SELECT count(*) AS total, count(*) FILTER (WHERE bvn ~ '^[0-9]{11}$') AS verified_bvn,
          count(*) FILTER (WHERE coalesce(status, 'active') <> 'active') AS restricted,
          coalesce(sum(wallet_balance), 0) AS wallet_float
        FROM public.profiles
      ) p
      CROSS JOIN (SELECT count(*) AS total, coalesce(sum(current_amount), 0) AS liquidity FROM public.contribution_groups) g
      CROSS JOIN (SELECT count(*) AS total, count(*) FILTER (WHERE severity IN ('high', 'critical')) AS high
        FROM public.aml_alerts WHERE status IN ('open', 'investigating', 'escalated')) a
    ),
    'governance', (
      SELECT jsonb_build_object(
        'open_votes', count(*) FILTER (WHERE p.status = 'pending' AND p.deadline > now()),
        'overdue_votes', count(*) FILTER (WHERE p.status = 'pending' AND p.deadline <= now()),
        'approved_unsettled', count(*) FILTER (WHERE p.status = 'approved')
      )
      FROM (
        SELECT status, deadline FROM public.withdrawal_requests WHERE status IN ('pending', 'approved')
        UNION ALL
        SELECT status, voting_deadline FROM public.group_refund_requests WHERE status IN ('pending', 'approved')
      ) p
    ),
    'admins', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
        'status', coalesce(p.status, 'active'), 'pin_ready', c.user_id IS NOT NULL)
        ORDER BY coalesce(p.status, 'active') = 'active' DESC, p.name, p.id), '[]')
      FROM public.profiles p LEFT JOIN public.wallet_pin_credentials c ON c.user_id = p.id
      WHERE p.role = 'admin'
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_page_records(
  p_view text,
  p_status text DEFAULT 'all',
  p_filter text DEFAULT 'all',
  p_search text DEFAULT '',
  p_before_at timestamptz DEFAULT NULL,
  p_before_id text DEFAULT NULL,
  p_limit integer DEFAULT 26,
  p_user_id uuid DEFAULT NULL
)
RETURNS TABLE(id text, cursor_at timestamptz, record jsonb)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_search text := btrim(coalesce(p_search, ''));
  v_pattern text;
  v_cursor uuid;
  v_id uuid;
  v_limit integer := least(51, greatest(1, coalesce(p_limit, 26)));
  v_uuid_pattern constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
BEGIN
  IF NOT coalesce(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Active administrator access required' USING ERRCODE = '42501';
  END IF;
  IF length(v_search) > (CASE WHEN p_view IN ('ledger', 'user_ledger', 'failed_transfers') THEN 180 ELSE 120 END)
    OR (p_before_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION 'Invalid record search or page cursor' USING ERRCODE = '22023';
  END IF;
  IF (p_view = 'user_ledger') IS DISTINCT FROM (p_user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Account history requires exactly one account' USING ERRCODE = '22023';
  END IF;
  IF p_before_id IS NOT NULL AND p_view <> 'inbound' THEN v_cursor := p_before_id::uuid; END IF;
  IF v_search ~* v_uuid_pattern THEN v_id := v_search::uuid; END IF;
  v_pattern := '%' || replace(replace(replace(v_search, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%';

  IF p_view = 'users' THEN
    RETURN QUERY
    SELECT p.id::text, coalesce(p.created_at, '-infinity'::timestamptz), jsonb_build_object(
      'id', p.id, 'name', p.name, 'email', p.email, 'phone', p.phone, 'status', p.status, 'role', p.role,
      'wallet_balance', p.wallet_balance, 'has_bvn', coalesce(p.bvn ~ '^[0-9]{11}$', false),
      'has_pin', EXISTS(SELECT 1 FROM public.wallet_pin_credentials c WHERE c.user_id = p.id),
      'profile_image', p.preferences->>'profileImage', 'is_verified_organizer', p.is_verified_organizer,
      'organizer_badge_label', p.organizer_badge_label)
    FROM public.profiles p
    WHERE (p_before_at IS NULL OR (coalesce(p.created_at, '-infinity'::timestamptz), p.id) < (p_before_at, v_cursor))
      AND (v_search = '' OR (coalesce(p.name, '') || ' ' || coalesce(p.email, '') || ' ' || coalesce(p.phone, '')) ILIKE v_pattern OR p.id = v_id)
      AND (p_status = 'all' OR (p_status = 'active' AND coalesce(p.status, 'active') = 'active')
        OR (p_status = 'paused' AND p.status = 'paused') OR (p_status = 'frozen' AND p.status IN ('frozen', 'suspended'))
        OR (p_status = 'no_bvn' AND NOT coalesce(p.bvn ~ '^[0-9]{11}$', false)))
    ORDER BY coalesce(p.created_at, '-infinity'::timestamptz) DESC, p.id DESC
    LIMIT v_limit;
  ELSIF p_view = 'groups' THEN
    RETURN QUERY
    SELECT g.id::text, coalesce(g.created_at, '-infinity'::timestamptz), jsonb_build_object(
      'id', g.id, 'name', g.name, 'category', g.category, 'frequency', g.frequency, 'status', g.status,
      'archived', g.archived, 'is_verified', g.is_verified, 'is_pinned', g.is_pinned, 'spotlight_label', g.spotlight_label,
      'featured_priority', g.featured_priority, 'verification_note', g.verification_note, 'current_amount', g.current_amount,
      'target_amount', g.target_amount, 'voting_threshold', g.voting_threshold, 'enable_voting_rights', g.enable_voting_rights,
      'privacy', g.privacy, 'profiles', jsonb_build_object('name', p.name, 'email', p.email),
      'member_count', (SELECT count(*) FROM public.contributors c WHERE c.group_id = g.id))
    FROM public.contribution_groups g
    LEFT JOIN public.profiles p ON p.id = g.creator_id
    WHERE (p_before_at IS NULL OR (coalesce(g.created_at, '-infinity'::timestamptz), g.id) < (p_before_at, v_cursor))
      AND (v_search = '' OR (g.name || ' ' || g.category) ILIKE v_pattern OR p.name ILIKE v_pattern OR g.id = v_id)
      AND (p_status = 'all' OR (p_status = 'active' AND NOT coalesce(g.archived, false) AND coalesce(g.status, 'active') = 'active')
        OR (p_status = 'verified' AND g.is_verified) OR (p_status = 'pinned' AND (g.is_pinned OR nullif(g.spotlight_label, '') IS NOT NULL))
        OR (p_status = 'restricted' AND g.status IN ('paused', 'frozen')) OR (p_status = 'archived' AND g.archived))
    ORDER BY coalesce(g.created_at, '-infinity'::timestamptz) DESC, g.id DESC
    LIMIT v_limit;
  ELSIF p_view IN ('ledger', 'user_ledger') THEN
    RETURN QUERY
    SELECT t.id::text, coalesce(t.created_at, '-infinity'::timestamptz), to_jsonb(t) || jsonb_build_object(
      'profiles', jsonb_build_object('name', p.name, 'email', p.email),
      'contribution_groups', jsonb_build_object('name', g.name),
      'admin_failure_reason', f.provider_reason,
      'admin_failure_category', f.failure_category
    )
    FROM public.transactions t
    LEFT JOIN public.profiles p ON p.id = t.user_id
    LEFT JOIN public.contribution_groups g ON g.id = t.contribution_id
    LEFT JOIN public.failed_transfer_reviews f ON f.reference_id = t.reference_id
    WHERE (p_before_at IS NULL OR (coalesce(t.created_at, '-infinity'::timestamptz), t.id) < (p_before_at, v_cursor))
      AND (p_user_id IS NULL OR t.user_id = p_user_id)
      AND (p_status = 'all' OR t.type = p_status) AND (p_filter <> 'high' OR (t.type <> 'vote' AND t.amount >= 500000))
      AND (v_search = '' OR t.id = v_id OR t.reference_id ILIKE v_pattern OR t.description ILIKE v_pattern
        OR p.name ILIKE v_pattern OR p.email ILIKE v_pattern OR g.name ILIKE v_pattern)
    ORDER BY coalesce(t.created_at, '-infinity'::timestamptz) DESC, t.id DESC
    LIMIT v_limit;
  ELSIF p_view = 'aml' THEN
    RETURN QUERY
    SELECT a.id::text, coalesce(a.created_at, '-infinity'::timestamptz), to_jsonb(a) || jsonb_build_object(
      'user_profile', CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object(
        'name', p.name, 'email', p.email, 'status', p.status, 'has_bvn', coalesce(p.bvn ~ '^[0-9]{11}$', false)) END,
      'group', CASE WHEN g.id IS NULL THEN NULL ELSE jsonb_build_object('name', g.name, 'status', g.status) END)
    FROM public.aml_alerts a
    LEFT JOIN public.profiles p ON p.id = a.user_id
    LEFT JOIN public.contribution_groups g ON g.id = a.group_id
    WHERE (p_before_at IS NULL OR (coalesce(a.created_at, '-infinity'::timestamptz), a.id) < (p_before_at, v_cursor))
      AND (p_status = 'all' OR a.status = p_status OR (p_status = 'active' AND a.status IN ('open', 'investigating', 'escalated')))
      AND (p_filter = 'all' OR a.severity = p_filter)
    ORDER BY coalesce(a.created_at, '-infinity'::timestamptz) DESC, a.id DESC
    LIMIT v_limit;
  ELSIF p_view = 'penalties' THEN
    RETURN QUERY
    SELECT n.id::text, coalesce(n.created_at, '-infinity'::timestamptz), to_jsonb(n) || jsonb_build_object(
      'user_profile', jsonb_build_object('name', p.name, 'email', p.email), 'group', jsonb_build_object('name', g.name))
    FROM public.admin_penalties n
    JOIN public.profiles p ON p.id = n.user_id
    LEFT JOIN public.contribution_groups g ON g.id = n.group_id
    WHERE (p_before_at IS NULL OR (coalesce(n.created_at, '-infinity'::timestamptz), n.id) < (p_before_at, v_cursor))
      AND (p_status = 'all' OR n.status = p_status)
      AND (v_search = '' OR (coalesce(p.name, '') || ' ' || coalesce(p.email, '') || ' ' || coalesce(p.phone, '')) ILIKE v_pattern OR n.reason ILIKE v_pattern OR n.id = v_id)
    ORDER BY coalesce(n.created_at, '-infinity'::timestamptz) DESC, n.id DESC
    LIMIT v_limit;
  ELSIF p_view = 'external' THEN
    RETURN QUERY
    SELECT e.id::text, coalesce(e.created_at, '-infinity'::timestamptz), to_jsonb(e) || jsonb_build_object(
      'user_profile', jsonb_build_object('name', p.name, 'email', p.email), 'group', jsonb_build_object('name', g.name))
    FROM public.external_payment_tracks e
    LEFT JOIN public.profiles p ON p.id = e.user_id
    LEFT JOIN public.contribution_groups g ON g.id = e.group_id
    WHERE (p_before_at IS NULL OR (coalesce(e.created_at, '-infinity'::timestamptz), e.id) < (p_before_at, v_cursor))
      AND (p_status = 'all' OR e.verification_status = p_status)
      AND (v_search = '' OR e.sender_name ILIKE v_pattern OR e.sender_bank ILIKE v_pattern
        OR e.reference_id ILIKE v_pattern OR g.name ILIKE v_pattern OR e.narration ILIKE v_pattern)
    ORDER BY coalesce(e.created_at, '-infinity'::timestamptz) DESC, e.id DESC
    LIMIT v_limit;
  ELSIF p_view = 'audit' THEN
    RETURN QUERY
    SELECT a.id::text, coalesce(a.created_at, '-infinity'::timestamptz), (to_jsonb(a) - 'metadata') || jsonb_build_object('admin_profile', jsonb_build_object('name', p.name, 'email', p.email))
    FROM public.admin_audit_logs a
    LEFT JOIN public.profiles p ON p.id = a.admin_id
    WHERE (p_before_at IS NULL OR (coalesce(a.created_at, '-infinity'::timestamptz), a.id) < (p_before_at, v_cursor))
      AND (v_search = '' OR a.summary ILIKE v_pattern OR a.action ILIKE v_pattern OR a.target_type ILIKE v_pattern
        OR p.name ILIKE v_pattern OR a.target_id = v_search)
    ORDER BY coalesce(a.created_at, '-infinity'::timestamptz) DESC, a.id DESC
    LIMIT v_limit;
  ELSIF p_view = 'wallet_pending' THEN
    RETURN QUERY
    SELECT r.id::text, coalesce(r.created_at, '-infinity'::timestamptz), jsonb_build_object(
      'id', r.id, 'target_user_id', r.target_user_id, 'target_name', coalesce(nullif(p.name, ''), p.email, r.target_user_id::text),
      'submitted_by', r.submitted_by, 'case_reference', r.case_reference, 'direction', r.direction,
      'amount', r.amount, 'reason', r.reason, 'status', r.status)
    FROM public.wallet_adjustment_requests r
    JOIN public.profiles p ON p.id = r.target_user_id
    WHERE (p_before_at IS NULL OR (coalesce(r.created_at, '-infinity'::timestamptz), r.id) > (p_before_at, v_cursor))
      AND r.status = 'pending'
    ORDER BY coalesce(r.created_at, '-infinity'::timestamptz) ASC, r.id ASC
    LIMIT v_limit;
  ELSIF p_view = 'wallet_history' THEN
    RETURN QUERY
    SELECT r.id::text, coalesce(r.created_at, '-infinity'::timestamptz), jsonb_build_object(
      'id', r.id, 'target_user_id', r.target_user_id, 'target_name', coalesce(nullif(p.name, ''), p.email, r.target_user_id::text),
      'submitted_by', r.submitted_by, 'case_reference', r.case_reference, 'direction', r.direction,
      'amount', r.amount, 'reason', r.reason, 'status', r.status)
    FROM public.wallet_adjustment_requests r
    JOIN public.profiles p ON p.id = r.target_user_id
    WHERE (p_before_at IS NULL OR (coalesce(r.created_at, '-infinity'::timestamptz), r.id) < (p_before_at, v_cursor))
      AND r.status <> 'pending'
    ORDER BY coalesce(r.created_at, '-infinity'::timestamptz) DESC, r.id DESC
    LIMIT v_limit;
  ELSIF p_view = 'payouts' THEN
    RETURN QUERY
    SELECT r.id::text, coalesce(r.created_at, '-infinity'::timestamptz), jsonb_build_object(
      'id', r.id, 'reference_id', t.reference_id, 'amount', t.amount, 'transfer_status', t.status, 'bulk', t.bulk_batch_id IS NOT NULL,
      'basis', r.basis, 'evidence_reference', r.evidence_reference, 'evidence_note', r.evidence_note,
      'status', r.status, 'submitted_by', r.submitted_by)
    FROM public.payout_recovery_reviews r
    JOIN public.transactions t ON t.id = r.transaction_id
    WHERE (p_before_at IS NULL OR (coalesce(r.created_at, '-infinity'::timestamptz), r.id) < (p_before_at, v_cursor))
      AND (p_status = 'all' OR (p_status = 'pending' AND r.status = 'pending')
        OR (p_status = 'history' AND r.status <> 'pending'))
    ORDER BY coalesce(r.created_at, '-infinity'::timestamptz) DESC, r.id DESC
    LIMIT v_limit;
  ELSIF p_view = 'failed_transfers' THEN
    RETURN QUERY
    SELECT f.id::text, coalesce(f.created_at, '-infinity'::timestamptz), to_jsonb(f) || jsonb_build_object(
      'user_profile', jsonb_build_object('name', u.name, 'email', u.email),
      'reviewer_profile', CASE WHEN rev.id IS NULL THEN NULL ELSE jsonb_build_object('name', rev.name, 'email', rev.email) END
    )
    FROM public.failed_transfer_reviews f
    LEFT JOIN public.profiles u ON u.id = f.user_id
    LEFT JOIN public.profiles rev ON rev.id = f.reviewed_by
    WHERE (p_before_at IS NULL OR (coalesce(f.created_at, '-infinity'::timestamptz), f.id) < (p_before_at, v_cursor))
      AND (
        p_status = 'all'
        OR f.review_status = p_status
        OR (p_status = 'active' AND f.review_status IN ('open', 'acknowledged'))
      )
      AND (p_filter = 'all' OR f.failure_category = p_filter)
      AND (
        v_search = ''
        OR f.id = v_id
        OR f.reference_id ILIKE v_pattern
        OR f.provider_reason ILIKE v_pattern
        OR coalesce(f.provider_transfer_id, '') ILIKE v_pattern
        OR coalesce(f.recipient_name, '') ILIKE v_pattern
        OR coalesce(f.recipient_account, '') ILIKE v_pattern
        OR coalesce(f.recipient_bank, '') ILIKE v_pattern
        OR coalesce(u.name, '') ILIKE v_pattern
        OR coalesce(u.email, '') ILIKE v_pattern
      )
    ORDER BY coalesce(f.created_at, '-infinity'::timestamptz) DESC, f.id DESC
    LIMIT v_limit;
  ELSIF p_view = 'inbound' THEN
    RETURN QUERY
    SELECT r.provider_id::text, coalesce(r.created_at, '-infinity'::timestamptz), jsonb_build_object('provider_id', r.provider_id, 'amount', r.amount, 'reason', r.reason)
    FROM public.inbound_payment_review r
    WHERE (p_before_at IS NULL OR (coalesce(r.created_at, '-infinity'::timestamptz), r.provider_id) > (p_before_at, p_before_id))
      AND r.resolved_at IS NULL
    ORDER BY coalesce(r.created_at, '-infinity'::timestamptz) ASC, r.provider_id ASC
    LIMIT v_limit;
  ELSE
    RAISE EXCEPTION 'Unknown administrator view' USING ERRCODE = '22023';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_review_failed_transfer(
  p_review_id uuid,
  p_status text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_row public.failed_transfer_reviews%ROWTYPE;
BEGIN
  IF NOT coalesce(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Active administrator access required' USING ERRCODE = '42501';
  END IF;
  IF p_review_id IS NULL OR p_status IS NULL OR p_status NOT IN ('open', 'acknowledged', 'resolved') THEN
    RAISE EXCEPTION 'Choose a valid review status (open, acknowledged, or resolved)' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 1000 THEN
    RAISE EXCEPTION 'Review note must be 1000 characters or fewer' USING ERRCODE = '22023';
  END IF;

  UPDATE public.failed_transfer_reviews
  SET review_status = p_status,
      admin_note = coalesce(v_note, admin_note),
      reviewed_by = v_admin_id,
      reviewed_at = now(),
      updated_at = now()
  WHERE id = p_review_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Failed transfer review record not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.admin_audit_logs (admin_id, action, target_type, target_id, summary, metadata)
  VALUES (
    v_admin_id,
    'failed_transfer_review_' || p_status,
    'transaction',
    coalesce(v_row.transaction_id::text, v_row.reference_id),
    format('Marked failed transfer %s (%s) as %s', v_row.reference_id, v_row.failure_category, p_status),
    jsonb_build_object(
      'review_id', v_row.id,
      'reference_id', v_row.reference_id,
      'review_status', p_status,
      'failure_category', v_row.failure_category,
      'note', v_note
    )
  );

  RETURN jsonb_build_object(
    'id', v_row.id,
    'review_status', v_row.review_status,
    'reviewed_at', v_row.reviewed_at,
    'admin_note', v_row.admin_note
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_review_failed_transfer(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_review_failed_transfer(uuid, text, text) TO authenticated;

-- Backfill all existing historical failed bank transfers into admin-only failed_transfer_reviews
-- preserving the exact raw Flutterwave reason BEFORE sanitizing user-readable transactions.metadata.
INSERT INTO public.failed_transfer_reviews (
  transaction_id,
  reference_id,
  user_id,
  bulk_batch_id,
  amount,
  fee,
  refunded_amount,
  failure_stage,
  failure_category,
  provider_status,
  provider_transfer_id,
  provider_reason,
  user_message,
  wallet_action,
  recipient_name,
  recipient_account,
  recipient_bank,
  review_status,
  metadata,
  created_at,
  updated_at
)
SELECT
  t.id,
  t.reference_id,
  t.user_id,
  t.bulk_batch_id,
  greatest(0, coalesce(t.amount, 0)),
  greatest(0, coalesce((t.metadata->>'fee')::numeric, 0) + coalesce((t.metadata->>'vat')::numeric, 0)),
  CASE
    WHEN t.metadata->>'refunded_automatically' = 'true' OR t.metadata ? 'payout_recovery_id'
      THEN greatest(0, coalesce((t.metadata->>'total_debited')::numeric, t.amount + coalesce((t.metadata->>'fee')::numeric, 0) + coalesce((t.metadata->>'vat')::numeric, 0)))
    ELSE 0
  END,
  CASE
    WHEN t.metadata->>'reason' = 'never_dispatched' THEN 'never_dispatched'
    ELSE 'provider_failed'
  END,
  public.classify_transfer_failure_category(
    CASE WHEN t.metadata->>'reason' = 'never_dispatched' THEN 'never_dispatched' ELSE 'provider_failed' END,
    coalesce(
      nullif(btrim(t.metadata->'transfer_provider_failure'->>'message'), ''),
      nullif(btrim(t.metadata->'bulk_provider_failure'->>'message'), ''),
      nullif(btrim(t.metadata->>'complete_message'), ''),
      'Bank transfer failed at payout provider.'
    )
  ),
  coalesce(
    nullif(btrim(t.metadata->>'provider_status'), ''),
    nullif(btrim(t.metadata->'transfer_provider_failure'->>'provider_status'), ''),
    nullif(btrim(t.metadata->'bulk_provider_failure'->>'provider_status'), ''),
    'FAILED'
  ),
  coalesce(
    nullif(btrim(t.metadata->>'flutterwave_id'), ''),
    nullif(btrim(t.metadata->'transfer_provider_failure'->>'provider_id'), ''),
    nullif(btrim(t.metadata->'bulk_provider_failure'->>'provider_id'), '')
  ),
  coalesce(
    nullif(btrim(t.metadata->'transfer_provider_failure'->>'message'), ''),
    nullif(btrim(t.metadata->'bulk_provider_failure'->>'message'), ''),
    nullif(btrim(t.metadata->>'complete_message'), ''),
    'Bank transfer failed at payout provider.'
  ),
  public.user_safe_transfer_failure_message(
    public.classify_transfer_failure_category(
      CASE WHEN t.metadata->>'reason' = 'never_dispatched' THEN 'never_dispatched' ELSE 'provider_failed' END,
      coalesce(
        nullif(btrim(t.metadata->'transfer_provider_failure'->>'message'), ''),
        nullif(btrim(t.metadata->'bulk_provider_failure'->>'message'), ''),
        nullif(btrim(t.metadata->>'complete_message'), ''),
        ''
      )
    )
  ),
  CASE
    WHEN t.metadata ? 'payout_recovery_id' THEN 'manual_recovered'
    WHEN t.metadata->>'refunded_automatically' = 'true' THEN 'auto_refunded'
    WHEN t.balance_before IS NOT NULL AND t.balance_after IS NOT NULL AND t.balance_before = t.balance_after THEN 'not_debited'
    ELSE 'manual_recovery_needed'
  END,
  nullif(left(btrim(coalesce(t.metadata->>'beneficiary_name', t.metadata->>'full_name', '')), 120), ''),
  nullif(left(btrim(coalesce(t.metadata->>'account_number', '')), 32), ''),
  nullif(left(btrim(coalesce(t.metadata->>'bank_name', t.metadata->>'account_bank', '')), 120), ''),
  'open',
  jsonb_build_object('backfilled', true, 'transfer_created_at', t.created_at),
  coalesce(t.created_at, now()),
  now()
FROM public.transactions t
WHERE t.type = 'transfer'
  AND t.status = 'failed'
  AND t.reference_id IS NOT NULL
  AND t.user_id IS NOT NULL
ON CONFLICT (reference_id) DO NOTHING;

-- Sanitize historical user-readable transactions.metadata so raw internal Flutterwave
-- merchant wallet errors are never exposed to end users via API responses or UI.
UPDATE public.transactions t
SET metadata = (
      coalesce(t.metadata, '{}'::jsonb)
      || jsonb_build_object(
        'complete_message',
        public.user_safe_transfer_failure_message(f.failure_category)
      )
      || CASE
        WHEN t.metadata ? 'transfer_provider_failure' THEN jsonb_build_object(
          'transfer_provider_failure',
          (t.metadata->'transfer_provider_failure') || jsonb_build_object('message', public.user_safe_transfer_failure_message(f.failure_category))
        )
        ELSE '{}'::jsonb
      END
      || CASE
        WHEN t.metadata ? 'bulk_provider_failure' THEN jsonb_build_object(
          'bulk_provider_failure',
          (t.metadata->'bulk_provider_failure') || jsonb_build_object('message', public.user_safe_transfer_failure_message(f.failure_category))
        )
        ELSE '{}'::jsonb
      END
    ),
    updated_at = now()
FROM public.failed_transfer_reviews f
WHERE f.transaction_id = t.id
  AND t.type = 'transfer'
  AND t.status = 'failed'
  AND (
    coalesce(t.metadata->>'complete_message', '') ~* '(insufficient\s+funds|insufficient\s+balance|customer\s+wallet|disburse\s+failed|settlement)'
    OR coalesce(t.metadata->'transfer_provider_failure'->>'message', '') ~* '(insufficient\s+funds|insufficient\s+balance|customer\s+wallet|disburse\s+failed|settlement)'
    OR coalesce(t.metadata->'bulk_provider_failure'->>'message', '') ~* '(insufficient\s+funds|insufficient\s+balance|customer\s+wallet|disburse\s+failed|settlement)'
  );

NOTIFY pgrst, 'reload schema';

COMMIT;
