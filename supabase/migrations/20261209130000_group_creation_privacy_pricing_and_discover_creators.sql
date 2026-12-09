-- Migration: 20261209130000_group_creation_privacy_pricing_and_discover_creators.sql
-- Purpose:
--   1. Enforce privacy-tiered group creation pricing to prevent Discover spam/abuse:
--      - First 3 free groups are PRIVATE ONLY (hidden from Discover).
--      - Creating a PRIVATE group after using all 3 free private groups costs ₦500.
--      - Creating a PUBLIC group (listed on Discover) ALWAYS costs ₦1,000 (and does NOT consume a free private slot).
--   2. Prevent non-admin users from flipping an existing group's privacy from private -> public after creation.
--   3. Provide a safe SECURITY DEFINER RPC (get_public_group_creators) so Discover shows the creator's
--      name, profile photo (preferences->>'profileImage'), verified organizer badge, and contributor count
--      for both guest (anon) and authenticated visitors without exposing private profile fields.

BEGIN;

-- 1. Update eligibility helper to expose private vs public fees clearly
CREATE OR REPLACE FUNCTION public.group_creation_eligibility_internal(p_user_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_free_remaining integer;
  v_total_created integer;
  v_bvn text;
  v_status text;
  v_bvn_verified boolean;
  v_account_active boolean;
  v_can_create_free_private boolean;
  v_private_paid_fee numeric := 500;
  v_public_fee numeric := 1000;
  v_private_fee numeric;
  v_recent_24h integer := 0;
BEGIN
  SELECT
    COALESCE(groups_created_free_remaining, 0),
    COALESCE(groups_created_count, 0),
    bvn,
    COALESCE(status, 'active')
  INTO v_free_remaining, v_total_created, v_bvn, v_status
  FROM public.profiles
  WHERE id = p_user_id;

  v_bvn_verified := v_bvn IS NOT NULL AND trim(v_bvn) ~ '^[0-9]{11}$';
  v_account_active := v_status = 'active';
  v_can_create_free_private := v_free_remaining > 0;
  v_private_fee := CASE WHEN v_can_create_free_private THEN 0 ELSE v_private_paid_fee END;

  SELECT count(*) INTO v_recent_24h
  FROM public.contribution_groups
  WHERE creator_id = p_user_id
    AND created_at >= now() - interval '24 hours';

  RETURN json_build_object(
    'bvn_verified', v_bvn_verified,
    'account_active', v_account_active,
    'account_status', v_status,
    'recent_24h_count', v_recent_24h,
    'can_create_group', v_bvn_verified AND v_account_active AND v_recent_24h < 3,
    'can_create_free', v_can_create_free_private,
    'can_create_free_private', v_can_create_free_private,
    'free_remaining', v_free_remaining,
    'total_created', v_total_created,
    'creation_fee', v_private_fee,
    'private_creation_fee', v_private_fee,
    'private_paid_fee', v_private_paid_fee,
    'public_creation_fee', v_public_fee,
    'message', CASE
      WHEN NOT v_account_active THEN format('Your account is currently %s and cannot create groups.', v_status)
      WHEN NOT v_bvn_verified THEN 'BVN verification is required before creating a group pool.'
      WHEN v_recent_24h >= 3 THEN 'Daily group creation safety limit reached (max 3 pools per 24 hours).'
      WHEN v_can_create_free_private THEN format('You have %s free private group(s) remaining. Public Discover groups cost ₦%s.', v_free_remaining, v_public_fee)
      ELSE format('Private groups cost ₦%s (all 3 free private groups used). Public Discover groups cost ₦%s.', v_private_paid_fee, v_public_fee)
    END
  );
END;
$function$;

-- 2. Update internal group creation RPC: Private free (first 3) -> ₦500 after; Public ALWAYS ₦1,000
CREATE OR REPLACE FUNCTION public.create_group_with_fee_internal(
  p_user_id uuid,
  p_name text,
  p_description text,
  p_target_amount numeric,
  p_category text,
  p_frequency text,
  p_privacy text DEFAULT 'private'::text,
  p_enable_voting_rights boolean DEFAULT true,
  p_contribution_amount numeric DEFAULT NULL::numeric,
  p_start_date timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_end_date timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_voting_threshold numeric DEFAULT 60,
  p_cover_image_url text DEFAULT NULL::text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_free_remaining integer;
  v_new_free_remaining integer;
  v_wallet_balance numeric;
  v_balance_after numeric;
  v_bvn text;
  v_status text;
  v_role text;
  v_recent_24h integer := 0;
  v_privacy text;
  v_private_paid_fee numeric := 500;
  v_public_fee numeric := 1000;
  v_charged_fee numeric := 0;
  v_group_id uuid;
  v_transaction_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id AND NOT public.is_admin() THEN
    RETURN json_build_object('success', false, 'error', 'Unauthorized user context');
  END IF;

  v_privacy := lower(trim(COALESCE(p_privacy, 'private')));
  IF v_privacy NOT IN ('public', 'private') THEN
    RETURN json_build_object('success', false, 'error', 'Invalid group privacy setting. Choose public or private.');
  END IF;

  SELECT
    COALESCE(groups_created_free_remaining, 0),
    COALESCE(wallet_balance, 0),
    bvn,
    COALESCE(status, 'active'),
    COALESCE(role, 'user')
  INTO v_free_remaining, v_wallet_balance, v_bvn, v_status, v_role
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'User profile not found');
  END IF;

  IF v_status <> 'active' THEN
    RETURN json_build_object(
      'success', false,
      'code', 'ACCOUNT_RESTRICTED',
      'error', format('Your account is currently %s. Group creation is disabled.', v_status)
    );
  END IF;

  IF v_bvn IS NULL OR trim(v_bvn) !~ '^[0-9]{11}$' THEN
    RETURN json_build_object(
      'success', false,
      'code', 'BVN_REQUIRED',
      'error', 'BVN verification is required before creating a group pool (AML/KYC policy).'
    );
  END IF;

  SELECT count(*) INTO v_recent_24h
  FROM public.contribution_groups
  WHERE creator_id = p_user_id
    AND created_at >= now() - interval '24 hours';

  IF v_role <> 'admin' AND v_recent_24h >= 3 THEN
    INSERT INTO public.aml_alerts (
      alert_key, user_id, alert_type, severity, risk_score, amount, title, description, evidence
    ) VALUES (
      'group_churn:' || p_user_id::text || ':' || to_char(now(), 'YYYY-MM-DD'),
      p_user_id,
      'rapid_group_churn',
      'high',
      79,
      COALESCE(p_target_amount, 0),
      'Rapid Group Pool Creation Attempt',
      'User attempted to create more than 3 group pools within 24 hours (blocked by AML guard).',
      jsonb_build_object('recent_24h_count', v_recent_24h, 'attempted_name', p_name, 'target_amount', p_target_amount, 'privacy', v_privacy)
    ) ON CONFLICT (alert_key) DO NOTHING;

    RETURN json_build_object(
      'success', false,
      'code', 'GROUP_RATE_LIMIT',
      'error', 'Safety limit reached: you can create up to 3 group pools per 24 hours.'
    );
  END IF;

  -- Authoritative pricing:
  -- Public Discover pool = ₦1,000 ALWAYS (does not consume free private slots)
  -- Private pool = Free for first 3, then ₦500 each
  IF v_privacy = 'public' THEN
    v_charged_fee := v_public_fee;
    v_new_free_remaining := v_free_remaining;
  ELSIF v_free_remaining > 0 THEN
    v_charged_fee := 0;
    v_new_free_remaining := GREATEST(v_free_remaining - 1, 0);
  ELSE
    v_charged_fee := v_private_paid_fee;
    v_new_free_remaining := 0;
  END IF;

  IF v_charged_fee > 0 THEN
    IF v_wallet_balance < v_charged_fee THEN
      RETURN json_build_object(
        'success', false,
        'error', 'Insufficient balance',
        'message', format(
          'You need ₦%s in your wallet to create a %s group. Current balance: ₦%s.',
          v_charged_fee,
          v_privacy,
          v_wallet_balance
        ),
        'required_amount', v_charged_fee,
        'current_balance', v_wallet_balance,
        'privacy', v_privacy
      );
    END IF;

    v_balance_after := v_wallet_balance - v_charged_fee;

    UPDATE public.profiles
    SET wallet_balance = v_balance_after,
        updated_at = now()
    WHERE id = p_user_id;

    INSERT INTO public.transactions (
      user_id, type, amount, description, status, payment_method, reference_id, balance_before, balance_after, metadata
    ) VALUES (
      p_user_id,
      'withdrawal',
      v_charged_fee,
      CASE
        WHEN v_privacy = 'public' THEN 'Public group creation fee for: ' || p_name
        ELSE 'Private group creation fee for: ' || p_name
      END,
      'completed',
      'wallet',
      'GROUP_FEE_' || gen_random_uuid()::text,
      v_wallet_balance,
      v_balance_after,
      jsonb_build_object('group_privacy', v_privacy, 'fee_type', 'group_creation')
    ) RETURNING id INTO v_transaction_id;
  END IF;

  INSERT INTO public.contribution_groups (
    name, description, target_amount, contribution_amount, category, frequency,
    start_date, end_date, creator_id, privacy, status, enable_voting_rights,
    voting_threshold, cover_image_url
  ) VALUES (
    p_name, p_description, p_target_amount, p_contribution_amount, p_category, p_frequency,
    COALESCE(p_start_date, now()), p_end_date, p_user_id, v_privacy, 'active',
    p_enable_voting_rights, p_voting_threshold, NULLIF(trim(COALESCE(p_cover_image_url, '')), '')
  ) RETURNING id INTO v_group_id;

  UPDATE public.profiles
  SET
    groups_created_count = COALESCE(groups_created_count, 0) + 1,
    groups_created_free_remaining = v_new_free_remaining,
    updated_at = now()
  WHERE id = p_user_id;

  RETURN json_build_object(
    'success', true,
    'group_id', v_group_id,
    'privacy', v_privacy,
    'fee_charged', v_charged_fee,
    'free_remaining', v_new_free_remaining,
    'transaction_id', v_transaction_id,
    'message', CASE
      WHEN v_charged_fee = 0 THEN 'Private group created successfully (free)'
      WHEN v_privacy = 'public' THEN format('Public group created successfully (₦%s charged)', v_charged_fee)
      ELSE format('Private group created successfully (₦%s charged)', v_charged_fee)
    END
  );

EXCEPTION
  WHEN OTHERS THEN
    RETURN json_build_object('success', false, 'error', SQLERRM);
END;
$function$;

-- 3. Update outer fee-check & idempotency wrapper to verify privacy-based fee (₦0 / ₦500 / ₦1,000)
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
  p_start_date timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_end_date timestamp with time zone DEFAULT NULL::timestamp with time zone,
  p_voting_threshold numeric DEFAULT 60,
  p_cover_image_url text DEFAULT NULL::text,
  p_expected_fee numeric DEFAULT 0,
  p_request_id uuid DEFAULT NULL::uuid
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
  v_result json;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Sign in to create a group for your account' USING ERRCODE='42501';
  END IF;

  v_privacy := lower(trim(COALESCE(p_privacy, 'private')));
  IF v_privacy NOT IN ('public', 'private') THEN
    RETURN json_build_object('success', false, 'error', 'Invalid group privacy setting. Choose public or private.');
  END IF;

  -- Serialize quota reads, consent checks and retries on the same wallet lock used by the debit.
  SELECT COALESCE(groups_created_free_remaining, 0) INTO v_free_remaining
  FROM public.profiles WHERE id = p_user_id FOR UPDATE;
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
        WHEN v_privacy = 'public' THEN 'Public Discover groups require a ₦1,000 creation fee. Please confirm before continuing.'
        ELSE 'Review the current group creation fee before continuing.'
      END
    );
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
    INSERT INTO public.platform_fee_ledger(transaction_id, source, amount)
    VALUES ((v_result->>'transaction_id')::uuid, 'group_creation', v_expected_fee);
  END IF;

  IF p_request_id IS NOT NULL THEN
    INSERT INTO public.group_creation_requests(user_id, request_id, payload_hash, result)
    VALUES (p_user_id, p_request_id, v_payload_hash, v_result);
  END IF;

  RETURN v_result;
END;
$function$;

-- 4. Lock group privacy against post-creation bypass (prevents creating a free private group then flipping it to public)
CREATE OR REPLACE FUNCTION public.guard_group_finance_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF current_user NOT IN ('anon','authenticated') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.current_amount, 0) <> 0 OR NEW.creator_id IS DISTINCT FROM auth.uid()
      OR NEW.account_number IS NOT NULL OR NEW.account_reference IS NOT NULL THEN
      RAISE EXCEPTION 'Financial group fields are managed by CollectiPay';
    END IF;
  ELSIF NEW.current_amount IS DISTINCT FROM OLD.current_amount
    OR NEW.creator_id IS DISTINCT FROM OLD.creator_id
    OR NEW.account_number IS DISTINCT FROM OLD.account_number
    OR NEW.account_reference IS DISTINCT FROM OLD.account_reference
    OR NEW.account_name IS DISTINCT FROM OLD.account_name
    OR NEW.bank_name IS DISTINCT FROM OLD.bank_name
    OR NEW.account_details IS DISTINCT FROM OLD.account_details
    OR NEW.category IS DISTINCT FROM OLD.category
    OR NEW.enable_voting_rights IS DISTINCT FROM OLD.enable_voting_rights
    OR NEW.voting_threshold IS DISTINCT FROM OLD.voting_threshold
    OR (NEW.privacy IS DISTINCT FROM OLD.privacy AND NOT coalesce(public.is_admin(), false))
    OR ((NEW.status IS DISTINCT FROM OLD.status OR NEW.archived IS DISTINCT FROM OLD.archived
      OR NEW.archived_by IS DISTINCT FROM OLD.archived_by OR NEW.archived_at IS DISTINCT FROM OLD.archived_at)
      AND NOT coalesce(public.is_admin(), false)) THEN
    RAISE EXCEPTION 'Financial group fields are managed by CollectiPay';
  END IF;
  RETURN NEW;
END;
$function$;

-- 5. Safe public Discover creator directory RPC (name + profile photo + verified organizer + contributor count)
CREATE OR REPLACE FUNCTION public.get_public_group_creators(p_group_ids uuid[])
RETURNS TABLE (
  group_id uuid,
  creator_name text,
  creator_avatar text,
  is_verified_organizer boolean,
  organizer_badge_label text,
  contributor_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF p_group_ids IS NULL OR coalesce(array_length(p_group_ids, 1), 0) = 0 THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    g.id AS group_id,
    COALESCE(NULLIF(btrim(p.name), ''), 'Community organizer') AS creator_name,
    NULLIF(btrim(p.preferences->>'profileImage'), '') AS creator_avatar,
    COALESCE(p.is_verified_organizer, false) AS is_verified_organizer,
    NULLIF(btrim(p.organizer_badge_label), '') AS organizer_badge_label,
    (
      SELECT count(*)::integer
      FROM public.contributors c
      WHERE c.group_id = g.id
    ) AS contributor_count
  FROM public.contribution_groups g
  LEFT JOIN public.profiles p ON p.id = g.creator_id
  WHERE g.id = ANY(p_group_ids[1:50])
    AND g.privacy = 'public'
    AND coalesce(g.archived, false) = false;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_public_group_creators(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_group_creators(uuid[]) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
