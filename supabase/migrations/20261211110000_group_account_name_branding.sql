-- Migration: 20261211110000_group_account_name_branding.sql
-- Purpose: Persist the branded "<Group Title> - CollectiPay" narration as
--          contribution_groups.account_name when linking a confirmed group
--          virtual account, so the in-app bank card matches the Flutterwave/NIBSS name.

BEGIN;

CREATE OR REPLACE FUNCTION public.service_save_group_bank_account(
  p_user_id uuid,
  p_group_id uuid,
  p_account jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_group public.contribution_groups%ROWTYPE;
  v_account_name text;
BEGIN
  SELECT * INTO v_group FROM public.contribution_groups
    WHERE id = p_group_id
      AND creator_id = p_user_id
      AND coalesce(status, 'active') = 'active'
      AND NOT coalesce(archived, false)
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'An active owned group is required';
  END IF;

  IF coalesce(v_group.account_number, '') ~ '^[0-9]{10}$' THEN
    RETURN coalesce(v_group.account_details, '{}') || jsonb_build_object(
      'account_number', v_group.account_number,
      'bank_name', v_group.bank_name,
      'account_name', coalesce(nullif(trim(v_group.account_name), ''), v_group.name),
      'order_ref', v_group.account_reference
    );
  END IF;

  IF coalesce(p_account->>'account_number', '') !~ '^[0-9]{10}$'
    OR nullif(trim(p_account->>'bank_name'), '') IS NULL
    OR coalesce(p_account->>'order_ref', p_account->>'flw_ref', '') = '' THEN
    RAISE EXCEPTION 'Provider details are incomplete';
  END IF;

  v_account_name := coalesce(nullif(trim(p_account->>'account_name'), ''), v_group.name);

  UPDATE public.contribution_groups
  SET account_number = p_account->>'account_number',
      bank_name = p_account->>'bank_name',
      account_reference = coalesce(p_account->>'order_ref', p_account->>'flw_ref'),
      account_name = v_account_name,
      account_details = p_account || jsonb_build_object('account_name', v_account_name),
      updated_at = now()
  WHERE id = p_group_id;

  RETURN p_account || jsonb_build_object('account_name', v_account_name);
END;
$function$;

REVOKE ALL ON FUNCTION public.service_save_group_bank_account(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_save_group_bank_account(uuid, uuid, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
