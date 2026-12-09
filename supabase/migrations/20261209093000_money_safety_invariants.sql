-- Migration: 20261209093000_money_safety_invariants.sql
-- Purpose: Database-enforced duplicate-payout prevention & race-condition hardening:
--   1. Partial UNIQUE indexes on public.transactions(reference_id) for group withdrawal
--      payouts (WITHDRAWAL_*), group refund payouts (REFUND_*), and manual payout
--      recovery credits (PAYOUT_RECOVERY_*).
--   2. Partial UNIQUE index on public.group_refund_requests(group_id) preventing two
--      concurrent open refund votes on the same group.
--   3. Harden service_claim_transfer_dispatch with consistent profiles->transactions
--      lock ordering and a 90-second freshness ceiling so stalled workers cannot race
--      with the 120-second unsent-transfer expiry refund.
--   4. Auto-close overdue pending withdrawal/refund votes inside create_group_refund_request,
--      create_withdrawal_request_safe, and process_instant_withdrawal so expired votes
--      never lock group balances or block valid payouts/refunds.

BEGIN;

-- 1. Database-level impossibility of duplicate withdrawal, refund, or recovery payouts
CREATE UNIQUE INDEX IF NOT EXISTS unique_withdrawal_payout_reference_idx
  ON public.transactions (reference_id)
  WHERE type = 'withdrawal' AND reference_id LIKE 'WITHDRAWAL_%';

CREATE UNIQUE INDEX IF NOT EXISTS unique_group_refund_payout_reference_idx
  ON public.transactions (reference_id)
  WHERE type = 'refund' AND reference_id LIKE 'REFUND_%';

CREATE UNIQUE INDEX IF NOT EXISTS unique_payout_recovery_credit_reference_idx
  ON public.transactions (reference_id)
  WHERE type = 'refund' AND reference_id LIKE 'PAYOUT_RECOVERY_%';

-- 2. At most one open/approved refund vote per group at any instant
CREATE UNIQUE INDEX IF NOT EXISTS one_open_group_refund_per_group_idx
  ON public.group_refund_requests (group_id)
  WHERE status IN ('pending', 'approved');

-- 3. Consistent lock order + 90s freshness ceiling on transfer dispatch claim
CREATE OR REPLACE FUNCTION public.service_claim_transfer_dispatch(p_reference text, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.transactions
  SET metadata = metadata || jsonb_build_object('dispatched_at', now()),
      updated_at = now()
  WHERE reference_id = p_reference
    AND user_id = p_user_id
    AND type = 'transfer'
    AND status = 'pending'
    AND metadata->>'dispatch_guard' = 'true'
    AND NOT (metadata ? 'dispatched_at')
    AND created_at IS NOT NULL
    AND created_at > now() - interval '90 seconds';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.service_claim_transfer_dispatch(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_claim_transfer_dispatch(text, uuid) TO service_role;

-- 4a. Auto-close overdue pending votes inside create_group_refund_request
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
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_group public.contribution_groups%ROWTYPE;
  v_pin json;
  v_voters integer;
  v_request public.group_refund_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('error', 'Sign in to request a refund.'); END IF;
  IF length(trim(coalesce(p_reason, ''))) NOT BETWEEN 20 AND 1000
    OR p_refund_type IS NULL
    OR p_refund_type NOT IN ('full', 'partial')
    OR (p_refund_type = 'partial' AND (p_percent IS NULL OR p_percent NOT BETWEEN 1 AND 100 OR p_percent <> round(p_percent, 2))) THEN
    RETURN jsonb_build_object('error', 'Enter a reason and a valid refund percentage.');
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = v_uid AND coalesce(status, 'active') = 'active' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'An active wallet is required.'); END IF;
  v_pin := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin->>'success')::boolean IS DISTINCT FROM true THEN RETURN v_pin::jsonb; END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_group.creator_id IS DISTINCT FROM v_uid
     OR coalesce(v_group.archived, false) = true
     OR coalesce(v_group.status, 'active') <> 'active'
     OR coalesce(v_group.current_amount, 0) <= 0 THEN
    RETURN jsonb_build_object('error', 'An active group with a remaining balance is required.');
  END IF;

  -- Close overdue pending votes on this locked group so expired votes cannot block valid actions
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

  SELECT count(DISTINCT user_id) INTO v_voters
  FROM public.contributors
  WHERE group_id = p_group_id AND has_voting_rights AND user_id IS NOT NULL;
  IF v_voters = 0 THEN
    RETURN jsonb_build_object('error', 'This group needs contributors with voting rights to open a refund vote.');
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

  INSERT INTO public.notifications(user_id, type, title, message, related_id)
  SELECT DISTINCT user_id, 'refund_request', 'Group refund vote opened',
    'Vote on the refund for ' || v_group.name || '.', p_group_id
  FROM public.contributors
  WHERE group_id = p_group_id AND has_voting_rights AND user_id IS NOT NULL;

  RETURN jsonb_build_object('request', to_jsonb(v_request));
END;
$$;

REVOKE ALL ON FUNCTION public.create_group_refund_request(uuid, text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_group_refund_request(uuid, text, text, numeric, text) TO authenticated, service_role;

-- 4b. Auto-close overdue pending withdrawals inside create_withdrawal_request_safe
CREATE OR REPLACE FUNCTION public.create_withdrawal_request_safe(
  p_group_id uuid,
  p_amount numeric,
  p_purpose text,
  p_pin text DEFAULT NULL::text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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

  SELECT id, name, email, status, preferences INTO v_requester
  FROM public.profiles
  WHERE id = v_uid FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Profile not found');
  END IF;

  IF COALESCE(v_requester.status, 'active') <> 'active' THEN
    RETURN json_build_object('success', false, 'error', format('Your account is currently %s.', v_requester.status));
  END IF;

  v_pin_check := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin_check->>'success')::boolean IS DISTINCT FROM true THEN RETURN v_pin_check; END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal amount must be greater than zero');
  END IF;

  IF trim(COALESCE(p_purpose, '')) = '' THEN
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

  IF COALESCE(v_group.archived, false) = true OR COALESCE(v_group.status, 'active') <> 'active' THEN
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

  SELECT COALESCE(sum(amount), 0) INTO v_pending_total
  FROM public.withdrawal_requests
  WHERE contribution_id = p_group_id
    AND status IN ('pending', 'approved');

  v_available := COALESCE(v_group.current_amount, 0) - v_pending_total;

  IF p_amount > v_available THEN
    RETURN json_build_object(
      'success', false,
      'error', format('Amount exceeds available unencumbered pool balance (%s%s).', chr(8358), to_char(GREATEST(v_available, 0), 'FM999,999,999,990.00'))
    );
  END IF;

  SELECT count(*) INTO v_eligible_voters
  FROM public.contributors
  WHERE group_id = p_group_id
    AND has_voting_rights = true
    AND user_id IS NOT NULL;

  IF v_eligible_voters = 0 THEN
    RETURN json_build_object(
      'success', false,
      'error', 'At least one contributor with verified voting rights is required before opening a withdrawal vote.'
    );
  END IF;

  v_requester_name := COALESCE(v_requester.name, v_requester.email, 'Group Admin');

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
  WHERE c.group_id = p_group_id
    AND c.has_voting_rights = true
    AND c.user_id IS NOT NULL
    AND c.user_id <> v_uid;

  RETURN json_build_object(
    'success', true,
    'id', v_request_id,
    'deadline', v_deadline,
    'eligible_voters', v_eligible_voters
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_withdrawal_request_safe(uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_withdrawal_request_safe(uuid, numeric, text, text) TO service_role;

-- 4c. Auto-close overdue pending withdrawals inside process_instant_withdrawal
CREATE OR REPLACE FUNCTION public.process_instant_withdrawal(
  p_group_id uuid,
  p_admin_id uuid,
  p_amount numeric,
  p_purpose text,
  p_pin text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_group record;
  v_admin record;
  v_group_balance numeric := 0;
  v_admin_balance_before numeric := 0;
  v_admin_balance_after numeric := 0;
  v_fee numeric;
  v_net numeric;
  v_transaction_id uuid;
BEGIN
  IF auth.uid() IS NULL AND coalesce(auth.role(), current_user) <> 'service_role' THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_admin_id AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized withdrawal requester';
  END IF;

  IF p_amount IS NULL OR p_amount < 0.01 OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'Withdrawal amount must be greater than zero';
  END IF;

  SELECT id, wallet_balance, status, preferences INTO v_admin
  FROM public.profiles
  WHERE id = p_admin_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Admin profile not found';
  END IF;

  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Group not found';
  END IF;

  IF v_group.enable_voting_rights IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'This group requires voting approval for withdrawals';
  END IF;

  IF v_group.creator_id IS DISTINCT FROM p_admin_id THEN
    RAISE EXCEPTION 'Only group admin can withdraw funds';
  END IF;

  IF COALESCE(v_group.archived, false) = true OR COALESCE(v_group.status, 'active') <> 'active' THEN
    RAISE EXCEPTION 'Cannot withdraw while group is %', CASE WHEN v_group.archived THEN 'archived' ELSE v_group.status END;
  END IF;

  UPDATE public.withdrawal_requests
  SET status = 'rejected', updated_at = now()
  WHERE contribution_id = p_group_id AND status = 'pending' AND deadline <= clock_timestamp();

  v_group_balance := COALESCE(v_group.current_amount, 0);
  IF v_group_balance - (
    SELECT coalesce(sum(amount), 0)
    FROM public.withdrawal_requests
    WHERE contribution_id = p_group_id AND status IN ('pending', 'approved')
  ) < p_amount THEN
    RAISE EXCEPTION 'Insufficient group balance';
  END IF;

  IF COALESCE(v_admin.status, 'active') <> 'active' THEN
    RAISE EXCEPTION 'Your account is currently % and cannot withdraw funds', v_admin.status;
  END IF;

  v_admin_balance_before := COALESCE(v_admin.wallet_balance, 0);
  v_fee := (public.group_withdrawal_fee(p_group_id, p_amount)->>'fee')::numeric;
  v_net := p_amount - v_fee;
  v_admin_balance_after := v_admin_balance_before + v_net;

  UPDATE public.contribution_groups
  SET current_amount = v_group_balance - p_amount,
      updated_at = now()
  WHERE id = p_group_id;

  UPDATE public.profiles
  SET wallet_balance = v_admin_balance_after,
      updated_at = now()
  WHERE id = p_admin_id;

  INSERT INTO public.transactions (
    user_id, contribution_id, type, amount, description, status,
    payment_method, reference_id, balance_before, balance_after, metadata
  ) VALUES (
    p_admin_id, p_group_id, 'withdrawal', v_net,
    'Instant withdrawal: ' || trim(COALESCE(p_purpose, '')), 'completed', 'wallet',
    'INSTANT_WITHDRAWAL_' || replace(p_group_id::text, '-', '') || '_' || gen_random_uuid()::text,
    v_admin_balance_before, v_admin_balance_after,
    jsonb_build_object(
      'group_id', p_group_id,
      'purpose', p_purpose,
      'withdrawal_type', 'instant_no_voting',
      'pin_verified', true, 'gross_amount', p_amount, 'fee', v_fee, 'net_amount', v_net
    )
  ) RETURNING id INTO v_transaction_id;

  IF v_fee > 0 THEN
    INSERT INTO public.platform_fee_ledger (transaction_id, source, amount)
    VALUES (v_transaction_id, 'group_withdrawal', v_fee);
  END IF;

  INSERT INTO public.notifications (user_id, type, title, message, related_id, is_read)
  VALUES (
    p_admin_id,
    'wallet_credit',
    'Withdrawal Credited',
    format('%s%s withdrawn from "%s" and added to your wallet.', chr(8358), to_char(v_net, 'FM999,999,999,990.00'), v_group.name),
    p_group_id,
    false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.process_instant_withdrawal(uuid, uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_instant_withdrawal(uuid, uuid, numeric, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
