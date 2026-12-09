-- Migration: 20261209143000_outside_bank_transfers_scale_and_utf8.sql
-- Purpose:
--   1. Raise list_group_bank_transfer_assignments cap from 100 to 500 for large groups
--      (paired with search + pagination in PendingBankTransfers.tsx).
--   2. Fix UTF-8 apostrophe encoding in assign_group_bank_transfer validation message.

BEGIN;

CREATE OR REPLACE FUNCTION public.list_group_bank_transfer_assignments(p_group_id uuid)
RETURNS TABLE(
  id uuid,
  amount numeric,
  sender_name text,
  sender_bank text,
  reference_id text,
  created_at timestamp with time zone,
  verification_status text
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT (coalesce(public.is_admin(), false) OR EXISTS (
    SELECT 1 FROM public.contribution_groups g WHERE g.id = p_group_id AND g.creator_id = auth.uid()
  )) THEN
    RAISE EXCEPTION 'Group administrator access required';
  END IF;
  RETURN QUERY SELECT e.id, e.amount, e.sender_name, e.sender_bank, e.reference_id, e.created_at, e.verification_status
  FROM public.external_payment_tracks e JOIN public.transactions t ON t.id = e.transaction_id
  WHERE e.group_id = p_group_id AND e.source_channel = 'group_bank_transfer' AND e.contribution_assigned_at IS NULL
    AND e.verification_status <> 'blocked' AND t.status = 'completed' AND t.type = 'contribution' AND t.contribution_id = p_group_id
    AND t.amount = e.amount AND t.reference_id = e.reference_id
    AND public.unassigned_group_bank_contributor(e.group_id, e.reference_id, e.amount, e.sender_name, e.created_at) IS NOT NULL
  ORDER BY e.created_at DESC LIMIT 500;
END;
$function$;

CREATE OR REPLACE FUNCTION public.assign_group_bank_transfer(p_payment_id uuid, p_account text, p_grant_vote boolean)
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
BEGIN
  IF auth.uid() IS NULL OR v_account IS NULL OR v_account = '' OR p_grant_vote IS NULL THEN
    RAISE EXCEPTION 'Select a payment and enter a registered member''s email or user ID';
  END IF;
  SELECT * INTO v_payment FROM public.external_payment_tracks WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_payment.source_channel <> 'group_bank_transfer' OR v_payment.group_id IS NULL THEN
    RAISE EXCEPTION 'Confirmed outside bank transfer not found';
  END IF;
  SELECT * INTO v_group FROM public.contribution_groups WHERE id = v_payment.group_id;
  IF NOT FOUND OR (v_group.creator_id IS DISTINCT FROM auth.uid() AND NOT coalesce(public.is_admin(), false)) THEN
    RAISE EXCEPTION 'Group administrator access required';
  END IF;
  IF v_payment.contribution_assigned_at IS NOT NULL THEN RAISE EXCEPTION 'This transfer is already assigned'; END IF;
  IF v_payment.verification_status = 'blocked'
    OR (v_payment.verification_status = 'flagged' AND NOT coalesce(public.is_admin(), false)) THEN
    RAISE EXCEPTION 'This payment needs platform review before it can be assigned';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.transactions WHERE id = v_payment.transaction_id AND type = 'contribution' AND status = 'completed'
      AND contribution_id = v_group.id AND amount = v_payment.amount AND reference_id = v_payment.reference_id
  ) THEN RAISE EXCEPTION 'This transfer has no matching completed contribution'; END IF;

  IF v_account ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    SELECT p.id INTO v_recipient FROM public.profiles p JOIN auth.users u ON p.id = u.id
    WHERE p.id = v_account::uuid AND coalesce(p.status, 'active') = 'active' AND u.email_confirmed_at IS NOT NULL FOR KEY SHARE OF p;
  ELSE
    SELECT p.id INTO v_recipient FROM public.profiles p JOIN auth.users u ON p.id = u.id
    WHERE lower(u.email) = v_account AND coalesce(p.status, 'active') = 'active' AND u.email_confirmed_at IS NOT NULL FOR KEY SHARE OF p;
  END IF;
  IF v_recipient IS NULL THEN RAISE EXCEPTION 'The contributor must register and verify their email before this transfer can be assigned'; END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = v_payment.group_id FOR UPDATE;
  IF NOT FOUND OR (v_group.creator_id IS DISTINCT FROM auth.uid() AND NOT coalesce(public.is_admin(), false)) THEN
    RAISE EXCEPTION 'Group administrator access required';
  END IF;

  v_anonymous_id := public.unassigned_group_bank_contributor(
    v_group.id, v_payment.reference_id, v_payment.amount, v_payment.sender_name, v_payment.created_at
  );
  IF v_anonymous_id IS NULL THEN
    RAISE EXCEPTION 'No matching unassigned contributor was found. This transfer may already be linked.';
  END IF;
  DELETE FROM public.contributors WHERE id = v_anonymous_id AND user_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'This transfer has already been linked'; END IF;
  INSERT INTO public.contributors
    (group_id, user_id, amount, total_contributed, contribution_count, has_voting_rights, join_method, anonymous, last_contribution_at)
  VALUES (v_group.id, v_recipient, v_payment.amount, v_payment.amount, 1, p_grant_vote, 'verified_bank_transfer', false, now())
  ON CONFLICT (group_id, user_id) DO UPDATE
  SET amount = coalesce(public.contributors.amount, 0) + EXCLUDED.amount,
    total_contributed = coalesce(public.contributors.total_contributed, 0) + EXCLUDED.total_contributed,
    contribution_count = coalesce(public.contributors.contribution_count, 0) + 1,
    has_voting_rights = coalesce(public.contributors.has_voting_rights, false) OR EXCLUDED.has_voting_rights,
    last_contribution_at = now(), updated_at = now();
  UPDATE public.transactions SET user_id = v_recipient,
    metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('requiresVerification', false, 'votingRightsGranted', p_grant_vote),
    updated_at = now() WHERE id = v_payment.transaction_id;
  UPDATE public.external_payment_tracks SET assigned_contributor_id = v_recipient, contribution_assigned_at = now(),
    user_id = v_recipient, verification_status = 'verified', reviewed_by = auth.uid(), reviewed_at = now()
  WHERE id = p_payment_id;
  INSERT INTO public.notifications (user_id, type, title, message, related_id)
  VALUES (v_recipient, 'contribution_verified', 'Bank contribution verified',
    'Your bank contribution to ' || v_group.name || ' was linked to your account.', v_group.id);
END;
$function$;

COMMIT;
