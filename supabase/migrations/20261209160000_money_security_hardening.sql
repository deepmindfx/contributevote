-- =============================================================================
-- CollectiPay Money-Flow, Concurrency & Security Hardening Migration
-- Addresses Audit Findings: C1, H1, H2, H4, H7, H8, H9, H10, M1, M2, M3, M4,
--                           M5, M6, M7, M8, M9, L1, L3, L6, L7
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. C1 & M8: Revoke RLS-bypassing / overly broad table grants & drop dead
--    permissive direct-write RLS policies
-- =============================================================================

REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public
  FROM PUBLIC, anon, authenticated;

REVOKE INSERT, UPDATE, DELETE ON
  public.aml_alerts,
  public.refund_transactions,
  public.profiles,
  public.contribution_groups,
  public.contributors,
  public.recurring_contributions,
  public.scheduled_contributions,
  public.notifications
FROM anon;

REVOKE INSERT, UPDATE, DELETE ON
  public.aml_alerts,
  public.refund_transactions,
  public.scheduled_contributions,
  public.recurring_contributions
FROM PUBLIC, authenticated;

-- Drop dead permissive direct-write policies on core financial tables (M8)
DROP POLICY IF EXISTS "Users can create their own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can update their own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can delete their own transactions" ON public.transactions;

-- Keep "Users and group creators can insert contributors" (used by GroupJoinService.joinGroup,
-- protected by guard_unpaid_group_join BEFORE INSERT trigger); drop dead UPDATE/DELETE policies.
DROP POLICY IF EXISTS "Group creators and owners can update contributors" ON public.contributors;
DROP POLICY IF EXISTS "Group creators and admins can delete contributors" ON public.contributors;

DROP POLICY IF EXISTS "Group admins can create withdrawal requests" ON public.withdrawal_requests;
DROP POLICY IF EXISTS "Verified voters can update pending withdrawal requests" ON public.withdrawal_requests;

DROP POLICY IF EXISTS "Creators can create refund requests" ON public.group_refund_requests;
DROP POLICY IF EXISTS "Contributors can update refund requests for voting" ON public.group_refund_requests;

-- Replace FOR ALL policy on aml_alerts with read-only SELECT for admins (writes go via SECURITY DEFINER RPCs)
DROP POLICY IF EXISTS "Admins manage AML alerts" ON public.aml_alerts;
DROP POLICY IF EXISTS "Admins can view AML alerts" ON public.aml_alerts;
CREATE POLICY "Admins can view AML alerts"
  ON public.aml_alerts
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

-- Drop direct-write policies on scheduled/recurring contributions (H1 defense in depth)
DROP POLICY IF EXISTS "Users can create their own scheduled contributions" ON public.scheduled_contributions;
DROP POLICY IF EXISTS "Users can update their own scheduled contributions" ON public.scheduled_contributions;

DROP POLICY IF EXISTS "Users can create their own recurring contributions" ON public.recurring_contributions;
DROP POLICY IF EXISTS "Users can update their own recurring contributions" ON public.recurring_contributions;
DROP POLICY IF EXISTS "Users can delete their own recurring contributions" ON public.recurring_contributions;


-- =============================================================================
-- 2. H1 & M9: PIN-Verified Scheduled & Recurring Contributions + Runner Hardening
-- =============================================================================

ALTER TABLE public.scheduled_contributions
  ADD COLUMN IF NOT EXISTS request_id text;

CREATE UNIQUE INDEX IF NOT EXISTS scheduled_contributions_user_request_idx
  ON public.scheduled_contributions (user_id, request_id)
  WHERE request_id IS NOT NULL;

ALTER TABLE public.recurring_contributions
  ADD COLUMN IF NOT EXISTS request_id text,
  ADD COLUMN IF NOT EXISTS failure_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_failure_reason text;

CREATE UNIQUE INDEX IF NOT EXISTS recurring_contributions_user_request_idx
  ON public.recurring_contributions (user_id, request_id)
  WHERE request_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.create_scheduled_contribution(
  p_group_id uuid,
  p_amount numeric,
  p_scheduled_date timestamptz,
  p_pin text,
  p_request_id text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_status text;
  v_req_id text := nullif(btrim(coalesce(p_request_id, '')), '');
  v_existing public.scheduled_contributions%ROWTYPE;
  v_pin json;
  v_group record;
  v_row public.scheduled_contributions%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  SELECT coalesce(status, 'active') INTO v_status
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User profile not found');
  END IF;

  IF v_status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', format('Your account is currently %s and cannot schedule contributions.', v_status));
  END IF;

  IF v_req_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.scheduled_contributions
    WHERE user_id = v_uid AND request_id = v_req_id;
    IF FOUND THEN
      IF v_existing.group_id IS DISTINCT FROM p_group_id
         OR v_existing.amount IS DISTINCT FROM p_amount THEN
        RETURN jsonb_build_object('success', false, 'error', 'This request ID was already used for a different scheduled contribution.');
      END IF;
      RETURN jsonb_build_object(
        'success', true,
        'id', v_existing.id,
        'schedule', to_jsonb(v_existing),
        'idempotent', true
      );
    END IF;
  END IF;

  v_pin := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_pin::jsonb;
  END IF;

  IF p_group_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Select a contribution group.');
  END IF;

  IF p_amount IS NULL OR p_amount < 100 OR p_amount > 99999999.99 OR p_amount <> round(p_amount, 2) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Enter a contribution of at least ' || chr(8358) || '100 with no more than two decimal places.');
  END IF;

  IF p_scheduled_date IS NULL OR p_scheduled_date <= now() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Scheduled date must be in the future.');
  END IF;

  SELECT id, name, status, archived, privacy, creator_id
  INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Group not found.');
  END IF;

  IF coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This group is not active and cannot accept scheduled contributions.');
  END IF;

  IF v_group.privacy IS DISTINCT FROM 'public'
     AND v_group.creator_id IS DISTINCT FROM v_uid
     AND NOT EXISTS (SELECT 1 FROM public.contributors WHERE group_id = p_group_id AND user_id = v_uid) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Join this private group before scheduling a contribution.');
  END IF;

  INSERT INTO public.scheduled_contributions (
    user_id, group_id, amount, scheduled_date, status, request_id
  ) VALUES (
    v_uid, p_group_id, p_amount, p_scheduled_date, 'pending', v_req_id
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'success', true,
    'id', v_row.id,
    'schedule', to_jsonb(v_row),
    'idempotent', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_scheduled_contribution(uuid, numeric, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_scheduled_contribution(uuid, numeric, timestamptz, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_scheduled_contribution(p_schedule_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  UPDATE public.scheduled_contributions
  SET status = 'cancelled',
      updated_at = now()
  WHERE id = p_schedule_id
    AND user_id = v_uid
    AND status = 'pending'
  RETURNING id INTO v_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Pending scheduled contribution not found.');
  END IF;

  RETURN jsonb_build_object('success', true, 'id', v_id, 'status', 'cancelled');
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_scheduled_contribution(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_scheduled_contribution(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_recurring_contribution(
  p_group_id uuid,
  p_amount numeric,
  p_frequency text,
  p_next_date timestamptz,
  p_pin text,
  p_request_id text DEFAULT NULL::text,
  p_end_date timestamptz DEFAULT NULL::timestamptz
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_status text;
  v_req_id text := nullif(btrim(coalesce(p_request_id, '')), '');
  v_freq text := lower(btrim(coalesce(p_frequency, '')));
  v_existing public.recurring_contributions%ROWTYPE;
  v_pin json;
  v_group record;
  v_row public.recurring_contributions%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  SELECT coalesce(status, 'active') INTO v_status
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User profile not found');
  END IF;

  IF v_status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', format('Your account is currently %s and cannot set up recurring contributions.', v_status));
  END IF;

  IF v_req_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.recurring_contributions
    WHERE user_id = v_uid AND request_id = v_req_id;
    IF FOUND THEN
      IF v_existing.group_id IS DISTINCT FROM p_group_id
         OR v_existing.amount IS DISTINCT FROM p_amount
         OR v_existing.frequency IS DISTINCT FROM v_freq THEN
        RETURN jsonb_build_object('success', false, 'error', 'This request ID was already used for a different recurring contribution.');
      END IF;
      RETURN jsonb_build_object(
        'success', true,
        'id', v_existing.id,
        'recurring', to_jsonb(v_existing),
        'idempotent', true
      );
    END IF;
  END IF;

  v_pin := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_pin::jsonb;
  END IF;

  IF p_group_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Select a contribution group.');
  END IF;

  IF p_amount IS NULL OR p_amount < 100 OR p_amount > 99999999.99 OR p_amount <> round(p_amount, 2) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Enter a contribution of at least ' || chr(8358) || '100 with no more than two decimal places.');
  END IF;

  IF v_freq NOT IN ('daily', 'weekly', 'monthly') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Frequency must be daily, weekly, or monthly.');
  END IF;

  IF p_next_date IS NULL OR p_next_date <= now() THEN
    RETURN jsonb_build_object('success', false, 'error', 'First contribution date must be in the future.');
  END IF;

  IF p_end_date IS NOT NULL AND p_end_date <= p_next_date THEN
    RETURN jsonb_build_object('success', false, 'error', 'End date must be after the first scheduled contribution date.');
  END IF;

  SELECT id, name, status, archived, privacy, creator_id
  INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Group not found.');
  END IF;

  IF coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This group is not active and cannot accept recurring contributions.');
  END IF;

  IF v_group.privacy IS DISTINCT FROM 'public'
     AND v_group.creator_id IS DISTINCT FROM v_uid
     AND NOT EXISTS (SELECT 1 FROM public.contributors WHERE group_id = p_group_id AND user_id = v_uid) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Join this private group before setting up a recurring contribution.');
  END IF;

  INSERT INTO public.recurring_contributions (
    user_id, group_id, amount, frequency, start_date, end_date,
    next_contribution_date, is_active, request_id, failure_count, last_failure_reason
  ) VALUES (
    v_uid, p_group_id, p_amount, v_freq, p_next_date, p_end_date,
    p_next_date, true, v_req_id, 0, NULL
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'success', true,
    'id', v_row.id,
    'recurring', to_jsonb(v_row),
    'idempotent', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_recurring_contribution(uuid, numeric, text, timestamptz, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_recurring_contribution(uuid, numeric, text, timestamptz, text, text, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_recurring_contribution(p_recurring_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  UPDATE public.recurring_contributions
  SET is_active = false,
      updated_at = now()
  WHERE id = p_recurring_id
    AND user_id = v_uid
  RETURNING id INTO v_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Recurring contribution not found.');
  END IF;

  RETURN jsonb_build_object('success', true, 'id', v_id, 'is_active', false);
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_recurring_contribution(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_recurring_contribution(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.toggle_recurring_contribution(
  p_recurring_id uuid,
  p_is_active boolean,
  p_pin text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_status text;
  v_row public.recurring_contributions%ROWTYPE;
  v_group record;
  v_pin json;
  v_now timestamptz := now();
  v_next timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  IF p_is_active IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Specify whether to pause or resume.');
  END IF;

  SELECT coalesce(status, 'active') INTO v_status
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User profile not found.');
  END IF;

  SELECT * INTO v_row
  FROM public.recurring_contributions
  WHERE id = p_recurring_id
    AND user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Recurring contribution not found.');
  END IF;

  -- Pausing requires no PIN
  IF p_is_active IS FALSE THEN
    UPDATE public.recurring_contributions
    SET is_active = false,
        updated_at = v_now
    WHERE id = v_row.id
    RETURNING * INTO v_row;

    RETURN jsonb_build_object(
      'success', true,
      'id', v_row.id,
      'is_active', false,
      'next_contribution_date', v_row.next_contribution_date,
      'recurring', to_jsonb(v_row)
    );
  END IF;

  -- Resuming requires active profile, valid Transaction PIN, active group & future next date
  IF v_status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', format('Your account is currently %s and cannot resume recurring contributions.', v_status));
  END IF;

  v_pin := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_pin::jsonb;
  END IF;

  SELECT id, status, archived, privacy, creator_id
  INTO v_group
  FROM public.contribution_groups
  WHERE id = v_row.group_id
  FOR KEY SHARE;

  IF NOT FOUND OR coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This group is not active and cannot resume recurring contributions.');
  END IF;

  IF v_group.privacy IS DISTINCT FROM 'public'
     AND v_group.creator_id IS DISTINCT FROM v_uid
     AND NOT EXISTS (SELECT 1 FROM public.contributors WHERE group_id = v_row.group_id AND user_id = v_uid) THEN
    RETURN jsonb_build_object('success', false, 'error', 'You no longer have access to contribute to this private group.');
  END IF;

  v_next := v_row.next_contribution_date;
  IF v_next <= v_now THEN
    v_next := CASE v_row.frequency
      WHEN 'daily' THEN v_now + interval '1 day'
      WHEN 'weekly' THEN v_now + interval '7 days'
      ELSE v_now + interval '1 month'
    END;
  END IF;

  IF v_row.end_date IS NOT NULL AND v_next > v_row.end_date THEN
    RETURN jsonb_build_object('success', false, 'error', 'This recurring contribution has already passed its end date.');
  END IF;

  UPDATE public.recurring_contributions
  SET is_active = true,
      next_contribution_date = v_next,
      failure_count = 0,
      last_failure_reason = NULL,
      updated_at = v_now
  WHERE id = v_row.id
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'success', true,
    'id', v_row.id,
    'is_active', true,
    'next_contribution_date', v_row.next_contribution_date,
    'recurring', to_jsonb(v_row)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.toggle_recurring_contribution(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_recurring_contribution(uuid, boolean, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.service_run_due_contribution(
  p_kind text,
  p_id uuid,
  p_expected_at timestamptz
)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE
  v_recurring public.recurring_contributions%ROWTYPE;
  v_scheduled public.scheduled_contributions%ROWTYPE;
  v_group record;
  v_result json;
  v_now timestamptz := clock_timestamp();
  v_next timestamptz;
  v_step interval;
  v_failures integer;
  v_reason text;
BEGIN
  IF p_kind = 'scheduled' THEN
    SELECT * INTO v_scheduled
    FROM public.scheduled_contributions
    WHERE id = p_id AND status = 'pending' AND scheduled_date = p_expected_at AND scheduled_date <= v_now
    FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN 'skipped'; END IF;

    v_result := public.contribute_from_wallet(v_scheduled.user_id, v_scheduled.group_id, v_scheduled.amount, NULL, NULL);
    IF (v_result->>'success')::boolean IS NOT TRUE THEN
      UPDATE public.scheduled_contributions
      SET status = 'failed',
          failure_reason = left(coalesce(v_result->>'error', 'Contribution failed'), 240),
          updated_at = v_now
      WHERE id = p_id;
      RETURN 'failed';
    END IF;

    UPDATE public.scheduled_contributions
    SET status = 'completed',
        executed_at = v_now,
        updated_at = v_now
    WHERE id = p_id;
  ELSIF p_kind = 'recurring' THEN
    SELECT * INTO v_recurring
    FROM public.recurring_contributions
    WHERE id = p_id AND is_active AND next_contribution_date = p_expected_at AND next_contribution_date <= v_now
    FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN 'skipped'; END IF;

    IF v_recurring.end_date IS NOT NULL AND v_recurring.end_date < v_now THEN
      UPDATE public.recurring_contributions
      SET is_active = false, updated_at = v_now
      WHERE id = p_id;
      RETURN 'skipped';
    END IF;

    -- Auto-deactivate recurring schedule if target group is archived or inactive (M9)
    SELECT status, archived INTO v_group
    FROM public.contribution_groups
    WHERE id = v_recurring.group_id;
    IF NOT FOUND OR coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
      UPDATE public.recurring_contributions
      SET is_active = false,
          last_failure_reason = 'Target group is archived or inactive',
          updated_at = v_now
      WHERE id = p_id;
      RETURN 'skipped';
    END IF;

    v_result := public.contribute_from_wallet(v_recurring.user_id, v_recurring.group_id, v_recurring.amount, NULL, NULL);
    IF (v_result->>'success')::boolean IS NOT TRUE THEN
      v_failures := coalesce(v_recurring.failure_count, 0) + 1;
      v_reason := left(coalesce(v_result->>'error', 'Contribution failed'), 240);
      UPDATE public.recurring_contributions
      SET failure_count = v_failures,
          last_failure_reason = v_reason,
          next_contribution_date = v_now + interval '1 day',
          is_active = CASE WHEN v_failures >= 3 THEN false ELSE is_active END,
          updated_at = v_now
      WHERE id = p_id;

      IF v_failures >= 3 THEN
        INSERT INTO public.notifications (user_id, type, title, message, related_id, is_read)
        VALUES (
          v_recurring.user_id,
          'contribution_failed',
          'Recurring contribution paused',
          format('Your recurring contribution was paused after %s consecutive failures: %s', v_failures, v_reason),
          v_recurring.group_id,
          false
        );
      END IF;
      RETURN 'failed';
    END IF;

    v_next := v_recurring.next_contribution_date;
    v_step := CASE v_recurring.frequency
      WHEN 'daily' THEN interval '1 day'
      WHEN 'weekly' THEN interval '7 days'
    END;
    IF v_step IS NOT NULL THEN
      v_next := v_next + v_step * (floor(extract(epoch FROM (v_now - v_next)) / extract(epoch FROM v_step)) + 1);
    ELSE
      -- Clean UTC month rollover (e.g. Jan 31 + 1 month = Feb 28/29, never Mar 3)
      FOR v_pass IN 1..400 LOOP
        v_next := v_recurring.next_contribution_date + make_interval(months => v_pass);
        EXIT WHEN v_next > v_now;
      END LOOP;
      IF v_next <= v_now THEN
        v_next := v_now + interval '1 month';
      END IF;
    END IF;

    UPDATE public.recurring_contributions
    SET next_contribution_date = v_next,
        is_active = (v_recurring.end_date IS NULL OR v_next <= v_recurring.end_date),
        total_contributions = coalesce(total_contributions, 0) + 1,
        total_amount = coalesce(total_amount, 0) + v_recurring.amount,
        last_contribution_at = v_now,
        failure_count = 0,
        last_failure_reason = NULL,
        updated_at = v_now
    WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'Invalid scheduled contribution type';
  END IF;
  RETURN 'completed';
END;
$function$;


-- =============================================================================
-- 3. H2 & L6: Refund Ledger Entry in service_settle_priced_transfer,
--    Auto-Resolve pre_debit_blocked on Completion, & Resolve Live Review Row
-- =============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS unique_transfer_refund_ledger_idx
  ON public.transactions (reference_id)
  WHERE type = 'refund' AND reference_id LIKE 'TRANSFER_REFUND_%';

CREATE OR REPLACE FUNCTION public.service_settle_priced_transfer(
  p_reference text,
  p_status text,
  p_details jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_owner uuid;
  v_bal_before numeric;
  v_bal_after numeric;
  v_refund_ref text;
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
  SELECT coalesce(wallet_balance, 0) INTO v_bal_before
  FROM public.profiles
  WHERE id = v_owner
  FOR UPDATE;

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
    IF v_refund IS NULL OR v_refund <= 0 OR v_refund > v_transfer.amount + v_fee + v_vat THEN
      RAISE EXCEPTION 'Invalid refund amount for transfer %', p_reference;
    END IF;
    IF v_transfer.balance_before IS NOT NULL AND v_transfer.balance_after IS NOT NULL
       AND (v_transfer.balance_before - v_transfer.balance_after) < v_refund THEN
      RAISE EXCEPTION 'Refund exceeds original wallet debit for transfer %', p_reference;
    END IF;

    IF v_bal_before IS NULL THEN
      RAISE EXCEPTION 'Transfer refund account not found';
    END IF;

    v_bal_after := v_bal_before + v_refund;
    UPDATE public.profiles
    SET wallet_balance = v_bal_after,
        updated_at = now()
    WHERE id = v_owner;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Transfer refund account not found';
    END IF;

    -- Record idempotent refund ledger row so user statement balances stay continuous (H2).
    -- Leave bulk_batch_id NULL so refunds never inflate daily bulk transfer limits.
    v_refund_ref := 'TRANSFER_REFUND_' || v_transfer.id::text;
    INSERT INTO public.transactions (
      user_id,
      type,
      amount,
      description,
      status,
      payment_method,
      reference_id,
      balance_before,
      balance_after,
      metadata
    )
    VALUES (
      v_owner,
      'refund',
      v_refund,
      'Bank transfer refund',
      'completed',
      coalesce(v_transfer.payment_method, 'bank_transfer'),
      v_refund_ref,
      v_bal_before,
      v_bal_after,
      jsonb_build_object(
        'original_transaction_id', v_transfer.id,
        'original_reference_id', v_transfer.reference_id,
        'bulk_batch_id', v_transfer.bulk_batch_id,
        'principal', v_transfer.amount,
        'fee_returned', v_fee,
        'vat_returned', v_vat,
        'failure_stage', coalesce(v_failure_stage, 'provider_failed'),
        'failure_category', coalesce(v_failure_category, 'other'),
        'refunded_automatically', true
      )
    )
    ON CONFLICT (reference_id) WHERE (type = 'refund' AND reference_id LIKE 'TRANSFER_REFUND_%') DO NOTHING;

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
      transaction_id, reference_id, user_id, bulk_batch_id, amount, fee, refunded_amount,
      failure_stage, failure_category, provider_status, provider_transfer_id, provider_reason,
      user_message, wallet_action, recipient_name, recipient_account, recipient_bank, review_status, metadata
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
  ELSIF p_status = 'completed' THEN
    IF v_fee > 0 AND v_transfer.metadata ? 'pricing_reserved' THEN
      INSERT INTO public.platform_fee_ledger (transaction_id, source, amount)
      VALUES (v_transfer.id, 'bank_transfer', v_fee)
      ON CONFLICT DO NOTHING;
    END IF;

    -- Auto-resolve any stale open pre_debit_blocked review for this transfer once settled completed (L6)
    UPDATE public.failed_transfer_reviews
    SET review_status = 'resolved',
        reviewed_at = now(),
        admin_note = coalesce(admin_note || E'\n', '') || 'Auto-resolved: transfer subsequently completed at payout provider.',
        updated_at = now()
    WHERE reference_id = v_transfer.reference_id
      AND failure_stage = 'pre_debit_blocked'
      AND review_status = 'open';
  END IF;

  UPDATE public.transactions
  SET status = p_status,
      metadata = coalesce(metadata, '{}'::jsonb) || v_details,
      updated_at = now()
  WHERE id = v_transfer.id;

  RETURN jsonb_build_object('found', true, 'status', p_status);
END;
$function$;

-- Resolve live double-refund hazard row c724d991-56a2-40e3-9b61-31bbbba075ef (TRF_1795312985631_a8c547c3)
UPDATE public.failed_transfer_reviews
SET wallet_action = 'auto_refunded',
    refunded_amount = 110.75,
    review_status = 'resolved',
    reviewed_at = now(),
    admin_note = 'Audit verified ' || chr(8358) || '110.75 was already credited back to user wallet on 2026-11-22 before subsequent tx a2cb700f (balance_before=200.00). Resolved to prevent manual double-refund.',
    updated_at = now()
WHERE id = 'c724d991-56a2-40e3-9b61-31bbbba075ef'
  AND review_status = 'open';


-- =============================================================================
-- 4. H4: Allow NOT_FOUND Recovery in Dual-Admin service_decide_payout_recovery
--    with Mandatory 30-Minute Cooling Window
-- =============================================================================

CREATE OR REPLACE FUNCTION public.service_decide_payout_recovery(
  p_admin_id uuid,
  p_review_id uuid,
  p_approve boolean,
  p_pin text,
  p_provider_status text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_review public.payout_recovery_reviews%ROWTYPE;
  v_transfer public.transactions%ROWTYPE;
  v_owner uuid;
  v_wallet numeric;
  v_debit numeric;
  v_fee numeric;
  v_vat numeric;
  v_credit uuid;
  v_pin json;
  v_dispatched_at timestamptz;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_admin_id AND role = 'admin' AND status = 'active') THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_approve IS NULL THEN
    RAISE EXCEPTION 'Choose a review decision.';
  END IF;

  SELECT t.user_id INTO v_owner
  FROM public.payout_recovery_reviews r
  JOIN public.transactions t ON t.id = r.transaction_id
  WHERE r.id = p_review_id;
  IF NOT FOUND OR v_owner IS NULL THEN
    RAISE EXCEPTION 'Payout review is unavailable.';
  END IF;

  PERFORM 1 FROM public.profiles WHERE id IN (p_admin_id, v_owner) ORDER BY id FOR NO KEY UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_admin_id AND role = 'admin' AND status = 'active') THEN
    RAISE EXCEPTION 'Active admin access required' USING ERRCODE = '42501';
  END IF;

  v_pin := public.check_wallet_pin(p_admin_id, p_pin);
  IF v_pin->>'success' IS DISTINCT FROM 'true' THEN
    RETURN v_pin::jsonb;
  END IF;

  SELECT coalesce(wallet_balance, 0) INTO v_wallet FROM public.profiles WHERE id = v_owner;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Wallet unavailable.';
  END IF;

  SELECT * INTO v_review FROM public.payout_recovery_reviews WHERE id = p_review_id FOR UPDATE;
  IF v_review.status <> 'pending' THEN
    RETURN jsonb_build_object('status', v_review.status);
  END IF;

  IF p_approve THEN
    IF v_review.submitted_by = p_admin_id OR v_owner = v_review.submitted_by OR v_owner = p_admin_id THEN
      RAISE EXCEPTION 'Two independent administrators must review this payout.';
    END IF;
    IF p_provider_status IS NULL OR NOT (
      (v_review.basis = 'not_debited' AND p_provider_status IN ('FAILED', 'CANCELLED', 'CANCELED', 'NOT_FOUND'))
      OR (v_review.basis = 'reversed' AND p_provider_status = 'REVERSED')
    ) THEN
      RAISE EXCEPTION 'A compatible provider status is required.';
    END IF;

    SELECT * INTO v_transfer FROM public.transactions WHERE id = v_review.transaction_id FOR UPDATE;
    IF NOT FOUND
       OR v_transfer.user_id IS DISTINCT FROM v_owner
       OR v_transfer.type <> 'transfer'
       OR v_transfer.status IS DISTINCT FROM 'pending'
       OR v_transfer.metadata->>'pricing_reserved' IS DISTINCT FROM 'true'
       OR NOT (v_transfer.metadata ? 'dispatched_at') THEN
      RAISE EXCEPTION 'The payout status changed. Refresh the provider records.';
    END IF;

    IF v_review.basis = 'not_debited' AND p_provider_status = 'NOT_FOUND' THEN
      v_dispatched_at := coalesce((v_transfer.metadata->>'dispatched_at')::timestamptz, v_transfer.created_at);
      IF v_dispatched_at IS NULL OR v_dispatched_at > now() - interval '30 minutes' THEN
        RAISE EXCEPTION 'Wait at least 30 minutes after dispatch before approving a NOT_FOUND payout recovery.';
      END IF;
    END IF;

    v_fee := coalesce((v_transfer.metadata->>'fee')::numeric, 0);
    v_vat := coalesce((v_transfer.metadata->>'vat')::numeric, 0);
    v_debit := (v_transfer.metadata->>'total_debited')::numeric;
    IF v_debit IS NULL
       OR v_debit IS DISTINCT FROM v_transfer.amount + v_fee + v_vat
       OR v_transfer.balance_before - v_transfer.balance_after IS DISTINCT FROM v_debit
       OR v_debit <= 0 THEN
      RAISE EXCEPTION 'The original wallet debit could not be verified.';
    END IF;

    UPDATE public.profiles
    SET wallet_balance = v_wallet + v_debit,
        updated_at = now()
    WHERE id = v_owner;

    INSERT INTO public.transactions (
      user_id, type, amount, description, status, payment_method,
      reference_id, balance_before, balance_after, metadata
    ) VALUES (
      v_owner, 'refund', v_debit, 'Bank payout returned to wallet', 'completed', 'bank_payout_recovery',
      'PAYOUT_RECOVERY_' || v_transfer.id, v_wallet, v_wallet + v_debit,
      jsonb_build_object(
        'payout_reference', v_transfer.reference_id,
        'payout_recovery_id', v_review.id,
        'principal', v_transfer.amount,
        'fee_returned', v_fee,
        'vat_returned', v_vat,
        'provider_status', p_provider_status
      )
    )
    RETURNING id INTO v_credit;

    UPDATE public.transactions
    SET status = 'failed',
        updated_at = now(),
        metadata = metadata || jsonb_build_object(
          'payout_recovery_id', v_review.id,
          'complete_message', 'The payout was reconciled and the wallet debit was returned.'
        )
    WHERE id = v_transfer.id;

    INSERT INTO public.notifications (user_id, type, title, message)
    VALUES (
      v_owner,
      'transfer_failed',
      'Bank transfer returned',
      format('%s%s was returned to your wallet after bank reconciliation.', chr(8358), v_debit)
    );
  END IF;

  UPDATE public.payout_recovery_reviews
  SET status = CASE WHEN p_approve THEN 'approved' ELSE 'cancelled' END,
      reviewed_by = p_admin_id,
      reviewed_at = now(),
      credit_transaction_id = v_credit,
      provider_status = p_provider_status
  WHERE id = v_review.id
  RETURNING status INTO v_review.status;

  INSERT INTO public.admin_audit_logs (admin_id, action, target_type, target_id, summary, metadata)
  VALUES (
    p_admin_id,
    'payout_recovery_' || v_review.status,
    'transaction',
    v_review.transaction_id::text,
    'Recorded an independent payout review decision.',
    jsonb_build_object(
      'review_id', v_review.id,
      'credit_transaction_id', v_credit,
      'provider_status', p_provider_status
    )
  );

  RETURN jsonb_build_object('status', v_review.status);
END;
$function$;


-- =============================================================================
-- 5. H7 & L3: Core Financial CHECK / UNIQUE Invariants & Widen total_contributed
-- =============================================================================

ALTER TABLE public.contributors
  ALTER COLUMN total_contributed TYPE numeric(15,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_wallet_balance_non_negative'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_wallet_balance_non_negative
      CHECK (wallet_balance >= 0) NOT VALID;
    ALTER TABLE public.profiles
      VALIDATE CONSTRAINT profiles_wallet_balance_non_negative;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_groups_created_free_remaining_non_negative'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_groups_created_free_remaining_non_negative
      CHECK (groups_created_free_remaining >= 0) NOT VALID;
    ALTER TABLE public.profiles
      VALIDATE CONSTRAINT profiles_groups_created_free_remaining_non_negative;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'contribution_groups_current_amount_non_negative'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.contribution_groups
      ADD CONSTRAINT contribution_groups_current_amount_non_negative
      CHECK (current_amount >= 0) NOT VALID;
    ALTER TABLE public.contribution_groups
      VALIDATE CONSTRAINT contribution_groups_current_amount_non_negative;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'contribution_groups_target_amount_positive'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.contribution_groups
      ADD CONSTRAINT contribution_groups_target_amount_positive
      CHECK (target_amount > 0) NOT VALID;
    ALTER TABLE public.contribution_groups
      VALIDATE CONSTRAINT contribution_groups_target_amount_positive;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'transactions_amount_positive'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_amount_positive
      CHECK (amount > 0) NOT VALID;
    ALTER TABLE public.transactions
      VALIDATE CONSTRAINT transactions_amount_positive;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'contributors_amounts_non_negative'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.contributors
      ADD CONSTRAINT contributors_amounts_non_negative
      CHECK (coalesce(amount, 0) >= 0 AND total_contributed >= 0) NOT VALID;
    ALTER TABLE public.contributors
      VALIDATE CONSTRAINT contributors_amounts_non_negative;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'bulk_transfer_batches_amounts_valid'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.bulk_transfer_batches
      ADD CONSTRAINT bulk_transfer_batches_amounts_valid
      CHECK (principal > 0 AND fee >= 0 AND vat >= 0) NOT VALID;
    ALTER TABLE public.bulk_transfer_batches
      VALIDATE CONSTRAINT bulk_transfer_batches_amounts_valid;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'refund_transactions_refund_amount_positive'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.refund_transactions
      ADD CONSTRAINT refund_transactions_refund_amount_positive
      CHECK (refund_amount > 0) NOT VALID;
    ALTER TABLE public.refund_transactions
      VALIDATE CONSTRAINT refund_transactions_refund_amount_positive;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'refund_transactions_request_user_unique'
      AND connamespace = 'public'::regnamespace
  ) THEN
    ALTER TABLE public.refund_transactions
      ADD CONSTRAINT refund_transactions_request_user_unique
      UNIQUE (refund_request_id, user_id);
  END IF;
END $$;


-- =============================================================================
-- 6. H8, H10 & M3: Canonical Governance Lock Ordering
--    (profiles ORDER BY id -> contribution_groups -> withdrawal/refund requests),
--    Withdrawal Requester Self-Vote Exclusion, & Partial Refund Remaining Balance
-- =============================================================================

CREATE OR REPLACE FUNCTION public.capture_governance_electorate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_kind text := TG_ARGV[0];
  v_group uuid;
  v_requester uuid := (to_jsonb(NEW)->>'requester_id')::uuid;
  v_voters uuid[];
  v_threshold numeric;
BEGIN
  v_group := CASE
    WHEN v_kind = 'withdrawal' THEN (to_jsonb(NEW)->>'contribution_id')::uuid
    ELSE (to_jsonb(NEW)->>'group_id')::uuid
  END;

  SELECT coalesce(array_agg(DISTINCT c.user_id), '{}') INTO v_voters
  FROM public.contributors c
  JOIN public.profiles p ON p.id = c.user_id
  WHERE c.group_id = v_group
    AND c.has_voting_rights
    AND coalesce(p.status, 'active') = 'active'
    AND (v_kind <> 'withdrawal' OR c.user_id IS DISTINCT FROM v_requester);

  IF cardinality(v_voters) = 0 THEN
    IF v_kind = 'withdrawal' THEN
      RAISE EXCEPTION 'At least one other active verified voter is required';
    ELSE
      RAISE EXCEPTION 'At least one active verified voter is required';
    END IF;
  END IF;

  SELECT CASE WHEN voting_threshold BETWEEN 50 AND 100 THEN voting_threshold ELSE 60 END
  INTO v_threshold
  FROM public.contribution_groups
  WHERE id = v_group;

  INSERT INTO public.governance_electorates (kind, request_id, voter_ids, threshold)
  VALUES (v_kind, NEW.id, v_voters, coalesce(v_threshold, 60));

  NEW.total_eligible_voters := cardinality(v_voters);
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_withdrawal_request_safe(
  p_group_id uuid,
  p_amount numeric,
  p_purpose text,
  p_pin text DEFAULT NULL::text
)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_requester record;
  v_pin_check json;
  v_group record;
  v_requester_name text;
  v_eligible_voters integer := 0;
  v_pending_total numeric := 0;
  v_available numeric := 0;
  v_request_id uuid;
  v_deadline timestamptz := now() + interval '7 days';
BEGIN
  IF v_uid IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Authentication required');
  END IF;

  -- Canonical lock order: 1) profiles -> 2) contribution_groups -> 3) withdrawal_requests
  SELECT id, name, email, status, preferences INTO v_requester
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Profile not found');
  END IF;

  IF coalesce(v_requester.status, 'active') <> 'active' THEN
    RETURN json_build_object('success', false, 'error', format('Your account is currently %s.', v_requester.status));
  END IF;

  v_pin_check := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin_check->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_pin_check;
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal amount must be greater than zero');
  END IF;

  IF trim(coalesce(p_purpose, '')) = '' THEN
    RETURN json_build_object('success', false, 'error', 'Please explain the purpose of this withdrawal');
  END IF;

  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Group not found');
  END IF;

  IF v_group.creator_id IS DISTINCT FROM v_uid THEN
    RETURN json_build_object('success', false, 'error', 'Only the group creator can request withdrawals');
  END IF;

  IF coalesce(v_group.archived, false) = true OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN json_build_object(
      'success', false,
      'error', format('Withdrawals are disabled while this group is %s.', CASE WHEN v_group.archived THEN 'archived' ELSE v_group.status END)
    );
  END IF;

  IF v_group.enable_voting_rights = false THEN
    RETURN json_build_object('success', false, 'error', 'This group uses direct admin withdrawals rather than voting');
  END IF;

  -- Close expired pending votes before calculating unencumbered balance
  UPDATE public.withdrawal_requests
  SET status = 'rejected', updated_at = now()
  WHERE contribution_id = p_group_id AND status = 'pending' AND deadline <= clock_timestamp();

  SELECT coalesce(sum(amount), 0) INTO v_pending_total
  FROM public.withdrawal_requests
  WHERE contribution_id = p_group_id
    AND status IN ('pending', 'approved');

  v_available := coalesce(v_group.current_amount, 0) - v_pending_total;

  IF p_amount > v_available THEN
    RETURN json_build_object(
      'success', false,
      'error', format('Amount exceeds available unencumbered pool balance (%s%s).', chr(8358), to_char(greatest(v_available, 0), 'FM999,999,999,990.00'))
    );
  END IF;

  -- Exclude requester_id from eligible withdrawal voters (H10)
  SELECT count(DISTINCT c.user_id) INTO v_eligible_voters
  FROM public.contributors c
  JOIN public.profiles p ON p.id = c.user_id
  WHERE c.group_id = p_group_id
    AND c.has_voting_rights = true
    AND c.user_id IS NOT NULL
    AND c.user_id <> v_uid
    AND coalesce(p.status, 'active') = 'active';

  IF v_eligible_voters = 0 THEN
    RETURN json_build_object(
      'success', false,
      'error', 'At least one other active contributor with verified voting rights is required before opening a withdrawal vote.'
    );
  END IF;

  v_requester_name := coalesce(v_requester.name, v_requester.email, 'Group Admin');

  INSERT INTO public.withdrawal_requests (
    contribution_id, requester_id, amount, purpose, status, deadline, votes
  ) VALUES (
    p_group_id, v_uid, p_amount, trim(p_purpose), 'pending', v_deadline, '[]'::jsonb
  ) RETURNING id INTO v_request_id;

  INSERT INTO public.notifications (user_id, type, title, message, related_id, is_read)
  SELECT
    c.user_id,
    'withdrawal_request',
    'New Withdrawal Vote Open',
    format('%s requested %s%s from "%s". Cast your vote within 7 days.',
      v_requester_name,
      chr(8358),
      to_char(p_amount, 'FM999,999,999,990.00'),
      v_group.name
    ),
    v_request_id,
    false
  FROM public.contributors c
  JOIN public.profiles p ON p.id = c.user_id
  WHERE c.group_id = p_group_id
    AND c.has_voting_rights = true
    AND c.user_id IS NOT NULL
    AND c.user_id <> v_uid
    AND coalesce(p.status, 'active') = 'active';

  RETURN json_build_object(
    'success', true,
    'id', v_request_id,
    'deadline', v_deadline,
    'eligible_voters', v_eligible_voters
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.cast_withdrawal_vote(p_withdrawal_id uuid, p_vote boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_group_id uuid;
  v_requester_id uuid;
  v_withdrawal record;
  v_group record;
  v_has_rights boolean := false;
  v_existing_votes jsonb;
  v_filtered_votes jsonb;
  v_new_votes jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Authentication required');
  END IF;

  IF p_vote IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Choose a valid vote');
  END IF;

  -- Read target IDs without locking first, then acquire canonical lock order:
  -- 1) profiles (ORDER BY id) -> 2) contribution_groups -> 3) withdrawal_requests
  SELECT contribution_id, requester_id INTO v_group_id, v_requester_id
  FROM public.withdrawal_requests
  WHERE id = p_withdrawal_id;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal request not found');
  END IF;

  -- Block requester from voting on their own withdrawal request (H10)
  IF v_uid = v_requester_id THEN
    RAISE EXCEPTION 'You cannot vote on your own withdrawal request';
  END IF;

  PERFORM 1
  FROM public.profiles
  WHERE id IN (v_uid, v_requester_id)
  ORDER BY id
  FOR UPDATE;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND coalesce(status, 'active') = 'active') THEN
    RETURN json_build_object('success', false, 'error', 'An active account is required to vote');
  END IF;

  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = v_group_id
  FOR UPDATE;

  SELECT * INTO v_withdrawal
  FROM public.withdrawal_requests
  WHERE id = p_withdrawal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal request not found');
  END IF;

  IF v_uid = v_withdrawal.requester_id THEN
    RAISE EXCEPTION 'You cannot vote on your own withdrawal request';
  END IF;

  IF v_withdrawal.status <> 'pending' THEN
    RETURN json_build_object('success', false, 'error', format('Voting is closed (status: %s)', v_withdrawal.status));
  END IF;

  IF v_group IS NULL OR coalesce(v_group.archived, false) = true OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN json_build_object('success', false, 'error', 'Voting is paused because this group is not active');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.governance_electorates
    WHERE kind = 'withdrawal' AND request_id = p_withdrawal_id AND v_uid = ANY(voter_ids)
  ) INTO v_has_rights;
  IF NOT v_has_rights THEN
    RETURN json_build_object('success', false, 'error', 'This vote is limited to eligible contributors when it opened');
  END IF;

  IF v_withdrawal.deadline <= clock_timestamp() THEN
    PERFORM public.check_withdrawal_voting(p_withdrawal_id);
    RETURN json_build_object('success', false, 'error', 'Voting deadline has passed');
  END IF;

  v_existing_votes := coalesce(v_withdrawal.votes, '[]'::jsonb);
  IF EXISTS (
    SELECT 1 FROM public.valid_governance_ballots('withdrawal', p_withdrawal_id, v_existing_votes, v_withdrawal.deadline)
    WHERE voter_id = v_uid::text AND vote = p_vote::text
  ) THEN
    RETURN public.check_withdrawal_voting(p_withdrawal_id);
  END IF;

  SELECT coalesce(jsonb_agg(elem), '[]'::jsonb)
  INTO v_filtered_votes
  FROM jsonb_array_elements(v_existing_votes) AS elem
  WHERE elem->>'user_id' <> v_uid::text;

  v_new_votes := v_filtered_votes || jsonb_build_array(
    jsonb_build_object(
      'user_id', v_uid,
      'vote', p_vote,
      'voted_at', clock_timestamp()
    )
  );

  UPDATE public.withdrawal_requests
  SET votes = v_new_votes,
      updated_at = now()
  WHERE id = p_withdrawal_id;

  PERFORM public.record_withdrawal_vote(p_withdrawal_id, v_uid, p_vote);

  RETURN public.check_withdrawal_voting(p_withdrawal_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_withdrawal_voting(p_withdrawal_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group_id uuid;
  v_requester_id uuid;
  v_withdrawal record;
  v_group record;
  v_threshold numeric := 60;
  v_participation_req numeric := 70;
  v_total_voters integer := 0;
  v_votes_cast integer := 0;
  v_yes_votes integer := 0;
  v_no_votes integer := 0;
  v_participation_rate numeric := 0;
  v_approval_rate numeric := 0;
  v_max_possible_approval numeric := 0;
  v_should_approve boolean := false;
  v_should_reject boolean := false;
  v_exec_res json;
BEGIN
  -- Read target IDs without locking, then enforce canonical lock order:
  -- 1) profiles -> 2) contribution_groups -> 3) withdrawal_requests
  SELECT contribution_id, requester_id INTO v_group_id, v_requester_id
  FROM public.withdrawal_requests
  WHERE id = p_withdrawal_id;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal not found');
  END IF;

  IF v_requester_id IS NOT NULL THEN
    PERFORM 1 FROM public.profiles WHERE id = v_requester_id FOR UPDATE;
  END IF;

  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = v_group_id
  FOR UPDATE;

  SELECT * INTO v_withdrawal
  FROM public.withdrawal_requests
  WHERE id = p_withdrawal_id
  FOR UPDATE;

  IF v_withdrawal IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal not found');
  END IF;

  IF v_withdrawal.status <> 'pending' THEN
    RETURN json_build_object('success', true, 'status', v_withdrawal.status);
  END IF;

  v_threshold := CASE
    WHEN v_group.voting_threshold IS NOT NULL AND v_group.voting_threshold >= 50 AND v_group.voting_threshold <= 100
      THEN v_group.voting_threshold
    ELSE 60
  END;

  SELECT coalesce(cardinality(voter_ids), 0), threshold INTO v_total_voters, v_threshold
  FROM public.governance_electorates
  WHERE kind = 'withdrawal' AND request_id = p_withdrawal_id;
  v_total_voters := coalesce(v_total_voters, 0);
  v_threshold := coalesce(v_threshold, 60);

  SELECT count(*) FILTER (WHERE vote = 'true'), count(*) FILTER (WHERE vote = 'false')
  INTO v_yes_votes, v_no_votes
  FROM public.valid_governance_ballots('withdrawal', p_withdrawal_id, v_withdrawal.votes, v_withdrawal.deadline);
  v_votes_cast := v_yes_votes + v_no_votes;
  v_participation_rate := CASE WHEN v_total_voters > 0 THEN (v_votes_cast::numeric / v_total_voters) * 100 ELSE 0 END;
  v_approval_rate := CASE WHEN v_votes_cast > 0 THEN (v_yes_votes::numeric / v_votes_cast) * 100 ELSE 0 END;
  v_max_possible_approval := CASE
    WHEN v_total_voters > 0 THEN ((v_yes_votes + greatest(v_total_voters - v_votes_cast, 0))::numeric / v_total_voters) * 100
    ELSE 0
  END;

  IF v_total_voters > 0 AND v_participation_rate >= v_participation_req AND v_approval_rate >= v_threshold THEN
    v_should_approve := true;
  ELSIF (v_total_voters > 0 AND v_votes_cast >= v_total_voters AND v_approval_rate < v_threshold)
     OR (v_participation_rate >= v_participation_req AND v_max_possible_approval < v_threshold) THEN
    v_should_reject := true;
  ELSIF v_withdrawal.deadline <= clock_timestamp() THEN
    v_should_reject := true;
  END IF;

  IF v_should_approve THEN
    UPDATE public.withdrawal_requests
    SET status = 'approved', verified_approval = true, updated_at = now()
    WHERE id = p_withdrawal_id;

    v_exec_res := public.process_approved_withdrawal(p_withdrawal_id);
    RETURN json_build_object(
      'success', true,
      'status', coalesce(v_exec_res->>'status', 'approved'),
      'participation_rate', round(v_participation_rate, 1),
      'approval_rate', round(v_approval_rate, 1),
      'voting_threshold', v_threshold,
      'votes_cast', v_votes_cast,
      'yes_votes', v_yes_votes,
      'no_votes', v_no_votes,
      'total_voters', v_total_voters,
      'payout_pending', (v_exec_res->>'success')::boolean IS NOT TRUE
    );
  END IF;

  IF v_should_reject THEN
    UPDATE public.withdrawal_requests
    SET status = 'rejected', updated_at = now()
    WHERE id = p_withdrawal_id;

    INSERT INTO public.notifications (user_id, type, title, message, related_id, is_read)
    VALUES (
      v_withdrawal.requester_id,
      'withdrawal',
      'Withdrawal Request Rejected',
      format('Your NGN %s withdrawal request for "%s" did not meet the %s%% approval threshold.',
        to_char(v_withdrawal.amount, 'FM999,999,999,990.00'),
        coalesce(v_group.name, 'group pool'),
        v_threshold::integer
      ),
      v_withdrawal.contribution_id,
      false
    );

    RETURN json_build_object(
      'success', true,
      'status', 'rejected',
      'participation_rate', round(v_participation_rate, 1),
      'approval_rate', round(v_approval_rate, 1),
      'voting_threshold', v_threshold,
      'votes_cast', v_votes_cast,
      'yes_votes', v_yes_votes,
      'no_votes', v_no_votes,
      'total_voters', v_total_voters
    );
  END IF;

  RETURN json_build_object(
    'success', true,
    'status', 'pending',
    'participation_rate', round(v_participation_rate, 1),
    'approval_rate', round(v_approval_rate, 1),
    'voting_threshold', v_threshold,
    'votes_cast', v_votes_cast,
    'yes_votes', v_yes_votes,
    'no_votes', v_no_votes,
    'total_voters', v_total_voters
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_approved_withdrawal(p_withdrawal_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group_id uuid;
  v_requester_id uuid;
  v_profile_status text;
  v_profile_found boolean := false;
  v_withdrawal record;
  v_group record;
  v_group_balance numeric := 0;
  v_admin_balance_before numeric := 0;
  v_admin_balance_after numeric := 0;
  v_fee numeric;
  v_net numeric;
  v_transaction_id uuid;
BEGIN
  -- Read target IDs without locking, then enforce canonical lock order:
  -- 1) profiles -> 2) contribution_groups -> 3) withdrawal_requests
  SELECT contribution_id, requester_id INTO v_group_id, v_requester_id
  FROM public.withdrawal_requests
  WHERE id = p_withdrawal_id;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal request not found');
  END IF;

  SELECT coalesce(wallet_balance, 0), coalesce(status, 'active')
  INTO v_admin_balance_before, v_profile_status
  FROM public.profiles
  WHERE id = v_requester_id
  FOR UPDATE;
  v_profile_found := FOUND;

  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = v_group_id
  FOR UPDATE;

  SELECT * INTO v_withdrawal
  FROM public.withdrawal_requests
  WHERE id = p_withdrawal_id
  FOR UPDATE;

  IF v_withdrawal IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal request not found');
  END IF;

  IF v_withdrawal.status = 'executed' THEN
    RETURN json_build_object('success', true, 'status', 'executed', 'message', 'Withdrawal already executed');
  END IF;

  IF v_withdrawal.status <> 'approved' OR NOT v_withdrawal.verified_approval THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal request not approved');
  END IF;

  IF NOT v_profile_found OR v_profile_status <> 'active' THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal recipient is unavailable pending account review');
  END IF;

  IF v_group IS NULL OR v_group.creator_id IS DISTINCT FROM v_withdrawal.requester_id THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal requester is no longer the group owner');
  END IF;

  IF coalesce(v_group.archived, false) = true OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN json_build_object('success', false, 'error', 'Group is not active; payout blocked pending compliance review');
  END IF;

  v_group_balance := coalesce(v_group.current_amount, 0);
  IF v_group_balance < v_withdrawal.amount THEN
    RETURN json_build_object('success', false, 'error', 'Insufficient group balance');
  END IF;

  v_fee := v_withdrawal.fee_amount;
  v_net := v_withdrawal.amount - v_fee;
  v_admin_balance_after := v_admin_balance_before + v_net;

  UPDATE public.contribution_groups
  SET current_amount = v_group_balance - v_withdrawal.amount,
      updated_at = now()
  WHERE id = v_withdrawal.contribution_id;

  UPDATE public.profiles
  SET wallet_balance = v_admin_balance_after,
      updated_at = now()
  WHERE id = v_withdrawal.requester_id;

  INSERT INTO public.transactions (
    user_id, contribution_id, type, amount, description, status,
    payment_method, reference_id, balance_before, balance_after, metadata
  ) VALUES (
    v_withdrawal.requester_id, v_withdrawal.contribution_id, 'withdrawal',
    v_net, 'Withdrawal approved: ' || v_withdrawal.purpose,
    'completed', 'wallet', 'WITHDRAWAL_' || p_withdrawal_id::text,
    v_admin_balance_before, v_admin_balance_after,
    jsonb_build_object(
      'withdrawal_id', p_withdrawal_id,
      'group_id', v_withdrawal.contribution_id,
      'purpose', v_withdrawal.purpose,
      'votes', v_withdrawal.votes,
      'gross_amount', v_withdrawal.amount,
      'fee', v_fee,
      'fee_percent', v_withdrawal.fee_percent,
      'net_amount', v_net
    )
  ) RETURNING id INTO v_transaction_id;

  IF v_fee > 0 THEN
    INSERT INTO public.platform_fee_ledger (transaction_id, source, amount)
    VALUES (v_transaction_id, 'group_withdrawal', v_fee);
  END IF;

  UPDATE public.withdrawal_requests
  SET status = 'executed', updated_at = now()
  WHERE id = p_withdrawal_id;

  INSERT INTO public.notifications (user_id, type, title, message, related_id, is_read)
  VALUES (
    v_withdrawal.requester_id,
    'wallet_credit',
    'Withdrawal Approved & Credited',
    format('%s%s from "%s" was approved by voters and credited to your wallet.',
      chr(8358),
      to_char(v_net, 'FM999,999,999,990.00'),
      v_group.name
    ),
    v_withdrawal.contribution_id,
    false
  );

  RETURN json_build_object(
    'success', true,
    'status', 'executed',
    'message', 'Withdrawal approved and credited to requester wallet',
    'amount', v_net,
    'fee', v_fee,
    'gross_amount', v_withdrawal.amount,
    'admin_new_balance', v_admin_balance_after
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN json_build_object('success', false, 'error', SQLERRM);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_group_refund_request(
  p_group_id uuid,
  p_reason text,
  p_refund_type text,
  p_percent numeric,
  p_pin text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_group public.contribution_groups%ROWTYPE;
  v_pin json;
  v_voters integer;
  v_request public.group_refund_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'Sign in to request a refund.');
  END IF;
  IF length(trim(coalesce(p_reason, ''))) NOT BETWEEN 20 AND 1000
    OR p_refund_type IS NULL
    OR p_refund_type NOT IN ('full', 'partial')
    OR (p_refund_type = 'partial' AND (p_percent IS NULL OR p_percent NOT BETWEEN 1 AND 100 OR p_percent <> round(p_percent, 2))) THEN
    RETURN jsonb_build_object('error', 'Enter a reason and a valid refund percentage.');
  END IF;

  -- Canonical lock order: 1) profiles -> 2) contribution_groups -> 3) group_refund_requests
  PERFORM 1 FROM public.profiles WHERE id = v_uid AND coalesce(status, 'active') = 'active' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'An active wallet is required.');
  END IF;

  v_pin := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_pin::jsonb;
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_group.creator_id IS DISTINCT FROM v_uid
     OR coalesce(v_group.archived, false) = true
     OR coalesce(v_group.status, 'active') <> 'active'
     OR coalesce(v_group.current_amount, 0) <= 0 THEN
    RETURN jsonb_build_object('error', 'An active group with a remaining balance is required.');
  END IF;

  UPDATE public.group_refund_requests
  SET status = 'rejected', updated_at = now()
  WHERE group_id = p_group_id AND status = 'pending' AND voting_deadline <= clock_timestamp();

  UPDATE public.withdrawal_requests
  SET status = 'rejected', updated_at = now()
  WHERE contribution_id = p_group_id AND status = 'pending' AND deadline <= clock_timestamp();

  IF EXISTS (
    SELECT 1 FROM public.group_refund_requests
    WHERE group_id = p_group_id AND status IN ('pending', 'approved')
  ) THEN
    RETURN jsonb_build_object('error', 'This group already has a refund in progress.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.withdrawal_requests
    WHERE contribution_id = p_group_id AND status IN ('pending', 'approved')
  ) THEN
    RETURN jsonb_build_object('error', 'Wait for the open group withdrawal to finish before starting a refund.');
  END IF;

  SELECT count(DISTINCT c.user_id) INTO v_voters
  FROM public.contributors c
  JOIN public.profiles p ON p.id = c.user_id
  WHERE c.group_id = p_group_id
    AND c.has_voting_rights
    AND c.user_id IS NOT NULL
    AND coalesce(p.status, 'active') = 'active';
  IF v_voters = 0 THEN
    RETURN jsonb_build_object('error', 'This group needs active contributors with voting rights to open a refund vote.');
  END IF;

  INSERT INTO public.group_refund_requests (
    group_id, requester_id, reason, refund_type, partial_percentage, status,
    voting_deadline, votes, total_votes_for, total_votes_against, total_eligible_voters, verified_request
  )
  VALUES (
    p_group_id, v_uid, trim(p_reason), p_refund_type,
    CASE WHEN p_refund_type = 'partial' THEN p_percent END,
    'pending', now() + interval '7 days', '[]', 0, 0, v_voters, true
  )
  RETURNING * INTO v_request;

  INSERT INTO public.notifications (user_id, type, title, message, related_id)
  SELECT DISTINCT c.user_id, 'refund_request', 'Group refund vote opened',
    'Vote on the refund for ' || v_group.name || '.', p_group_id
  FROM public.contributors c
  JOIN public.profiles p ON p.id = c.user_id
  WHERE c.group_id = p_group_id
    AND c.has_voting_rights
    AND c.user_id IS NOT NULL
    AND coalesce(p.status, 'active') = 'active';

  RETURN jsonb_build_object('request', to_jsonb(v_request));
END;
$function$;

CREATE OR REPLACE FUNCTION public.cast_refund_vote(p_refund_request_id uuid, p_vote text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_group_id uuid;
  v_wallet_ids uuid[];
  v_req record;
  v_group record;
  v_has_rights boolean := false;
  v_votes jsonb;
  v_votes_for integer := 0;
  v_votes_against integer := 0;
  v_total_votes integer := 0;
  v_eligible integer := 0;
  v_threshold numeric := 60;
  v_participation numeric := 0;
  v_approval numeric := 0;
  v_final_status text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Authentication required');
  END IF;

  IF p_vote IS NULL OR p_vote NOT IN ('for', 'against') THEN
    RETURN json_build_object('success', false, 'error', 'Vote must be "for" or "against"');
  END IF;

  -- Read target group_id without locking first, then acquire canonical lock order:
  -- 1) profiles (ORDER BY id) -> 2) contribution_groups -> 3) group_refund_requests
  SELECT group_id INTO v_group_id
  FROM public.group_refund_requests
  WHERE id = p_refund_request_id;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Refund request not found');
  END IF;

  SELECT coalesce(array_agg(DISTINCT uid ORDER BY uid), '{}') INTO v_wallet_ids
  FROM (
    SELECT v_uid AS uid
    UNION ALL
    SELECT c.user_id AS uid
    FROM public.contributors c
    WHERE c.group_id = v_group_id AND c.total_contributed > 0 AND c.user_id IS NOT NULL
  ) s;

  PERFORM 1 FROM public.profiles p WHERE p.id = ANY(v_wallet_ids) ORDER BY p.id FOR UPDATE;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND coalesce(status, 'active') = 'active') THEN
    RETURN json_build_object('success', false, 'error', 'An active account is required to vote');
  END IF;

  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = v_group_id
  FOR UPDATE;

  SELECT * INTO v_req
  FROM public.group_refund_requests
  WHERE id = p_refund_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Refund request not found');
  END IF;

  IF v_req.status <> 'pending' THEN
    RETURN json_build_object('success', false, 'error', format('Voting is closed (status: %s)', v_req.status));
  END IF;

  IF v_group IS NULL OR coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN json_build_object('success', false, 'error', 'Group is currently not active');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.governance_electorates
    WHERE kind = 'refund' AND request_id = p_refund_request_id AND v_uid = ANY(voter_ids)
  ) INTO v_has_rights;
  IF NOT v_has_rights THEN
    RETURN json_build_object('success', false, 'error', 'This vote is limited to eligible contributors when it opened');
  END IF;

  IF v_req.voting_deadline <= clock_timestamp() THEN
    UPDATE public.group_refund_requests SET status = 'rejected', updated_at = now() WHERE id = p_refund_request_id;
    RETURN json_build_object('success', false, 'error', 'Voting deadline has passed');
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(coalesce(v_req.votes, '[]'::jsonb)) elem
    WHERE elem->>'user_id' = v_uid::text
  ) THEN
    RETURN json_build_object('success', false, 'error', 'You have already voted on this refund request');
  END IF;

  v_votes := coalesce(v_req.votes, '[]'::jsonb) || jsonb_build_array(
    jsonb_build_object('user_id', v_uid, 'vote', p_vote, 'voted_at', clock_timestamp())
  );

  SELECT count(*) FILTER (WHERE vote = 'for'), count(*) FILTER (WHERE vote = 'against')
  INTO v_votes_for, v_votes_against
  FROM public.valid_governance_ballots('refund', p_refund_request_id, v_votes, v_req.voting_deadline);
  v_total_votes := v_votes_for + v_votes_against;

  SELECT cardinality(voter_ids), threshold INTO v_eligible, v_threshold
  FROM public.governance_electorates
  WHERE kind = 'refund' AND request_id = p_refund_request_id;

  UPDATE public.group_refund_requests
  SET votes = v_votes,
      total_votes_for = v_votes_for,
      total_votes_against = v_votes_against,
      total_eligible_voters = v_eligible,
      updated_at = now()
  WHERE id = p_refund_request_id;

  -- Trigger check_and_process_refund ran AFTER UPDATE above with all locks already held in canonical order
  SELECT status INTO v_final_status
  FROM public.group_refund_requests
  WHERE id = p_refund_request_id;

  v_participation := CASE WHEN v_eligible > 0 THEN (v_total_votes::numeric / v_eligible) * 100 ELSE 0 END;
  v_approval := CASE WHEN v_total_votes > 0 THEN (v_votes_for::numeric / v_total_votes) * 100 ELSE 0 END;

  RETURN json_build_object(
    'success', true,
    'status', v_final_status,
    'participation_rate', round(v_participation, 1),
    'approval_rate', round(v_approval, 1),
    'voting_threshold', v_threshold,
    'votes_for', v_votes_for,
    'votes_against', v_votes_against,
    'eligible_voters', v_eligible
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_and_process_refund()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_votes_for int;
  v_votes_against int;
  v_total_votes int;
  v_eligible_voters int;
  v_threshold numeric := 60;
  v_participation_rate numeric;
  v_approval_rate numeric;
  v_max_possible_approval numeric;
BEGIN
  IF NEW.status <> 'pending' THEN
    RETURN NEW;
  END IF;

  IF NOT NEW.verified_request THEN
    RETURN NEW;
  END IF;

  SELECT cardinality(voter_ids), threshold INTO v_eligible_voters, v_threshold
  FROM public.governance_electorates
  WHERE kind = 'refund' AND request_id = NEW.id;

  SELECT count(*) FILTER (WHERE vote = 'for'), count(*) FILTER (WHERE vote = 'against')
  INTO v_votes_for, v_votes_against
  FROM public.valid_governance_ballots('refund', NEW.id, NEW.votes, NEW.voting_deadline);
  v_total_votes := v_votes_for + v_votes_against;

  v_participation_rate := CASE WHEN v_eligible_voters > 0 THEN (v_total_votes::numeric / v_eligible_voters) * 100 ELSE 0 END;
  v_approval_rate := CASE WHEN v_total_votes > 0 THEN (v_votes_for::numeric / v_total_votes) * 100 ELSE 0 END;
  v_max_possible_approval := CASE
    WHEN v_eligible_voters > 0 THEN ((v_votes_for + greatest(v_eligible_voters - v_total_votes, 0))::numeric / v_eligible_voters) * 100
    ELSE 0
  END;

  IF v_participation_rate >= 70 AND v_approval_rate >= v_threshold THEN
    UPDATE public.group_refund_requests
    SET status = 'approved', updated_at = now()
    WHERE id = NEW.id AND status = 'pending';

    IF FOUND THEN
      PERFORM public.process_group_refund(NEW.id);
    END IF;
  ELSIF (v_eligible_voters > 0 AND v_total_votes >= v_eligible_voters AND v_approval_rate < v_threshold)
     OR (v_participation_rate >= 70 AND v_max_possible_approval < v_threshold) THEN
    UPDATE public.group_refund_requests
    SET status = 'rejected', updated_at = now()
    WHERE id = NEW.id AND status = 'pending';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_group_refund(p_refund_request_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group_id uuid;
  v_request public.group_refund_requests%ROWTYPE;
  v_group public.contribution_groups%ROWTYPE;
  v_share record;
  v_total_cents numeric;
  v_payable_cents numeric;
  v_scale numeric;
  v_percent numeric;
  v_paid numeric := 0;
  v_count integer := 0;
  v_amount numeric;
  v_balance numeric;
  v_transaction_id uuid;
  v_wallet_ids uuid[];
BEGIN
  -- Read target group_id without locking first, then enforce canonical lock order:
  -- 1) profiles (ORDER BY id) -> 2) contribution_groups -> 3) group_refund_requests
  SELECT group_id INTO v_group_id
  FROM public.group_refund_requests
  WHERE id = p_refund_request_id;
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Refund request not found.');
  END IF;

  SELECT coalesce(array_agg(DISTINCT c.user_id ORDER BY c.user_id), '{}') INTO v_wallet_ids
  FROM public.contributors c
  WHERE c.group_id = v_group_id AND c.total_contributed > 0 AND c.user_id IS NOT NULL;

  PERFORM 1 FROM public.profiles p WHERE p.id = ANY(v_wallet_ids) ORDER BY p.id FOR UPDATE;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = v_group_id FOR UPDATE;

  SELECT * INTO v_request FROM public.group_refund_requests WHERE id = p_refund_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Refund request not found.');
  END IF;
  IF v_request.status = 'executed' THEN
    RETURN json_build_object('success', true, 'already_executed', true);
  END IF;
  IF v_request.status <> 'approved' OR NOT v_request.verified_request THEN
    RETURN json_build_object('success', false, 'error', 'Refund must be approved through a verified vote first.');
  END IF;

  IF v_group.id IS NULL OR coalesce(v_group.status, 'active') = 'frozen' THEN
    RETURN json_build_object('success', false, 'error', 'Group refunds are temporarily unavailable.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.contributors c LEFT JOIN public.profiles p ON p.id = c.user_id
    WHERE c.group_id = v_group.id AND c.total_contributed > 0 AND (c.user_id IS NULL OR p.id IS NULL)
  ) THEN
    RETURN json_build_object('success', false, 'error', 'Link all paid contributions to registered wallets before settling this refund.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.contributors c
    WHERE c.group_id = v_group.id AND c.total_contributed > 0 AND NOT (c.user_id = ANY(v_wallet_ids))
  ) THEN
    RETURN json_build_object('success', false, 'error', 'Contributors changed during settlement. This refund will be retried.');
  END IF;

  v_percent := CASE WHEN v_request.refund_type = 'full' THEN 100 ELSE v_request.partial_percentage END;
  IF v_percent IS NULL OR v_percent NOT BETWEEN 1 AND 100 THEN
    RETURN json_build_object('success', false, 'error', 'Refund percentage is invalid.');
  END IF;

  SELECT coalesce(sum(round(total_contributed * 100)), 0) INTO v_total_cents
  FROM public.contributors
  WHERE group_id = v_group.id AND total_contributed > 0;

  -- M3: Partial refund percentage applies to remaining group current_amount (not historical gross total)
  v_payable_cents := round(greatest(floor(coalesce(v_group.current_amount, 0) * 100), 0) * v_percent / 100);
  IF v_total_cents <= 0 OR v_payable_cents <= 0 THEN
    RETURN json_build_object('success', false, 'error', 'There is no remaining balance to refund.');
  END IF;
  v_scale := v_payable_cents / v_total_cents;

  -- Allocate each kobo exactly once. Equal remainders are resolved in a stable order.
  FOR v_share IN
    WITH eligible AS (
      SELECT id, user_id, total_contributed, round(total_contributed * 100) * v_scale AS exact
      FROM public.contributors
      WHERE group_id = v_group.id AND total_contributed > 0
    ), ranked AS (
      SELECT *, floor(exact) AS base, sum(floor(exact)) OVER () AS total_base,
        row_number() OVER (ORDER BY exact - floor(exact) DESC, user_id, id) AS rank
      FROM eligible
    )
    SELECT *, base + CASE WHEN rank <= v_payable_cents - total_base THEN 1 ELSE 0 END AS cents
    FROM ranked
    ORDER BY user_id, id
  LOOP
    v_amount := v_share.cents / 100;
    IF v_amount <= 0 THEN CONTINUE; END IF;

    UPDATE public.profiles
    SET wallet_balance = coalesce(wallet_balance, 0) + v_amount,
        updated_at = now()
    WHERE id = v_share.user_id
    RETURNING wallet_balance INTO STRICT v_balance;

    UPDATE public.contributors
    SET total_contributed = greatest(total_contributed - v_amount, 0),
        updated_at = now()
    WHERE id = v_share.id;

    INSERT INTO public.transactions (
      user_id, contribution_id, type, amount, description, status, payment_method,
      reference_id, balance_before, balance_after, metadata
    ) VALUES (
      v_share.user_id, v_group.id, 'refund', v_amount, 'Group refund from ' || v_group.name,
      'completed', 'wallet', 'REFUND_' || v_request.id || '_' || v_share.user_id,
      v_balance - v_amount, v_balance,
      jsonb_build_object(
        'refund_request_id', v_request.id,
        'original_contribution', v_share.total_contributed,
        'refund_percentage', v_percent
      )
    )
    RETURNING id INTO v_transaction_id;

    INSERT INTO public.refund_transactions (
      refund_request_id, user_id, group_id, original_contribution,
      refund_amount, refund_percentage, status, transaction_id, completed_at
    ) VALUES (
      v_request.id, v_share.user_id, v_group.id, v_share.total_contributed,
      v_amount, v_percent, 'completed', v_transaction_id, now()
    );

    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    VALUES (
      v_share.user_id,
      'refund_completed',
      'Group refund received',
      format('%s%s returned to your wallet.', chr(8358), v_amount),
      v_group.id
    );

    v_paid := v_paid + v_amount;
    v_count := v_count + 1;
  END LOOP;

  IF v_paid * 100 <> v_payable_cents THEN
    RAISE EXCEPTION 'Refund allocation does not match the group debit';
  END IF;

  UPDATE public.contribution_groups
  SET current_amount = current_amount - v_paid,
      updated_at = now()
  WHERE id = v_group.id;

  UPDATE public.group_refund_requests
  SET status = 'executed',
      executed_at = now(),
      updated_at = now(),
      execution_details = jsonb_build_object(
        'total_refunded', v_paid,
        'refunds_processed', v_count,
        'refunds_failed', 0
      )
  WHERE id = v_request.id;

  RETURN json_build_object('success', true, 'total_refunded', v_paid, 'refunds_processed', v_count);
END;
$function$;


-- =============================================================================
-- 7. H9 & M7: BVN Hardening + service_complete_wallet_bank_account + VA Release
-- =============================================================================

REVOKE EXECUTE ON FUNCTION public.save_user_bvn(text) FROM PUBLIC, anon, authenticated;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_unique_bvn_idx
  ON public.profiles (bvn)
  WHERE bvn IS NOT NULL;

CREATE OR REPLACE FUNCTION public.service_complete_wallet_bank_account(
  p_user_id uuid,
  p_bvn text,
  p_account jsonb,
  p_live boolean,
  p_verification_id uuid DEFAULT NULL::uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_clean_bvn text := regexp_replace(coalesce(p_bvn, ''), '[^0-9]', '', 'g');
  v_profile public.profiles%ROWTYPE;
  v_settings public.wallet_bank_bonus_settings%ROWTYPE;
  v_identity_key bytea;
  v_provider_account_key bytea;
  v_claimed bigint;
  v_transaction_id uuid;
  v_balance numeric;
  v_bonus numeric := 0;
BEGIN
  IF length(v_clean_bvn) <> 11
    OR coalesce(p_account->>'accountNumber', '') !~ '^[0-9]{10}$'
    OR coalesce(p_account->>'bankName', '') = ''
    OR coalesce(nullif(p_account->>'flwRef', ''), nullif(p_account->>'orderRef', '')) IS NULL THEN
    RAISE EXCEPTION 'Invalid bank-account confirmation';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR coalesce(v_profile.status, 'active') <> 'active' THEN
    RAISE EXCEPTION 'Bank-account setup no longer matches this profile';
  END IF;

  -- Never allow overwriting an already-persisted BVN with a different BVN (H9)
  IF v_profile.bvn IS NOT NULL AND v_profile.bvn IS DISTINCT FROM v_clean_bvn THEN
    RAISE EXCEPTION 'A verified BVN is already linked to this profile and cannot be overwritten';
  END IF;

  -- Enforce BVN uniqueness across accounts (backed by profiles_unique_bvn_idx)
  IF v_profile.bvn IS NULL AND EXISTS (
    SELECT 1 FROM public.profiles WHERE bvn = v_clean_bvn AND id <> p_user_id
  ) THEN
    INSERT INTO public.aml_alerts (
      alert_key, user_id, alert_type, severity, risk_score, amount, title, description, evidence
    ) VALUES (
      'dup_bvn:' || p_user_id::text || ':' || right(v_clean_bvn, 4),
      p_user_id,
      'manual_flag',
      'critical',
      94,
      0,
      'Duplicate BVN Identity Attempt Blocked',
      'User attempted to register a BVN already linked to another CollectiPay account.',
      jsonb_build_object('rule', 'duplicate_bvn_blocked', 'bvn_last4', right(v_clean_bvn, 4))
    ) ON CONFLICT (alert_key) DO NOTHING;

    RAISE EXCEPTION 'This BVN is already linked to another CollectiPay account';
  END IF;

  IF public.wallet_has_personal_bank_account(v_profile.preferences) THEN
    RETURN jsonb_build_object('account', v_profile.preferences->'virtualAccount', 'bonusAmount', 0);
  END IF;

  v_balance := coalesce(v_profile.wallet_balance, 0);
  IF p_live IS TRUE AND p_verification_id IS NOT NULL THEN
    SELECT * INTO STRICT v_settings FROM public.wallet_bank_bonus_settings WHERE singleton FOR UPDATE;
    IF v_settings.enabled AND v_settings.verification_ready THEN
      SELECT count(*) INTO v_claimed FROM public.wallet_bank_bonus_claims;
      v_identity_key := extensions.hmac(convert_to(v_clean_bvn, 'UTF8'), v_settings.identity_secret, 'sha256');
      v_provider_account_key := extensions.hmac(
        convert_to(lower(p_account->>'bankName') || ':' || (p_account->>'accountNumber'), 'UTF8'),
        v_settings.identity_secret,
        'sha256'
      );
      IF v_claimed < v_settings.claim_limit AND EXISTS (
        SELECT 1 FROM public.wallet_bank_bonus_verifications
        WHERE id = p_verification_id AND user_id = p_user_id AND identity_key = v_identity_key
          AND provider_reference IS NOT NULL AND confirmed_at IS NOT NULL AND started_at > now() - interval '30 minutes'
      ) AND NOT EXISTS (
        SELECT 1 FROM public.wallet_bank_bonus_claims
        WHERE user_id = p_user_id OR identity_key = v_identity_key OR provider_account_key = v_provider_account_key
      ) THEN
        v_bonus := v_settings.amount;
        INSERT INTO public.transactions (
          user_id, type, amount, status, payment_method, reference_id, description, balance_before, balance_after, metadata
        ) VALUES (
          p_user_id, 'deposit', v_bonus, 'completed', 'wallet_bonus', 'WALLET_BONUS_' || p_user_id,
          'Bank account setup bonus', v_balance, v_balance + v_bonus, jsonb_build_object('source', 'wallet_bank_bonus')
        ) RETURNING id INTO v_transaction_id;

        INSERT INTO public.wallet_bank_bonus_claims (user_id, identity_key, provider_account_key, transaction_id, amount)
        VALUES (p_user_id, v_identity_key, v_provider_account_key, v_transaction_id, v_bonus);

        INSERT INTO public.notifications (user_id, type, title, message)
        VALUES (
          p_user_id,
          'wallet_credit',
          'Bank account bonus received',
          chr(8358) || to_char(v_bonus, 'FM9,999,999,999,990.00') || ' was added to your wallet.'
        );

        IF v_claimed + 1 >= v_settings.claim_limit THEN
          UPDATE public.wallet_bank_bonus_settings SET enabled = false WHERE singleton;
        END IF;
      END IF;
    END IF;
  END IF;

  -- Persist BVN + bvnVerifiedAt ONLY after Flutterwave confirms VA creation (H9),
  -- preserving existing preferences and never overwriting an existing BVN.
  UPDATE public.profiles
  SET bvn = coalesce(bvn, v_clean_bvn),
      preferences = coalesce(preferences, '{}'::jsonb)
        || jsonb_build_object('virtualAccount', p_account)
        || CASE WHEN bvn IS NULL THEN jsonb_build_object('bvnVerifiedAt', now()) ELSE '{}'::jsonb END,
      wallet_balance = CASE WHEN v_bonus > 0 THEN v_balance + v_bonus ELSE wallet_balance END,
      updated_at = now()
  WHERE id = p_user_id;

  DELETE FROM public.wallet_bank_bonus_verifications WHERE user_id = p_user_id;
  DELETE FROM public.wallet_bank_account_requests WHERE user_id = p_user_id;

  RETURN jsonb_build_object('account', p_account, 'bonusAmount', v_bonus);
END;
$function$;

REVOKE ALL ON FUNCTION public.service_complete_wallet_bank_account(uuid, text, jsonb, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_complete_wallet_bank_account(uuid, text, jsonb, boolean, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.service_release_wallet_account_setup(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  DELETE FROM public.wallet_bank_account_requests WHERE user_id = p_user_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.service_release_wallet_account_setup(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_release_wallet_account_setup(uuid) TO service_role;


-- =============================================================================
-- 8. H10 & M6: Outside Bank Transfer Self-Assignment / Refund-Window Guard &
--    Archived/Inactive Group Inbound Routing to inbound_payment_review
-- =============================================================================

CREATE OR REPLACE FUNCTION public.assign_group_bank_transfer(
  p_payment_id uuid,
  p_account text,
  p_grant_vote boolean
)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_payment public.external_payment_tracks%ROWTYPE;
  v_group public.contribution_groups%ROWTYPE;
  v_recipient uuid;
  v_account text := lower(btrim(p_account));
  v_anonymous_id uuid;
  v_is_admin boolean := coalesce(public.is_admin(), false);
BEGIN
  IF auth.uid() IS NULL OR v_account IS NULL OR v_account = '' OR p_grant_vote IS NULL THEN
    RAISE EXCEPTION 'Select a payment and enter a registered member''s email or user ID';
  END IF;

  SELECT * INTO v_payment FROM public.external_payment_tracks WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_payment.source_channel <> 'group_bank_transfer' OR v_payment.group_id IS NULL THEN
    RAISE EXCEPTION 'Confirmed outside bank transfer not found';
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = v_payment.group_id;
  IF NOT FOUND OR (v_group.creator_id IS DISTINCT FROM auth.uid() AND NOT v_is_admin) THEN
    RAISE EXCEPTION 'Group administrator access required';
  END IF;

  IF v_payment.contribution_assigned_at IS NOT NULL THEN
    RAISE EXCEPTION 'This transfer is already assigned';
  END IF;
  IF v_payment.verification_status = 'blocked'
    OR (v_payment.verification_status = 'flagged' AND NOT v_is_admin) THEN
    RAISE EXCEPTION 'This payment needs platform review before it can be assigned';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.transactions
    WHERE id = v_payment.transaction_id
      AND type = 'contribution'
      AND status = 'completed'
      AND contribution_id = v_group.id
      AND amount = v_payment.amount
      AND reference_id = v_payment.reference_id
  ) THEN
    RAISE EXCEPTION 'This transfer has no matching completed contribution';
  END IF;

  IF v_account ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    SELECT p.id INTO v_recipient
    FROM public.profiles p
    JOIN auth.users u ON p.id = u.id
    WHERE p.id = v_account::uuid
      AND coalesce(p.status, 'active') = 'active'
      AND u.email_confirmed_at IS NOT NULL
    FOR KEY SHARE OF p;
  ELSE
    SELECT p.id INTO v_recipient
    FROM public.profiles p
    JOIN auth.users u ON p.id = u.id
    WHERE lower(u.email) = v_account
      AND coalesce(p.status, 'active') = 'active'
      AND u.email_confirmed_at IS NOT NULL
    FOR KEY SHARE OF p;
  END IF;

  IF v_recipient IS NULL THEN
    RAISE EXCEPTION 'The contributor must register and verify their email before this transfer can be assigned';
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = v_payment.group_id FOR UPDATE;
  IF NOT FOUND OR (v_group.creator_id IS DISTINCT FROM auth.uid() AND NOT v_is_admin) THEN
    RAISE EXCEPTION 'Group administrator access required';
  END IF;

  -- H10: Block non-platform-admin creator self-assignment
  IF NOT v_is_admin AND v_recipient = v_group.creator_id THEN
    RAISE EXCEPTION 'Group creators cannot assign outside bank transfers to themselves. Contact platform support for review.';
  END IF;

  -- H10: Block non-admin assignment while a refund request is pending or approved
  IF NOT v_is_admin AND EXISTS (
    SELECT 1 FROM public.group_refund_requests
    WHERE group_id = v_group.id
      AND status IN ('pending', 'approved')
  ) THEN
    RAISE EXCEPTION 'Outside bank transfers cannot be assigned while a group refund request is open or approved.';
  END IF;

  v_anonymous_id := public.unassigned_group_bank_contributor(
    v_group.id, v_payment.reference_id, v_payment.amount, v_payment.sender_name, v_payment.created_at
  );
  IF v_anonymous_id IS NULL THEN
    RAISE EXCEPTION 'No matching unassigned contributor was found. This transfer may already be linked.';
  END IF;

  DELETE FROM public.contributors WHERE id = v_anonymous_id AND user_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This transfer has already been linked';
  END IF;

  INSERT INTO public.contributors (
    group_id, user_id, amount, total_contributed, contribution_count,
    has_voting_rights, join_method, anonymous, last_contribution_at
  )
  VALUES (
    v_group.id, v_recipient, v_payment.amount, v_payment.amount, 1,
    p_grant_vote, 'verified_bank_transfer', false, now()
  )
  ON CONFLICT (group_id, user_id) DO UPDATE
  SET amount = coalesce(public.contributors.amount, 0) + EXCLUDED.amount,
      total_contributed = coalesce(public.contributors.total_contributed, 0) + EXCLUDED.total_contributed,
      contribution_count = coalesce(public.contributors.contribution_count, 0) + 1,
      has_voting_rights = coalesce(public.contributors.has_voting_rights, false) OR EXCLUDED.has_voting_rights,
      last_contribution_at = now(),
      updated_at = now();

  UPDATE public.transactions
  SET user_id = v_recipient,
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'requiresVerification', false,
        'votingRightsGranted', p_grant_vote
      ),
      updated_at = now()
  WHERE id = v_payment.transaction_id;

  UPDATE public.external_payment_tracks
  SET assigned_contributor_id = v_recipient,
      contribution_assigned_at = now(),
      user_id = v_recipient,
      verification_status = 'verified',
      reviewed_by = auth.uid(),
      reviewed_at = now()
  WHERE id = p_payment_id;

  INSERT INTO public.notifications (user_id, type, title, message, related_id)
  VALUES (
    v_recipient,
    'contribution_verified',
    'Bank contribution verified',
    'Your bank contribution to ' || v_group.name || ' was linked to your account.',
    v_group.id
  );
END;
$function$;

ALTER TABLE public.inbound_payment_review
  DROP CONSTRAINT IF EXISTS inbound_payment_review_reason_check;

ALTER TABLE public.inbound_payment_review
  ADD CONSTRAINT inbound_payment_review_reason_check
  CHECK (reason = ANY (ARRAY[
    'destination_unresolved'::text,
    'settlement_failed'::text,
    'missing_checkout_intent'::text,
    'group_inactive_or_archived'::text
  ]));

CREATE OR REPLACE FUNCTION public.service_apply_verified_group_bank_payment(
  p_group_id uuid,
  p_destination text,
  p_provider_id text,
  p_reference text,
  p_amount numeric,
  p_currency text,
  p_metadata jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_aliases text[];
  v_alias text;
  v_existing uuid[];
  v_group public.contribution_groups%ROWTYPE;
  v_tx uuid;
  v_result jsonb;
BEGIN
  IF p_group_id IS NULL
    OR coalesce(p_destination, '') !~ '^[0-9]{10}$'
    OR coalesce(p_provider_id, '') !~ '^[1-9][0-9]{0,19}$'
    OR length(coalesce(p_reference, '')) NOT BETWEEN 1 AND 180
    OR p_currency IS DISTINCT FROM 'NGN'
    OR p_amount IS NULL
    OR p_amount NOT BETWEEN 0.01 AND 9999999999999.99
    OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'A verified group payment is required';
  END IF;

  v_aliases := ARRAY(SELECT DISTINCT a FROM unnest(ARRAY[p_provider_id, p_reference]) a ORDER BY a);
  FOREACH v_alias IN ARRAY v_aliases LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_alias, 0));
  END LOOP;

  SELECT array_agg(DISTINCT t.id) INTO v_existing
  FROM public.transactions t
  WHERE t.id IN (SELECT a.transaction_id FROM public.flutterwave_payment_aliases a WHERE a.alias = ANY(v_aliases))
     OR (t.status = 'completed' AND t.type IN ('deposit', 'contribution') AND
        (t.reference_id = ANY(v_aliases) OR t.metadata->>'flutterwaveId' = ANY(v_aliases)));

  IF coalesce(cardinality(v_existing), 0) > 0 THEN
    IF cardinality(v_existing) <> 1 OR NOT EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.id = v_existing[1]
        AND t.status = 'completed'
        AND t.type = 'contribution'
        AND t.contribution_id = p_group_id
        AND t.amount = p_amount
        AND t.payment_method = 'bank_transfer'
        AND (t.metadata->>'outside_group_transfer' = 'true' OR t.metadata->>'requiresVerification' = 'true')
    ) THEN
      RAISE EXCEPTION 'Provider payment identity requires reconciliation';
    END IF;
    v_tx := v_existing[1];
    v_result := jsonb_build_object('alreadyProcessed', true, 'amount', p_amount, 'groupId', p_group_id);
  ELSE
    -- Match the profile-before-group lock order used by refund and contribution writers.
    PERFORM 1 FROM public.profiles
    WHERE id = (SELECT creator_id FROM public.contribution_groups WHERE id = p_group_id)
    FOR KEY SHARE;

    SELECT * INTO v_group
    FROM public.contribution_groups
    WHERE id = p_group_id AND account_number = p_destination
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Payment destination changed';
    END IF;

    -- M6: Route deposits for archived/inactive groups into inbound_payment_review
    -- instead of silently crediting current_amount.
    IF coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
      INSERT INTO public.inbound_payment_review (
        provider_id, provider_reference, amount, reason, next_attempt_at
      )
      VALUES (
        p_provider_id, p_reference, p_amount, 'group_inactive_or_archived', now() + interval '1 hour'
      )
      ON CONFLICT (provider_id) DO UPDATE
        SET reason = 'group_inactive_or_archived',
            attempts = public.inbound_payment_review.attempts + 1,
            next_attempt_at = now() + interval '1 hour',
            resolved_at = NULL;
      RETURN NULL;
    END IF;

    v_result := public.service_record_outside_group_payment(
      p_group_id,
      p_reference,
      p_amount,
      p_metadata->>'senderName',
      p_metadata->>'senderBank',
      coalesce(p_metadata, '{}') || jsonb_build_object('accountNumber', p_destination, 'flutterwaveId', p_provider_id)
    );
    SELECT id INTO STRICT v_tx
    FROM public.transactions
    WHERE reference_id = p_reference
      AND contribution_id = p_group_id
      AND type = 'contribution'
      AND status = 'completed'
      AND amount = p_amount;
  END IF;

  INSERT INTO public.flutterwave_payment_aliases (alias, transaction_id)
  SELECT a, v_tx FROM unnest(v_aliases) a
  ON CONFLICT DO NOTHING;

  RETURN v_result || jsonb_build_object('transactionId', v_tx);
END;
$function$;


-- =============================================================================
-- 9. M1, M2, M4, M5, M8, L1, L7: Remaining Hardening
-- =============================================================================

-- M1: Precheck user + confirmed email + PIN + wallet balance BEFORE probing Flutterwave balance
CREATE OR REPLACE FUNCTION public.service_precheck_transfer_auth(
  p_user_id uuid,
  p_pin text,
  p_total_required numeric
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_balance numeric;
  v_status text;
  v_pin json;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  IF p_total_required IS NULL OR p_total_required <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid transfer amount');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = p_user_id AND email_confirmed_at IS NOT NULL
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Confirm your email address before sending money.');
  END IF;

  SELECT coalesce(wallet_balance, 0), coalesce(status, 'active')
  INTO v_balance, v_status
  FROM public.profiles
  WHERE id = p_user_id
  FOR SHARE;

  IF NOT FOUND OR v_status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account cannot send money');
  END IF;

  v_pin := public.check_wallet_pin(p_user_id, p_pin);
  IF (v_pin->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_pin::jsonb;
  END IF;

  IF v_balance < p_total_required THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Insufficient wallet balance',
      'current_balance', v_balance,
      'required', p_total_required
    );
  END IF;

  RETURN jsonb_build_object('success', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.service_precheck_transfer_auth(uuid, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_precheck_transfer_auth(uuid, text, numeric) TO service_role;

-- M2: Enforce 90-second freshness ceiling on bulk transfer dispatch claim
CREATE OR REPLACE FUNCTION public.service_claim_bulk_transfer(
  p_user_id uuid,
  p_batch_id uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_batch public.bulk_transfer_batches%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id = p_user_id AND coalesce(status, 'active') = 'active' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT * INTO v_batch
  FROM public.bulk_transfer_batches
  WHERE id = p_batch_id
    AND user_id = p_user_id
    AND authorized_at IS NOT NULL
    AND authorized_at > now() - interval '90 seconds'
    AND dispatch_started_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  PERFORM 1 FROM public.bulk_transfer_settings WHERE singleton AND enabled FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF (
    SELECT count(*) FROM public.transactions
    WHERE bulk_batch_id = p_batch_id AND status = 'pending' AND NOT (metadata ? 'dispatched_at')
  ) <> v_batch.recipient_count THEN
    RETURN NULL;
  END IF;

  UPDATE public.transactions
  SET metadata = metadata || jsonb_build_object('dispatched_at', now()),
      updated_at = now()
  WHERE bulk_batch_id = p_batch_id;

  UPDATE public.bulk_transfer_batches
  SET dispatch_started_at = now()
  WHERE id = p_batch_id;

  RETURN v_batch.recipients;
END;
$function$;

-- M4: Require Transaction PIN on paid group creation (drop old 15-arg overload cleanly)
DROP FUNCTION IF EXISTS public.create_group_with_fee_check(
  uuid, text, text, numeric, text, text, text, boolean, numeric,
  timestamptz, timestamptz, numeric, text, numeric, uuid
);

CREATE OR REPLACE FUNCTION public.create_group_with_fee_check(
  p_user_id uuid,
  p_name text,
  p_description text,
  p_target_amount numeric,
  p_category text,
  p_frequency text,
  p_privacy text DEFAULT 'private'::text,
  p_enable_voting_rights boolean DEFAULT true,
  p_contribution_amount numeric DEFAULT NULL::numeric,
  p_start_date timestamptz DEFAULT NULL::timestamptz,
  p_end_date timestamptz DEFAULT NULL::timestamptz,
  p_voting_threshold numeric DEFAULT 60,
  p_cover_image_url text DEFAULT NULL::text,
  p_expected_fee numeric DEFAULT 0,
  p_request_id uuid DEFAULT NULL::uuid,
  p_pin text DEFAULT NULL::text
)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_privacy text;
  v_expected_fee numeric;
  v_free_remaining integer;
  v_payload_hash bytea;
  v_request public.group_creation_requests%ROWTYPE;
  v_pin_check json;
  v_result json;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Sign in to create a group for your account' USING ERRCODE = '42501';
  END IF;

  v_privacy := lower(trim(coalesce(p_privacy, 'private')));
  IF v_privacy NOT IN ('public', 'private') THEN
    RETURN json_build_object('success', false, 'error', 'Invalid group privacy setting. Choose public or private.');
  END IF;

  -- Serialize quota reads, consent checks and retries on the same wallet lock used by the debit.
  SELECT coalesce(groups_created_free_remaining, 0) INTO v_free_remaining
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Your account profile is unavailable.');
  END IF;

  IF v_privacy = 'public' THEN
    v_expected_fee := 1000;
  ELSIF v_free_remaining > 0 THEN
    v_expected_fee := 0;
  ELSE
    v_expected_fee := 500;
  END IF;

  v_payload_hash := sha256(convert_to(jsonb_build_array(
    p_name, p_description, p_target_amount, p_category, p_frequency, v_privacy,
    p_enable_voting_rights, p_contribution_amount, p_start_date, p_end_date,
    p_voting_threshold, p_cover_image_url, p_expected_fee
  )::text, 'UTF8'));

  IF p_request_id IS NOT NULL THEN
    SELECT * INTO v_request
    FROM public.group_creation_requests
    WHERE user_id = p_user_id AND request_id = p_request_id;
    IF FOUND THEN
      IF v_request.payload_hash IS DISTINCT FROM v_payload_hash THEN
        RETURN json_build_object('success', false, 'error', 'This request was already used for a different group.');
      END IF;
      RETURN v_request.result;
    END IF;
  END IF;

  IF p_expected_fee IS DISTINCT FROM v_expected_fee OR (v_expected_fee > 0 AND p_request_id IS NULL) THEN
    RETURN json_build_object(
      'success', false,
      'code', 'GROUP_CREATION_FEE_CHANGED',
      'required_amount', v_expected_fee,
      'free_remaining', v_free_remaining,
      'privacy', v_privacy,
      'message', CASE
        WHEN v_privacy = 'public' THEN 'Public Discover groups require a ' || chr(8358) || '1,000 creation fee. Please confirm before continuing.'
        ELSE 'Review the current group creation fee before continuing.'
      END
    );
  END IF;

  -- M4: Require valid 4-digit Transaction PIN whenever a wallet creation fee is charged
  IF v_expected_fee > 0 THEN
    v_pin_check := public.check_wallet_pin(p_user_id, p_pin);
    IF (v_pin_check->>'success')::boolean IS DISTINCT FROM true THEN
      RETURN v_pin_check;
    END IF;
  END IF;

  v_result := public.create_group_with_fee_internal(
    p_user_id, p_name, p_description, p_target_amount, p_category,
    p_frequency, v_privacy, p_enable_voting_rights, p_contribution_amount,
    p_start_date, p_end_date, p_voting_threshold, p_cover_image_url
  );
  IF (v_result->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_result;
  END IF;

  IF v_expected_fee > 0 THEN
    INSERT INTO public.platform_fee_ledger (transaction_id, source, amount)
    VALUES ((v_result->>'transaction_id')::uuid, 'group_creation', v_expected_fee);
  END IF;

  IF p_request_id IS NOT NULL THEN
    INSERT INTO public.group_creation_requests (user_id, request_id, payload_hash, result)
    VALUES (p_user_id, p_request_id, v_payload_hash, v_result);
  END IF;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_group_with_fee_check(
  uuid, text, text, numeric, text, text, text, boolean, numeric,
  timestamptz, timestamptz, numeric, text, numeric, uuid, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_group_with_fee_check(
  uuid, text, text, numeric, text, text, text, boolean, numeric,
  timestamptz, timestamptz, numeric, text, numeric, uuid, text
) TO authenticated, service_role;

-- M5: Ice Vault maturity queue — 1-minute transient retry backoff & only withhold
-- scheduler_seen_at when a lock is overdue by > 15 minutes
CREATE OR REPLACE FUNCTION public.service_schedule_fixed_savings()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_due record;
  v_s public.fixed_savings%ROWTYPE;
  v_wallet numeric;
  v_count integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(20261122, 21451) THEN RETURN 0; END IF;

  FOR v_due IN
    SELECT s.id, s.user_id
    FROM public.fixed_savings s
    JOIN public.profiles p ON p.id = s.user_id
    WHERE s.status = 'active'
      AND s.settlement_mode = 'wallet_ledger'
      AND s.maturity_at <= now()
      AND (s.maturity_retry_at IS NULL OR s.maturity_retry_at <= now())
    ORDER BY s.maturity_at, s.id
    LIMIT 200
    FOR UPDATE OF p SKIP LOCKED
  LOOP
    BEGIN
      SELECT wallet_balance INTO v_wallet FROM public.profiles WHERE id = v_due.user_id;
      IF public.credit_matured_wallet_savings(v_due.user_id, v_due.id, v_wallet) THEN
        v_count := v_count + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.fixed_savings
      SET maturity_retry_at = clock_timestamp() + interval '1 minute'
      WHERE id = v_due.id;
      RAISE WARNING 'Ice Vault maturity failed for lock % (SQLSTATE %)', v_due.id, SQLSTATE;
    END;
  END LOOP;

  FOR v_s IN
    SELECT s.*
    FROM public.fixed_savings s
    WHERE s.status = 'active'
      AND s.settlement_mode = 'partner_api'
      AND s.maturity_at <= now()
      AND NOT EXISTS (
        SELECT 1 FROM public.fixed_savings_jobs j
        WHERE j.savings_id = s.id AND j.operation = 'release'
      )
    ORDER BY s.maturity_at, s.id
    LIMIT 200
    FOR UPDATE SKIP LOCKED
  LOOP
    INSERT INTO public.fixed_savings_jobs (savings_id, partner_code, operation)
    VALUES (v_s.id, v_s.partner_code, 'release');
    INSERT INTO public.fixed_savings_events (savings_id, event)
    VALUES (v_s.id, 'release_requested');
    v_count := v_count + 1;
  END LOOP;

  FOR v_s IN
    SELECT s.*
    FROM public.fixed_savings s
    WHERE s.status = 'active'
      AND s.maturity_at > now()
      AND s.maturity_at <= now() + interval '24 hours'
      AND NOT EXISTS (
        SELECT 1 FROM public.fixed_savings_events e
        WHERE e.savings_id = s.id AND e.event = 'maturing'
      )
    ORDER BY s.maturity_at, s.id
    LIMIT 200
    FOR UPDATE SKIP LOCKED
  LOOP
    INSERT INTO public.fixed_savings_events (savings_id, event)
    VALUES (v_s.id, 'maturing');
    PERFORM public.notify_fixed_savings(
      v_s.user_id, v_s.id, 'fixed_savings_maturing', 'Savings matures soon',
      'Your lock is due to mature within the next 24 hours.'
    );
  END LOOP;

  -- Only withhold scheduler_seen_at if an active wallet_ledger lock is overdue by > 15 minutes (M5)
  IF NOT EXISTS (
    SELECT 1 FROM public.fixed_savings
    WHERE status = 'active'
      AND settlement_mode = 'wallet_ledger'
      AND maturity_retry_at IS NOT NULL
      AND maturity_at < clock_timestamp() - interval '15 minutes'
  ) THEN
    UPDATE public.fixed_savings_program
    SET scheduler_seen_at = clock_timestamp()
    WHERE singleton;
  END IF;

  RETURN v_count;
END;
$function$;

-- M8: Drop stale 6-arg service_apply_checkout overload (7-arg version has DEFAULT NULL for p_metadata)
DROP FUNCTION IF EXISTS public.service_apply_checkout(text, text, numeric, text, text, uuid);

-- L1: Redact raw provider_batch_issue for non-admin callers in get_bulk_transfer_batch
CREATE OR REPLACE FUNCTION public.get_bulk_transfer_batch(
  p_batch_id uuid,
  p_admin boolean DEFAULT false
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_batch public.bulk_transfer_batches%ROWTYPE;
  v_recipients jsonb;
BEGIN
  IF v_uid IS NULL OR (
    p_admin IS TRUE AND NOT EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = v_uid AND role = 'admin' AND coalesce(status, 'active') = 'active'
    )
  ) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_batch
  FROM public.bulk_transfer_batches
  WHERE id = p_batch_id
    AND (user_id = v_uid OR (p_admin IS TRUE AND authorized_at IS NOT NULL));
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT coalesce(jsonb_agg((r.item - 'account_number') || jsonb_build_object(
    'account_number', CASE
      WHEN p_admin IS NOT TRUE AND v_batch.user_id = v_uid THEN r.item->>'account_number'
      ELSE repeat(chr(8226), 6) || right(r.item->>'account_number', 4)
    END,
    'status', coalesce(t.status, 'quoted'),
    'message', CASE
      WHEN p_admin IS TRUE AND t.status = 'failed' AND f.provider_reason IS NOT NULL THEN f.provider_reason
      WHEN t.status = 'pending' AND t.metadata ? 'bulk_provider_failure'
        THEN 'This transfer is still being verified with the bank network. Your funds remain protected.'
      WHEN t.status = 'pending' AND t.metadata ? 'provider_batch_issue' THEN
        CASE
          WHEN p_admin IS TRUE THEN t.metadata->>'provider_batch_issue'
          ELSE 'This transfer is still being verified with the bank network. Your funds remain protected.'
        END
      ELSE t.metadata->>'complete_message'
    END
  ) ORDER BY r.ordinality), '[]') INTO v_recipients
  FROM jsonb_array_elements(v_batch.recipients) WITH ORDINALITY AS r(item, ordinality)
  LEFT JOIN public.transactions t ON t.bulk_batch_id = v_batch.id AND t.reference_id = r.item->>'reference'
  LEFT JOIN public.failed_transfer_reviews f ON p_admin IS TRUE AND f.reference_id = t.reference_id;

  RETURN public.bulk_transfer_batch_summary(v_batch.id) || jsonb_build_object('recipients', v_recipients);
END;
$function$;

-- L7: Log admin pricing changes to admin_audit_logs
CREATE OR REPLACE FUNCTION public.admin_update_platform_pricing(
  p_daily_free integer,
  p_friday_free boolean,
  p_withdrawal_percent numeric
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF NOT coalesce(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF p_daily_free IS NULL OR p_daily_free NOT BETWEEN 0 AND 100
    OR p_friday_free IS NULL
    OR p_withdrawal_percent IS NULL OR p_withdrawal_percent NOT BETWEEN 0 AND 99.99
    OR p_withdrawal_percent <> round(p_withdrawal_percent, 2) THEN
    RAISE EXCEPTION 'Invalid pricing values';
  END IF;

  v_before := public.get_platform_pricing();

  UPDATE public.platform_pricing
  SET daily_free_transfers = p_daily_free,
      friday_free = p_friday_free,
      group_withdrawal_percent = p_withdrawal_percent,
      updated_by = auth.uid(),
      updated_at = now()
  WHERE singleton;

  v_after := public.get_platform_pricing();

  INSERT INTO public.admin_audit_logs (admin_id, action, target_type, target_id, summary, metadata)
  VALUES (
    auth.uid(),
    'update_platform_pricing',
    'system',
    'platform_pricing',
    'Updated platform transfer and withdrawal pricing settings.',
    jsonb_build_object('before', v_before, 'after', v_after)
  );

  RETURN v_after;
END;
$function$;

COMMIT;

NOTIFY pgrst, 'reload schema';
