-- ============================================================================
-- Migration: 20261210110000_adashe_pricing_and_admin_controls.sql
-- Purpose:
--   1. Separate Adashe circle creation pricing: 1 free Adashe circle per user
--      (configurable in platform_pricing), then NGN 1,000 per Adashe circle
--      (without consuming standard private groups' 3 free slots).
--   2. Enable Adashe cycle payout fee at 1% by default (configurable toggle,
--      percentage, and optional cap in Super Admin -> Pricing settings; 0 cap = uncapped).
--   3. Expose Adashe payout revenue & settings in admin_platform_pricing_report
--      and admin_save_transfer_pricing, and surface Adashe eligibility/fee policy
--      in group_creation_eligibility_internal.
--   4. Fix fee_cap = 0 uncapped edge case in internal_execute_adashe_cycle_payout
--      and clean UTF-8 punctuation in notification messages.
-- ============================================================================

BEGIN;

-- 1. Extend platform_pricing with configurable Adashe creation & payout fee policy
ALTER TABLE public.platform_pricing
  ADD COLUMN IF NOT EXISTS adashe_free_circles_limit integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS adashe_creation_fee numeric(10,2) NOT NULL DEFAULT 1000.00;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'platform_pricing_adashe_free_limit_check'
  ) THEN
    ALTER TABLE public.platform_pricing
      ADD CONSTRAINT platform_pricing_adashe_free_limit_check
      CHECK (adashe_free_circles_limit BETWEEN 0 AND 10);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'platform_pricing_adashe_creation_fee_check'
  ) THEN
    ALTER TABLE public.platform_pricing
      ADD CONSTRAINT platform_pricing_adashe_creation_fee_check
      CHECK (adashe_creation_fee BETWEEN 0 AND 50000 AND adashe_creation_fee = round(adashe_creation_fee, 2));
  END IF;
END $$;

-- Set production defaults requested:
--   - First 1 Adashe circle free, then NGN 1,000
--   - Adashe payout/withdrawal fee enabled at 1% (cap NGN 2,500; admin can adjust or set cap to 0 for uncapped)
UPDATE public.platform_pricing
SET
  adashe_free_circles_limit = 1,
  adashe_creation_fee = 1000.00,
  adashe_payout_fees_enabled = true,
  adashe_payout_percent = 1.00,
  adashe_payout_fee_cap = coalesce(NULLIF(adashe_payout_fee_cap, 0), 2500.00),
  updated_at = now()
WHERE singleton;

-- 2. Update admin_save_transfer_pricing to support Adashe pricing settings cleanly
CREATE OR REPLACE FUNCTION public.admin_save_transfer_pricing(p_settings jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_current public.platform_pricing%ROWTYPE;
  v_daily integer := (p_settings->>'daily_free_transfers')::integer;
  v_friday boolean := (p_settings->>'friday_free')::boolean;
  v_bank boolean := (p_settings->>'bank_transfer_fees_enabled')::boolean;
  v_group boolean := (p_settings->>'group_withdrawal_fees_enabled')::boolean;
  v_small numeric := (p_settings->>'bank_transfer_small_fee')::numeric;
  v_large numeric := (p_settings->>'bank_transfer_large_fee')::numeric;
  v_threshold numeric := (p_settings->>'bank_transfer_threshold')::numeric;
  v_percent numeric := (p_settings->>'group_withdrawal_percent')::numeric;
  v_adashe_payout_enabled boolean;
  v_adashe_payout_percent numeric;
  v_adashe_payout_cap numeric;
  v_adashe_free_limit integer;
  v_adashe_creation_fee numeric;
BEGIN
  IF NOT coalesce(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;

  SELECT * INTO v_current FROM public.platform_pricing WHERE singleton FOR UPDATE;

  v_adashe_payout_enabled := coalesce((p_settings->>'adashe_payout_fees_enabled')::boolean, v_current.adashe_payout_fees_enabled);
  v_adashe_payout_percent := coalesce((p_settings->>'adashe_payout_percent')::numeric, v_current.adashe_payout_percent);
  v_adashe_payout_cap := coalesce((p_settings->>'adashe_payout_fee_cap')::numeric, v_current.adashe_payout_fee_cap);
  v_adashe_free_limit := coalesce((p_settings->>'adashe_free_circles_limit')::integer, v_current.adashe_free_circles_limit);
  v_adashe_creation_fee := coalesce((p_settings->>'adashe_creation_fee')::numeric, v_current.adashe_creation_fee);

  IF v_daily IS NULL OR v_daily NOT BETWEEN 0 AND 100
    OR v_friday IS NULL OR v_bank IS NULL OR v_group IS NULL
    OR v_small IS NULL OR v_small NOT BETWEEN 0 AND 500000 OR v_small <> round(v_small, 2)
    OR v_large IS NULL OR v_large NOT BETWEEN 0 AND 500000 OR v_large <> round(v_large, 2)
    OR v_threshold IS NULL OR v_threshold NOT BETWEEN 100 AND 500000 OR v_threshold <> round(v_threshold, 2)
    OR v_percent IS NULL OR v_percent NOT BETWEEN 0 AND 99.99 OR v_percent <> round(v_percent, 2)
    OR v_adashe_payout_enabled IS NULL
    OR v_adashe_payout_percent IS NULL OR v_adashe_payout_percent NOT BETWEEN 0 AND 10.00 OR v_adashe_payout_percent <> round(v_adashe_payout_percent, 2)
    OR v_adashe_payout_cap IS NULL OR v_adashe_payout_cap NOT BETWEEN 0 AND 500000 OR v_adashe_payout_cap <> round(v_adashe_payout_cap, 2)
    OR v_adashe_free_limit IS NULL OR v_adashe_free_limit NOT BETWEEN 0 AND 10
    OR v_adashe_creation_fee IS NULL OR v_adashe_creation_fee NOT BETWEEN 0 AND 50000 OR v_adashe_creation_fee <> round(v_adashe_creation_fee, 2)
  THEN
    RAISE EXCEPTION 'Enter valid pricing amounts and limits';
  END IF;

  UPDATE public.platform_pricing
  SET
    daily_free_transfers = v_daily,
    friday_free = v_friday,
    group_withdrawal_percent = v_percent,
    bank_transfer_fees_enabled = v_bank,
    group_withdrawal_fees_enabled = v_group,
    bank_transfer_small_fee = v_small,
    bank_transfer_large_fee = v_large,
    bank_transfer_threshold = v_threshold,
    adashe_payout_fees_enabled = v_adashe_payout_enabled,
    adashe_payout_percent = v_adashe_payout_percent,
    adashe_payout_fee_cap = v_adashe_payout_cap,
    adashe_free_circles_limit = v_adashe_free_limit,
    adashe_creation_fee = v_adashe_creation_fee,
    updated_at = now(),
    updated_by = auth.uid()
  WHERE singleton;

  INSERT INTO public.admin_audit_logs (admin_id, action, target_type, summary, metadata)
  VALUES (
    auth.uid(),
    'update_transfer_pricing',
    'system',
    'Updated bank transfer, group withdrawal, and Adashe fee settings',
    jsonb_build_object(
      'adashe_payout_fees_enabled', v_adashe_payout_enabled,
      'adashe_payout_percent', v_adashe_payout_percent,
      'adashe_payout_fee_cap', v_adashe_payout_cap,
      'adashe_free_circles_limit', v_adashe_free_limit,
      'adashe_creation_fee', v_adashe_creation_fee
    )
  );

  RETURN public.get_platform_pricing();
END;
$$;

-- 3. Update admin_platform_pricing_report to include Adashe payout fee revenue
CREATE OR REPLACE FUNCTION public.admin_platform_pricing_report()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_revenue jsonb;
  v_recent_creation_fees jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Active admin access required' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'bank_transfer', coalesce(sum(amount) FILTER (WHERE source = 'bank_transfer'), 0),
    'group_withdrawal', coalesce(sum(amount) FILTER (WHERE source = 'group_withdrawal'), 0),
    'group_creation', coalesce(sum(amount) FILTER (WHERE source = 'group_creation'), 0),
    'group_creation_count', count(*) FILTER (WHERE source = 'group_creation'),
    'adashe_payout', coalesce(sum(amount) FILTER (WHERE source = 'adashe_payout'), 0),
    'adashe_payout_count', count(*) FILTER (WHERE source = 'adashe_payout'),
    'last_30_days', coalesce(sum(amount) FILTER (WHERE earned_at >= now() - interval '30 days'), 0),
    'total', coalesce(sum(amount), 0)
  ) INTO v_revenue
  FROM public.platform_fee_ledger;

  SELECT coalesce(jsonb_agg(to_jsonb(fees) ORDER BY earned_at DESC, transaction_id DESC), '[]'::jsonb)
  INTO v_recent_creation_fees
  FROM (
    SELECT
      l.transaction_id,
      l.amount,
      l.earned_at,
      regexp_replace(t.description, '^(Group creation fee for: |Private Adashe circle creation fee for: )', '') AS group_name
    FROM public.platform_fee_ledger l
    JOIN public.transactions t ON t.id = l.transaction_id
    WHERE l.source = 'group_creation'
    ORDER BY l.earned_at DESC, l.transaction_id DESC
    LIMIT 10
  ) fees;

  RETURN jsonb_build_object(
    'pricing', public.get_platform_pricing(),
    'revenue', v_revenue,
    'recent_group_creation_fees', v_recent_creation_fees
  );
END;
$$;

-- 4. Update group_creation_eligibility_internal to expose separate Adashe quota & fee policy
CREATE OR REPLACE FUNCTION public.group_creation_eligibility_internal(p_user_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
  v_pricing public.platform_pricing%ROWTYPE;
  v_adashe_free_limit integer := 1;
  v_adashe_paid_fee numeric := 1000;
  v_adashe_created integer := 0;
  v_adashe_free_remaining integer := 1;
  v_adashe_fee numeric := 0;
  v_adashe_payout_enabled boolean := true;
  v_adashe_payout_percent numeric := 1.00;
  v_adashe_payout_fee_cap numeric := 2500.00;
BEGIN
  SELECT
    coalesce(groups_created_free_remaining, 0),
    coalesce(groups_created_count, 0),
    bvn,
    coalesce(status, 'active')
  INTO v_free_remaining, v_total_created, v_bvn, v_status
  FROM public.profiles
  WHERE id = p_user_id;

  SELECT * INTO v_pricing FROM public.platform_pricing WHERE singleton;
  IF FOUND THEN
    v_adashe_free_limit := coalesce(v_pricing.adashe_free_circles_limit, 1);
    v_adashe_paid_fee := coalesce(v_pricing.adashe_creation_fee, 1000);
    v_adashe_payout_enabled := coalesce(v_pricing.adashe_payout_fees_enabled, true);
    v_adashe_payout_percent := coalesce(v_pricing.adashe_payout_percent, 1.00);
    v_adashe_payout_fee_cap := coalesce(v_pricing.adashe_payout_fee_cap, 2500.00);
  END IF;

  SELECT count(*)::integer INTO v_adashe_created
  FROM public.contribution_groups
  WHERE creator_id = p_user_id
    AND group_type = 'adashe';

  v_adashe_free_remaining := GREATEST(v_adashe_free_limit - v_adashe_created, 0);
  v_adashe_fee := CASE WHEN v_adashe_free_remaining > 0 THEN 0 ELSE v_adashe_paid_fee END;

  v_bvn_verified := v_bvn IS NOT NULL AND trim(v_bvn) ~ '^[0-9]{11}$';
  v_account_active := v_status = 'active';
  v_can_create_free_private := v_free_remaining > 0;
  v_private_fee := CASE WHEN v_can_create_free_private THEN 0 ELSE v_private_paid_fee END;

  SELECT count(*)::integer INTO v_recent_24h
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
    'adashe_free_limit', v_adashe_free_limit,
    'adashe_created_count', v_adashe_created,
    'adashe_free_remaining', v_adashe_free_remaining,
    'can_create_free_adashe', v_adashe_free_remaining > 0,
    'adashe_creation_fee', v_adashe_fee,
    'adashe_paid_fee', v_adashe_paid_fee,
    'adashe_payout_fees_enabled', v_adashe_payout_enabled,
    'adashe_payout_percent', CASE WHEN v_adashe_payout_enabled THEN v_adashe_payout_percent ELSE 0 END,
    'adashe_payout_fee_cap', v_adashe_payout_fee_cap,
    'message', CASE
      WHEN NOT v_account_active THEN format('Your account is currently %s and cannot create groups.', v_status)
      WHEN NOT v_bvn_verified THEN 'BVN verification is required before creating a group pool.'
      WHEN v_recent_24h >= 3 THEN 'Daily group creation safety limit reached (max 3 pools per 24 hours).'
      WHEN v_can_create_free_private THEN format('You have %s free private group(s) remaining. Public Discover groups cost %s%s.', v_free_remaining, chr(8358), v_public_fee)
      ELSE format('Private groups cost %s%s (all 3 free private groups used). Public Discover groups cost %s%s.', chr(8358), v_private_paid_fee, chr(8358), v_public_fee)
    END
  );
END;
$$;

-- 5. Update create_adashe_circle: 1 free Adashe circle -> NGN 1,000 (admin-configurable),
--    independent of standard private groups' 3 free slots, and snapshot live 1% payout fee
CREATE OR REPLACE FUNCTION public.create_adashe_circle(
  p_name text,
  p_description text,
  p_contribution_amount numeric,
  p_member_limit integer,
  p_frequency text,
  p_start_date timestamp with time zone,
  p_grace_period_hours integer DEFAULT 48,
  p_payout_order_mode text DEFAULT 'random_draw'::text,
  p_category text DEFAULT 'personal'::text,
  p_voting_threshold numeric DEFAULT 60,
  p_cover_image_url text DEFAULT NULL::text,
  p_expected_fee numeric DEFAULT 0,
  p_request_id uuid DEFAULT NULL::uuid,
  p_pin text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile record;
  v_freq text := lower(btrim(coalesce(p_frequency, '')));
  v_mode text := lower(btrim(coalesce(p_payout_order_mode, 'random_draw')));
  v_cat text := lower(btrim(coalesce(NULLIF(p_category, ''), 'personal')));
  v_grace integer := coalesce(p_grace_period_hours, 48);
  v_threshold numeric := coalesce(p_voting_threshold, 60);
  v_pot_amount numeric;
  v_recent_24h integer := 0;
  v_active_circles integer := 0;
  v_adashe_created integer := 0;
  v_adashe_free_limit integer := 1;
  v_adashe_free_remaining integer := 0;
  v_adashe_paid_fee numeric := 1000;
  v_expected_fee numeric := 0;
  v_new_adashe_free_remaining integer := 0;
  v_payload_hash bytea;
  v_request public.group_creation_requests%ROWTYPE;
  v_pin_check json;
  v_balance_before numeric;
  v_balance_after numeric;
  v_fee_tx_id uuid;
  v_pricing public.platform_pricing%ROWTYPE;
  v_fee_pct_snap numeric := 1.00;
  v_fee_cap_snap numeric := 2500;
  v_end_date timestamptz;
  v_group_id uuid;
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sign in to create an Adashe circle.');
  END IF;

  IF p_member_limit IS NULL OR p_member_limit NOT BETWEEN 2 AND 20 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adashe circles support between 2 and 20 members.');
  END IF;

  IF p_contribution_amount IS NULL
    OR p_contribution_amount < 1000
    OR p_contribution_amount > 500000
    OR p_contribution_amount <> round(p_contribution_amount, 2) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Contribution per person must be between ' || chr(8358) || '1,000 and ' || chr(8358) || '500,000.');
  END IF;

  v_pot_amount := p_contribution_amount * p_member_limit;
  IF v_pot_amount > 5000000 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Total round pot cannot exceed ' || chr(8358) || '5,000,000.');
  END IF;

  IF v_freq NOT IN ('weekly', 'biweekly', 'monthly') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Frequency must be weekly, biweekly, or monthly.');
  END IF;

  IF p_start_date IS NULL OR p_start_date < now() - interval '15 minutes' THEN
    RETURN jsonb_build_object('success', false, 'error', 'First round due date cannot be in the past.');
  END IF;

  IF v_grace NOT BETWEEN 12 AND 168 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Grace period must be between 12 and 168 hours.');
  END IF;

  IF v_mode NOT IN ('random_draw', 'join_order', 'voted_custom') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Choose Fair Random Draw, Join Order, or Member Vote.');
  END IF;

  IF v_threshold NOT IN (50, 60, 75, 80) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Voting threshold must be 50%, 60%, 75%, or 80%.');
  END IF;

  IF v_cat NOT IN (
    'personal','family','community','business','event','education','charity','health',
    'travel','investment','emergency','wedding','birthday','funeral','religious',
    'sports','entertainment','housing','other'
  ) THEN
    v_cat := 'personal';
  END IF;

  -- Lock profile first (canonical lock order)
  SELECT
    id, name, bvn,
    coalesce(wallet_balance, 0) AS wallet_balance,
    coalesce(status, 'active') AS status,
    coalesce(role, 'user') AS role
  INTO v_profile
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Your account profile is unavailable.');
  END IF;

  -- Idempotency replay check before charging fees
  v_payload_hash := sha256(convert_to(jsonb_build_array(
    'adashe', p_name, p_description, p_contribution_amount, p_member_limit, v_freq,
    p_start_date, v_grace, v_mode, v_cat, v_threshold, p_cover_image_url, p_expected_fee
  )::text, 'UTF8'));

  IF p_request_id IS NOT NULL THEN
    SELECT * INTO v_request
    FROM public.group_creation_requests
    WHERE user_id = v_uid AND request_id = p_request_id;
    IF FOUND THEN
      IF v_request.payload_hash IS DISTINCT FROM v_payload_hash THEN
        RETURN jsonb_build_object('success', false, 'error', 'This request was already used for a different circle.');
      END IF;
      RETURN v_request.result::jsonb;
    END IF;
  END IF;

  IF v_profile.status <> 'active' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'ACCOUNT_RESTRICTED',
      'error', format('Your account is currently %s. Circle creation is disabled.', v_profile.status)
    );
  END IF;

  IF v_profile.bvn IS NULL OR btrim(v_profile.bvn) !~ '^[0-9]{11}$' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'BVN_REQUIRED',
      'error', 'Verify your 11-digit BVN before creating an Adashe circle.'
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.aml_alerts
    WHERE user_id = v_uid
      AND alert_type = 'adashe_post_payout_default'
      AND status IN ('open', 'investigating', 'escalated')
  ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'ADASHE_DEFAULT_BLOCKED',
      'error', 'Your account has an unresolved Adashe default review and cannot create new circles.'
    );
  END IF;

  SELECT count(*)::integer INTO v_active_circles
  FROM public.adashe_members m
  JOIN public.adashe_circles c ON c.group_id = m.group_id
  WHERE m.user_id = v_uid
    AND m.status IN ('pending_approval', 'active', 'defaulted')
    AND c.circle_status IN ('forming', 'voting_schedule', 'active', 'paused');

  IF v_profile.role <> 'admin' AND v_active_circles >= 3 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'ADASHE_CIRCLE_LIMIT',
      'error', 'You can be in at most 3 active or forming Adashe circles at the same time.'
    );
  END IF;

  SELECT count(*)::integer INTO v_recent_24h
  FROM public.contribution_groups
  WHERE creator_id = v_uid
    AND created_at >= now() - interval '24 hours';

  IF v_profile.role <> 'admin' AND v_recent_24h >= 3 THEN
    INSERT INTO public.aml_alerts (
      alert_key, user_id, alert_type, severity, risk_score, amount, title, description, evidence
    ) VALUES (
      'group_churn:' || v_uid::text || ':' || to_char(now(), 'YYYY-MM-DD'),
      v_uid,
      'rapid_group_churn',
      'high',
      79,
      v_pot_amount,
      'Rapid Group Pool Creation Attempt',
      'User attempted to create more than 3 groups/circles within 24 hours (blocked by AML guard).',
      jsonb_build_object('recent_24h_count', v_recent_24h, 'attempted_name', p_name, 'group_type', 'adashe', 'pot_amount', v_pot_amount)
    ) ON CONFLICT (alert_key) DO NOTHING;

    RETURN jsonb_build_object(
      'success', false,
      'code', 'GROUP_RATE_LIMIT',
      'error', 'Safety limit reached: you can create up to 3 groups or circles per 24 hours.'
    );
  END IF;

  -- Load live Adashe pricing policy
  SELECT * INTO v_pricing FROM public.platform_pricing WHERE singleton;
  IF FOUND THEN
    v_adashe_free_limit := coalesce(v_pricing.adashe_free_circles_limit, 1);
    v_adashe_paid_fee := coalesce(v_pricing.adashe_creation_fee, 1000);
    IF coalesce(v_pricing.adashe_payout_fees_enabled, true) THEN
      v_fee_pct_snap := coalesce(v_pricing.adashe_payout_percent, 1.00);
      v_fee_cap_snap := coalesce(v_pricing.adashe_payout_fee_cap, 2500);
    ELSE
      v_fee_pct_snap := 0;
      v_fee_cap_snap := coalesce(v_pricing.adashe_payout_fee_cap, 2500);
    END IF;
  END IF;

  -- Dedicated Adashe free quota: first 1 Adashe circle free, then NGN 1,000 (independent of standard 3 free private groups)
  SELECT count(*)::integer INTO v_adashe_created
  FROM public.contribution_groups
  WHERE creator_id = v_uid
    AND group_type = 'adashe';

  v_adashe_free_remaining := GREATEST(v_adashe_free_limit - v_adashe_created, 0);
  IF v_adashe_free_remaining > 0 THEN
    v_expected_fee := 0;
    v_new_adashe_free_remaining := GREATEST(v_adashe_free_remaining - 1, 0);
  ELSE
    v_expected_fee := v_adashe_paid_fee;
    v_new_adashe_free_remaining := 0;
  END IF;

  IF p_expected_fee IS DISTINCT FROM v_expected_fee OR (v_expected_fee > 0 AND p_request_id IS NULL) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'GROUP_CREATION_FEE_CHANGED',
      'required_amount', v_expected_fee,
      'free_remaining', v_adashe_free_remaining,
      'privacy', 'private',
      'message', 'Review the current Adashe circle creation fee before continuing.'
    );
  END IF;

  IF v_expected_fee > 0 THEN
    v_pin_check := public.check_wallet_pin(v_uid, p_pin);
    IF (v_pin_check->>'success')::boolean IS DISTINCT FROM true THEN
      RETURN v_pin_check::jsonb;
    END IF;

    IF v_profile.wallet_balance < v_expected_fee THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Insufficient wallet balance',
        'message', format('You need %s%s in your wallet to create this Adashe circle. Current balance: %s%s.',
          chr(8358), v_expected_fee, chr(8358), v_profile.wallet_balance),
        'required_amount', v_expected_fee,
        'current_balance', v_profile.wallet_balance
      );
    END IF;
  END IF;

  BEGIN
    IF v_expected_fee > 0 THEN
      v_balance_before := v_profile.wallet_balance;
      v_balance_after := v_balance_before - v_expected_fee;

      UPDATE public.profiles
      SET wallet_balance = v_balance_after, updated_at = now()
      WHERE id = v_uid;

      INSERT INTO public.transactions (
        user_id, type, amount, description, status, payment_method, reference_id,
        balance_before, balance_after, metadata
      ) VALUES (
        v_uid,
        'withdrawal',
        v_expected_fee,
        'Private Adashe circle creation fee for: ' || p_name,
        'completed',
        'wallet',
        'GROUP_FEE_' || gen_random_uuid()::text,
        v_balance_before,
        v_balance_after,
        jsonb_build_object('group_privacy', 'private', 'group_type', 'adashe', 'fee_type', 'group_creation')
      )
      RETURNING id INTO v_fee_tx_id;

      INSERT INTO public.platform_fee_ledger (transaction_id, source, amount)
      VALUES (v_fee_tx_id, 'group_creation', v_expected_fee);
    END IF;

    v_end_date := public.adashe_compute_cycle_due_date(p_start_date, v_freq, p_member_limit)
      + make_interval(hours => v_grace);

    INSERT INTO public.contribution_groups (
      name, description, target_amount, contribution_amount, category, frequency,
      start_date, end_date, creator_id, privacy, status, enable_voting_rights,
      voting_threshold, cover_image_url, group_type
    ) VALUES (
      p_name,
      coalesce(p_description, ''),
      v_pot_amount,
      p_contribution_amount,
      v_cat,
      v_freq,
      p_start_date,
      v_end_date,
      v_uid,
      'private',
      'active',
      true,
      v_threshold,
      NULLIF(btrim(coalesce(p_cover_image_url, '')), ''),
      'adashe'
    )
    RETURNING id INTO v_group_id;

    INSERT INTO public.adashe_circles (
      group_id, member_limit, contribution_amount, frequency, start_date,
      grace_period_hours, payout_order_mode, circle_status, current_cycle_number,
      fee_percent_snapshot, fee_cap_snapshot
    ) VALUES (
      v_group_id, p_member_limit, p_contribution_amount, v_freq, p_start_date,
      v_grace, v_mode, 'forming', 0, v_fee_pct_snap, v_fee_cap_snap
    );

    INSERT INTO public.adashe_members (group_id, user_id, status, approved_by, joined_at)
    VALUES (v_group_id, v_uid, 'active', v_uid, now());

    INSERT INTO public.contributors (
      group_id, user_id, amount, total_contributed, contribution_count,
      has_voting_rights, join_method, anonymous, joined_at, last_contribution_at
    ) VALUES (
      v_group_id, v_uid, 0, 0, 0,
      true, 'adashe_creator', false, now(), now()
    )
    ON CONFLICT (group_id, user_id) DO NOTHING;

    UPDATE public.profiles
    SET groups_created_count = coalesce(groups_created_count, 0) + 1,
        updated_at = now()
    WHERE id = v_uid;

    INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
    VALUES (
      v_group_id,
      v_uid,
      'circle_created',
      format('Created Adashe circle "%s" (%s members x %s%s %s).',
        p_name, p_member_limit, chr(8358), to_char(p_contribution_amount, 'FM999,999,999,990.00'), v_freq),
      jsonb_build_object(
        'member_limit', p_member_limit,
        'contribution_amount', p_contribution_amount,
        'pot_amount', v_pot_amount,
        'frequency', v_freq,
        'start_date', p_start_date,
        'grace_period_hours', v_grace,
        'payout_order_mode', v_mode,
        'voting_threshold', v_threshold,
        'fee_percent_snapshot', v_fee_pct_snap,
        'fee_cap_snapshot', v_fee_cap_snap
      )
    );

    v_result := jsonb_build_object(
      'success', true,
      'group_id', v_group_id,
      'privacy', 'private',
      'group_type', 'adashe',
      'fee_charged', v_expected_fee,
      'free_remaining', v_new_adashe_free_remaining,
      'payout_fee_percent', v_fee_pct_snap,
      'payout_fee_cap', v_fee_cap_snap,
      'transaction_id', v_fee_tx_id,
      'pot_amount', v_pot_amount,
      'message', CASE
        WHEN v_expected_fee = 0 THEN 'Adashe circle created successfully (1st circle free!)'
        ELSE format('Adashe circle created successfully (%s%s charged)', chr(8358), v_expected_fee)
      END
    );

    IF p_request_id IS NOT NULL THEN
      INSERT INTO public.group_creation_requests (user_id, request_id, payload_hash, result)
      VALUES (v_uid, p_request_id, v_payload_hash, v_result::json);
    END IF;

    RETURN v_result;
  EXCEPTION
    WHEN OTHERS THEN
      RETURN jsonb_build_object('success', false, 'error', SQLERRM);
  END;
END;
$$;

-- 6. Fix fee_cap_snapshot = 0 (uncapped) in internal_execute_adashe_cycle_payout
CREATE OR REPLACE FUNCTION public.internal_execute_adashe_cycle_payout(p_cycle_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_target_group_id uuid;
  v_target_recipient_id uuid;
  v_recipient record;
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_cycle public.adashe_cycles%ROWTYPE;
  v_member public.adashe_members%ROWTYPE;
  v_gross numeric;
  v_fee numeric := 0;
  v_net numeric;
  v_balance_before numeric;
  v_balance_after numeric;
  v_tx_id uuid;
  v_ref text;
  v_is_final boolean;
BEGIN
  SELECT group_id, recipient_user_id INTO v_target_group_id, v_target_recipient_id
  FROM public.adashe_cycles
  WHERE id = p_cycle_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cycle not found.');
  END IF;

  SELECT id, name, wallet_balance, coalesce(status, 'active') AS status
  INTO v_recipient
  FROM public.profiles
  WHERE id = v_target_recipient_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Recipient profile not found.');
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = v_target_group_id FOR UPDATE;
  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = v_target_group_id FOR UPDATE;
  SELECT * INTO v_cycle FROM public.adashe_cycles WHERE id = p_cycle_id FOR UPDATE;

  IF v_cycle.status = 'paid_out' AND v_cycle.payout_transaction_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_paid_out', true,
      'payout_transaction_id', v_cycle.payout_transaction_id,
      'recipient_user_id', v_cycle.recipient_user_id
    );
  END IF;

  IF v_cycle.status <> 'ready_for_payout'
    OR v_cycle.payout_transaction_id IS NOT NULL
    OR v_cycle.collected_amount <> v_cycle.expected_amount
    OR v_cycle.paid_count <> v_circle.member_limit THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cycle is not ready for payout.');
  END IF;

  IF v_recipient.status <> 'active' THEN
    RETURN jsonb_build_object(
      'success', false,
      'deferred', true,
      'error', 'Recipient account is temporarily restricted; payout will retry automatically once active.'
    );
  END IF;

  IF coalesce(v_group.current_amount, 0) < v_cycle.expected_amount THEN
    RAISE EXCEPTION 'Invariant failure: group balance is below cycle expected pot.';
  END IF;

  SELECT * INTO v_member
  FROM public.adashe_members
  WHERE group_id = v_target_group_id
    AND user_id = v_cycle.recipient_user_id
    AND payout_position = v_cycle.cycle_number
    AND has_received_payout = false
    AND status IN ('active', 'defaulted')
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invariant failure: recipient does not match unpaid slot #%s.', v_cycle.cycle_number;
  END IF;

  v_gross := v_cycle.expected_amount;
  IF coalesce(v_circle.fee_percent_snapshot, 0) > 0 THEN
    v_fee := round(v_gross * v_circle.fee_percent_snapshot / 100.0, 2);
    IF coalesce(v_circle.fee_cap_snapshot, 0) > 0 THEN
      v_fee := LEAST(v_fee, v_circle.fee_cap_snapshot);
    END IF;
    v_fee := LEAST(v_fee, GREATEST(v_gross - 0.01, 0));
  ELSE
    v_fee := 0;
  END IF;
  v_net := v_gross - v_fee;

  v_balance_before := coalesce(v_recipient.wallet_balance, 0);
  v_balance_after := v_balance_before + v_net;
  v_ref := 'ADASHE_PAYOUT_' || v_cycle.id::text;

  UPDATE public.profiles
  SET wallet_balance = v_balance_after, updated_at = now()
  WHERE id = v_recipient.id;

  UPDATE public.contribution_groups
  SET current_amount = current_amount - v_gross, updated_at = now()
  WHERE id = v_group.id;

  INSERT INTO public.transactions (
    user_id, contribution_id, type, amount, description, status,
    payment_method, reference_id, anonymous, balance_before, balance_after, metadata
  ) VALUES (
    v_recipient.id,
    v_group.id,
    'deposit',
    v_net,
    format('Adashe Round %s payout from %s', v_cycle.cycle_number, v_group.name),
    'completed',
    'wallet',
    v_ref,
    false,
    v_balance_before,
    v_balance_after,
    jsonb_build_object(
      'source', 'adashe_payout',
      'group_type', 'adashe',
      'cycle_id', v_cycle.id,
      'cycle_number', v_cycle.cycle_number,
      'gross_amount', v_gross,
      'platform_fee', v_fee,
      'fee_percent', v_circle.fee_percent_snapshot,
      'net_amount', v_net
    )
  )
  RETURNING id INTO v_tx_id;

  IF v_fee > 0 THEN
    INSERT INTO public.platform_fee_ledger (transaction_id, source, amount)
    VALUES (v_tx_id, 'adashe_payout', v_fee);
  END IF;

  UPDATE public.adashe_members
  SET has_received_payout = true,
      received_payout_at = now(),
      updated_at = now()
  WHERE id = v_member.id;

  UPDATE public.adashe_cycles
  SET status = 'paid_out',
      payout_transaction_id = v_tx_id,
      paid_out_at = now(),
      updated_at = now()
  WHERE id = v_cycle.id;

  v_is_final := v_cycle.cycle_number >= v_circle.member_limit;

  IF v_is_final THEN
    UPDATE public.adashe_circles
    SET circle_status = 'completed',
        updated_at = now()
    WHERE group_id = v_group.id;

    UPDATE public.contribution_groups
    SET status = 'completed',
        updated_at = now()
    WHERE id = v_group.id;
  ELSE
    UPDATE public.adashe_cycles
    SET status = 'collecting',
        updated_at = now()
    WHERE group_id = v_group.id
      AND cycle_number = v_cycle.cycle_number + 1
      AND status = 'upcoming';

    UPDATE public.adashe_circles
    SET current_cycle_number = v_cycle.cycle_number + 1,
        updated_at = now()
    WHERE group_id = v_group.id;
  END IF;

  INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
  VALUES (
    v_group.id,
    v_recipient.id,
    'cycle_paid_out',
    format('Round %s payout (%s%s net) credited to %s.',
      v_cycle.cycle_number,
      chr(8358),
      to_char(v_net, 'FM999,999,999,990.00'),
      coalesce(NULLIF(btrim(v_recipient.name), ''), 'Member')
    ),
    jsonb_build_object(
      'cycle_id', v_cycle.id,
      'cycle_number', v_cycle.cycle_number,
      'recipient_user_id', v_recipient.id,
      'gross_amount', v_gross,
      'fee', v_fee,
      'net_amount', v_net,
      'transaction_id', v_tx_id,
      'reference_id', v_ref,
      'circle_completed', v_is_final
    )
  );

  INSERT INTO public.notifications (user_id, type, title, message, related_id)
  VALUES (
    v_recipient.id,
    'wallet_deposit',
    format('Adashe Round %s payout received!', v_cycle.cycle_number),
    format('%s%s from %s has been credited to your CollectiPay wallet.',
      chr(8358), to_char(v_net, 'FM999,999,999,990.00'), v_group.name),
    v_group.id
  );

  INSERT INTO public.notifications (user_id, type, title, message, related_id)
  SELECT
    m.user_id,
    'adashe_cycle_paid_out',
    CASE WHEN v_is_final THEN format('%s completed!', v_group.name)
         ELSE format('Round %s paid out - Round %s open', v_cycle.cycle_number, v_cycle.cycle_number + 1) END,
    CASE WHEN v_is_final THEN
      format('%s received the final Round %s payout (%s%s). Every member has collected!',
        coalesce(NULLIF(btrim(v_recipient.name), ''), 'A member'),
        v_cycle.cycle_number,
        chr(8358),
        to_char(v_net, 'FM999,999,999,990.00')
      )
    ELSE
      format('%s collected Round %s (%s%s). Round %s is now open.',
        coalesce(NULLIF(btrim(v_recipient.name), ''), 'A member'),
        v_cycle.cycle_number,
        chr(8358),
        to_char(v_net, 'FM999,999,999,990.00'),
        v_cycle.cycle_number + 1
      )
    END,
    v_group.id
  FROM public.adashe_members m
  WHERE m.group_id = v_group.id
    AND m.status IN ('active', 'defaulted')
    AND m.user_id <> v_recipient.id;

  RETURN jsonb_build_object(
    'success', true,
    'payout_transaction_id', v_tx_id,
    'reference_id', v_ref,
    'recipient_user_id', v_recipient.id,
    'gross_amount', v_gross,
    'fee', v_fee,
    'net_amount', v_net,
    'circle_completed', v_is_final
  );
END;
$$;

-- Keep internal_execute_adashe_cycle_payout strictly non-callable by clients/service_role
REVOKE ALL ON FUNCTION public.internal_execute_adashe_cycle_payout(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 7. Clean ASCII hyphen in internal_lock_and_create_adashe_cycles notification copy
CREATE OR REPLACE FUNCTION public.internal_lock_and_create_adashe_cycles(
  p_group_id uuid,
  p_ordered_user_ids uuid[],
  p_draw_seed text,
  p_audit_event_type text,
  p_audit_summary text,
  p_actor_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_n integer;
  v_i integer;
  v_uid uuid;
  v_due timestamptz;
  v_grace timestamptz;
  v_last_grace timestamptz;
  v_roster jsonb := '[]'::jsonb;
  v_member_name text;
  v_locked_at timestamptz := now();
BEGIN
  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id FOR UPDATE;
  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;

  IF NOT FOUND OR v_group.group_type <> 'adashe' THEN
    RAISE EXCEPTION 'Adashe circle not found.';
  END IF;

  IF v_circle.schedule_locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'This circle schedule is already locked and cannot be re-rolled.';
  END IF;

  v_n := coalesce(array_length(p_ordered_user_ids, 1), 0);
  IF v_n <> v_circle.member_limit THEN
    RAISE EXCEPTION 'Ordered member list must match circle member limit (%).', v_circle.member_limit;
  END IF;

  UPDATE public.adashe_members
  SET payout_position = NULL, updated_at = now()
  WHERE group_id = p_group_id;

  FOR v_i IN 1..v_n LOOP
    v_uid := p_ordered_user_ids[v_i];

    UPDATE public.adashe_members
    SET payout_position = v_i, updated_at = now()
    WHERE group_id = p_group_id AND user_id = v_uid AND status = 'active';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Every scheduled slot must belong to an active circle member.';
    END IF;

    v_due := public.adashe_compute_cycle_due_date(v_circle.start_date, v_circle.frequency, v_i);
    v_grace := v_due + make_interval(hours => v_circle.grace_period_hours);
    v_last_grace := v_grace;

    INSERT INTO public.adashe_cycles (
      group_id, cycle_number, recipient_user_id, expected_amount,
      collected_amount, paid_count, due_date, grace_ends_at, status
    ) VALUES (
      p_group_id, v_i, v_uid, v_circle.contribution_amount * v_circle.member_limit,
      0, 0, v_due, v_grace,
      CASE WHEN v_i = 1 THEN 'collecting' ELSE 'upcoming' END
    );

    SELECT coalesce(NULLIF(btrim(name), ''), 'Member') INTO v_member_name
    FROM public.profiles WHERE id = v_uid;

    v_roster := v_roster || jsonb_build_array(jsonb_build_object(
      'position', v_i,
      'user_id', v_uid,
      'name', v_member_name,
      'due_date', v_due
    ));
  END LOOP;

  UPDATE public.adashe_circles
  SET circle_status = 'active',
      current_cycle_number = 1,
      schedule_locked_at = v_locked_at,
      draw_seed = p_draw_seed,
      updated_at = now()
  WHERE group_id = p_group_id;

  UPDATE public.contribution_groups
  SET status = 'active',
      end_date = v_last_grace,
      updated_at = now()
  WHERE id = p_group_id;

  INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
  VALUES (
    p_group_id,
    p_actor_user_id,
    p_audit_event_type,
    p_audit_summary,
    jsonb_build_object(
      'draw_seed', p_draw_seed,
      'payout_order_mode', v_circle.payout_order_mode,
      'roster', v_roster,
      'locked_at', v_locked_at
    )
  );

  FOR v_i IN 1..v_n LOOP
    v_uid := p_ordered_user_ids[v_i];
    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    VALUES (
      v_uid,
      'adashe_circle_started',
      format('%s has started!', v_group.name),
      format('Turn order is locked: you are Turn #%s of %s. Round 1 (%s%s) is now open.',
        v_i,
        v_n,
        chr(8358),
        to_char(v_circle.contribution_amount, 'FM999,999,999,990.00')
      ),
      p_group_id
    );
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'circle_status', 'active',
    'schedule_locked_at', v_locked_at,
    'draw_seed', p_draw_seed,
    'current_cycle_number', 1,
    'roster', v_roster
  );
END;
$$;

REVOKE ALL ON FUNCTION public.internal_lock_and_create_adashe_cycles(uuid, uuid[], text, text, text, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 8. Include snapshotted payout fee % and cap in get_adashe_join_preview so invited members see exact terms before joining
CREATE OR REPLACE FUNCTION public.get_adashe_join_preview(p_group_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_creator_name text;
  v_active_count integer := 0;
  v_my_status text := NULL;
  v_user_bvn text;
  v_user_circles integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sign in to preview this Adashe circle.');
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id;
  IF NOT FOUND OR v_group.group_type <> 'adashe' OR coalesce(v_group.archived, false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adashe circle not found.');
  END IF;

  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adashe circle details unavailable.');
  END IF;

  SELECT coalesce(NULLIF(btrim(name), ''), 'Circle creator') INTO v_creator_name
  FROM public.profiles WHERE id = v_group.creator_id;

  SELECT count(*)::integer INTO v_active_count
  FROM public.adashe_members
  WHERE group_id = p_group_id AND status = 'active';

  SELECT status INTO v_my_status
  FROM public.adashe_members
  WHERE group_id = p_group_id AND user_id = v_uid;

  SELECT bvn INTO v_user_bvn FROM public.profiles WHERE id = v_uid;

  SELECT count(*)::integer INTO v_user_circles
  FROM public.adashe_members m
  JOIN public.adashe_circles c ON c.group_id = m.group_id
  WHERE m.user_id = v_uid
    AND m.status IN ('pending_approval', 'active', 'defaulted')
    AND c.circle_status IN ('forming', 'voting_schedule', 'active', 'paused');

  RETURN jsonb_build_object(
    'success', true,
    'preview', jsonb_build_object(
      'group_id', v_group.id,
      'name', v_group.name,
      'description', v_group.description,
      'cover_image_url', v_group.cover_image_url,
      'category', v_group.category,
      'creator_name', v_creator_name,
      'contribution_amount', v_circle.contribution_amount,
      'member_limit', v_circle.member_limit,
      'pot_amount', v_circle.contribution_amount * v_circle.member_limit,
      'active_member_count', v_active_count,
      'spots_remaining', GREATEST(v_circle.member_limit - v_active_count, 0),
      'frequency', v_circle.frequency,
      'start_date', v_circle.start_date,
      'grace_period_hours', v_circle.grace_period_hours,
      'payout_order_mode', v_circle.payout_order_mode,
      'circle_status', v_circle.circle_status,
      'fee_percent_snapshot', coalesce(v_circle.fee_percent_snapshot, 0),
      'fee_cap_snapshot', coalesce(v_circle.fee_cap_snapshot, 0),
      'voting_threshold', coalesce(v_group.voting_threshold, 60),
      'my_status', v_my_status,
      'is_creator', (v_uid = v_group.creator_id),
      'user_bvn_verified', (v_user_bvn IS NOT NULL AND btrim(v_user_bvn) ~ '^[0-9]{11}$'),
      'user_active_circles_count', v_user_circles
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_adashe_join_preview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_adashe_join_preview(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
