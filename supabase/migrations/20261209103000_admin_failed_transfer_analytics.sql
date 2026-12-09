-- Migration: 20261209103000_admin_failed_transfer_analytics.sql
-- Purpose:
--   1. Add admin-only `public.admin_failed_transfer_analytics(p_days)` RPC returning
--      detailed root-cause analysis: KPIs, failure rate vs total transfers, breakdown
--      by category/stage/wallet action, top failing destination banks, most affected
--      users, top recurring raw provider error messages, and Africa/Lagos daily trend.
--   2. Enrich `admin_page_records('failed_transfers', ...)` with joined transaction
--      balance snapshots, timing timestamps (created/dispatched/refunded), narration,
--      and current user wallet balance for deep per-transfer diagnostics.

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_failed_transfer_analytics(
  p_days integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_days integer := CASE WHEN p_days IS NULL OR p_days <= 0 THEN NULL ELSE least(365, greatest(1, p_days)) END;
  v_since timestamptz := CASE WHEN v_days IS NULL THEN '-infinity'::timestamptz ELSE now() - make_interval(days => v_days) END;
  v_total_flagged integer := 0;
BEGIN
  IF NOT coalesce(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Active administrator access required' USING ERRCODE = '42501';
  END IF;

  SELECT count(*)::integer INTO v_total_flagged
  FROM public.failed_transfer_reviews f
  WHERE f.created_at >= v_since;

  RETURN jsonb_build_object(
    'window_days', v_days,
    'generated_at', now(),
    'summary', (
      SELECT jsonb_build_object(
        'total_flagged', count(*),
        'open_count', count(*) FILTER (WHERE f.review_status = 'open'),
        'acknowledged_count', count(*) FILTER (WHERE f.review_status = 'acknowledged'),
        'resolved_count', count(*) FILTER (WHERE f.review_status = 'resolved'),
        'all_time_open', (SELECT count(*) FROM public.failed_transfer_reviews WHERE review_status = 'open'),
        'manual_recovery_open', (
          SELECT count(*) FROM public.failed_transfer_reviews
          WHERE wallet_action = 'manual_recovery_needed' AND review_status <> 'resolved'
        ),
        'total_attempted_amount', coalesce(sum(f.amount + f.fee), 0),
        'total_principal_amount', coalesce(sum(f.amount), 0),
        'total_refunded_amount', coalesce(sum(f.refunded_amount), 0),
        'auto_refunded_count', count(*) FILTER (WHERE f.wallet_action = 'auto_refunded'),
        'pre_debit_blocked_count', count(*) FILTER (WHERE f.failure_stage = 'pre_debit_blocked'),
        'pre_debit_blocked_amount', coalesce(sum(f.amount) FILTER (WHERE f.failure_stage = 'pre_debit_blocked'), 0),
        'low_balance_count', count(*) FILTER (WHERE f.failure_category = 'provider_insufficient_funds'),
        'low_balance_amount', coalesce(sum(f.amount) FILTER (WHERE f.failure_category = 'provider_insufficient_funds'), 0),
        'latest_flw_balance_snapshot', (
          SELECT f2.provider_balance_snapshot
          FROM public.failed_transfer_reviews f2
          WHERE f2.provider_balance_snapshot IS NOT NULL
          ORDER BY f2.updated_at DESC, f2.id DESC
          LIMIT 1
        ),
        'latest_flw_balance_at', (
          SELECT f2.updated_at
          FROM public.failed_transfer_reviews f2
          WHERE f2.provider_balance_snapshot IS NOT NULL
          ORDER BY f2.updated_at DESC, f2.id DESC
          LIMIT 1
        ),
        'total_transfers_in_period', (
          SELECT count(*) FROM public.transactions t
          WHERE t.type = 'transfer' AND coalesce(t.created_at, now()) >= v_since
        ),
        'completed_transfers_in_period', (
          SELECT count(*) FROM public.transactions t
          WHERE t.type = 'transfer' AND t.status = 'completed' AND coalesce(t.created_at, now()) >= v_since
        ),
        'pending_transfers_now', (
          SELECT count(*) FROM public.transactions t
          WHERE t.type = 'transfer' AND t.status = 'pending'
        )
      )
      FROM public.failed_transfer_reviews f
      WHERE f.created_at >= v_since
    ),
    'by_category', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'category', c.failure_category,
        'count', c.cnt,
        'open_count', c.open_cnt,
        'total_amount', c.total_amount,
        'refunded_amount', c.refunded_amount,
        'share_pct', CASE WHEN v_total_flagged > 0 THEN round((c.cnt::numeric / v_total_flagged::numeric) * 100, 1) ELSE 0 END
      ) ORDER BY c.cnt DESC, c.total_amount DESC), '[]'::jsonb)
      FROM (
        SELECT
          f.failure_category,
          count(*)::integer AS cnt,
          count(*) FILTER (WHERE f.review_status = 'open')::integer AS open_cnt,
          coalesce(sum(f.amount), 0) AS total_amount,
          coalesce(sum(f.refunded_amount), 0) AS refunded_amount
        FROM public.failed_transfer_reviews f
        WHERE f.created_at >= v_since
        GROUP BY f.failure_category
      ) c
    ),
    'by_stage', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'stage', s.failure_stage,
        'count', s.cnt,
        'total_amount', s.total_amount
      ) ORDER BY s.cnt DESC), '[]'::jsonb)
      FROM (
        SELECT
          f.failure_stage,
          count(*)::integer AS cnt,
          coalesce(sum(f.amount), 0) AS total_amount
        FROM public.failed_transfer_reviews f
        WHERE f.created_at >= v_since
        GROUP BY f.failure_stage
      ) s
    ),
    'by_wallet_action', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'wallet_action', w.wallet_action,
        'count', w.cnt,
        'total_amount', w.total_amount,
        'refunded_amount', w.refunded_amount
      ) ORDER BY w.cnt DESC), '[]'::jsonb)
      FROM (
        SELECT
          f.wallet_action,
          count(*)::integer AS cnt,
          coalesce(sum(f.amount), 0) AS total_amount,
          coalesce(sum(f.refunded_amount), 0) AS refunded_amount
        FROM public.failed_transfer_reviews f
        WHERE f.created_at >= v_since
        GROUP BY f.wallet_action
      ) w
    ),
    'top_banks', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'bank', b.bank_label,
        'count', b.cnt,
        'total_amount', b.total_amount,
        'low_balance_count', b.low_bal_cnt
      ) ORDER BY b.cnt DESC, b.total_amount DESC), '[]'::jsonb)
      FROM (
        SELECT
          coalesce(nullif(btrim(f.recipient_bank), ''), 'Unspecified bank') AS bank_label,
          count(*)::integer AS cnt,
          coalesce(sum(f.amount), 0) AS total_amount,
          count(*) FILTER (WHERE f.failure_category = 'provider_insufficient_funds')::integer AS low_bal_cnt
        FROM public.failed_transfer_reviews f
        WHERE f.created_at >= v_since
        GROUP BY 1
        ORDER BY cnt DESC, total_amount DESC
        LIMIT 8
      ) b
    ),
    'top_users', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'user_id', u.user_id,
        'name', u.name,
        'email', u.email,
        'count', u.cnt,
        'open_count', u.open_cnt,
        'total_amount', u.total_amount,
        'refunded_amount', u.refunded_amount
      ) ORDER BY u.cnt DESC, u.total_amount DESC), '[]'::jsonb)
      FROM (
        SELECT
          f.user_id,
          p.name,
          p.email,
          count(*)::integer AS cnt,
          count(*) FILTER (WHERE f.review_status = 'open')::integer AS open_cnt,
          coalesce(sum(f.amount), 0) AS total_amount,
          coalesce(sum(f.refunded_amount), 0) AS refunded_amount
        FROM public.failed_transfer_reviews f
        LEFT JOIN public.profiles p ON p.id = f.user_id
        WHERE f.created_at >= v_since
        GROUP BY f.user_id, p.name, p.email
        ORDER BY cnt DESC, total_amount DESC
        LIMIT 8
      ) u
    ),
    'top_reasons', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'reason', r.reason_label,
        'category', r.failure_category,
        'count', r.cnt,
        'total_amount', r.total_amount,
        'last_seen_at', r.last_seen_at
      ) ORDER BY r.cnt DESC, r.last_seen_at DESC), '[]'::jsonb)
      FROM (
        SELECT
          left(btrim(f.provider_reason), 180) AS reason_label,
          f.failure_category,
          count(*)::integer AS cnt,
          coalesce(sum(f.amount), 0) AS total_amount,
          max(f.created_at) AS last_seen_at
        FROM public.failed_transfer_reviews f
        WHERE f.created_at >= v_since
        GROUP BY 1, f.failure_category
        ORDER BY cnt DESC, last_seen_at DESC
        LIMIT 8
      ) r
    ),
    'daily_trend', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'day', d.day_key,
        'count', d.cnt,
        'total_amount', d.total_amount,
        'low_balance_count', d.low_bal_cnt,
        'other_count', d.other_cnt
      ) ORDER BY d.day_key ASC), '[]'::jsonb)
      FROM (
        SELECT
          to_char((f.created_at AT TIME ZONE 'Africa/Lagos')::date, 'YYYY-MM-DD') AS day_key,
          count(*)::integer AS cnt,
          coalesce(sum(f.amount), 0) AS total_amount,
          count(*) FILTER (WHERE f.failure_category = 'provider_insufficient_funds')::integer AS low_bal_cnt,
          count(*) FILTER (WHERE f.failure_category <> 'provider_insufficient_funds')::integer AS other_cnt
        FROM public.failed_transfer_reviews f
        WHERE f.created_at >= v_since
        GROUP BY 1
        ORDER BY 1 DESC
        LIMIT 30
      ) d
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_failed_transfer_analytics(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_failed_transfer_analytics(integer) TO authenticated;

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
      'user_profile', jsonb_build_object(
        'name', u.name,
        'email', u.email,
        'wallet_balance', u.wallet_balance,
        'status', u.status
      ),
      'reviewer_profile', CASE WHEN rev.id IS NULL THEN NULL ELSE jsonb_build_object('name', rev.name, 'email', rev.email) END,
      'tx_details', CASE WHEN t.id IS NULL THEN NULL ELSE jsonb_build_object(
        'id', t.id,
        'status', t.status,
        'balance_before', t.balance_before,
        'balance_after', t.balance_after,
        'created_at', t.created_at,
        'updated_at', t.updated_at,
        'dispatched_at', t.metadata->>'dispatched_at',
        'refunded_at', t.metadata->>'refunded_at',
        'narration', t.metadata->>'narration',
        'total_debited', t.metadata->>'total_debited',
        'payout_recovery_id', t.metadata->>'payout_recovery_id'
      ) END
    )
    FROM public.failed_transfer_reviews f
    LEFT JOIN public.profiles u ON u.id = f.user_id
    LEFT JOIN public.profiles rev ON rev.id = f.reviewed_by
    LEFT JOIN public.transactions t ON t.id = f.transaction_id
    WHERE (p_before_at IS NULL OR (coalesce(f.created_at, '-infinity'::timestamptz), f.id) < (p_before_at, v_cursor))
      AND (
        p_status = 'all'
        OR f.review_status = p_status
        OR (p_status = 'active' AND f.review_status IN ('open', 'acknowledged'))
      )
      AND (
        p_filter = 'all'
        OR f.failure_category = p_filter
        OR (p_filter = 'manual_recovery_needed' AND f.wallet_action = 'manual_recovery_needed')
        OR (p_filter = 'pre_debit_blocked' AND f.failure_stage = 'pre_debit_blocked')
      )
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

NOTIFY pgrst, 'reload schema';

COMMIT;
