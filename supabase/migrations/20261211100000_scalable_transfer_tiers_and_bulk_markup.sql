-- ============================================================================
-- Migration: 20261211100000_scalable_transfer_tiers_and_bulk_markup.sql
-- Purpose:
--   1. Add 3 future-scale pricing controls to public.platform_pricing
--      (defaulting to current live behavior so no fee jumps unexpectedly today):
--      - bank_transfer_high_threshold (default 50000, CHECK 5000..10000000)
--      - bank_transfer_high_fee       (default 26.50, CHECK 0..500000)
--      - free_transfer_max_amount     (default 0 = unlimited, CHECK 0..10000000)
--   2. Update get_platform_pricing(), wallet_transfer_allowance(uuid, timestamptz),
--      service_reserve_priced_transfer(...), admin_save_transfer_pricing(jsonb),
--      and admin_revenue_profit_analytics(integer) while preserving exact
--      signatures, return types, security checks, and REVOKE/GRANT ACLs.
--   3. Idempotently upgrade untouched pass-through defaults in
--      public.bulk_transfer_settings (10/25/50 -> 25/45/75 + 7.5% VAT) for
--      healthy SME payroll margins (+16.13 / +21.50 / +26.88 net per recipient).
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Add scalable transfer tier & free-transfer cap columns to platform_pricing
-- ============================================================================
ALTER TABLE public.platform_pricing
  ADD COLUMN IF NOT EXISTS bank_transfer_high_threshold numeric(12,2) NOT NULL DEFAULT 50000,
  ADD COLUMN IF NOT EXISTS bank_transfer_high_fee numeric(10,2) NOT NULL DEFAULT 26.50,
  ADD COLUMN IF NOT EXISTS free_transfer_max_amount numeric(12,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'platform_pricing_high_threshold_check'
      AND conrelid = 'public.platform_pricing'::regclass
  ) THEN
    ALTER TABLE public.platform_pricing
      ADD CONSTRAINT platform_pricing_high_threshold_check
      CHECK (bank_transfer_high_threshold BETWEEN 5000 AND 10000000);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'platform_pricing_high_fee_check'
      AND conrelid = 'public.platform_pricing'::regclass
  ) THEN
    ALTER TABLE public.platform_pricing
      ADD CONSTRAINT platform_pricing_high_fee_check
      CHECK (bank_transfer_high_fee BETWEEN 0 AND 500000);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'platform_pricing_free_max_amount_check'
      AND conrelid = 'public.platform_pricing'::regclass
  ) THEN
    ALTER TABLE public.platform_pricing
      ADD CONSTRAINT platform_pricing_free_max_amount_check
      CHECK (free_transfer_max_amount BETWEEN 0 AND 10000000);
  END IF;
END;
$$;

-- ============================================================================
-- 2. get_platform_pricing() — returns full pricing row incl. new columns
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_platform_pricing()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT to_jsonb(p) - ARRAY['singleton','updated_by'] FROM public.platform_pricing p WHERE singleton;
$function$;

REVOKE ALL ON FUNCTION public.get_platform_pricing() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_platform_pricing() TO authenticated;

-- ============================================================================
-- 3. wallet_transfer_allowance(uuid, timestamptz) — internal helper
-- ============================================================================
CREATE OR REPLACE FUNCTION public.wallet_transfer_allowance(
  p_user_id uuid,
  p_at timestamp with time zone DEFAULT statement_timestamp()
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  WITH lagos_day AS (
    SELECT (p_at AT TIME ZONE 'Africa/Lagos')::date AS local_day
  ), usage AS (
    SELECT count(*) AS used
    FROM public.transactions t CROSS JOIN lagos_day d
    WHERE t.user_id = p_user_id AND t.type = 'transfer' AND t.payment_method = 'bank_transfer'
      AND t.status IN ('pending', 'completed')
      AND t.created_at >= (d.local_day::timestamp AT TIME ZONE 'Africa/Lagos')
      AND t.created_at < ((d.local_day + 1)::timestamp AT TIME ZONE 'Africa/Lagos')
  )
  SELECT jsonb_build_object(
    'daily_limit', p.daily_free_transfers,
    'daily_remaining', greatest(p.daily_free_transfers - usage.used, 0),
    'friday_free', p.friday_free,
    'free_today', p.friday_free AND extract(isodow FROM d.local_day) = 5,
    'fees_enabled', p.bank_transfer_fees_enabled,
    'small_fee', p.bank_transfer_small_fee,
    'large_fee', p.bank_transfer_large_fee,
    'threshold', p.bank_transfer_threshold,
    'high_fee', p.bank_transfer_high_fee,
    'high_threshold', p.bank_transfer_high_threshold,
    'free_transfer_max_amount', p.free_transfer_max_amount
  ) FROM public.platform_pricing p CROSS JOIN lagos_day d CROSS JOIN usage WHERE p.singleton;
$function$;

REVOKE ALL ON FUNCTION public.wallet_transfer_allowance(uuid, timestamp with time zone) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 4. service_reserve_priced_transfer(...) — 3-tier fee + free max amount cap
--    ACL strictly internal-only (called by service_authorize_bank_transfer).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.service_reserve_priced_transfer(
  p_user_id uuid,
  p_reference text,
  p_amount numeric,
  p_expected_fee numeric,
  p_metadata jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_wallet numeric;
  v_status text;
  v_quote jsonb;
  v_free_max numeric;
  v_free_amount_eligible boolean;
  v_threshold numeric;
  v_high_threshold numeric;
  v_fee numeric;
  v_total numeric;
  v_reason text;
  v_existing public.transactions%ROWTYPE;
BEGIN
  IF p_amount IS NULL OR p_amount NOT BETWEEN 100 AND 500000 OR p_amount <> round(p_amount,2) OR p_reference IS NULL THEN
    RAISE EXCEPTION 'Invalid transfer details';
  END IF;
  SELECT coalesce(wallet_balance,0), coalesce(status,'active') INTO v_wallet,v_status
  FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_status <> 'active' THEN RAISE EXCEPTION 'Account cannot send money'; END IF;
  SELECT * INTO v_existing FROM public.transactions
  WHERE reference_id = p_reference AND type = 'transfer' AND metadata ? 'pricing_reserved';
  IF FOUND THEN
    IF v_existing.user_id IS DISTINCT FROM p_user_id OR v_existing.amount IS DISTINCT FROM p_amount
      OR v_existing.metadata->>'account_bank' IS DISTINCT FROM p_metadata->>'account_bank'
      OR v_existing.metadata->>'account_number' IS DISTINCT FROM p_metadata->>'account_number' THEN
      RAISE EXCEPTION 'Transfer reference already used';
    END IF;
    RETURN jsonb_build_object('success',true,'replayed',true,'status',v_existing.status,
      'fee',v_existing.metadata->'fee','fee_reason',v_existing.metadata->>'fee_reason',
      'bank_name',v_existing.metadata->>'bank_name','created_at',v_existing.created_at);
  END IF;

  v_quote := public.wallet_transfer_allowance(p_user_id);
  v_free_max := coalesce((v_quote->>'free_transfer_max_amount')::numeric, 0);
  v_free_amount_eligible := (v_free_max <= 0 OR p_amount <= v_free_max);
  v_threshold := coalesce((v_quote->>'threshold')::numeric, 5000);
  v_high_threshold := GREATEST(v_threshold, coalesce((v_quote->>'high_threshold')::numeric, 50000));

  IF NOT (v_quote->>'fees_enabled')::boolean THEN
    v_fee := 0; v_reason := 'fees_disabled';
  ELSIF (v_quote->>'free_today')::boolean AND v_free_amount_eligible THEN
    v_fee := 0; v_reason := 'friday';
  ELSIF (v_quote->>'daily_remaining')::integer > 0 AND v_free_amount_eligible THEN
    v_fee := 0; v_reason := 'daily';
  ELSE
    IF p_amount <= v_threshold THEN
      v_fee := (v_quote->>'small_fee')::numeric;
    ELSIF p_amount <= v_high_threshold THEN
      v_fee := (v_quote->>'large_fee')::numeric;
    ELSE
      v_fee := coalesce((v_quote->>'high_fee')::numeric, (v_quote->>'large_fee')::numeric);
    END IF;
    v_reason := 'standard';
  END IF;

  IF v_fee IS DISTINCT FROM p_expected_fee THEN
    RETURN jsonb_build_object('success',false,'error','The transfer fee changed. Review the updated total before sending.');
  END IF;
  v_total := p_amount + v_fee;
  IF v_wallet < v_total THEN RETURN jsonb_build_object('success',false,'error','Insufficient wallet balance'); END IF;

  UPDATE public.profiles SET wallet_balance = v_wallet - v_total, updated_at = now() WHERE id = p_user_id;
  INSERT INTO public.transactions (user_id,type,amount,status,payment_method,reference_id,description,balance_before,balance_after,metadata)
  VALUES (p_user_id,'transfer',p_amount,'pending','bank_transfer',p_reference,
    'Bank transfer to ' || coalesce(p_metadata->>'beneficiary_name','recipient'),v_wallet,v_wallet-v_total,
    coalesce(p_metadata,'{}'::jsonb) || jsonb_build_object('pricing_reserved',true,'fee',v_fee,'total_debited',v_total,'fee_reason',v_reason));
  RETURN jsonb_build_object('success',true,'fee',v_fee,'total',v_total,'fee_reason',v_reason);
END;
$function$;

REVOKE ALL ON FUNCTION public.service_reserve_priced_transfer(uuid, text, numeric, numeric, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- ============================================================================
-- 5. admin_save_transfer_pricing(jsonb) — persist 3-tier & free cap controls
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_save_transfer_pricing(p_settings jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_current public.platform_pricing%ROWTYPE;
  v_daily integer := (p_settings->>'daily_free_transfers')::integer;
  v_friday boolean := (p_settings->>'friday_free')::boolean;
  v_bank boolean := (p_settings->>'bank_transfer_fees_enabled')::boolean;
  v_group boolean := (p_settings->>'group_withdrawal_fees_enabled')::boolean;
  v_small numeric := (p_settings->>'bank_transfer_small_fee')::numeric;
  v_large numeric := (p_settings->>'bank_transfer_large_fee')::numeric;
  v_threshold numeric := (p_settings->>'bank_transfer_threshold')::numeric;
  v_high_threshold numeric;
  v_high_fee numeric;
  v_free_max numeric;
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

  v_high_threshold := coalesce((p_settings->>'bank_transfer_high_threshold')::numeric, v_current.bank_transfer_high_threshold);
  v_high_fee := coalesce((p_settings->>'bank_transfer_high_fee')::numeric, v_current.bank_transfer_high_fee);
  v_free_max := coalesce((p_settings->>'free_transfer_max_amount')::numeric, v_current.free_transfer_max_amount);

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
    OR v_high_threshold IS NULL OR v_high_threshold NOT BETWEEN 5000 AND 10000000 OR v_high_threshold < v_threshold OR v_high_threshold <> round(v_high_threshold, 2)
    OR v_high_fee IS NULL OR v_high_fee NOT BETWEEN 0 AND 500000 OR v_high_fee <> round(v_high_fee, 2)
    OR v_free_max IS NULL OR v_free_max NOT BETWEEN 0 AND 10000000 OR v_free_max <> round(v_free_max, 2)
    OR v_percent IS NULL OR v_percent NOT BETWEEN 0 AND 99.99 OR v_percent <> round(v_percent, 2)
    OR v_adashe_payout_enabled IS NULL
    OR v_adashe_payout_percent IS NULL OR v_adashe_payout_percent NOT BETWEEN 0 AND 10.00 OR v_adashe_payout_percent <> round(v_adashe_payout_percent, 2)
    OR v_adashe_payout_cap IS NULL OR v_adashe_payout_cap NOT BETWEEN 0 AND 50000 OR v_adashe_payout_cap <> round(v_adashe_payout_cap, 2)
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
    bank_transfer_high_threshold = v_high_threshold,
    bank_transfer_high_fee = v_high_fee,
    free_transfer_max_amount = v_free_max,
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
      'bank_transfer_small_fee', v_small,
      'bank_transfer_large_fee', v_large,
      'bank_transfer_threshold', v_threshold,
      'bank_transfer_high_threshold', v_high_threshold,
      'bank_transfer_high_fee', v_high_fee,
      'free_transfer_max_amount', v_free_max,
      'adashe_payout_fees_enabled', v_adashe_payout_enabled,
      'adashe_payout_percent', v_adashe_payout_percent,
      'adashe_payout_fee_cap', v_adashe_payout_cap,
      'adashe_free_circles_limit', v_adashe_free_limit,
      'adashe_creation_fee', v_adashe_creation_fee
    )
  );

  RETURN public.get_platform_pricing();
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_save_transfer_pricing(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_transfer_pricing(jsonb) TO authenticated;

-- ============================================================================
-- 6. admin_revenue_profit_analytics(integer) — surface new fields in snapshot
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_revenue_profit_analytics(
  p_days integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_days integer := coalesce(p_days, 30);
  v_now timestamptz := now();
  v_today_lagos date := (v_now AT TIME ZONE 'Africa/Lagos')::date;
  v_start timestamptz;
  v_prev_start timestamptz;
  v_prev_end timestamptz;
  v_series_start date;
  v_series_end date := v_today_lagos;
  v_earliest_date date;

  -- Summary accumulators
  v_gross_revenue numeric(15,2) := 0;
  v_prev_gross_revenue numeric(15,2) := 0;
  v_all_time_revenue numeric(15,2) := 0;
  v_growth_pct numeric(10,2);

  v_est_flw_cost numeric(15,2) := 0;
  v_free_transfer_count integer := 0;
  v_paid_transfer_count integer := 0;
  v_free_transfer_cost numeric(15,2) := 0;
  v_outbound_transfer_volume numeric(15,2) := 0;
  v_outbound_transfer_count integer := 0;
  v_outbound_gt50k_count integer := 0;

  v_bonus_subsidy numeric(15,2) := 0;
  v_bonus_claims_count integer := 0;
  v_total_costs numeric(15,2) := 0;
  v_est_net_profit numeric(15,2) := 0;
  v_net_margin_pct numeric(10,2);

  v_contrib_volume numeric(15,2) := 0;
  v_adashe_payout_volume numeric(15,2) := 0;
  v_group_withdrawal_volume numeric(15,2) := 0;
  v_ice_vault_deposit_volume numeric(15,2) := 0;
  v_total_processed_volume numeric(15,2) := 0;
  v_blended_take_rate_pct numeric(10,4) := 0;

  -- JSONB sections
  v_streams jsonb := '[]'::jsonb;
  v_daily_series jsonb := '[]'::jsonb;
  v_unit_economics jsonb := '{}'::jsonb;
  v_pricing_snapshot jsonb := '{}'::jsonb;
  v_recent_fee_events jsonb := '[]'::jsonb;
BEGIN
  -- Strict active Super Admin authorization
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Active admin access required' USING ERRCODE = '42501';
  END IF;

  -- Validate window: 0 = All Time, or 1..365 days
  IF v_days < 0 OR v_days > 365 THEN
    RAISE EXCEPTION 'Invalid analytics period. Use 0 (All Time) or between 1 and 365 days.'
      USING ERRCODE = '22023';
  END IF;

  IF v_days > 0 THEN
    v_series_start := v_today_lagos - (v_days - 1);
    v_start := (v_series_start::timestamp AT TIME ZONE 'Africa/Lagos');
    v_prev_end := v_start;
    v_prev_start := ((v_series_start - v_days)::timestamp AT TIME ZONE 'Africa/Lagos');
  ELSE
    v_start := NULL;
    v_prev_start := NULL;
    v_prev_end := NULL;

    SELECT LEAST(
      coalesce((SELECT min((earned_at AT TIME ZONE 'Africa/Lagos')::date) FROM public.platform_fee_ledger), v_today_lagos),
      coalesce((SELECT min((created_at AT TIME ZONE 'Africa/Lagos')::date) FROM public.transactions WHERE type = 'transfer' AND payment_method IN ('bank_transfer', 'bulk_bank_transfer')), v_today_lagos),
      v_today_lagos - 13
    ) INTO v_earliest_date;

    -- Cap All-Time chart series to the last 90 days for chart legibility & query speed
    v_series_start := GREATEST(v_earliest_date, v_today_lagos - 89);
  END IF;

  -- 1. All-time, current period, and previous period gross revenue
  SELECT
    coalesce(sum(amount), 0),
    coalesce(sum(amount) FILTER (WHERE v_start IS NULL OR earned_at >= v_start), 0),
    coalesce(sum(amount) FILTER (WHERE v_prev_start IS NOT NULL AND earned_at >= v_prev_start AND earned_at < v_prev_end), 0)
  INTO v_all_time_revenue, v_gross_revenue, v_prev_gross_revenue
  FROM public.platform_fee_ledger;

  IF v_days > 0 AND v_prev_gross_revenue > 0 THEN
    v_growth_pct := round(((v_gross_revenue - v_prev_gross_revenue) / v_prev_gross_revenue) * 100.0, 2);
  ELSE
    v_growth_pct := NULL;
  END IF;

  -- 2. Estimated Flutterwave NIP transfer costs & free transfer subsidy
  --    Single bank transfers: VAT-inclusive NIP (10.75 / 26.88 / 53.75)
  --    Bulk bank transfers: ex-VAT NIP (10.00 / 25.00 / 50.00) because
  --    platform_fee_ledger records ex-VAT fee while bulk VAT is collected separately.
  WITH outbound AS (
    SELECT
      t.amount,
      CASE
        WHEN t.payment_method = 'bulk_bank_transfer' THEN
          CASE
            WHEN t.amount <= 5000 THEN 10.00::numeric
            WHEN t.amount <= 50000 THEN 25.00::numeric
            ELSE 50.00::numeric
          END
        ELSE
          CASE
            WHEN t.amount <= 5000 THEN 10.75::numeric
            WHEN t.amount <= 50000 THEN 26.88::numeric
            ELSE 53.75::numeric
          END
      END AS nip_cost,
      CASE
        WHEN coalesce(t.metadata->>'fee', '') ~ '^[0-9]+(\.[0-9]+)?$'
          THEN (t.metadata->>'fee')::numeric
        ELSE 0::numeric
      END AS charged_fee
    FROM public.transactions t
    WHERE t.type = 'transfer'
      AND t.payment_method IN ('bank_transfer', 'bulk_bank_transfer')
      AND lower(coalesce(t.status, '')) IN ('completed', 'successful', 'success')
      AND t.created_at IS NOT NULL
      AND (v_start IS NULL OR t.created_at >= v_start)
  )
  SELECT
    coalesce(sum(nip_cost), 0),
    count(*) FILTER (WHERE charged_fee <= 0)::integer,
    count(*) FILTER (WHERE charged_fee > 0)::integer,
    coalesce(sum(nip_cost) FILTER (WHERE charged_fee <= 0), 0),
    coalesce(sum(amount), 0),
    count(*)::integer,
    count(*) FILTER (WHERE amount > 50000)::integer
  INTO
    v_est_flw_cost,
    v_free_transfer_count,
    v_paid_transfer_count,
    v_free_transfer_cost,
    v_outbound_transfer_volume,
    v_outbound_transfer_count,
    v_outbound_gt50k_count
  FROM outbound;

  -- 3. Bank account setup bonus promo subsidies
  SELECT
    coalesce(sum(amount), 0),
    count(*)::integer
  INTO v_bonus_subsidy, v_bonus_claims_count
  FROM public.wallet_bank_bonus_claims
  WHERE v_start IS NULL OR claimed_at >= v_start;

  v_total_costs := round(v_est_flw_cost + v_bonus_subsidy, 2);
  v_est_net_profit := round(v_gross_revenue - v_total_costs, 2);
  IF v_gross_revenue > 0 THEN
    v_net_margin_pct := round((v_est_net_profit / v_gross_revenue) * 100.0, 2);
  ELSE
    v_net_margin_pct := NULL;
  END IF;

  -- 4. Processed Volume across all core money flows
  SELECT coalesce(sum(t.amount), 0)
  INTO v_contrib_volume
  FROM public.transactions t
  WHERE t.type IN ('contribution', 'payment')
    AND lower(coalesce(t.status, '')) IN ('completed', 'successful', 'success', 'paid')
    AND t.created_at IS NOT NULL
    AND (v_start IS NULL OR t.created_at >= v_start);

  SELECT coalesce(sum(c.expected_amount), 0)
  INTO v_adashe_payout_volume
  FROM public.adashe_cycles c
  WHERE c.status = 'paid_out'
    AND c.paid_out_at IS NOT NULL
    AND (v_start IS NULL OR c.paid_out_at >= v_start);

  SELECT coalesce(sum(
    CASE
      WHEN coalesce(t.metadata->>'gross_amount', '') ~ '^[0-9]+(\.[0-9]+)?$'
        THEN (t.metadata->>'gross_amount')::numeric
      ELSE t.amount
    END
  ), 0)
  INTO v_group_withdrawal_volume
  FROM public.transactions t
  WHERE t.type = 'withdrawal'
    AND t.contribution_id IS NOT NULL
    AND lower(coalesce(t.status, '')) IN ('completed', 'successful', 'success')
    AND t.created_at IS NOT NULL
    AND (v_start IS NULL OR t.created_at >= v_start);

  SELECT coalesce(sum(fs.amount), 0)
  INTO v_ice_vault_deposit_volume
  FROM public.fixed_savings fs
  WHERE fs.status <> 'failed'
    AND (v_start IS NULL OR coalesce(fs.locked_at, fs.requested_at) >= v_start);

  v_total_processed_volume := round(
    v_contrib_volume + v_outbound_transfer_volume + v_adashe_payout_volume + v_group_withdrawal_volume + v_ice_vault_deposit_volume,
    2
  );

  IF v_total_processed_volume > 0 THEN
    v_blended_take_rate_pct := round((v_gross_revenue / v_total_processed_volume) * 100.0, 4);
  ELSE
    v_blended_take_rate_pct := 0;
  END IF;

  -- 5. Business Model P&L Streams (all 6 revenue lines)
  WITH classified_ledger AS (
    SELECT
      l.transaction_id,
      l.amount,
      l.earned_at,
      CASE
        WHEN l.source = 'bank_transfer' THEN 'bank_transfer'
        WHEN l.source = 'adashe_payout' THEN 'adashe_payout'
        WHEN l.source = 'group_withdrawal' THEN 'group_withdrawal'
        WHEN l.source = 'group_creation' THEN
          CASE
            WHEN coalesce(t.metadata->>'group_type', '') = 'adashe'
              OR coalesce(t.description, '') ILIKE '%Adashe circle creation fee%'
              THEN 'adashe_creation'
            WHEN coalesce(t.metadata->>'group_privacy', '') = 'public'
              OR coalesce(t.description, '') ILIKE 'Public group creation fee%'
              THEN 'group_creation_public'
            ELSE 'group_creation_private'
          END
        ELSE l.source
      END AS stream_key
    FROM public.platform_fee_ledger l
    LEFT JOIN public.transactions t ON t.id = l.transaction_id
  ),
  stream_defs(sort_order, key, label, category) AS (
    VALUES
      (1, 'bank_transfer',          'Bank Transfers (Single & Bulk)',         'Payments'),
      (2, 'group_creation_public',  'Public Discover Pool Creation',          'Groups'),
      (3, 'group_creation_private', 'Paid Private Pool Creation',             'Groups'),
      (4, 'adashe_creation',        'Paid Adashe Circle Creation',            'Adashe'),
      (5, 'adashe_payout',          'Adashe Cycle Payout Fees',               'Adashe'),
      (6, 'group_withdrawal',       'Standard Group Withdrawal Fees',         'Groups')
  ),
  stream_agg AS (
    SELECT
      d.sort_order,
      d.key,
      d.label,
      d.category,
      coalesce(sum(cl.amount) FILTER (WHERE v_start IS NULL OR cl.earned_at >= v_start), 0)::numeric(15,2) AS revenue,
      coalesce(sum(cl.amount) FILTER (WHERE v_prev_start IS NOT NULL AND cl.earned_at >= v_prev_start AND cl.earned_at < v_prev_end), 0)::numeric(15,2) AS prev_revenue,
      count(cl.transaction_id) FILTER (WHERE v_start IS NULL OR cl.earned_at >= v_start)::integer AS tx_count
    FROM stream_defs d
    LEFT JOIN classified_ledger cl ON cl.stream_key = d.key
    GROUP BY d.sort_order, d.key, d.label, d.category
  ),
  stream_enriched AS (
    SELECT
      s.sort_order,
      s.key,
      s.label,
      s.category,
      s.revenue,
      s.prev_revenue,
      s.tx_count,
      CASE
        WHEN s.key = 'bank_transfer' THEN v_outbound_transfer_volume
        WHEN s.key = 'adashe_payout' THEN v_adashe_payout_volume
        WHEN s.key = 'group_withdrawal' THEN v_group_withdrawal_volume
        ELSE s.revenue
      END AS volume,
      CASE
        WHEN s.tx_count > 0 THEN round(s.revenue / s.tx_count, 2)
        ELSE 0::numeric
      END AS avg_fee,
      CASE
        WHEN v_gross_revenue > 0 THEN round((s.revenue / v_gross_revenue) * 100.0, 2)
        ELSE 0::numeric
      END AS share_pct,
      CASE
        WHEN s.key = 'bank_transfer' THEN v_est_flw_cost
        ELSE 0::numeric
      END AS est_direct_cost
    FROM stream_agg s
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'key', e.key,
        'label', e.label,
        'category', e.category,
        'revenue', e.revenue,
        'prev_revenue', e.prev_revenue,
        'tx_count', e.tx_count,
        'volume', e.volume,
        'avg_fee', e.avg_fee,
        'share_pct', e.share_pct,
        'est_direct_cost', e.est_direct_cost,
        'est_net_profit', round(e.revenue - e.est_direct_cost, 2),
        'margin_pct', CASE
          WHEN e.revenue > 0 THEN round(((e.revenue - e.est_direct_cost) / e.revenue) * 100.0, 2)
          ELSE NULL
        END
      )
      ORDER BY e.sort_order
    ),
    '[]'::jsonb
  )
  INTO v_streams
  FROM stream_enriched e;

  -- 6. Daily Revenue, Cost & Net Profit Series (Africa/Lagos calendar days)
  WITH days AS (
    SELECT generate_series(LEAST(v_series_start, v_series_end), v_series_end, interval '1 day')::date AS day
  ),
  daily_rev AS (
    SELECT
      (l.earned_at AT TIME ZONE 'Africa/Lagos')::date AS day,
      coalesce(sum(l.amount) FILTER (WHERE l.source = 'bank_transfer'), 0) AS bank_transfer,
      coalesce(sum(l.amount) FILTER (WHERE l.source = 'group_creation'), 0) AS group_creation,
      coalesce(sum(l.amount) FILTER (WHERE l.source = 'adashe_payout'), 0) AS adashe_payout,
      coalesce(sum(l.amount) FILTER (WHERE l.source = 'group_withdrawal'), 0) AS group_withdrawal,
      coalesce(sum(l.amount), 0) AS total_revenue
    FROM public.platform_fee_ledger l
    WHERE l.earned_at >= (LEAST(v_series_start, v_series_end)::timestamp AT TIME ZONE 'Africa/Lagos')
    GROUP BY 1
  ),
  daily_nip_cost AS (
    SELECT
      (t.created_at AT TIME ZONE 'Africa/Lagos')::date AS day,
      coalesce(sum(
        CASE
          WHEN t.payment_method = 'bulk_bank_transfer' THEN
            CASE
              WHEN t.amount <= 5000 THEN 10.00::numeric
              WHEN t.amount <= 50000 THEN 25.00::numeric
              ELSE 50.00::numeric
            END
          ELSE
            CASE
              WHEN t.amount <= 5000 THEN 10.75::numeric
              WHEN t.amount <= 50000 THEN 26.88::numeric
              ELSE 53.75::numeric
            END
        END
      ), 0) AS nip_cost
    FROM public.transactions t
    WHERE t.type = 'transfer'
      AND t.payment_method IN ('bank_transfer', 'bulk_bank_transfer')
      AND lower(coalesce(t.status, '')) IN ('completed', 'successful', 'success')
      AND t.created_at >= (LEAST(v_series_start, v_series_end)::timestamp AT TIME ZONE 'Africa/Lagos')
    GROUP BY 1
  ),
  daily_bonus AS (
    SELECT
      (c.claimed_at AT TIME ZONE 'Africa/Lagos')::date AS day,
      coalesce(sum(c.amount), 0) AS bonus_cost
    FROM public.wallet_bank_bonus_claims c
    WHERE c.claimed_at >= (LEAST(v_series_start, v_series_end)::timestamp AT TIME ZONE 'Africa/Lagos')
    GROUP BY 1
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'date', to_char(d.day, 'YYYY-MM-DD'),
        'bank_transfer', round(coalesce(r.bank_transfer, 0), 2),
        'group_creation', round(coalesce(r.group_creation, 0), 2),
        'adashe_payout', round(coalesce(r.adashe_payout, 0), 2),
        'group_withdrawal', round(coalesce(r.group_withdrawal, 0), 2),
        'total_revenue', round(coalesce(r.total_revenue, 0), 2),
        'est_cost', round(coalesce(nc.nip_cost, 0) + coalesce(b.bonus_cost, 0), 2),
        'net_profit', round(coalesce(r.total_revenue, 0) - (coalesce(nc.nip_cost, 0) + coalesce(b.bonus_cost, 0)), 2)
      )
      ORDER BY d.day ASC
    ),
    '[]'::jsonb
  )
  INTO v_daily_series
  FROM days d
  LEFT JOIN daily_rev r ON r.day = d.day
  LEFT JOIN daily_nip_cost nc ON nc.day = d.day
  LEFT JOIN daily_bonus b ON b.day = d.day;

  -- 7. Unit Economics, Conversion Funnel, Pipeline & Float
  WITH user_stats AS (
    SELECT
      count(*)::integer AS total_users,
      count(*) FILTER (WHERE bvn IS NOT NULL AND btrim(bvn) ~ '^[0-9]{11}$')::integer AS bvn_verified_users,
      coalesce(sum(coalesce(wallet_balance, 0)), 0)::numeric(15,2) AS platform_wallet_float
    FROM public.profiles
  ),
  active_30d AS (
    SELECT count(DISTINCT user_id)::integer AS cnt
    FROM public.transactions
    WHERE user_id IS NOT NULL
      AND created_at >= v_now - interval '30 days'
      AND lower(coalesce(status, '')) IN ('completed', 'successful', 'success', 'paid', 'pending')
  ),
  paying_in_period AS (
    SELECT count(DISTINCT t.user_id)::integer AS cnt
    FROM public.platform_fee_ledger l
    JOIN public.transactions t ON t.id = l.transaction_id
    WHERE t.user_id IS NOT NULL
      AND (v_start IS NULL OR l.earned_at >= v_start)
  ),
  std_groups AS (
    SELECT
      count(*)::integer AS total,
      count(*) FILTER (WHERE lower(coalesce(privacy, 'private')) = 'public')::integer AS public_cnt,
      count(*) FILTER (WHERE lower(coalesce(privacy, 'private')) <> 'public')::integer AS private_cnt,
      count(DISTINCT creator_id)::integer AS creator_cnt
    FROM public.contribution_groups
    WHERE coalesce(group_type, 'standard') = 'standard'
  ),
  all_group_liquidity AS (
    SELECT
      coalesce(sum(coalesce(current_amount, 0)), 0)::numeric(15,2) AS liquidity
    FROM public.contribution_groups
    WHERE coalesce(archived, false) = false
  ),
  paid_creation_counts AS (
    SELECT
      count(*) FILTER (
        WHERE l.source = 'group_creation'
          AND NOT (coalesce(t.metadata->>'group_type', '') = 'adashe' OR coalesce(t.description, '') ILIKE '%Adashe circle creation fee%')
          AND NOT (coalesce(t.metadata->>'group_privacy', '') = 'public' OR coalesce(t.description, '') ILIKE 'Public group creation fee%')
      )::integer AS paid_private_groups,
      count(*) FILTER (
        WHERE l.source = 'group_creation'
          AND NOT (coalesce(t.metadata->>'group_type', '') = 'adashe' OR coalesce(t.description, '') ILIKE '%Adashe circle creation fee%')
      )::integer AS paid_std_groups_all,
      count(DISTINCT t.user_id) FILTER (
        WHERE l.source = 'group_creation'
          AND NOT (coalesce(t.metadata->>'group_type', '') = 'adashe' OR coalesce(t.description, '') ILIKE '%Adashe circle creation fee%')
      )::integer AS paid_std_creators,
      count(*) FILTER (
        WHERE l.source = 'group_creation'
          AND (coalesce(t.metadata->>'group_type', '') = 'adashe' OR coalesce(t.description, '') ILIKE '%Adashe circle creation fee%')
      )::integer AS paid_adashe_circles
    FROM public.platform_fee_ledger l
    LEFT JOIN public.transactions t ON t.id = l.transaction_id
  ),
  adashe_stats AS (
    SELECT
      count(*)::integer AS total_circles,
      count(*) FILTER (WHERE circle_status IN ('forming', 'voting_schedule', 'active', 'paused'))::integer AS active_or_forming,
      count(*) FILTER (WHERE circle_status = 'completed')::integer AS completed_circles
    FROM public.adashe_circles
  ),
  adashe_pipeline_scheduled AS (
    SELECT
      coalesce(sum(cy.expected_amount), 0)::numeric(15,2) AS pot_vol,
      coalesce(sum(
        CASE
          WHEN coalesce(ac.fee_percent_snapshot, 0) <= 0 THEN 0::numeric
          WHEN coalesce(ac.fee_cap_snapshot, 0) > 0 THEN
            LEAST(
              LEAST(round(cy.expected_amount * ac.fee_percent_snapshot / 100.0, 2), ac.fee_cap_snapshot),
              GREATEST(cy.expected_amount - 0.01, 0)
            )
          ELSE
            LEAST(
              round(cy.expected_amount * ac.fee_percent_snapshot / 100.0, 2),
              GREATEST(cy.expected_amount - 0.01, 0)
            )
        END
      ), 0)::numeric(15,2) AS proj_fees
    FROM public.adashe_cycles cy
    JOIN public.adashe_circles ac ON ac.group_id = cy.group_id
    WHERE ac.circle_status IN ('forming', 'voting_schedule', 'active', 'paused')
      AND cy.status IN ('upcoming', 'collecting', 'ready_for_payout')
  ),
  adashe_pipeline_forming AS (
    SELECT
      coalesce(sum((ac.contribution_amount * ac.member_limit) * ac.member_limit), 0)::numeric(15,2) AS pot_vol,
      coalesce(sum(
        ac.member_limit * (
          CASE
            WHEN coalesce(ac.fee_percent_snapshot, 0) <= 0 THEN 0::numeric
            WHEN coalesce(ac.fee_cap_snapshot, 0) > 0 THEN
              LEAST(
                LEAST(round((ac.contribution_amount * ac.member_limit) * ac.fee_percent_snapshot / 100.0, 2), ac.fee_cap_snapshot),
                GREATEST((ac.contribution_amount * ac.member_limit) - 0.01, 0)
              )
            ELSE
              LEAST(
                round((ac.contribution_amount * ac.member_limit) * ac.fee_percent_snapshot / 100.0, 2),
                GREATEST((ac.contribution_amount * ac.member_limit) - 0.01, 0)
              )
          END
        )
      ), 0)::numeric(15,2) AS proj_fees
    FROM public.adashe_circles ac
    WHERE ac.circle_status IN ('forming', 'voting_schedule')
      AND NOT EXISTS (SELECT 1 FROM public.adashe_cycles cy WHERE cy.group_id = ac.group_id)
  ),
  ice_vault_stats AS (
    SELECT
      count(*) FILTER (WHERE status IN ('active', 'reserving') OR (status = 'matured' AND credited_at IS NULL))::integer AS active_plans,
      coalesce(sum(amount) FILTER (WHERE status IN ('active', 'reserving') OR (status = 'matured' AND credited_at IS NULL)), 0)::numeric(15,2) AS tvl,
      coalesce(round(avg(days) FILTER (WHERE status IN ('active', 'reserving')), 1), 0)::numeric(10,1) AS avg_lock_days
    FROM public.fixed_savings
  ),
  bulk_stats AS (
    SELECT
      count(DISTINCT t.bulk_batch_id)::integer AS batches,
      count(*)::integer AS recipients,
      coalesce(sum(t.amount), 0)::numeric(15,2) AS volume,
      coalesce(sum(
        CASE
          WHEN coalesce(t.metadata->>'fee', '') ~ '^[0-9]+(\.[0-9]+)?$'
            THEN (t.metadata->>'fee')::numeric
          ELSE 0::numeric
        END
      ), 0)::numeric(15,2) AS fees,
      coalesce(sum(
        CASE
          WHEN coalesce(t.metadata->>'vat', '') ~ '^[0-9]+(\.[0-9]+)?$'
            THEN (t.metadata->>'vat')::numeric
          ELSE 0::numeric
        END
      ), 0)::numeric(15,2) AS vat
    FROM public.transactions t
    WHERE t.type = 'transfer'
      AND t.payment_method = 'bulk_bank_transfer'
      AND t.bulk_batch_id IS NOT NULL
      AND lower(coalesce(t.status, '')) IN ('completed', 'successful', 'success')
      AND t.created_at IS NOT NULL
      AND (v_start IS NULL OR t.created_at >= v_start)
  )
  SELECT jsonb_build_object(
    'total_users', u.total_users,
    'bvn_verified_users', u.bvn_verified_users,
    'active_users_30d', a30.cnt,
    'paying_users', pp.cnt,
    'arpu', CASE WHEN u.total_users > 0 THEN round(v_gross_revenue / u.total_users, 2) ELSE 0 END,
    'active_arpu', CASE WHEN a30.cnt > 0 THEN round(v_gross_revenue / a30.cnt, 2) ELSE 0 END,
    'arppu', CASE WHEN pp.cnt > 0 THEN round(v_gross_revenue / pp.cnt, 2) ELSE 0 END,
    'standard_groups_total', sg.total,
    'standard_groups_public', sg.public_cnt,
    'standard_groups_private', sg.private_cnt,
    'standard_groups_paid_private', pc.paid_private_groups,
    'free_to_paid_group_conversion_pct', CASE
      WHEN sg.creator_cnt > 0 THEN round((pc.paid_std_creators::numeric / sg.creator_cnt::numeric) * 100.0, 2)
      ELSE 0
    END,
    'paid_standard_group_share_pct', CASE
      WHEN sg.total > 0 THEN round((pc.paid_std_groups_all::numeric / sg.total::numeric) * 100.0, 2)
      ELSE 0
    END,
    'adashe_circles_total', ast.total_circles,
    'adashe_circles_active_or_forming', ast.active_or_forming,
    'adashe_circles_completed', ast.completed_circles,
    'adashe_paid_circles', pc.paid_adashe_circles,
    'adashe_projected_pipeline_fees', round(aps.proj_fees + apf.proj_fees, 2),
    'adashe_projected_pot_volume', round(aps.pot_vol + apf.pot_vol, 2),
    'ice_vault_active_plans', iv.active_plans,
    'ice_vault_tvl', iv.tvl,
    'ice_vault_avg_lock_days', iv.avg_lock_days,
    'platform_wallet_float', u.platform_wallet_float,
    'platform_group_liquidity', agl.liquidity,
    'total_treasury_float', round(u.platform_wallet_float + agl.liquidity + iv.tvl, 2),
    'bulk_transfer_batches', bs.batches,
    'bulk_transfer_recipients', bs.recipients,
    'bulk_transfer_volume', bs.volume,
    'bulk_transfer_fees', bs.fees,
    'bulk_transfer_vat', bs.vat
  )
  INTO v_unit_economics
  FROM user_stats u
  CROSS JOIN active_30d a30
  CROSS JOIN paying_in_period pp
  CROSS JOIN std_groups sg
  CROSS JOIN all_group_liquidity agl
  CROSS JOIN paid_creation_counts pc
  CROSS JOIN adashe_stats ast
  CROSS JOIN adashe_pipeline_scheduled aps
  CROSS JOIN adashe_pipeline_forming apf
  CROSS JOIN ice_vault_stats iv
  CROSS JOIN bulk_stats bs;

  -- 8. Live Pricing & Bulk Settings Snapshot (for Strategy Insights)
  SELECT jsonb_build_object(
    'daily_free_transfers', pp.daily_free_transfers,
    'friday_free', pp.friday_free,
    'bank_transfer_fees_enabled', pp.bank_transfer_fees_enabled,
    'bank_transfer_small_fee', pp.bank_transfer_small_fee,
    'bank_transfer_large_fee', pp.bank_transfer_large_fee,
    'bank_transfer_threshold', pp.bank_transfer_threshold,
    'bank_transfer_high_fee', pp.bank_transfer_high_fee,
    'bank_transfer_high_threshold', pp.bank_transfer_high_threshold,
    'free_transfer_max_amount', pp.free_transfer_max_amount,
    'group_withdrawal_fees_enabled', pp.group_withdrawal_fees_enabled,
    'group_withdrawal_percent', pp.group_withdrawal_percent,
    'adashe_payout_fees_enabled', pp.adashe_payout_fees_enabled,
    'adashe_payout_percent', pp.adashe_payout_percent,
    'adashe_payout_fee_cap', pp.adashe_payout_fee_cap,
    'adashe_free_circles_limit', pp.adashe_free_circles_limit,
    'adashe_creation_fee', pp.adashe_creation_fee,
    'bulk_enabled', coalesce(bs.enabled, false),
    'bulk_small_fee', coalesce(bs.small_fee, 25),
    'bulk_medium_fee', coalesce(bs.medium_fee, 45),
    'bulk_large_fee', coalesce(bs.large_fee, 75),
    'bulk_vat_percent', coalesce(bs.vat_percent, 7.5)
  )
  INTO v_pricing_snapshot
  FROM public.platform_pricing pp
  LEFT JOIN public.bulk_transfer_settings bs ON bs.singleton
  WHERE pp.singleton;

  -- 9. Recent Fee Ledger Events (latest 15 in selected period)
  SELECT coalesce(
    jsonb_agg(to_jsonb(ev) ORDER BY ev.earned_at DESC, ev.transaction_id DESC),
    '[]'::jsonb
  )
  INTO v_recent_fee_events
  FROM (
    SELECT
      l.transaction_id,
      l.earned_at,
      l.source,
      CASE
        WHEN l.source = 'bank_transfer' THEN 'bank_transfer'
        WHEN l.source = 'adashe_payout' THEN 'adashe_payout'
        WHEN l.source = 'group_withdrawal' THEN 'group_withdrawal'
        WHEN l.source = 'group_creation' THEN
          CASE
            WHEN coalesce(t.metadata->>'group_type', '') = 'adashe'
              OR coalesce(t.description, '') ILIKE '%Adashe circle creation fee%'
              THEN 'adashe_creation'
            WHEN coalesce(t.metadata->>'group_privacy', '') = 'public'
              OR coalesce(t.description, '') ILIKE 'Public group creation fee%'
              THEN 'group_creation_public'
            ELSE 'group_creation_private'
          END
        ELSE l.source
      END AS stream_key,
      CASE
        WHEN l.source = 'bank_transfer' THEN
          CASE WHEN t.bulk_batch_id IS NOT NULL THEN 'Bulk Bank Transfer' ELSE 'Bank Transfer' END
        WHEN l.source = 'adashe_payout' THEN 'Adashe Payout Fee'
        WHEN l.source = 'group_withdrawal' THEN 'Group Withdrawal Fee'
        WHEN l.source = 'group_creation' THEN
          CASE
            WHEN coalesce(t.metadata->>'group_type', '') = 'adashe'
              OR coalesce(t.description, '') ILIKE '%Adashe circle creation fee%'
              THEN 'Adashe Circle Creation'
            WHEN coalesce(t.metadata->>'group_privacy', '') = 'public'
              OR coalesce(t.description, '') ILIKE 'Public group creation fee%'
              THEN 'Public Discover Pool'
            ELSE 'Paid Private Pool'
          END
        ELSE l.source
      END AS stream_label,
      l.amount,
      CASE
        WHEN l.source IN ('adashe_payout', 'group_withdrawal')
          AND coalesce(t.metadata->>'gross_amount', '') ~ '^[0-9]+(\.[0-9]+)?$'
          THEN (t.metadata->>'gross_amount')::numeric
        WHEN l.source = 'bank_transfer' THEN coalesce(t.amount, 0)
        ELSE l.amount
      END AS gross_amount,
      coalesce(NULLIF(btrim(p.name), ''), p.email, 'User') AS user_name,
      p.email AS user_email,
      coalesce(
        g.name,
        NULLIF(
          regexp_replace(
            coalesce(t.description, ''),
            '^(Public group creation fee for: |Private group creation fee for: |Group creation fee for: |Private Adashe circle creation fee for: )',
            ''
          ),
          coalesce(t.description, '')
        )
      ) AS group_name,
      t.description
    FROM public.platform_fee_ledger l
    LEFT JOIN public.transactions t ON t.id = l.transaction_id
    LEFT JOIN public.profiles p ON p.id = t.user_id
    LEFT JOIN public.contribution_groups g ON g.id = t.contribution_id
    WHERE v_start IS NULL OR l.earned_at >= v_start
    ORDER BY l.earned_at DESC, l.transaction_id DESC
    LIMIT 15
  ) ev;

  RETURN jsonb_build_object(
    'period_days', v_days,
    'generated_at', v_now,
    'summary', jsonb_build_object(
      'gross_revenue', v_gross_revenue,
      'prev_gross_revenue', v_prev_gross_revenue,
      'growth_pct', v_growth_pct,
      'all_time_revenue', v_all_time_revenue,
      'est_flutterwave_transfer_cost', round(v_est_flw_cost, 2),
      'free_transfer_count', v_free_transfer_count,
      'paid_transfer_count', v_paid_transfer_count,
      'free_transfer_cost', round(v_free_transfer_cost, 2),
      'outbound_transfer_count', v_outbound_transfer_count,
      'outbound_gt50k_count', v_outbound_gt50k_count,
      'bank_bonus_subsidy', round(v_bonus_subsidy, 2),
      'bank_bonus_claims_count', v_bonus_claims_count,
      'total_est_costs', v_total_costs,
      'est_net_profit', v_est_net_profit,
      'net_margin_pct', v_net_margin_pct,
      'total_processed_volume', v_total_processed_volume,
      'blended_take_rate_pct', v_blended_take_rate_pct
    ),
    'streams', v_streams,
    'daily_series', v_daily_series,
    'unit_economics', v_unit_economics,
    'pricing_snapshot', coalesce(v_pricing_snapshot, '{}'::jsonb),
    'recent_fee_events', v_recent_fee_events
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_revenue_profit_analytics(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_revenue_profit_analytics(integer) TO authenticated;

-- ============================================================================
-- 7. Reasonable SME Payroll Markup default on public.bulk_transfer_settings
--    Idempotent: only upgrades untouched pass-through defaults (10/25/50) ->
--    25/45/75 + 7.5% VAT (= 26.88 / 48.38 / 80.63 total -> +16.13 / +21.50 /
--    +26.88 net profit per recipient above FLW NIP cost 10.75 / 26.88 / 53.75).
-- ============================================================================
UPDATE public.bulk_transfer_settings
SET
  small_fee = 25,
  medium_fee = 45,
  large_fee = 75,
  revision = gen_random_uuid()
WHERE singleton
  AND small_fee = 10
  AND medium_fee = 25
  AND large_fee = 50;

NOTIFY pgrst, 'reload schema';

COMMIT;
