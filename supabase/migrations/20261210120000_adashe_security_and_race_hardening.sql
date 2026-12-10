-- Migration: 20261210120000_adashe_security_and_race_hardening.sql
-- Purpose: Comprehensive security, race-condition, lock-order, RLS privacy, and
--          governance hardening for Adashe (Rotational Savings) circles.
--          100% idempotent; safe to re-run without altering standard pools.

BEGIN;

-- ============================================================================
-- 1. Extend inbound_payment_review_reason_check for blocked Adashe VA transfers
-- ============================================================================
ALTER TABLE public.inbound_payment_review
  DROP CONSTRAINT IF EXISTS inbound_payment_review_reason_check;

ALTER TABLE public.inbound_payment_review
  ADD CONSTRAINT inbound_payment_review_reason_check CHECK (
    reason = ANY (ARRAY[
      'destination_unresolved'::text,
      'settlement_failed'::text,
      'missing_checkout_intent'::text,
      'group_inactive_or_archived'::text,
      'adashe_group_bank_transfer_blocked'::text
    ])
  );

-- ============================================================================
-- 2. Private Adashe PII boundary: separate group visibility from member details
-- ============================================================================
CREATE OR REPLACE FUNCTION public.can_view_group(p_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT FROM public.contribution_groups g WHERE g.id = p_group_id AND (
      (g.privacy = 'public' AND g.group_type = 'standard' AND NOT coalesce(g.archived, false))
      OR (auth.uid() IS NOT NULL AND (
        g.creator_id = auth.uid()
        OR public.is_admin()
        OR (
          g.group_type = 'standard'
          AND EXISTS (
            SELECT FROM public.contributors c
            WHERE c.group_id = g.id AND c.user_id = auth.uid()
          )
        )
        OR EXISTS (
          SELECT FROM public.adashe_members m
          WHERE m.group_id = g.id
            AND m.user_id = auth.uid()
            AND m.status IN ('pending_approval', 'active', 'defaulted')
        )
      ))
    )
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_view_adashe_member_details(p_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.contribution_groups g
    WHERE g.id = p_group_id
      AND g.group_type = 'adashe'
      AND (
        g.creator_id = auth.uid()
        OR public.is_admin()
        OR EXISTS (
          SELECT 1
          FROM public.adashe_members m
          WHERE m.group_id = g.id
            AND m.user_id = auth.uid()
            AND m.status IN ('active', 'defaulted')
        )
      )
  );
$function$;

REVOKE ALL ON FUNCTION public.can_view_adashe_member_details(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_adashe_member_details(uuid) TO authenticated, service_role;

-- Tighten RLS policies on Adashe tables so pending_approval users cannot read
-- other members' identities, payments, votes, or audit logs before approval.
DROP POLICY IF EXISTS "Adashe circle members can view circle" ON public.adashe_circles;
CREATE POLICY "Adashe circle members can view circle"
  ON public.adashe_circles FOR SELECT TO authenticated
  USING (public.can_view_group(group_id));

DROP POLICY IF EXISTS "Adashe circle members can view members" ON public.adashe_members;
CREATE POLICY "Adashe circle members can view members"
  ON public.adashe_members FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.can_view_adashe_member_details(group_id));

DROP POLICY IF EXISTS "Adashe circle members can view cycles" ON public.adashe_cycles;
CREATE POLICY "Adashe circle members can view cycles"
  ON public.adashe_cycles FOR SELECT TO authenticated
  USING (public.can_view_adashe_member_details(group_id));

DROP POLICY IF EXISTS "Adashe circle members can view cycle contributions" ON public.adashe_cycle_contributions;
CREATE POLICY "Adashe circle members can view cycle contributions"
  ON public.adashe_cycle_contributions FOR SELECT TO authenticated
  USING (public.can_view_adashe_member_details(group_id));

DROP POLICY IF EXISTS "Adashe circle members can view proposals" ON public.adashe_governance_proposals;
CREATE POLICY "Adashe circle members can view proposals"
  ON public.adashe_governance_proposals FOR SELECT TO authenticated
  USING (public.can_view_adashe_member_details(group_id));

DROP POLICY IF EXISTS "Adashe circle members can view proposal votes" ON public.adashe_governance_votes;
CREATE POLICY "Adashe circle members can view proposal votes"
  ON public.adashe_governance_votes FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.adashe_governance_proposals p
      WHERE p.id = proposal_id AND public.can_view_adashe_member_details(p.group_id)
    )
  );

DROP POLICY IF EXISTS "Adashe circle members can view audit events" ON public.adashe_audit_events;
CREATE POLICY "Adashe circle members can view audit events"
  ON public.adashe_audit_events FOR SELECT TO authenticated
  USING (public.can_view_adashe_member_details(group_id));

-- Update get_adashe_circle_details so pending_approval callers only see minimal
-- circle summary + their own membership state (empty roster/cycles/payments/votes/audit).
CREATE OR REPLACE FUNCTION public.get_adashe_circle_details(p_group_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_can_view_details boolean := false;
  v_current_cycle_id uuid;
  v_members jsonb := '[]'::jsonb;
  v_cycles jsonb := '[]'::jsonb;
  v_current_payments jsonb := '[]'::jsonb;
  v_proposals jsonb := '[]'::jsonb;
  v_audit_events jsonb := '[]'::jsonb;
  v_my_member public.adashe_members%ROWTYPE;
  v_has_paid_current boolean := false;
  v_my_membership jsonb := NULL;
BEGIN
  IF v_uid IS NULL OR NOT public.can_view_group(p_group_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'You do not have access to this Adashe circle.');
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id;
  IF NOT FOUND OR v_group.group_type <> 'adashe' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adashe circle not found.');
  END IF;

  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adashe circle settings not found.');
  END IF;

  v_can_view_details := public.can_view_adashe_member_details(p_group_id);

  IF v_can_view_details THEN
    SELECT id INTO v_current_cycle_id
    FROM public.adashe_cycles
    WHERE group_id = p_group_id AND cycle_number = v_circle.current_cycle_number;

    SELECT coalesce(jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'user_id', m.user_id,
        'name', coalesce(NULLIF(btrim(p.name), ''), 'Member'),
        'avatar', NULLIF(btrim(p.preferences->>'profileImage'), ''),
        'status', m.status,
        'payout_position', m.payout_position,
        'has_received_payout', m.has_received_payout,
        'received_payout_at', m.received_payout_at,
        'approved_by', m.approved_by,
        'joined_at', m.joined_at,
        'is_creator', (m.user_id = v_group.creator_id)
      )
      ORDER BY
        CASE m.status
          WHEN 'active' THEN 1
          WHEN 'defaulted' THEN 2
          WHEN 'pending_approval' THEN 3
          ELSE 4
        END,
        m.payout_position NULLS LAST,
        m.joined_at ASC
    ), '[]'::jsonb)
    INTO v_members
    FROM public.adashe_members m
    LEFT JOIN public.profiles p ON p.id = m.user_id
    WHERE m.group_id = p_group_id
      AND m.status IN ('active', 'defaulted', 'pending_approval');

    SELECT coalesce(jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'cycle_number', c.cycle_number,
        'recipient_user_id', c.recipient_user_id,
        'recipient_name', coalesce(NULLIF(btrim(p.name), ''), 'Member'),
        'recipient_avatar', NULLIF(btrim(p.preferences->>'profileImage'), ''),
        'expected_amount', c.expected_amount,
        'collected_amount', c.collected_amount,
        'paid_count', c.paid_count,
        'due_date', c.due_date,
        'grace_ends_at', c.grace_ends_at,
        'status', c.status,
        'payout_transaction_id', c.payout_transaction_id,
        'payout_reference_id', t.reference_id,
        'paid_out_at', c.paid_out_at,
        'overdue_flagged_at', c.overdue_flagged_at
      )
      ORDER BY c.cycle_number ASC
    ), '[]'::jsonb)
    INTO v_cycles
    FROM public.adashe_cycles c
    LEFT JOIN public.profiles p ON p.id = c.recipient_user_id
    LEFT JOIN public.transactions t ON t.id = c.payout_transaction_id
    WHERE c.group_id = p_group_id;

    IF v_current_cycle_id IS NOT NULL THEN
      SELECT coalesce(jsonb_agg(
        jsonb_build_object(
          'id', cc.id,
          'cycle_id', cc.cycle_id,
          'user_id', cc.user_id,
          'payer_name', coalesce(NULLIF(btrim(p.name), ''), 'Member'),
          'payer_avatar', NULLIF(btrim(p.preferences->>'profileImage'), ''),
          'amount', cc.amount,
          'transaction_id', cc.transaction_id,
          'reference_id', t.reference_id,
          'refund_transaction_id', cc.refund_transaction_id,
          'status', cc.status,
          'paid_at', cc.paid_at,
          'refunded_at', cc.refunded_at
        )
        ORDER BY cc.paid_at ASC
      ), '[]'::jsonb)
      INTO v_current_payments
      FROM public.adashe_cycle_contributions cc
      LEFT JOIN public.profiles p ON p.id = cc.user_id
      LEFT JOIN public.transactions t ON t.id = cc.transaction_id
      WHERE cc.cycle_id = v_current_cycle_id;
    END IF;

    SELECT coalesce(jsonb_agg(
      jsonb_build_object(
        'id', pr.id,
        'cycle_id', pr.cycle_id,
        'proposal_type', pr.proposal_type,
        'proposed_by', pr.proposed_by,
        'proposer_name', coalesce(NULLIF(btrim(pp.name), ''), 'Member'),
        'payload', pr.payload,
        'reason', pr.reason,
        'status', pr.status,
        'eligible_voter_ids', pr.eligible_voter_ids,
        'total_eligible_voters', pr.total_eligible_voters,
        'approval_threshold', pr.approval_threshold,
        'voting_deadline', pr.voting_deadline,
        'executed_at', pr.executed_at,
        'created_at', pr.created_at,
        'votes_for', (SELECT count(*)::integer FROM public.adashe_governance_votes v WHERE v.proposal_id = pr.id AND v.vote = true),
        'votes_against', (SELECT count(*)::integer FROM public.adashe_governance_votes v WHERE v.proposal_id = pr.id AND v.vote = false),
        'my_vote', (SELECT v.vote FROM public.adashe_governance_votes v WHERE v.proposal_id = pr.id AND v.user_id = v_uid),
        'votes', coalesce((
          SELECT jsonb_agg(
            jsonb_build_object(
              'user_id', v.user_id,
              'voter_name', coalesce(NULLIF(btrim(vp.name), ''), 'Member'),
              'vote', v.vote,
              'voted_at', v.voted_at
            )
            ORDER BY v.voted_at ASC
          )
          FROM public.adashe_governance_votes v
          LEFT JOIN public.profiles vp ON vp.id = v.user_id
          WHERE v.proposal_id = pr.id
        ), '[]'::jsonb)
      )
      ORDER BY
        CASE WHEN pr.status = 'pending' THEN 0 ELSE 1 END,
        pr.created_at DESC
    ), '[]'::jsonb)
    INTO v_proposals
    FROM public.adashe_governance_proposals pr
    LEFT JOIN public.profiles pp ON pp.id = pr.proposed_by
    WHERE pr.group_id = p_group_id;

    SELECT coalesce(jsonb_agg(sub.evt ORDER BY sub.created_at DESC), '[]'::jsonb)
    INTO v_audit_events
    FROM (
      SELECT
        e.created_at,
        jsonb_build_object(
          'id', e.id,
          'actor_user_id', e.actor_user_id,
          'actor_name', CASE WHEN e.actor_user_id IS NULL THEN 'CollectiPay System' ELSE coalesce(NULLIF(btrim(p.name), ''), 'Member') END,
          'event_type', e.event_type,
          'summary', e.summary,
          'metadata', e.metadata,
          'created_at', e.created_at
        ) AS evt
      FROM public.adashe_audit_events e
      LEFT JOIN public.profiles p ON p.id = e.actor_user_id
      WHERE e.group_id = p_group_id
      ORDER BY e.created_at DESC
      LIMIT 100
    ) sub;
  END IF;

  SELECT * INTO v_my_member
  FROM public.adashe_members
  WHERE group_id = p_group_id AND user_id = v_uid;

  IF FOUND THEN
    IF v_can_view_details AND v_current_cycle_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1 FROM public.adashe_cycle_contributions
        WHERE cycle_id = v_current_cycle_id AND user_id = v_uid AND status = 'paid'
      ) INTO v_has_paid_current;
    END IF;
    v_my_membership := jsonb_build_object(
      'id', v_my_member.id,
      'user_id', v_my_member.user_id,
      'status', v_my_member.status,
      'payout_position', v_my_member.payout_position,
      'has_received_payout', v_my_member.has_received_payout,
      'is_creator', (v_uid = v_group.creator_id),
      'has_paid_current_cycle', v_has_paid_current,
      'can_vote', (v_my_member.status = 'active')
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'group', jsonb_build_object(
      'id', v_group.id,
      'name', v_group.name,
      'description', v_group.description,
      'creator_id', v_group.creator_id,
      'category', v_group.category,
      'cover_image_url', v_group.cover_image_url,
      'status', v_group.status,
      'archived', coalesce(v_group.archived, false),
      'current_amount', CASE WHEN v_can_view_details THEN coalesce(v_group.current_amount, 0) ELSE 0 END,
      'target_amount', v_group.target_amount,
      'voting_threshold', coalesce(v_group.voting_threshold, 60),
      'created_at', v_group.created_at
    ),
    'circle', jsonb_build_object(
      'group_id', v_circle.group_id,
      'member_limit', v_circle.member_limit,
      'contribution_amount', v_circle.contribution_amount,
      'pot_amount', v_circle.contribution_amount * v_circle.member_limit,
      'frequency', v_circle.frequency,
      'start_date', v_circle.start_date,
      'grace_period_hours', v_circle.grace_period_hours,
      'payout_order_mode', v_circle.payout_order_mode,
      'circle_status', v_circle.circle_status,
      'current_cycle_number', v_circle.current_cycle_number,
      'schedule_locked_at', v_circle.schedule_locked_at,
      'draw_seed', CASE WHEN v_can_view_details THEN v_circle.draw_seed ELSE NULL END,
      'fee_percent_snapshot', v_circle.fee_percent_snapshot,
      'fee_cap_snapshot', v_circle.fee_cap_snapshot,
      'created_at', v_circle.created_at,
      'updated_at', v_circle.updated_at
    ),
    'members', v_members,
    'cycles', v_cycles,
    'current_cycle_payments', v_current_payments,
    'proposals', v_proposals,
    'audit_events', v_audit_events,
    'my_membership', v_my_membership
  );
END;
$function$;

-- ============================================================================
-- 3. Rebase delayed circle activation start_date so Round 1 never starts overdue
-- ============================================================================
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
 SET search_path TO ''
AS $function$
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
  v_effective_start timestamptz;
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

  v_effective_start := GREATEST(v_circle.start_date, v_locked_at);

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

    v_due := public.adashe_compute_cycle_due_date(v_effective_start, v_circle.frequency, v_i);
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
      start_date = v_effective_start,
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
      'effective_start_date', v_effective_start,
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
    'start_date', v_effective_start,
    'schedule_locked_at', v_locked_at,
    'draw_seed', p_draw_seed,
    'current_cycle_number', 1,
    'roster', v_roster
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.internal_lock_and_create_adashe_cycles(uuid, uuid[], text, text, text, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- ============================================================================
-- 4. Harden internal_execute_adashe_cycle_payout
--    - Blocks payouts on frozen/paused/archived circles
--    - Detects concurrent recipient swap (defers safely instead of deadlocking)
--    - Auto-expires stale cycle-scoped / all proposals on payout / completion
--    - Restores circle_completed audit event & full metadata key parity
-- ============================================================================
CREATE OR REPLACE FUNCTION public.internal_execute_adashe_cycle_payout(p_cycle_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  IF coalesce(v_group.archived, false)
    OR coalesce(v_group.status, 'active') <> 'active'
    OR v_circle.circle_status <> 'active' THEN
    RETURN jsonb_build_object(
      'success', false,
      'deferred', true,
      'error', 'Circle is paused, frozen, or archived; payout deferred until active.'
    );
  END IF;

  IF v_cycle.recipient_user_id IS DISTINCT FROM v_target_recipient_id THEN
    RETURN jsonb_build_object(
      'success', false,
      'deferred', true,
      'error', 'Cycle recipient updated concurrently; payout deferred for clean retry.'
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
      'adashe_event', 'cycle_payout',
      'group_type', 'adashe',
      'group_id', v_group.id,
      'group_name', v_group.name,
      'cycle_id', v_cycle.id,
      'cycle_number', v_cycle.cycle_number,
      'gross_amount', v_gross,
      'fee', v_fee,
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

  -- Expire stale pending proposals scoped to this settled cycle (or ALL pending proposals on completion)
  UPDATE public.adashe_governance_proposals
  SET status = 'expired', updated_at = now()
  WHERE group_id = v_group.id
    AND status = 'pending'
    AND (
      v_is_final
      OR (proposal_type IN ('extend_grace', 'cancel_and_refund_cycle') AND cycle_id = v_cycle.id)
    );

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

  IF v_is_final THEN
    INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
    VALUES (
      v_group.id,
      v_recipient.id,
      'circle_completed',
      format('All %s rounds completed! Every member of "%s" has collected their payout.',
        v_circle.member_limit, v_group.name),
      jsonb_build_object(
        'final_cycle_id', v_cycle.id,
        'final_cycle_number', v_cycle.cycle_number,
        'final_transaction_id', v_tx_id
      )
    );
  END IF;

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
$function$;

REVOKE ALL ON FUNCTION public.internal_execute_adashe_cycle_payout(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- ============================================================================
-- 5. Harden pay_adashe_cycle_contribution against replace_member AB-BA deadlock
-- ============================================================================
CREATE OR REPLACE FUNCTION public.pay_adashe_cycle_contribution(
  p_group_id uuid,
  p_cycle_id uuid,
  p_pin text,
  p_attempt_id text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_attempt_key text := nullif(btrim(coalesce(p_attempt_id, '')), '');
  v_existing_attempt public.adashe_contribution_attempts%ROWTYPE;
  v_cycle_recipient_id uuid;
  v_lock_profile_ids uuid[];
  v_payer record;
  v_pin_check json;
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_cycle public.adashe_cycles%ROWTYPE;
  v_member public.adashe_members%ROWTYPE;
  v_amount numeric;
  v_balance_before numeric;
  v_balance_after numeric;
  v_ref text;
  v_tx_id uuid;
  v_new_paid_count integer;
  v_new_collected numeric;
  v_payout jsonb := NULL;
  v_payout_triggered boolean := false;
  v_response jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sign in to pay your Adashe round.');
  END IF;

  IF p_group_id IS NULL OR p_cycle_id IS NULL OR v_attempt_key IS NULL OR length(v_attempt_key) > 128 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid payment confirmation request.');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('adashe-pay:' || v_uid::text || ':' || v_attempt_key, 0));

  SELECT * INTO v_existing_attempt
  FROM public.adashe_contribution_attempts
  WHERE user_id = v_uid AND attempt_id = v_attempt_key;
  IF FOUND THEN
    IF v_existing_attempt.cycle_id IS DISTINCT FROM p_cycle_id THEN
      RETURN jsonb_build_object('success', false, 'error', 'This payment confirmation belongs to another round.');
    END IF;
    RETURN v_existing_attempt.response || jsonb_build_object('replayed', true);
  END IF;

  -- Pre-fetch cycle recipient without locking so we lock payer + recipient profiles together in ORDER BY id
  SELECT recipient_user_id INTO v_cycle_recipient_id
  FROM public.adashe_cycles
  WHERE id = p_cycle_id AND group_id = p_group_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adashe round not found.');
  END IF;

  SELECT array_agg(DISTINCT x ORDER BY x) INTO v_lock_profile_ids
  FROM unnest(ARRAY[v_uid, v_cycle_recipient_id]) x
  WHERE x IS NOT NULL;

  PERFORM 1 FROM public.profiles WHERE id = ANY(v_lock_profile_ids) ORDER BY id FOR UPDATE;

  SELECT id, name, wallet_balance, coalesce(status, 'active') AS status
  INTO v_payer
  FROM public.profiles
  WHERE id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Your profile was not found.');
  END IF;

  IF v_payer.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', format('Your account is currently %s and cannot pay.', v_payer.status));
  END IF;

  v_pin_check := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin_check->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_pin_check::jsonb;
  END IF;

  -- Canonical lock order: profiles -> contribution_groups -> adashe_circles -> adashe_cycles -> adashe_members
  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_group.group_type <> 'adashe' OR coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This Adashe circle is not currently accepting payments.');
  END IF;

  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_circle.circle_status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This Adashe circle is not active right now.');
  END IF;

  SELECT * INTO v_cycle FROM public.adashe_cycles WHERE id = p_cycle_id AND group_id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_cycle.status <> 'collecting' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This round is no longer open for payment.');
  END IF;

  SELECT * INTO v_member
  FROM public.adashe_members
  WHERE group_id = p_group_id AND user_id = v_uid AND status IN ('active', 'defaulted')
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only active members of this circle can pay this round.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.adashe_cycle_contributions
    WHERE cycle_id = p_cycle_id AND user_id = v_uid
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'You have already paid for this round.');
  END IF;

  v_amount := v_circle.contribution_amount;
  v_balance_before := coalesce(v_payer.wallet_balance, 0);
  IF v_balance_before < v_amount THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Insufficient wallet balance',
      'current_balance', v_balance_before,
      'required', v_amount
    );
  END IF;

  v_balance_after := v_balance_before - v_amount;
  v_ref := 'ADASHE_PAY_' || p_cycle_id::text || '_' || v_uid::text;

  UPDATE public.profiles
  SET wallet_balance = v_balance_after, updated_at = now()
  WHERE id = v_uid;

  UPDATE public.contribution_groups
  SET current_amount = coalesce(current_amount, 0) + v_amount, updated_at = now()
  WHERE id = p_group_id;

  INSERT INTO public.transactions (
    user_id, contribution_id, type, amount, description, status,
    payment_method, reference_id, anonymous, balance_before, balance_after, metadata
  ) VALUES (
    v_uid,
    p_group_id,
    'contribution',
    v_amount,
    format('Adashe Round %s payment to %s', v_cycle.cycle_number, v_group.name),
    'completed',
    'wallet',
    v_ref,
    false,
    v_balance_before,
    v_balance_after,
    jsonb_build_object(
      'source', 'wallet',
      'adashe_event', 'cycle_contribution',
      'group_id', p_group_id,
      'group_name', v_group.name,
      'cycle_id', p_cycle_id,
      'cycle_number', v_cycle.cycle_number,
      'pin_verified', true
    )
  )
  RETURNING id INTO v_tx_id;

  INSERT INTO public.adashe_cycle_contributions (
    cycle_id, group_id, user_id, amount, transaction_id, status, paid_at
  ) VALUES (
    p_cycle_id, p_group_id, v_uid, v_amount, v_tx_id, 'paid', now()
  );

  INSERT INTO public.contributors (
    group_id, user_id, amount, total_contributed, contribution_count,
    has_voting_rights, join_method, anonymous, joined_at, last_contribution_at
  ) VALUES (
    p_group_id, v_uid, v_amount, v_amount, 1,
    true, 'wallet', false, now(), now()
  )
  ON CONFLICT (group_id, user_id) DO UPDATE
  SET total_contributed = coalesce(public.contributors.total_contributed, 0) + v_amount,
      contribution_count = coalesce(public.contributors.contribution_count, 0) + 1,
      has_voting_rights = true,
      last_contribution_at = now(),
      updated_at = now();

  IF v_member.status = 'defaulted' THEN
    UPDATE public.adashe_members
    SET status = 'active', updated_at = now()
    WHERE id = v_member.id;

    INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
    VALUES (
      p_group_id,
      v_uid,
      'default_cured',
      format('%s paid overdue Round %s contribution and restored active standing.',
        coalesce(NULLIF(btrim(v_payer.name), ''), 'Member'), v_cycle.cycle_number),
      jsonb_build_object('cycle_id', p_cycle_id, 'cycle_number', v_cycle.cycle_number)
    );
  END IF;

  v_new_collected := v_cycle.collected_amount + v_amount;
  v_new_paid_count := v_cycle.paid_count + 1;

  UPDATE public.adashe_cycles
  SET collected_amount = v_new_collected,
      paid_count = v_new_paid_count,
      status = CASE WHEN v_new_paid_count = v_circle.member_limit THEN 'ready_for_payout' ELSE 'collecting' END,
      updated_at = now()
  WHERE id = p_cycle_id;

  INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
  VALUES (
    p_group_id,
    v_uid,
    'cycle_contribution_paid',
    format('%s paid %s%s for Round %s (%s/%s paid).',
      coalesce(NULLIF(btrim(v_payer.name), ''), 'Member'),
      chr(8358),
      to_char(v_amount, 'FM999,999,999,990.00'),
      v_cycle.cycle_number,
      v_new_paid_count,
      v_circle.member_limit
    ),
    jsonb_build_object(
      'cycle_id', p_cycle_id,
      'cycle_number', v_cycle.cycle_number,
      'amount', v_amount,
      'transaction_id', v_tx_id,
      'reference_id', v_ref,
      'paid_count', v_new_paid_count,
      'member_limit', v_circle.member_limit
    )
  );

  -- Only run inline payout if recipient did not change via concurrent replace_member
  -- (prevents locking a newly-assigned recipient profile while holding group/cycle locks).
  IF v_new_paid_count = v_circle.member_limit THEN
    IF v_cycle.recipient_user_id = v_cycle_recipient_id THEN
      v_payout_triggered := true;
      v_payout := public.internal_execute_adashe_cycle_payout(p_cycle_id);
      SELECT coalesce(wallet_balance, 0) INTO v_balance_after
      FROM public.profiles WHERE id = v_uid;
    ELSE
      v_payout_triggered := false;
      v_payout := jsonb_build_object(
        'success', false,
        'deferred', true,
        'error', 'Recipient was updated concurrently; payout will settle automatically momentarily.'
      );
    END IF;
  END IF;

  v_response := jsonb_build_object(
    'success', true,
    'transaction_id', v_tx_id,
    'reference_id', v_ref,
    'amount', v_amount,
    'new_balance', v_balance_after,
    'cycle_id', p_cycle_id,
    'cycle_number', v_cycle.cycle_number,
    'paid_count', v_new_paid_count,
    'member_limit', v_circle.member_limit,
    'payout_triggered', v_payout_triggered,
    'payout', v_payout
  );

  INSERT INTO public.adashe_contribution_attempts (user_id, attempt_id, cycle_id, response)
  VALUES (v_uid, v_attempt_key, p_cycle_id, v_response);

  RETURN v_response;
END;
$function$;

-- ============================================================================
-- 6. Harden create_adashe_proposal
--    - Blocks frozen / archived / completed / cancelled circles
--    - Blocks AML-flagged post-payout defaulters as replacement members
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_adashe_proposal(
  p_group_id uuid,
  p_proposal_type text,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_reason text DEFAULT NULL::text,
  p_pin text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_type text := lower(btrim(coalesce(p_proposal_type, '')));
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_profile record;
  v_pin_check json;
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_current_cycle public.adashe_cycles%ROWTYPE;
  v_my_member public.adashe_members%ROWTYPE;
  v_target_uid uuid;
  v_target_member public.adashe_members%ROWTYPE;
  v_defaulter_uid uuid;
  v_defaulter_member public.adashe_members%ROWTYPE;
  v_replacement_uid uuid;
  v_replacement_email text;
  v_replacement_profile record;
  v_replacement_circles integer;
  v_extra_hours integer;
  v_eligible_voters uuid[];
  v_total_eligible integer;
  v_threshold numeric;
  v_deadline timestamptz := now() + interval '72 hours';
  v_proposal_id uuid;
  v_cycle_id uuid := NULL;
  v_summary text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  IF v_type NOT IN ('swap_positions', 'extend_grace', 'pause_circle', 'resume_circle', 'replace_member', 'cancel_and_refund_cycle') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid proposal type.');
  END IF;

  -- Canonical lock order: profiles -> contribution_groups -> adashe_circles -> adashe_cycles
  SELECT id, name, coalesce(status, 'active') AS status
  INTO v_profile
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND OR v_profile.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'An active account is required.');
  END IF;

  IF v_type = 'cancel_and_refund_cycle' THEN
    v_pin_check := public.check_wallet_pin(v_uid, p_pin);
    IF (v_pin_check->>'success')::boolean IS DISTINCT FROM true THEN
      RETURN v_pin_check::jsonb;
    END IF;
    IF v_reason IS NULL OR char_length(v_reason) < 5 OR char_length(v_reason) > 500 THEN
      RETURN jsonb_build_object('success', false, 'error', 'Please enter a short reason (5-500 characters) for cancelling and refunding this round.');
    END IF;
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_group.group_type <> 'adashe' OR coalesce(v_group.archived, false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adashe circle not found.');
  END IF;

  IF coalesce(v_group.status, 'active') = 'frozen' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This circle is frozen by platform administration. Proposals are suspended.');
  END IF;

  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adashe circle details not found.');
  END IF;

  IF coalesce(v_group.status, 'active') IN ('completed', 'cancelled')
    OR v_circle.circle_status IN ('completed', 'cancelled') THEN
    RETURN jsonb_build_object('success', false, 'error', 'This circle is closed and no longer accepts proposals.');
  END IF;

  SELECT * INTO v_my_member
  FROM public.adashe_members
  WHERE group_id = p_group_id AND user_id = v_uid;

  IF NOT FOUND OR v_my_member.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only active members in good standing can create proposals.');
  END IF;

  IF v_circle.current_cycle_number > 0 THEN
    SELECT * INTO v_current_cycle
    FROM public.adashe_cycles
    WHERE group_id = p_group_id AND cycle_number = v_circle.current_cycle_number
    FOR UPDATE;
    v_cycle_id := v_current_cycle.id;
  END IF;

  -- Expire any stale pending proposals first
  UPDATE public.adashe_governance_proposals
  SET status = 'expired', updated_at = now()
  WHERE group_id = p_group_id AND status = 'pending' AND voting_deadline <= now();

  IF EXISTS (
    SELECT 1 FROM public.adashe_governance_proposals
    WHERE group_id = p_group_id AND proposal_type = v_type AND status = 'pending'
      AND (v_type <> 'swap_positions' OR proposed_by = v_uid)
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'There is already an open vote of this type in this circle.');
  END IF;

  -- Compute default non-defaulted eligible voters (suspending overdue defaulters)
  SELECT coalesce(array_agg(m.user_id ORDER BY m.user_id), '{}')
  INTO v_eligible_voters
  FROM public.adashe_members m
  JOIN public.profiles p ON p.id = m.user_id
  WHERE m.group_id = p_group_id
    AND m.status = 'active'
    AND coalesce(p.status, 'active') = 'active'
    AND NOT (
      v_current_cycle.id IS NOT NULL
      AND v_current_cycle.status = 'collecting'
      AND v_current_cycle.grace_ends_at <= now()
      AND NOT EXISTS (
        SELECT 1 FROM public.adashe_cycle_contributions cc
        WHERE cc.cycle_id = v_current_cycle.id AND cc.user_id = m.user_id AND cc.status = 'paid'
      )
    );

  v_threshold := coalesce(v_group.voting_threshold, 60);

  IF v_type = 'swap_positions' THEN
    IF v_circle.circle_status NOT IN ('active', 'paused') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Turns can only be swapped while the circle is active or paused.');
    END IF;
    BEGIN
      v_target_uid := (v_payload->>'target_user_id')::uuid;
    EXCEPTION WHEN OTHERS THEN
      v_target_uid := NULL;
    END;
    IF v_target_uid IS NULL OR v_target_uid = v_uid THEN
      RETURN jsonb_build_object('success', false, 'error', 'Choose another member to swap turns with.');
    END IF;

    SELECT * INTO v_target_member
    FROM public.adashe_members
    WHERE group_id = p_group_id AND user_id = v_target_uid AND status = 'active';
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'The selected member is not active in this circle.');
    END IF;

    IF v_my_member.has_received_payout OR v_target_member.has_received_payout
      OR v_my_member.payout_position IS NULL OR v_target_member.payout_position IS NULL
      OR v_my_member.payout_position <= v_circle.current_cycle_number
      OR v_target_member.payout_position <= v_circle.current_cycle_number THEN
      RETURN jsonb_build_object('success', false, 'error', 'Only two future unpaid turns can be swapped.');
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.adashe_cycles
      WHERE group_id = p_group_id AND cycle_number = v_my_member.payout_position AND status = 'upcoming'
    ) OR NOT EXISTS (
      SELECT 1 FROM public.adashe_cycles
      WHERE group_id = p_group_id AND cycle_number = v_target_member.payout_position AND status = 'upcoming'
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Both turns must be upcoming rounds.');
    END IF;

    v_payload := jsonb_build_object(
      'from_user_id', v_uid,
      'from_position', v_my_member.payout_position,
      'target_user_id', v_target_uid,
      'target_position', v_target_member.payout_position
    );
    v_eligible_voters := ARRAY[v_target_uid];
    v_threshold := 100;
    v_deadline := now() + interval '48 hours';
    v_summary := format('%s proposed swapping Turn #%s with Turn #%s.',
      coalesce(NULLIF(btrim(v_profile.name), ''), 'A member'),
      v_my_member.payout_position,
      v_target_member.payout_position
    );

  ELSIF v_type = 'extend_grace' THEN
    IF v_circle.circle_status <> 'active' OR v_current_cycle.id IS NULL OR v_current_cycle.status <> 'collecting' THEN
      RETURN jsonb_build_object('success', false, 'error', 'There is no open collecting round to extend.');
    END IF;
    v_extra_hours := coalesce((v_payload->>'extra_hours')::integer, 48);
    IF v_extra_hours NOT BETWEEN 12 AND 168 THEN
      RETURN jsonb_build_object('success', false, 'error', 'Grace extension must be between 12 and 168 hours.');
    END IF;
    v_payload := jsonb_build_object('extra_hours', v_extra_hours, 'cycle_number', v_current_cycle.cycle_number);
    v_summary := format('Proposed extending Round %s grace period by %s hours.', v_current_cycle.cycle_number, v_extra_hours);

  ELSIF v_type = 'pause_circle' THEN
    IF v_circle.circle_status <> 'active' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Only an active circle can be paused.');
    END IF;
    v_summary := 'Proposed pausing the circle temporarily.';

  ELSIF v_type = 'resume_circle' THEN
    IF v_circle.circle_status <> 'paused' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Only a paused circle can be resumed.');
    END IF;
    v_summary := 'Proposed resuming the circle.';

  ELSIF v_type = 'replace_member' THEN
    IF v_circle.circle_status NOT IN ('active', 'paused') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Member replacement is only available on active or paused circles.');
    END IF;
    BEGIN
      v_defaulter_uid := (v_payload->>'defaulter_user_id')::uuid;
    EXCEPTION WHEN OTHERS THEN
      v_defaulter_uid := NULL;
    END;
    IF v_defaulter_uid IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'Select the defaulting member to replace.');
    END IF;

    SELECT * INTO v_defaulter_member
    FROM public.adashe_members
    WHERE group_id = p_group_id AND user_id = v_defaulter_uid AND status IN ('active', 'defaulted');
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'Target member not found in this circle.');
    END IF;
    IF v_defaulter_member.has_received_payout THEN
      RETURN jsonb_build_object('success', false, 'error', 'Members who have already received their payout cannot be replaced.');
    END IF;
    IF v_current_cycle.id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.adashe_cycle_contributions
      WHERE cycle_id = v_current_cycle.id AND user_id = v_defaulter_uid AND status = 'paid'
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'This member has already paid the current round and cannot be replaced right now.');
    END IF;

    BEGIN
      v_replacement_uid := NULLIF(btrim(coalesce(v_payload->>'replacement_user_id', '')), '')::uuid;
    EXCEPTION WHEN OTHERS THEN
      v_replacement_uid := NULL;
    END;
    v_replacement_email := lower(NULLIF(btrim(coalesce(v_payload->>'replacement_email', '')), ''));

    IF v_replacement_uid IS NULL AND v_replacement_email IS NOT NULL THEN
      SELECT p.id INTO v_replacement_uid
      FROM auth.users u JOIN public.profiles p ON p.id = u.id
      WHERE lower(u.email) = v_replacement_email AND u.email_confirmed_at IS NOT NULL
      LIMIT 1;
    END IF;

    IF v_replacement_uid IS NULL OR v_replacement_uid = v_defaulter_uid THEN
      RETURN jsonb_build_object('success', false, 'error', 'Provide a valid registered replacement member.');
    END IF;

    SELECT id, name, bvn, coalesce(status, 'active') AS status, coalesce(role, 'user') AS role
    INTO v_replacement_profile
    FROM public.profiles
    WHERE id = v_replacement_uid;
    IF NOT FOUND OR v_replacement_profile.status <> 'active'
      OR v_replacement_profile.bvn IS NULL OR btrim(v_replacement_profile.bvn) !~ '^[0-9]{11}$' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Replacement member must have an active, BVN-verified account.');
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.aml_alerts
      WHERE user_id = v_replacement_uid
        AND alert_type = 'adashe_post_payout_default'
        AND status IN ('open', 'investigating', 'escalated')
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Replacement user is currently restricted from joining Adashe circles.');
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.adashe_members
      WHERE group_id = p_group_id AND user_id = v_replacement_uid AND status IN ('active', 'defaulted')
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Replacement user is already a member of this circle.');
    END IF;

    SELECT count(*)::integer INTO v_replacement_circles
    FROM public.adashe_members m
    JOIN public.adashe_circles c ON c.group_id = m.group_id
    WHERE m.user_id = v_replacement_uid
      AND m.status IN ('pending_approval', 'active', 'defaulted')
      AND c.circle_status IN ('forming', 'voting_schedule', 'active', 'paused');
    IF v_replacement_profile.role <> 'admin' AND v_replacement_circles >= 3 THEN
      RETURN jsonb_build_object('success', false, 'error', 'Replacement user is already in 3 active Adashe circles.');
    END IF;

    v_eligible_voters := array_remove(v_eligible_voters, v_defaulter_uid);
    v_payload := jsonb_build_object(
      'defaulter_user_id', v_defaulter_uid,
      'replacement_user_id', v_replacement_uid,
      'replacement_name', coalesce(NULLIF(btrim(v_replacement_profile.name), ''), 'Member'),
      'payout_position', v_defaulter_member.payout_position
    );
    v_summary := format('Proposed replacing Turn #%s member with %s.',
      v_defaulter_member.payout_position,
      coalesce(NULLIF(btrim(v_replacement_profile.name), ''), 'new member')
    );

  ELSIF v_type = 'cancel_and_refund_cycle' THEN
    IF v_circle.circle_status NOT IN ('active', 'paused')
      OR v_current_cycle.id IS NULL
      OR v_current_cycle.status NOT IN ('collecting', 'ready_for_payout') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Only an active or paused circle with an open round can be cancelled and refunded.');
    END IF;
    -- Fallback if all members happened to miss grace, so circle is never deadlocked
    IF coalesce(array_length(v_eligible_voters, 1), 0) = 0 THEN
      SELECT coalesce(array_agg(m.user_id ORDER BY m.user_id), '{}')
      INTO v_eligible_voters
      FROM public.adashe_members m
      WHERE m.group_id = p_group_id AND m.status IN ('active', 'defaulted');
    END IF;
    v_payload := jsonb_build_object(
      'cycle_number', v_circle.current_cycle_number,
      'collected_amount', coalesce(v_current_cycle.collected_amount, 0),
      'paid_count', coalesce(v_current_cycle.paid_count, 0)
    );
    v_summary := format('Proposed cancelling the circle and refunding 100%% of Round %s payments to payers.', v_circle.current_cycle_number);
  END IF;

  v_total_eligible := coalesce(array_length(v_eligible_voters, 1), 0);
  IF v_total_eligible < 1 THEN
    RETURN jsonb_build_object('success', false, 'error', 'No eligible voters are currently available for this proposal.');
  END IF;

  INSERT INTO public.adashe_governance_proposals (
    group_id, cycle_id, proposal_type, proposed_by, payload, reason, status,
    eligible_voter_ids, total_eligible_voters, approval_threshold, voting_deadline
  ) VALUES (
    p_group_id, v_cycle_id, v_type, v_uid, v_payload, v_reason, 'pending',
    v_eligible_voters, v_total_eligible, v_threshold, v_deadline
  )
  RETURNING id INTO v_proposal_id;

  IF v_type <> 'swap_positions' AND v_total_eligible >= 2 AND v_uid = ANY(v_eligible_voters) THEN
    INSERT INTO public.adashe_governance_votes (proposal_id, user_id, vote)
    VALUES (v_proposal_id, v_uid, true);
  END IF;

  INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
  VALUES (
    p_group_id,
    v_uid,
    'proposal_created',
    v_summary,
    jsonb_build_object('proposal_id', v_proposal_id, 'proposal_type', v_type, 'payload', v_payload, 'reason', v_reason)
  );

  INSERT INTO public.notifications (user_id, type, title, message, related_id)
  SELECT
    u_id,
    'adashe_proposal_opened',
    CASE v_type
      WHEN 'swap_positions' THEN 'Turn swap request'
      WHEN 'extend_grace' THEN 'Vote: Extend due date'
      WHEN 'pause_circle' THEN 'Vote: Pause circle'
      WHEN 'resume_circle' THEN 'Vote: Resume circle'
      WHEN 'replace_member' THEN 'Vote: Replace member'
      WHEN 'cancel_and_refund_cycle' THEN 'Vote: Cancel & refund round'
      ELSE 'New circle vote'
    END,
    format('%s in "%s". Open the circle to vote.', v_summary, v_group.name),
    p_group_id
  FROM unnest(v_eligible_voters) AS u_id
  WHERE u_id <> v_uid;

  RETURN jsonb_build_object(
    'success', true,
    'proposal_id', v_proposal_id,
    'status', 'pending',
    'voting_deadline', v_deadline,
    'eligible_voters', v_total_eligible
  );
END;
$function$;

-- ============================================================================
-- 7. Harden vote_adashe_proposal
--    - Blocks frozen/archived/completed/cancelled state resurrection
--    - Validates exact expected circle_status & binds cycle proposals strictly to cycle_id
--    - Prevents swap_positions bait-and-switch via snapshot assertion
--    - Enforces strict majority (> 50%) at 50% threshold (no 2-member NO execution)
--    - Enforces AML ban, non-membership, and 3-circle cap at replace_member execution
--    - Decrements contribution_groups.current_amount by v_total_refunded and asserts = 0
-- ============================================================================
CREATE OR REPLACE FUNCTION public.vote_adashe_proposal(p_proposal_id uuid, p_approve boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_pre_group_id uuid;
  v_pre_type text;
  v_pre_cycle_id uuid;
  v_lock_profile_ids uuid[];
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_proposal public.adashe_governance_proposals%ROWTYPE;
  v_yes integer;
  v_no integer;
  v_cast integer;
  v_total integer;
  v_participation_pct numeric;
  v_approval_pct numeric;
  v_max_yes integer;
  v_passed boolean := false;
  v_impossible boolean := false;
  v_final_status text := 'pending';
  -- Execution locals
  v_from_uid uuid;
  v_target_uid uuid;
  v_from_pos integer;
  v_target_pos integer;
  v_proposed_order uuid[];
  v_extra_hours integer;
  v_open_cycle public.adashe_cycles%ROWTYPE;
  v_defaulter_uid uuid;
  v_replacement_uid uuid;
  v_replacement_profile record;
  v_replacement_circles integer;
  v_old_pos integer;
  v_payer_row record;
  v_bal_before numeric;
  v_bal_after numeric;
  v_refund_tx_id uuid;
  v_total_refunded numeric := 0;
  v_refund_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  -- Pre-read proposal metadata without locking to build canonical profile lock set
  SELECT group_id, proposal_type, cycle_id
  INTO v_pre_group_id, v_pre_type, v_pre_cycle_id
  FROM public.adashe_governance_proposals
  WHERE id = p_proposal_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Proposal not found.');
  END IF;

  IF v_pre_type = 'cancel_and_refund_cycle' AND v_pre_cycle_id IS NOT NULL THEN
    SELECT array_agg(DISTINCT x ORDER BY x) INTO v_lock_profile_ids
    FROM (
      SELECT v_uid AS x
      UNION
      SELECT user_id AS x
      FROM public.adashe_cycle_contributions
      WHERE cycle_id = v_pre_cycle_id AND status = 'paid'
    ) s;
  ELSE
    v_lock_profile_ids := ARRAY[v_uid];
  END IF;

  -- Canonical lock order: profiles (ORDER BY id) -> contribution_groups -> adashe_circles -> adashe_governance_proposals
  PERFORM 1 FROM public.profiles WHERE id = ANY(v_lock_profile_ids) ORDER BY id FOR UPDATE;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND coalesce(status, 'active') = 'active') THEN
    RETURN jsonb_build_object('success', false, 'error', 'An active account is required to vote.');
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = v_pre_group_id FOR UPDATE;
  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = v_pre_group_id FOR UPDATE;
  SELECT * INTO v_proposal FROM public.adashe_governance_proposals WHERE id = p_proposal_id FOR UPDATE;

  IF v_proposal.status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', format('This vote is already %s.', v_proposal.status));
  END IF;

  IF coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') = 'frozen' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This circle is frozen or archived by administration. Voting is suspended.');
  END IF;

  IF coalesce(v_group.status, 'active') IN ('completed', 'cancelled')
    OR v_circle.circle_status IN ('completed', 'cancelled') THEN
    UPDATE public.adashe_governance_proposals SET status = 'expired', updated_at = now() WHERE id = p_proposal_id;
    RETURN jsonb_build_object('success', false, 'error', 'This circle is already closed and this vote has expired.');
  END IF;

  IF v_proposal.voting_deadline <= now() THEN
    UPDATE public.adashe_governance_proposals SET status = 'expired', updated_at = now() WHERE id = p_proposal_id;
    IF v_proposal.proposal_type = 'lock_schedule' AND v_circle.circle_status = 'voting_schedule' THEN
      UPDATE public.adashe_circles SET circle_status = 'forming', updated_at = now() WHERE group_id = v_group.id;
    END IF;
    RETURN jsonb_build_object('success', false, 'error', 'The voting deadline has passed.');
  END IF;

  IF NOT (v_uid = ANY(v_proposal.eligible_voter_ids)) THEN
    RETURN jsonb_build_object('success', false, 'error', 'You are not eligible to vote on this proposal.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.adashe_governance_votes
    WHERE proposal_id = p_proposal_id AND user_id = v_uid
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'You have already voted on this proposal.');
  END IF;

  -- Verify circle/cycle preconditions STILL hold before recording a vote on stale proposals
  IF v_proposal.proposal_type = 'lock_schedule' AND v_circle.circle_status <> 'voting_schedule' THEN
    UPDATE public.adashe_governance_proposals SET status = 'expired', updated_at = now() WHERE id = p_proposal_id;
    RETURN jsonb_build_object('success', false, 'error', 'Circle is no longer waiting for a schedule vote.');
  ELSIF v_proposal.proposal_type = 'pause_circle' AND v_circle.circle_status <> 'active' THEN
    UPDATE public.adashe_governance_proposals SET status = 'expired', updated_at = now() WHERE id = p_proposal_id;
    RETURN jsonb_build_object('success', false, 'error', 'Circle is no longer active and cannot be paused.');
  ELSIF v_proposal.proposal_type = 'resume_circle' AND v_circle.circle_status <> 'paused' THEN
    UPDATE public.adashe_governance_proposals SET status = 'expired', updated_at = now() WHERE id = p_proposal_id;
    RETURN jsonb_build_object('success', false, 'error', 'Circle is no longer paused.');
  ELSIF v_proposal.proposal_type IN ('swap_positions', 'replace_member') AND v_circle.circle_status NOT IN ('active', 'paused') THEN
    UPDATE public.adashe_governance_proposals SET status = 'expired', updated_at = now() WHERE id = p_proposal_id;
    RETURN jsonb_build_object('success', false, 'error', 'Circle is no longer active or paused.');
  ELSIF v_proposal.proposal_type = 'extend_grace' THEN
    IF v_circle.circle_status <> 'active' OR v_proposal.cycle_id IS NULL THEN
      UPDATE public.adashe_governance_proposals SET status = 'expired', updated_at = now() WHERE id = p_proposal_id;
      RETURN jsonb_build_object('success', false, 'error', 'That round is no longer open for a grace extension.');
    END IF;
    SELECT * INTO v_open_cycle
    FROM public.adashe_cycles
    WHERE id = v_proposal.cycle_id AND group_id = v_group.id
    FOR UPDATE;
    IF NOT FOUND OR v_open_cycle.status <> 'collecting' OR v_open_cycle.cycle_number <> v_circle.current_cycle_number THEN
      UPDATE public.adashe_governance_proposals SET status = 'expired', updated_at = now() WHERE id = p_proposal_id;
      RETURN jsonb_build_object('success', false, 'error', 'This grace-extension vote belonged to a round that has already settled.');
    END IF;
  ELSIF v_proposal.proposal_type = 'cancel_and_refund_cycle' THEN
    IF v_circle.circle_status NOT IN ('active', 'paused') OR v_proposal.cycle_id IS NULL THEN
      UPDATE public.adashe_governance_proposals SET status = 'expired', updated_at = now() WHERE id = p_proposal_id;
      RETURN jsonb_build_object('success', false, 'error', 'This cancellation vote is no longer valid.');
    END IF;
    SELECT * INTO v_open_cycle
    FROM public.adashe_cycles
    WHERE id = v_proposal.cycle_id AND group_id = v_group.id
    FOR UPDATE;
    IF NOT FOUND
      OR v_open_cycle.status NOT IN ('collecting', 'ready_for_payout')
      OR v_open_cycle.cycle_number <> v_circle.current_cycle_number THEN
      UPDATE public.adashe_governance_proposals SET status = 'expired', updated_at = now() WHERE id = p_proposal_id;
      RETURN jsonb_build_object('success', false, 'error', 'That round has already settled, so this cancellation vote has expired.');
    END IF;
  END IF;

  INSERT INTO public.adashe_governance_votes (proposal_id, user_id, vote)
  VALUES (p_proposal_id, v_uid, coalesce(p_approve, false));

  SELECT
    count(*) FILTER (WHERE vote = true)::integer,
    count(*) FILTER (WHERE vote = false)::integer
  INTO v_yes, v_no
  FROM public.adashe_governance_votes
  WHERE proposal_id = p_proposal_id;

  v_cast := v_yes + v_no;
  v_total := v_proposal.total_eligible_voters;

  -- Branch A: Bilateral swap_positions (target member's consent executes immediately)
  IF v_proposal.proposal_type = 'swap_positions' THEN
    IF coalesce(p_approve, false) THEN
      v_from_uid := (v_proposal.payload->>'from_user_id')::uuid;
      v_target_uid := (v_proposal.payload->>'target_user_id')::uuid;

      SELECT payout_position INTO v_from_pos
      FROM public.adashe_members
      WHERE group_id = v_group.id AND user_id = v_from_uid AND status = 'active' AND has_received_payout = false
      FOR UPDATE;

      SELECT payout_position INTO v_target_pos
      FROM public.adashe_members
      WHERE group_id = v_group.id AND user_id = v_target_uid AND status = 'active' AND has_received_payout = false
      FOR UPDATE;

      IF v_from_pos IS NULL OR v_target_pos IS NULL
        OR v_from_pos IS DISTINCT FROM (v_proposal.payload->>'from_position')::integer
        OR v_target_pos IS DISTINCT FROM (v_proposal.payload->>'target_position')::integer
        OR v_from_pos <= v_circle.current_cycle_number
        OR v_target_pos <= v_circle.current_cycle_number
        OR (
          SELECT count(*) FROM public.adashe_cycles
          WHERE group_id = v_group.id
            AND cycle_number IN (v_from_pos, v_target_pos)
            AND status = 'upcoming'
        ) <> 2 THEN
        UPDATE public.adashe_governance_proposals SET status = 'rejected', updated_at = now() WHERE id = p_proposal_id;
        RETURN jsonb_build_object('success', false, 'error', 'One of the turns changed or is no longer upcoming and cannot be swapped.');
      END IF;

      -- Atomic swap respecting partial unique index on (group_id, payout_position)
      UPDATE public.adashe_members SET payout_position = NULL, updated_at = now()
      WHERE group_id = v_group.id AND user_id IN (v_from_uid, v_target_uid);

      UPDATE public.adashe_members SET payout_position = v_target_pos, updated_at = now()
      WHERE group_id = v_group.id AND user_id = v_from_uid;

      UPDATE public.adashe_members SET payout_position = v_from_pos, updated_at = now()
      WHERE group_id = v_group.id AND user_id = v_target_uid;

      UPDATE public.adashe_cycles SET recipient_user_id = v_target_uid, updated_at = now()
      WHERE group_id = v_group.id AND cycle_number = v_from_pos AND status = 'upcoming';

      UPDATE public.adashe_cycles SET recipient_user_id = v_from_uid, updated_at = now()
      WHERE group_id = v_group.id AND cycle_number = v_target_pos AND status = 'upcoming';

      v_final_status := 'executed';
      UPDATE public.adashe_governance_proposals
      SET status = 'executed', executed_at = now(), updated_at = now()
      WHERE id = p_proposal_id;

      INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
      VALUES (
        v_group.id,
        v_uid,
        'positions_swapped',
        format('Swapped Turn #%s and Turn #%s by mutual agreement.', v_from_pos, v_target_pos),
        jsonb_build_object(
          'proposal_id', p_proposal_id,
          'from_user_id', v_from_uid,
          'target_user_id', v_target_uid,
          'old_from_position', v_from_pos,
          'old_target_position', v_target_pos
        )
      );

      INSERT INTO public.notifications (user_id, type, title, message, related_id)
      SELECT
        m.user_id,
        'adashe_positions_swapped',
        'Turn swap confirmed',
        format('Turn #%s and Turn #%s were swapped in "%s".', v_from_pos, v_target_pos, v_group.name),
        v_group.id
      FROM public.adashe_members m
      WHERE m.group_id = v_group.id AND m.status IN ('active', 'defaulted');
    ELSE
      v_final_status := 'rejected';
      UPDATE public.adashe_governance_proposals SET status = 'rejected', updated_at = now() WHERE id = p_proposal_id;

      INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
      VALUES (
        v_group.id, v_uid, 'proposal_rejected',
        'Turn swap request was declined.',
        jsonb_build_object('proposal_id', p_proposal_id, 'proposal_type', 'swap_positions')
      );

      INSERT INTO public.notifications (user_id, type, title, message, related_id)
      VALUES (
        v_proposal.proposed_by,
        'adashe_proposal_rejected',
        'Turn swap declined',
        format('Your turn swap request in "%s" was declined.', v_group.name),
        v_group.id
      );
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'proposal_id', p_proposal_id,
      'status', v_final_status,
      'votes_for', v_yes,
      'votes_against', v_no,
      'total_eligible_voters', v_total,
      'executed', (v_final_status = 'executed')
    );
  END IF;

  -- Branch B: Democratic majority proposals (>= 70% participation; strict > 50% when threshold = 50)
  v_participation_pct := (v_cast::numeric / v_total::numeric) * 100.0;
  v_approval_pct := CASE WHEN v_cast > 0 THEN (v_yes::numeric / v_cast::numeric) * 100.0 ELSE 0 END;
  v_max_yes := v_yes + (v_total - v_cast);

  v_passed := v_participation_pct >= 70.0 AND (
    (v_proposal.approval_threshold <= 50 AND v_approval_pct > 50.0)
    OR (v_proposal.approval_threshold > 50 AND v_approval_pct >= v_proposal.approval_threshold)
  );

  v_impossible := (
    (v_proposal.approval_threshold <= 50 AND (v_max_yes::numeric / v_total::numeric) * 100.0 <= 50.0)
    OR (v_proposal.approval_threshold > 50 AND (v_max_yes::numeric / v_total::numeric) * 100.0 < v_proposal.approval_threshold)
    OR v_cast >= v_total
  );

  IF v_passed THEN
    IF v_proposal.proposal_type = 'lock_schedule' THEN
      SELECT array_agg(val::uuid ORDER BY ord)
      INTO v_proposed_order
      FROM jsonb_array_elements_text(v_proposal.payload->'proposed_order') WITH ORDINALITY AS t(val, ord);

      PERFORM public.internal_lock_and_create_adashe_cycles(
        v_group.id,
        v_proposed_order,
        NULL,
        'schedule_locked_voted_custom',
        'Members approved the custom turn order and started the circle.',
        v_uid
      );

    ELSIF v_proposal.proposal_type = 'extend_grace' THEN
      v_extra_hours := coalesce((v_proposal.payload->>'extra_hours')::integer, 48);
      UPDATE public.adashe_cycles
      SET grace_ends_at = GREATEST(grace_ends_at, now()) + make_interval(hours => v_extra_hours),
          overdue_flagged_at = NULL,
          updated_at = now()
      WHERE id = v_open_cycle.id AND status = 'collecting';

      INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
      VALUES (
        v_group.id, v_uid, 'grace_extended',
        format('Members voted to extend Round %s grace period by %s hours.', v_open_cycle.cycle_number, v_extra_hours),
        jsonb_build_object('proposal_id', p_proposal_id, 'cycle_id', v_open_cycle.id, 'extra_hours', v_extra_hours)
      );

      INSERT INTO public.notifications (user_id, type, title, message, related_id)
      SELECT m.user_id, 'adashe_grace_extended', 'Round due date extended',
        format('Round %s in "%s" was extended by %s hours.', v_open_cycle.cycle_number, v_group.name, v_extra_hours),
        v_group.id
      FROM public.adashe_members m
      WHERE m.group_id = v_group.id AND m.status IN ('active', 'defaulted');

    ELSIF v_proposal.proposal_type = 'pause_circle' THEN
      UPDATE public.adashe_circles SET circle_status = 'paused', updated_at = now() WHERE group_id = v_group.id;
      UPDATE public.contribution_groups SET status = 'paused', updated_at = now() WHERE id = v_group.id;

      INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
      VALUES (v_group.id, v_uid, 'circle_paused', 'Members voted to pause the circle.', jsonb_build_object('proposal_id', p_proposal_id));

      INSERT INTO public.notifications (user_id, type, title, message, related_id)
      SELECT m.user_id, 'adashe_circle_paused', 'Circle paused',
        format('"%s" has been paused by member vote.', v_group.name), v_group.id
      FROM public.adashe_members m WHERE m.group_id = v_group.id AND m.status IN ('active', 'defaulted');

    ELSIF v_proposal.proposal_type = 'resume_circle' THEN
      UPDATE public.adashe_circles SET circle_status = 'active', updated_at = now() WHERE group_id = v_group.id;
      UPDATE public.contribution_groups SET status = 'active', updated_at = now() WHERE id = v_group.id;

      INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
      VALUES (v_group.id, v_uid, 'circle_resumed', 'Members voted to resume the circle.', jsonb_build_object('proposal_id', p_proposal_id));

      INSERT INTO public.notifications (user_id, type, title, message, related_id)
      SELECT m.user_id, 'adashe_circle_resumed', 'Circle resumed',
        format('"%s" is active again.', v_group.name), v_group.id
      FROM public.adashe_members m WHERE m.group_id = v_group.id AND m.status IN ('active', 'defaulted');

    ELSIF v_proposal.proposal_type = 'replace_member' THEN
      v_defaulter_uid := (v_proposal.payload->>'defaulter_user_id')::uuid;
      v_replacement_uid := (v_proposal.payload->>'replacement_user_id')::uuid;

      SELECT payout_position INTO v_old_pos
      FROM public.adashe_members
      WHERE group_id = v_group.id AND user_id = v_defaulter_uid AND has_received_payout = false AND status IN ('active', 'defaulted')
      FOR UPDATE;

      IF v_old_pos IS NULL THEN
        RAISE EXCEPTION 'Target member is no longer eligible for pre-payout replacement.';
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.adashe_cycles cy
        JOIN public.adashe_cycle_contributions cc ON cc.cycle_id = cy.id
        WHERE cy.group_id = v_group.id AND cy.cycle_number = v_circle.current_cycle_number
          AND cc.user_id = v_defaulter_uid AND cc.status = 'paid'
      ) THEN
        RAISE EXCEPTION 'Member already paid the current round and can no longer be replaced.';
      END IF;

      SELECT id, coalesce(status, 'active') AS status, bvn, coalesce(role, 'user') AS role
      INTO v_replacement_profile
      FROM public.profiles
      WHERE id = v_replacement_uid;

      IF NOT FOUND OR v_replacement_profile.status <> 'active'
        OR v_replacement_profile.bvn IS NULL OR btrim(v_replacement_profile.bvn) !~ '^[0-9]{11}$' THEN
        RAISE EXCEPTION 'Replacement member is no longer eligible.';
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.aml_alerts
        WHERE user_id = v_replacement_uid
          AND alert_type = 'adashe_post_payout_default'
          AND status IN ('open', 'investigating', 'escalated')
      ) THEN
        RAISE EXCEPTION 'Replacement member is currently restricted from joining Adashe circles.';
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.adashe_members
        WHERE group_id = v_group.id AND user_id = v_replacement_uid AND status IN ('active', 'defaulted')
      ) THEN
        RAISE EXCEPTION 'Replacement user is already an active member of this circle.';
      END IF;

      SELECT count(*)::integer INTO v_replacement_circles
      FROM public.adashe_members m
      JOIN public.adashe_circles c ON c.group_id = m.group_id
      WHERE m.user_id = v_replacement_uid
        AND m.group_id <> v_group.id
        AND m.status IN ('pending_approval', 'active', 'defaulted')
        AND c.circle_status IN ('forming', 'voting_schedule', 'active', 'paused');

      IF v_replacement_profile.role <> 'admin' AND v_replacement_circles >= 3 THEN
        RAISE EXCEPTION 'Replacement user has already reached the maximum of 3 active Adashe circles.';
      END IF;

      UPDATE public.adashe_members
      SET status = 'removed', payout_position = NULL, updated_at = now()
      WHERE group_id = v_group.id AND user_id = v_defaulter_uid;

      DELETE FROM public.contributors
      WHERE group_id = v_group.id AND user_id = v_defaulter_uid AND coalesce(total_contributed, 0) = 0;

      INSERT INTO public.adashe_members (group_id, user_id, status, payout_position, approved_by, joined_at)
      VALUES (v_group.id, v_replacement_uid, 'active', v_old_pos, v_uid, now())
      ON CONFLICT (group_id, user_id) DO UPDATE
      SET status = 'active', payout_position = v_old_pos, has_received_payout = false, updated_at = now();

      INSERT INTO public.contributors (
        group_id, user_id, amount, total_contributed, contribution_count,
        has_voting_rights, join_method, anonymous
      ) VALUES (
        v_group.id, v_replacement_uid, 0, 0, 0, true, 'adashe_replacement', false
      )
      ON CONFLICT (group_id, user_id) DO UPDATE
      SET has_voting_rights = true, updated_at = now();

      UPDATE public.adashe_cycles
      SET recipient_user_id = v_replacement_uid, updated_at = now()
      WHERE group_id = v_group.id
        AND recipient_user_id = v_defaulter_uid
        AND status IN ('upcoming', 'collecting');

      INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
      VALUES (
        v_group.id, v_uid, 'member_replaced',
        format('Members voted to replace Turn #%s member.', v_old_pos),
        jsonb_build_object(
          'proposal_id', p_proposal_id,
          'defaulter_user_id', v_defaulter_uid,
          'replacement_user_id', v_replacement_uid,
          'payout_position', v_old_pos
        )
      );

      INSERT INTO public.notifications (user_id, type, title, message, related_id)
      VALUES (
        v_replacement_uid,
        'adashe_join_approved',
        'Joined Adashe circle',
        format('You were approved to take Turn #%s in "%s".', v_old_pos, v_group.name),
        v_group.id
      );

    ELSIF v_proposal.proposal_type = 'cancel_and_refund_cycle' THEN
      -- v_open_cycle is already locked FOR UPDATE and strictly bound to v_proposal.cycle_id
      IF EXISTS (
        SELECT 1 FROM public.adashe_cycle_contributions cc
        WHERE cc.cycle_id = v_open_cycle.id AND cc.status = 'paid'
          AND NOT (cc.user_id = ANY(v_lock_profile_ids))
      ) THEN
        RAISE EXCEPTION 'A new payment arrived while settling this refund. Please tap Vote again.';
      END IF;

      FOR v_payer_row IN
        SELECT cc.id, cc.user_id, cc.amount
        FROM public.adashe_cycle_contributions cc
        WHERE cc.cycle_id = v_open_cycle.id AND cc.status = 'paid'
        ORDER BY cc.user_id ASC
      LOOP
        SELECT coalesce(wallet_balance, 0) INTO v_bal_before
        FROM public.profiles WHERE id = v_payer_row.user_id;

        v_bal_after := v_bal_before + v_payer_row.amount;

        UPDATE public.profiles
        SET wallet_balance = v_bal_after, updated_at = now()
        WHERE id = v_payer_row.user_id;

        INSERT INTO public.transactions (
          user_id, contribution_id, type, amount, description, status,
          payment_method, reference_id, anonymous, balance_before, balance_after, metadata
        ) VALUES (
          v_payer_row.user_id,
          v_group.id,
          'refund',
          v_payer_row.amount,
          format('Adashe Round %s cancellation refund from %s', v_open_cycle.cycle_number, v_group.name),
          'completed',
          'wallet',
          'ADASHE_REFUND_' || p_proposal_id::text || '_' || v_payer_row.user_id::text,
          false,
          v_bal_before,
          v_bal_after,
          jsonb_build_object(
            'adashe_event', 'cycle_refund',
            'proposal_id', p_proposal_id,
            'group_id', v_group.id,
            'group_name', v_group.name,
            'cycle_id', v_open_cycle.id,
            'cycle_number', v_open_cycle.cycle_number
          )
        )
        RETURNING id INTO v_refund_tx_id;

        UPDATE public.adashe_cycle_contributions
        SET status = 'refunded', refund_transaction_id = v_refund_tx_id, refunded_at = now()
        WHERE id = v_payer_row.id;

        UPDATE public.contributors
        SET total_contributed = GREATEST(coalesce(total_contributed, 0) - v_payer_row.amount, 0),
            updated_at = now()
        WHERE group_id = v_group.id AND user_id = v_payer_row.user_id;

        INSERT INTO public.notifications (user_id, type, title, message, related_id)
        VALUES (
          v_payer_row.user_id,
          'adashe_cycle_refunded',
          'Adashe round refunded',
          format('%s%s from Round %s of "%s" has been returned 100%% to your wallet.',
            chr(8358), to_char(v_payer_row.amount, 'FM999,999,999,990.00'), v_open_cycle.cycle_number, v_group.name),
          v_group.id
        );

        v_total_refunded := v_total_refunded + v_payer_row.amount;
        v_refund_count := v_refund_count + 1;
      END LOOP;

      IF v_total_refunded <> v_open_cycle.collected_amount THEN
        RAISE EXCEPTION 'Invariant failure: total refunded (%) does not equal open round collected amount (%).',
          v_total_refunded, v_open_cycle.collected_amount;
      END IF;

      IF coalesce(v_group.current_amount, 0) - v_total_refunded <> 0 THEN
        RAISE EXCEPTION 'Invariant failure: group balance (%) minus total refunded (%) must equal 0.',
          coalesce(v_group.current_amount, 0), v_total_refunded;
      END IF;

      UPDATE public.adashe_cycles
      SET status = 'refunded', updated_at = now()
      WHERE id = v_open_cycle.id;

      UPDATE public.adashe_cycles
      SET status = 'cancelled', updated_at = now()
      WHERE group_id = v_group.id AND status = 'upcoming';

      UPDATE public.contribution_groups
      SET current_amount = current_amount - v_total_refunded,
          status = 'cancelled',
          updated_at = now()
      WHERE id = v_group.id;

      UPDATE public.adashe_circles
      SET circle_status = 'cancelled', updated_at = now()
      WHERE group_id = v_group.id;

      -- Expire all other pending proposals in this cancelled circle
      UPDATE public.adashe_governance_proposals
      SET status = 'expired', updated_at = now()
      WHERE group_id = v_group.id AND id <> p_proposal_id AND status = 'pending';

      INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
      VALUES (
        v_group.id,
        v_uid,
        'circle_cancelled_and_refunded',
        format('Members voted to cancel the circle. Refunded %s%s across %s Round %s payer(s).',
          chr(8358), to_char(v_total_refunded, 'FM999,999,999,990.00'), v_refund_count, v_open_cycle.cycle_number),
        jsonb_build_object(
          'proposal_id', p_proposal_id,
          'cycle_id', v_open_cycle.id,
          'cycle_number', v_open_cycle.cycle_number,
          'total_refunded', v_total_refunded,
          'refunds_processed', v_refund_count
        )
      );
    END IF;

    v_final_status := 'executed';
    UPDATE public.adashe_governance_proposals
    SET status = 'executed', executed_at = now(), updated_at = now()
    WHERE id = p_proposal_id;

  ELSIF v_impossible THEN
    v_final_status := 'rejected';
    UPDATE public.adashe_governance_proposals
    SET status = 'rejected', updated_at = now()
    WHERE id = p_proposal_id;

    IF v_proposal.proposal_type = 'lock_schedule' AND v_circle.circle_status = 'voting_schedule' THEN
      UPDATE public.adashe_circles SET circle_status = 'forming', updated_at = now() WHERE group_id = v_group.id;
    END IF;

    INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
    VALUES (
      v_group.id,
      v_uid,
      'proposal_rejected',
      format('Proposal (%s) did not reach the %s%% approval threshold and was rejected.', v_proposal.proposal_type, v_proposal.approval_threshold),
      jsonb_build_object('proposal_id', p_proposal_id, 'proposal_type', v_proposal.proposal_type, 'votes_for', v_yes, 'votes_against', v_no)
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'proposal_id', p_proposal_id,
    'status', v_final_status,
    'votes_for', v_yes,
    'votes_against', v_no,
    'total_eligible_voters', v_total,
    'executed', (v_final_status = 'executed')
  );
END;
$function$;

-- ============================================================================
-- 8. Harden service_process_adashe_lifecycle
--    - Runs deferred payouts FIRST (no prior cycle/member locks held) and only
--      for active non-archived groups/circles
--    - Locks adashe_cycles FOR UPDATE SKIP LOCKED BEFORE adashe_members (canonical
--      lock order, zero AB-BA deadlocks, zero false defaults or false AML bans)
--    - Locks proposals FOR UPDATE SKIP LOCKED with AND status = 'pending'
-- ============================================================================
CREATE OR REPLACE FUNCTION public.service_process_adashe_lifecycle()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_reminders_sent integer := 0;
  v_due_notices_sent integer := 0;
  v_grace_notices_sent integer := 0;
  v_overdue_flagged integer := 0;
  v_aml_alerts integer := 0;
  v_payouts_retried integer := 0;
  v_proposals_expired integer := 0;
  v_cycle record;
  v_defaulter record;
  v_prop record;
  v_payout_res jsonb;
  v_unpaid_names text[];
BEGIN
  IF NOT pg_try_advisory_xact_lock(20261210, 40401) THEN
    RETURN jsonb_build_object('success', true, 'skipped', true, 'reason', 'lock_busy');
  END IF;

  -- 1. Retry deferred ready_for_payout cycles FIRST (before holding any cycle/member locks)
  FOR v_cycle IN
    SELECT cy.id
    FROM public.adashe_cycles cy
    JOIN public.adashe_circles c ON c.group_id = cy.group_id
    JOIN public.contribution_groups g ON g.id = cy.group_id
    WHERE cy.status = 'ready_for_payout'
      AND cy.payout_transaction_id IS NULL
      AND c.circle_status = 'active'
      AND g.status = 'active'
      AND NOT coalesce(g.archived, false)
    ORDER BY cy.updated_at ASC
    LIMIT 25
  LOOP
    BEGIN
      v_payout_res := public.internal_execute_adashe_cycle_payout(v_cycle.id);
      IF (v_payout_res->>'success')::boolean IS TRUE THEN
        v_payouts_retried := v_payouts_retried + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;

  -- 2. 24-hour upcoming due reminders
  FOR v_cycle IN
    SELECT cy.id, cy.group_id, cy.cycle_number, cy.due_date, c.contribution_amount, g.name AS group_name
    FROM public.adashe_cycles cy
    JOIN public.adashe_circles c ON c.group_id = cy.group_id
    JOIN public.contribution_groups g ON g.id = cy.group_id
    WHERE cy.status = 'collecting'
      AND c.circle_status = 'active'
      AND g.status = 'active'
      AND NOT coalesce(g.archived, false)
      AND cy.reminder_24h_sent_at IS NULL
      AND cy.due_date > now()
      AND cy.due_date <= now() + interval '24 hours'
    ORDER BY cy.due_date ASC
    LIMIT 50
    FOR UPDATE OF cy SKIP LOCKED
  LOOP
    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    SELECT
      m.user_id,
      'adashe_cycle_reminder',
      format('Round %s due tomorrow', v_cycle.cycle_number),
      format('Your %s%s contribution for "%s" Round %s is due within 24 hours.',
        chr(8358), to_char(v_cycle.contribution_amount, 'FM999,999,999,990.00'), v_cycle.group_name, v_cycle.cycle_number),
      v_cycle.group_id
    FROM public.adashe_members m
    WHERE m.group_id = v_cycle.group_id
      AND m.status IN ('active', 'defaulted')
      AND NOT EXISTS (
        SELECT 1 FROM public.adashe_cycle_contributions cc
        WHERE cc.cycle_id = v_cycle.id AND cc.user_id = m.user_id AND cc.status = 'paid'
      );

    UPDATE public.adashe_cycles SET reminder_24h_sent_at = now(), updated_at = now() WHERE id = v_cycle.id;
    v_reminders_sent := v_reminders_sent + 1;
  END LOOP;

  -- 3. Due-date notices
  FOR v_cycle IN
    SELECT cy.id, cy.group_id, cy.cycle_number, cy.grace_ends_at, c.contribution_amount, g.name AS group_name
    FROM public.adashe_cycles cy
    JOIN public.adashe_circles c ON c.group_id = cy.group_id
    JOIN public.contribution_groups g ON g.id = cy.group_id
    WHERE cy.status = 'collecting'
      AND c.circle_status = 'active'
      AND g.status = 'active'
      AND NOT coalesce(g.archived, false)
      AND cy.due_notice_sent_at IS NULL
      AND cy.due_date <= now()
    ORDER BY cy.due_date ASC
    LIMIT 50
    FOR UPDATE OF cy SKIP LOCKED
  LOOP
    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    SELECT
      m.user_id,
      'adashe_cycle_due',
      format('Round %s is due today', v_cycle.cycle_number),
      format('Please pay your %s%s contribution for "%s" Round %s before the grace period ends.',
        chr(8358), to_char(v_cycle.contribution_amount, 'FM999,999,999,990.00'), v_cycle.group_name, v_cycle.cycle_number),
      v_cycle.group_id
    FROM public.adashe_members m
    WHERE m.group_id = v_cycle.group_id
      AND m.status IN ('active', 'defaulted')
      AND NOT EXISTS (
        SELECT 1 FROM public.adashe_cycle_contributions cc
        WHERE cc.cycle_id = v_cycle.id AND cc.user_id = m.user_id AND cc.status = 'paid'
      );

    UPDATE public.adashe_cycles SET due_notice_sent_at = now(), updated_at = now() WHERE id = v_cycle.id;
    v_due_notices_sent := v_due_notices_sent + 1;
  END LOOP;

  -- 4. Final grace-period warnings (within 12 hours of grace_ends_at)
  FOR v_cycle IN
    SELECT cy.id, cy.group_id, cy.cycle_number, cy.grace_ends_at, c.contribution_amount, g.name AS group_name
    FROM public.adashe_cycles cy
    JOIN public.adashe_circles c ON c.group_id = cy.group_id
    JOIN public.contribution_groups g ON g.id = cy.group_id
    WHERE cy.status = 'collecting'
      AND c.circle_status = 'active'
      AND g.status = 'active'
      AND NOT coalesce(g.archived, false)
      AND cy.grace_notice_sent_at IS NULL
      AND cy.due_date <= now()
      AND cy.grace_ends_at > now()
      AND cy.grace_ends_at <= now() + interval '12 hours'
    ORDER BY cy.grace_ends_at ASC
    LIMIT 50
    FOR UPDATE OF cy SKIP LOCKED
  LOOP
    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    SELECT
      m.user_id,
      'adashe_grace_warning',
      format('Grace period ending for Round %s', v_cycle.cycle_number),
      format('Final reminder: pay %s%s for "%s" Round %s now to avoid being marked overdue.',
        chr(8358), to_char(v_cycle.contribution_amount, 'FM999,999,999,990.00'), v_cycle.group_name, v_cycle.cycle_number),
      v_cycle.group_id
    FROM public.adashe_members m
    WHERE m.group_id = v_cycle.group_id
      AND m.status IN ('active', 'defaulted')
      AND NOT EXISTS (
        SELECT 1 FROM public.adashe_cycle_contributions cc
        WHERE cc.cycle_id = v_cycle.id AND cc.user_id = m.user_id AND cc.status = 'paid'
      );

    UPDATE public.adashe_cycles SET grace_notice_sent_at = now(), updated_at = now() WHERE id = v_cycle.id;
    v_grace_notices_sent := v_grace_notices_sent + 1;
  END LOOP;

  -- 5. Overdue flagging + post-payout AML escalation (canonical lock order: cy -> m)
  FOR v_cycle IN
    SELECT cy.id, cy.group_id, cy.cycle_number, cy.grace_ends_at, c.contribution_amount, g.name AS group_name
    FROM public.adashe_cycles cy
    JOIN public.adashe_circles c ON c.group_id = cy.group_id
    JOIN public.contribution_groups g ON g.id = cy.group_id
    WHERE cy.status = 'collecting'
      AND c.circle_status = 'active'
      AND g.status = 'active'
      AND NOT coalesce(g.archived, false)
      AND cy.overdue_flagged_at IS NULL
      AND cy.grace_ends_at <= now()
    ORDER BY cy.grace_ends_at ASC
    LIMIT 50
    FOR UPDATE OF cy SKIP LOCKED
  LOOP
    v_unpaid_names := '{}';

    FOR v_defaulter IN
      SELECT m.id AS member_id, m.user_id, m.has_received_payout, coalesce(NULLIF(btrim(p.name), ''), 'Member') AS member_name
      FROM public.adashe_members m
      LEFT JOIN public.profiles p ON p.id = m.user_id
      WHERE m.group_id = v_cycle.group_id
        AND m.status = 'active'
      ORDER BY m.id ASC
      FOR UPDATE OF m
    LOOP
      IF EXISTS (
        SELECT 1 FROM public.adashe_cycle_contributions cc
        WHERE cc.cycle_id = v_cycle.id
          AND cc.user_id = v_defaulter.user_id
          AND cc.status = 'paid'
      ) THEN
        CONTINUE;
      END IF;

      UPDATE public.adashe_members
      SET status = 'defaulted', updated_at = now()
      WHERE id = v_defaulter.member_id
        AND status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM public.adashe_cycle_contributions cc
          WHERE cc.cycle_id = v_cycle.id
            AND cc.user_id = v_defaulter.user_id
            AND cc.status = 'paid'
        );

      IF NOT FOUND THEN
        CONTINUE;
      END IF;

      v_unpaid_names := array_append(v_unpaid_names, v_defaulter.member_name);

      IF v_defaulter.has_received_payout THEN
        INSERT INTO public.aml_alerts (
          alert_key, user_id, group_id, alert_type, severity, status, risk_score,
          amount, title, description, evidence
        ) VALUES (
          'adashe_default:' || v_cycle.id::text || ':' || v_defaulter.user_id::text,
          v_defaulter.user_id,
          v_cycle.group_id,
          'adashe_post_payout_default',
          'high',
          'open',
          85,
          v_cycle.contribution_amount,
          'Adashe Post-Payout Default',
          format('Member "%s" already collected their payout in "%s" and missed the Round %s grace deadline.',
            v_defaulter.member_name, v_cycle.group_name, v_cycle.cycle_number),
          jsonb_build_object(
            'cycle_id', v_cycle.id,
            'cycle_number', v_cycle.cycle_number,
            'contribution_amount', v_cycle.contribution_amount,
            'grace_ends_at', v_cycle.grace_ends_at
          )
        )
        ON CONFLICT (alert_key) DO NOTHING;

        IF FOUND THEN
          v_aml_alerts := v_aml_alerts + 1;
        END IF;
      END IF;
    END LOOP;

    IF coalesce(array_length(v_unpaid_names, 1), 0) > 0 THEN
      INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
      VALUES (
        v_cycle.group_id,
        NULL,
        'cycle_overdue_flagged',
        format('Round %s grace period ended with %s unpaid member(s): %s.',
          v_cycle.cycle_number, array_length(v_unpaid_names, 1), array_to_string(v_unpaid_names, ', ')),
        jsonb_build_object('cycle_id', v_cycle.id, 'cycle_number', v_cycle.cycle_number, 'unpaid_members', to_jsonb(v_unpaid_names))
      );

      INSERT INTO public.notifications (user_id, type, title, message, related_id)
      SELECT
        m.user_id,
        'adashe_member_overdue',
        format('Round %s is overdue', v_cycle.cycle_number),
        format('Round %s of "%s" passed its grace deadline with %s unpaid member(s). Members can extend time or vote on next steps.',
          v_cycle.cycle_number, v_cycle.group_name, array_length(v_unpaid_names, 1)),
        v_cycle.group_id
      FROM public.adashe_members m
      WHERE m.group_id = v_cycle.group_id AND m.status IN ('active', 'defaulted');
    END IF;

    UPDATE public.adashe_cycles SET overdue_flagged_at = now(), updated_at = now() WHERE id = v_cycle.id;
    v_overdue_flagged := v_overdue_flagged + 1;
  END LOOP;

  -- 6. Expire overdue pending governance proposals safely
  FOR v_prop IN
    SELECT id, group_id, proposal_type
    FROM public.adashe_governance_proposals
    WHERE status = 'pending' AND voting_deadline <= now()
    ORDER BY voting_deadline ASC
    LIMIT 100
    FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.adashe_governance_proposals
    SET status = 'expired', updated_at = now()
    WHERE id = v_prop.id AND status = 'pending';

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    IF v_prop.proposal_type = 'lock_schedule' THEN
      UPDATE public.adashe_circles
      SET circle_status = 'forming', updated_at = now()
      WHERE group_id = v_prop.group_id AND circle_status = 'voting_schedule';
    END IF;

    INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
    VALUES (
      v_prop.group_id,
      NULL,
      'proposal_expired',
      format('Proposal (%s) expired without reaching quorum.', v_prop.proposal_type),
      jsonb_build_object('proposal_id', v_prop.id, 'proposal_type', v_prop.proposal_type)
    );

    v_proposals_expired := v_proposals_expired + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'reminders_sent', v_reminders_sent,
    'due_notices_sent', v_due_notices_sent,
    'grace_notices_sent', v_grace_notices_sent,
    'overdue_flagged', v_overdue_flagged,
    'post_payout_aml_alerts', v_aml_alerts,
    'payouts_retried', v_payouts_retried,
    'proposals_expired', v_proposals_expired
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.service_process_adashe_lifecycle() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_process_adashe_lifecycle() TO service_role;

-- ============================================================================
-- 9. P2 Fixes: Pricing cap validation, Invite fee snapshot, Notification bucket,
--    Admin status sync, Join review locking, Report regex, Admin 24h exemption
-- ============================================================================

-- 9a. admin_save_transfer_pricing: align adashe_payout_fee_cap upper bound to 50000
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
$function$;

-- 9b. get_invitation_by_token: include snapshotted Adashe payout fee terms
CREATE OR REPLACE FUNCTION public.get_invitation_by_token(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_invitation public.group_invitations%ROWTYPE;
  v_group record;
  v_inviter text;
  v_circle public.adashe_circles%ROWTYPE;
  v_active_count integer := 0;
  v_adashe json := NULL;
BEGIN
  SELECT * INTO v_invitation FROM public.group_invitations WHERE token = p_token;
  IF NOT FOUND OR NOT (
    (v_invitation.status = 'pending' AND v_invitation.expires_at > now())
    OR (v_invitation.status = 'accepted' AND v_invitation.invitee_id IS NOT DISTINCT FROM auth.uid() AND auth.uid() IS NOT NULL)
  ) THEN
    RETURN json_build_object('success', false, 'error', 'This invitation is unavailable or has expired.');
  END IF;

  SELECT id, name, description, target_amount, frequency, category, privacy,
    contribution_amount, end_date, enable_voting_rights, voting_threshold, group_type
  INTO v_group FROM public.contribution_groups
  WHERE id = v_invitation.group_id AND status = 'active' AND NOT coalesce(archived, false);
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'This group is no longer accepting members.');
  END IF;

  IF v_group.group_type = 'adashe' THEN
    SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = v_group.id;
    IF FOUND THEN
      SELECT count(*)::integer INTO v_active_count
      FROM public.adashe_members
      WHERE group_id = v_group.id AND status = 'active';
      v_adashe := json_build_object(
        'member_limit', v_circle.member_limit,
        'contribution_amount', v_circle.contribution_amount,
        'pot_amount', v_circle.contribution_amount * v_circle.member_limit,
        'frequency', v_circle.frequency,
        'start_date', v_circle.start_date,
        'grace_period_hours', v_circle.grace_period_hours,
        'payout_order_mode', v_circle.payout_order_mode,
        'circle_status', v_circle.circle_status,
        'fee_percent_snapshot', coalesce(v_circle.fee_percent_snapshot, 0),
        'fee_cap_snapshot', coalesce(v_circle.fee_cap_snapshot, 0),
        'active_member_count', v_active_count,
        'spots_remaining', GREATEST(v_circle.member_limit - v_active_count, 0)
      );
    END IF;
  END IF;

  SELECT name INTO v_inviter FROM public.profiles WHERE id = v_invitation.inviter_id;
  RETURN json_build_object('success', true, 'invitation', json_build_object(
    'group_id', v_invitation.group_id,
    'status', v_invitation.status,
    'expires_at', v_invitation.expires_at,
    'group', row_to_json(v_group),
    'adashe', v_adashe,
    'inviter', json_build_object('name', coalesce(v_inviter, 'Group creator'))
  ));
END;
$function$;

-- 9c. notification_category: include adashe_cycle_paid_out in group bucket
CREATE OR REPLACE FUNCTION public.notification_category(p_type text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN left(p_type, 14) = 'fixed_savings_'
      OR p_type IN (
        'wallet_deposit', 'transfer_completed', 'transfer_failed',
        'wallet_debit', 'wallet_credit', 'refund_completed',
        'adashe_payout_received', 'adashe_cycle_refunded'
      ) THEN 'wallet'
    WHEN p_type IN (
        'bank_transfer_received', 'group_payment_received', 'contribution_verified',
        'adashe_payment_received', 'adashe_cycle_paid_out', 'adashe_cycle_reminder',
        'adashe_cycle_due', 'adashe_grace_warning', 'adashe_member_overdue',
        'adashe_circle_started', 'adashe_circle_completed'
      ) THEN 'group'
    ELSE 'activity'
  END
$function$;

-- 9d. admin_update_group_status: sync adashe_circles, cycles, and proposals on cancel/complete
CREATE OR REPLACE FUNCTION public.admin_update_group_status(
  p_group_id uuid,
  p_status text DEFAULT NULL::text,
  p_archived boolean DEFAULT NULL::boolean,
  p_reason text DEFAULT NULL::text
)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group record;
  v_circle public.adashe_circles%ROWTYPE;
  v_next_status text;
  v_next_archived boolean;
BEGIN
  IF NOT public.is_admin() THEN
    RETURN json_build_object('success', false, 'error', 'Admin access required');
  END IF;

  IF p_status IS NOT NULL AND p_status NOT IN ('active', 'paused', 'frozen', 'completed', 'cancelled') THEN
    RETURN json_build_object('success', false, 'error', 'Invalid group status');
  END IF;

  SELECT id, name, creator_id, status, archived, group_type, current_amount
  INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Group not found');
  END IF;

  v_next_status := COALESCE(p_status, v_group.status, 'active');
  v_next_archived := COALESCE(p_archived, v_group.archived, false);

  IF v_group.group_type = 'adashe' THEN
    SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;
    IF v_next_status IN ('completed', 'cancelled') AND coalesce(v_group.current_amount, 0) > 0 THEN
      RETURN json_build_object(
        'success', false,
        'error', 'Cannot mark an Adashe circle completed or cancelled while cycle funds are held. Use a cancel-and-refund vote first.'
      );
    END IF;

    IF v_circle.group_id IS NOT NULL THEN
      IF v_next_status IN ('paused', 'frozen') AND v_circle.circle_status = 'active' THEN
        UPDATE public.adashe_circles
        SET circle_status = 'paused', updated_at = now()
        WHERE group_id = p_group_id;
      ELSIF v_next_status = 'active' AND v_circle.circle_status = 'paused' THEN
        UPDATE public.adashe_circles
        SET circle_status = 'active', updated_at = now()
        WHERE group_id = p_group_id;
      ELSIF v_next_status = 'cancelled' AND v_circle.circle_status <> 'cancelled' THEN
        UPDATE public.adashe_circles
        SET circle_status = 'cancelled', updated_at = now()
        WHERE group_id = p_group_id;

        UPDATE public.adashe_cycles
        SET status = 'cancelled', updated_at = now()
        WHERE group_id = p_group_id AND status IN ('upcoming', 'collecting');

        UPDATE public.adashe_governance_proposals
        SET status = 'expired', updated_at = now()
        WHERE group_id = p_group_id AND status = 'pending';
      ELSIF v_next_status = 'completed' AND v_circle.circle_status <> 'completed' THEN
        UPDATE public.adashe_circles
        SET circle_status = 'completed', updated_at = now()
        WHERE group_id = p_group_id;

        UPDATE public.adashe_governance_proposals
        SET status = 'expired', updated_at = now()
        WHERE group_id = p_group_id AND status = 'pending';
      END IF;

      INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
      VALUES (
        p_group_id,
        auth.uid(),
        'admin_status_updated',
        format('Platform admin updated circle status to %s.', v_next_status),
        jsonb_build_object(
          'previous_status', v_group.status,
          'new_status', v_next_status,
          'archived', v_next_archived,
          'reason', p_reason
        )
      );
    END IF;
  END IF;

  UPDATE public.contribution_groups
  SET status = v_next_status,
      archived = v_next_archived,
      archived_at = CASE WHEN v_next_archived THEN COALESCE(archived_at, now()) ELSE NULL END,
      archived_by = CASE WHEN v_next_archived THEN auth.uid() ELSE NULL END,
      updated_at = now()
  WHERE id = p_group_id;

  IF v_group.creator_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, message, related_id, is_read)
    VALUES (
      v_group.creator_id,
      'group_update',
      format('Group "%s" Updated by Admin', v_group.name),
      format('Status is now %s%s.%s',
        v_next_status,
        CASE WHEN v_next_archived THEN ' (archived)' ELSE '' END,
        CASE WHEN NULLIF(trim(COALESCE(p_reason, '')), '') IS NOT NULL THEN ' Note: ' || trim(p_reason) ELSE '' END
      ),
      p_group_id,
      false
    );
  END IF;

  INSERT INTO public.admin_audit_logs (admin_id, action, target_type, target_id, summary, metadata)
  VALUES (
    auth.uid(),
    'group_status_update',
    'group',
    p_group_id::text,
    format('Updated group "%s" to status=%s, archived=%s', v_group.name, v_next_status, v_next_archived),
    jsonb_build_object(
      'group_name', v_group.name,
      'group_type', v_group.group_type,
      'previous_status', v_group.status,
      'new_status', v_next_status,
      'previous_archived', v_group.archived,
      'new_archived', v_next_archived,
      'reason', p_reason
    )
  );

  RETURN json_build_object('success', true, 'status', v_next_status, 'archived', v_next_archived);
END;
$function$;

-- 9e. review_adashe_join_request: use FOR UPDATE on profiles and guard active non-archived group
CREATE OR REPLACE FUNCTION public.review_adashe_join_request(
  p_group_id uuid,
  p_member_user_id uuid,
  p_approve boolean
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_target record;
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_member public.adashe_members%ROWTYPE;
  v_active_count integer := 0;
  v_target_circles integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  -- Canonical lock order: profiles (FOR UPDATE) -> contribution_groups -> adashe_circles
  SELECT id, name, bvn, coalesce(status, 'active') AS status, coalesce(role, 'user') AS role
  INTO v_target
  FROM public.profiles
  WHERE id = p_member_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Member profile not found.');
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_group.group_type <> 'adashe' OR v_group.creator_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the circle creator can review join requests.');
  END IF;

  IF coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This circle is not active and cannot process join requests.');
  END IF;

  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_circle.circle_status <> 'forming' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Join requests can only be reviewed while the circle is forming.');
  END IF;

  SELECT * INTO v_member
  FROM public.adashe_members
  WHERE group_id = p_group_id AND user_id = p_member_user_id AND status = 'pending_approval'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Pending join request not found.');
  END IF;

  IF coalesce(p_approve, false) THEN
    SELECT count(*)::integer INTO v_active_count
    FROM public.adashe_members
    WHERE group_id = p_group_id AND status = 'active';
    IF v_active_count >= v_circle.member_limit THEN
      RETURN jsonb_build_object('success', false, 'error', 'This circle has already reached its member limit.');
    END IF;

    IF v_target.status <> 'active' OR v_target.bvn IS NULL OR btrim(v_target.bvn) !~ '^[0-9]{11}$' THEN
      RETURN jsonb_build_object('success', false, 'error', 'This member must have an active, BVN-verified account to join.');
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.aml_alerts
      WHERE user_id = p_member_user_id
        AND alert_type = 'adashe_post_payout_default'
        AND status IN ('open', 'investigating', 'escalated')
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'This user is currently blocked from joining Adashe circles.');
    END IF;

    SELECT count(*)::integer INTO v_target_circles
    FROM public.adashe_members m
    JOIN public.adashe_circles c ON c.group_id = m.group_id
    WHERE m.user_id = p_member_user_id
      AND m.group_id <> p_group_id
      AND m.status IN ('pending_approval', 'active', 'defaulted')
      AND c.circle_status IN ('forming', 'voting_schedule', 'active', 'paused');

    IF v_target.role <> 'admin' AND v_target_circles >= 3 THEN
      RETURN jsonb_build_object('success', false, 'error', 'This user has already reached the maximum of 3 active Adashe circles.');
    END IF;

    UPDATE public.adashe_members
    SET status = 'active', approved_by = v_uid, updated_at = now()
    WHERE id = v_member.id;

    INSERT INTO public.contributors (
      group_id, user_id, amount, total_contributed, contribution_count,
      has_voting_rights, join_method, anonymous, joined_at, last_contribution_at
    ) VALUES (
      p_group_id, p_member_user_id, 0, 0, 0,
      true, 'adashe_approved', false, now(), now()
    )
    ON CONFLICT (group_id, user_id) DO UPDATE
    SET has_voting_rights = true, updated_at = now();

    v_active_count := v_active_count + 1;

    INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
    VALUES (
      p_group_id,
      v_uid,
      'member_approved',
      format('Approved %s to join the circle (%s/%s spots filled).',
        coalesce(NULLIF(btrim(v_target.name), ''), 'member'), v_active_count, v_circle.member_limit),
      jsonb_build_object('member_user_id', p_member_user_id)
    );

    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    VALUES (
      p_member_user_id,
      'adashe_join_approved',
      'You''re in!',
      format('Your request to join "%s" was approved.', v_group.name),
      p_group_id
    );

    RETURN jsonb_build_object(
      'success', true,
      'status', 'active',
      'active_member_count', v_active_count,
      'member_limit', v_circle.member_limit
    );
  ELSE
    UPDATE public.adashe_members
    SET status = 'removed', updated_at = now()
    WHERE id = v_member.id;

    SELECT count(*)::integer INTO v_active_count
    FROM public.adashe_members
    WHERE group_id = p_group_id AND status = 'active';

    INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
    VALUES (
      p_group_id,
      v_uid,
      'member_declined',
      format('Declined join request from %s.', coalesce(NULLIF(btrim(v_target.name), ''), 'user')),
      jsonb_build_object('member_user_id', p_member_user_id)
    );

    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    VALUES (
      p_member_user_id,
      'adashe_join_declined',
      'Join request declined',
      format('Your request to join "%s" was declined.', v_group.name),
      p_group_id
    );

    RETURN jsonb_build_object(
      'success', true,
      'status', 'removed',
      'active_member_count', v_active_count,
      'member_limit', v_circle.member_limit
    );
  END IF;
END;
$function$;

-- 9f. admin_platform_pricing_report: clean group_name prefix across all creation fee types
CREATE OR REPLACE FUNCTION public.admin_platform_pricing_report()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      regexp_replace(
        t.description,
        '^(Group creation fee for: |Public group creation fee for: |Private group creation fee for: |Private Adashe circle creation fee for: )',
        ''
      ) AS group_name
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
$function$;

-- 9g. group_creation_eligibility_internal: align admin exemption from 24h cap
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
  v_role text;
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
    coalesce(status, 'active'),
    coalesce(role, 'user')
  INTO v_free_remaining, v_total_created, v_bvn, v_status, v_role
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
    'can_create_group', v_bvn_verified AND v_account_active AND (v_role = 'admin' OR v_recent_24h < 3),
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
      WHEN v_role <> 'admin' AND v_recent_24h >= 3 THEN 'Daily group creation safety limit reached (max 3 pools per 24 hours).'
      WHEN v_can_create_free_private THEN format('You have %s free private group(s) remaining. Public Discover groups cost %s%s.', v_free_remaining, chr(8358), v_public_fee)
      ELSE format('Private groups cost %s%s (all 3 free private groups used). Public Discover groups cost %s%s.', chr(8358), v_private_paid_fee, chr(8358), v_public_fee)
    END
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
