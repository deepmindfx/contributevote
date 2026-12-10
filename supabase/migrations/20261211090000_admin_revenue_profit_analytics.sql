-- ============================================================================
-- Migration: 20261211090000_admin_revenue_profit_analytics.sql
-- Purpose:
--   Deep Revenue, Cost & Profit Analytics RPC for Super Admin
--   (`public.admin_revenue_profit_analytics`) covering:
--     1. Gross revenue, period-over-period growth, and all-time revenue
--     2. Estimated Flutterwave Nigerian NIP outbound transfer costs
--        (NGN 10.75 <= 5k | NGN 26.88 <= 50k | NGN 53.75 > 50k) including
--        free daily / Friday transfer subsidy cost
--     3. Bank account setup bonus promo subsidies (`wallet_bank_bonus_claims`)
--     4. Full 6-stream Business Model P&L breakdown
--     5. Daily revenue, cost, and net profit time series (Africa/Lagos)
--     6. Unit economics: ARPU, ARPPU, Standard & Adashe conversion funnel,
--        Adashe projected pipeline fees, Ice Vault TVL & float, Bulk Transfers
--     7. Recent fee ledger events with stream classification & actor context
-- ============================================================================

BEGIN;

-- Helpful read indexes for fast period scans in Super Admin analytics
CREATE INDEX IF NOT EXISTS idx_platform_fee_ledger_earned_at
  ON public.platform_fee_ledger (earned_at DESC, source);

CREATE INDEX IF NOT EXISTS idx_wallet_bank_bonus_claims_claimed_at
  ON public.wallet_bank_bonus_claims (claimed_at DESC);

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

  -- ==========================================================================
  -- 1. All-time, current period, and previous period gross revenue
  -- ==========================================================================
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

  -- ==========================================================================
  -- 2. Estimated Flutterwave NIP transfer costs & free transfer subsidy
  --    Nigerian NIP tiers: <= 5,000 -> 10.75 | <= 50,000 -> 26.88 | > 50,000 -> 53.75
  -- ==========================================================================
  WITH outbound AS (
    SELECT
      t.amount,
      CASE
        WHEN t.amount <= 5000 THEN 10.75::numeric
        WHEN t.amount <= 50000 THEN 26.88::numeric
        ELSE 53.75::numeric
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

  -- ==========================================================================
  -- 3. Bank account setup bonus promo subsidies
  -- ==========================================================================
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

  -- ==========================================================================
  -- 4. Processed Volume across all core money flows
  -- ==========================================================================
  -- Standard + Adashe contributions
  SELECT coalesce(sum(t.amount), 0)
  INTO v_contrib_volume
  FROM public.transactions t
  WHERE t.type IN ('contribution', 'payment')
    AND lower(coalesce(t.status, '')) IN ('completed', 'successful', 'success', 'paid')
    AND t.created_at IS NOT NULL
    AND (v_start IS NULL OR t.created_at >= v_start);

  -- Paid-out Adashe gross pots
  SELECT coalesce(sum(c.expected_amount), 0)
  INTO v_adashe_payout_volume
  FROM public.adashe_cycles c
  WHERE c.status = 'paid_out'
    AND c.paid_out_at IS NOT NULL
    AND (v_start IS NULL OR c.paid_out_at >= v_start);

  -- Standard group withdrawals (gross amount)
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

  -- Ice Vault deposits locked in period
  SELECT coalesce(sum(fs.amount), 0)
  INTO v_ice_vault_deposit_volume
  FROM public.fixed_savings fs
  WHERE fs.status <> 'failed'
    AND (v_start IS NULL OR coalesce(fs.locked_at, fs.requested_at) >= v_start);

  v_total_processed_volume := round(
    v_contrib_volume + v_outbound_transfer_volume + v_adashe_payout_volume + v_ice_vault_deposit_volume,
    2
  );

  IF v_total_processed_volume > 0 THEN
    v_blended_take_rate_pct := round((v_gross_revenue / v_total_processed_volume) * 100.0, 4);
  ELSE
    v_blended_take_rate_pct := 0;
  END IF;

  -- ==========================================================================
  -- 5. Business Model P&L Streams (all 6 revenue lines)
  -- ==========================================================================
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

  -- ==========================================================================
  -- 6. Daily Revenue, Cost & Net Profit Series (Africa/Lagos calendar days)
  -- ==========================================================================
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
          WHEN t.amount <= 5000 THEN 10.75::numeric
          WHEN t.amount <= 50000 THEN 26.88::numeric
          ELSE 53.75::numeric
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

  -- ==========================================================================
  -- 7. Unit Economics, Conversion Funnel, Pipeline & Float
  -- ==========================================================================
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
      count(DISTINCT creator_id)::integer AS creator_cnt,
      coalesce(sum(coalesce(current_amount, 0)) FILTER (WHERE coalesce(archived, false) = false), 0)::numeric(15,2) AS liquidity
    FROM public.contribution_groups
    WHERE coalesce(group_type, 'standard') = 'standard'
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
  -- Projected Adashe pipeline fees:
  --   A) Scheduled unpaid cycles in active/paused/voting circles
  --   B) Forming circles with no cycles generated yet (member_limit rounds x pot)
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
      count(*)::integer AS batches,
      coalesce(sum(recipient_count), 0)::integer AS recipients,
      coalesce(sum(principal), 0)::numeric(15,2) AS volume,
      coalesce(sum(fee), 0)::numeric(15,2) AS fees,
      coalesce(sum(vat), 0)::numeric(15,2) AS vat
    FROM public.bulk_transfer_batches
    WHERE authorized_at IS NOT NULL
      AND (v_start IS NULL OR authorized_at >= v_start)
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
    'platform_group_liquidity', sg.liquidity,
    'total_treasury_float', round(u.platform_wallet_float + sg.liquidity + iv.tvl, 2),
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
  CROSS JOIN paid_creation_counts pc
  CROSS JOIN adashe_stats ast
  CROSS JOIN adashe_pipeline_scheduled aps
  CROSS JOIN adashe_pipeline_forming apf
  CROSS JOIN ice_vault_stats iv
  CROSS JOIN bulk_stats bs;

  -- ==========================================================================
  -- 8. Live Pricing & Bulk Settings Snapshot (for Strategy Insights)
  -- ==========================================================================
  SELECT jsonb_build_object(
    'daily_free_transfers', pp.daily_free_transfers,
    'friday_free', pp.friday_free,
    'bank_transfer_fees_enabled', pp.bank_transfer_fees_enabled,
    'bank_transfer_small_fee', pp.bank_transfer_small_fee,
    'bank_transfer_large_fee', pp.bank_transfer_large_fee,
    'bank_transfer_threshold', pp.bank_transfer_threshold,
    'group_withdrawal_fees_enabled', pp.group_withdrawal_fees_enabled,
    'group_withdrawal_percent', pp.group_withdrawal_percent,
    'adashe_payout_fees_enabled', pp.adashe_payout_fees_enabled,
    'adashe_payout_percent', pp.adashe_payout_percent,
    'adashe_payout_fee_cap', pp.adashe_payout_fee_cap,
    'adashe_free_circles_limit', pp.adashe_free_circles_limit,
    'adashe_creation_fee', pp.adashe_creation_fee,
    'bulk_enabled', coalesce(bs.enabled, false),
    'bulk_small_fee', coalesce(bs.small_fee, 10),
    'bulk_medium_fee', coalesce(bs.medium_fee, 25),
    'bulk_large_fee', coalesce(bs.large_fee, 50),
    'bulk_vat_percent', coalesce(bs.vat_percent, 7.5)
  )
  INTO v_pricing_snapshot
  FROM public.platform_pricing pp
  LEFT JOIN public.bulk_transfer_settings bs ON bs.singleton
  WHERE pp.singleton;

  -- ==========================================================================
  -- 9. Recent Fee Ledger Events (latest 15 in selected period)
  -- ==========================================================================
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

  -- ==========================================================================
  -- Final JSONB Response
  -- ==========================================================================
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

NOTIFY pgrst, 'reload schema';

COMMIT;
