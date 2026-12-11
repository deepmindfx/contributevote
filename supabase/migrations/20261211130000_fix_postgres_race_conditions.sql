-- ============================================================================
-- Migration: 20261211130000_fix_postgres_race_conditions.sql
-- Purpose:
--   1. Fix inverted lock-order deadlock hazard in
--      service_retry_approved_group_settlement(text, uuid):
--      use non-blocking pg_try_advisory_xact_lock instead of locking child
--      withdrawal_requests / group_refund_requests before canonical
--      profiles -> contribution_groups -> request locks.
--   2. Harden service_close_expired_refund_votes() with FOR UPDATE SKIP LOCKED
--      so cron expiry sweeps never block or deadlock against a concurrent
--      last-second cast_refund_vote().
--   3. Harden admin_update_bulk_transfer_settings(jsonb) with singleton
--      FOR UPDATE row lock + strict numeric bounds validation.
--   4. Harden vote_adashe_proposal(uuid, boolean) canonical profile lock set:
--      - cancel_and_refund_cycle pre-locks all active/defaulted circle members
--        (<=20) plus paid contributors so a concurrent payment cannot trigger
--        a lock-miss exception or deadlock.
--      - replace_member pre-locks replacement_user_id in canonical ORDER BY id
--        order so concurrent circle joins cannot bypass the 3-circle cap.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. service_retry_approved_group_settlement(text, uuid)
--    Canonical lock order safe (no child lock acquired prior to parent locks).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.service_retry_approved_group_settlement(
  p_kind text,
  p_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_result json;
BEGIN
  IF p_kind NOT IN ('withdrawal', 'refund') OR p_id IS NULL THEN
    RAISE EXCEPTION 'Invalid settlement type';
  END IF;

  -- Non-blocking transactional advisory lock prevents concurrent cron/manual
  -- retries for the same item WITHOUT acquiring a child row lock before
  -- process_approved_withdrawal / process_group_refund acquire canonical
  -- profiles -> contribution_groups -> request locks.
  IF NOT pg_try_advisory_xact_lock(
    hashtextextended('retry_group_settlement:' || p_kind || ':' || p_id::text, 0)
  ) THEN
    RETURN false;
  END IF;

  IF p_kind = 'withdrawal' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.withdrawal_requests
      WHERE id = p_id AND status = 'approved' AND verified_approval
    ) THEN
      RETURN false;
    END IF;

    v_result := public.process_approved_withdrawal(p_id);
    IF (v_result->>'success')::boolean IS NOT TRUE THEN
      UPDATE public.withdrawal_requests
      SET updated_at = now()
      WHERE id = p_id AND status = 'approved';
    END IF;
  ELSIF p_kind = 'refund' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.group_refund_requests
      WHERE id = p_id AND status = 'approved' AND verified_request
    ) THEN
      RETURN false;
    END IF;

    -- Keep the retry timestamp even when this attempt rolls back.
    BEGIN
      v_result := public.process_group_refund(p_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Approved group refund retry failed (SQLSTATE %)', SQLSTATE;
    END;
    IF (v_result->>'success')::boolean IS NOT TRUE THEN
      UPDATE public.group_refund_requests
      SET updated_at = now()
      WHERE id = p_id AND status = 'approved';
    END IF;
  END IF;

  RETURN coalesce((v_result->>'success')::boolean, false);
END;
$function$;

REVOKE ALL ON FUNCTION public.service_retry_approved_group_settlement(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_retry_approved_group_settlement(text, uuid) TO service_role;

-- ============================================================================
-- 2. service_close_expired_refund_votes()
--    FOR UPDATE SKIP LOCKED avoids deadlocks/blocking with concurrent votes.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.service_close_expired_refund_votes()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_count integer;
BEGIN
  WITH expired AS (
    SELECT id
    FROM public.group_refund_requests
    WHERE status = 'pending'
      AND voting_deadline <= clock_timestamp()
    ORDER BY id
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.group_refund_requests r
  SET status = 'rejected',
      updated_at = now()
  FROM expired e
  WHERE r.id = e.id;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.service_close_expired_refund_votes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_close_expired_refund_votes() TO service_role;

-- ============================================================================
-- 3. admin_update_bulk_transfer_settings(jsonb)
--    Lock singleton row FOR UPDATE and enforce valid numeric bounds.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_update_bulk_transfer_settings(p_settings jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin uuid := auth.uid();
  v_enabled boolean := (p_settings->>'enabled')::boolean;
  v_max_recipients integer := (p_settings->>'max_recipients')::integer;
  v_max_batch numeric := (p_settings->>'max_batch_amount')::numeric;
  v_daily_limit numeric := (p_settings->>'daily_amount_limit')::numeric;
  v_small_fee numeric := (p_settings->>'small_fee')::numeric;
  v_medium_fee numeric := (p_settings->>'medium_fee')::numeric;
  v_large_fee numeric := (p_settings->>'large_fee')::numeric;
  v_vat_percent numeric := (p_settings->>'vat_percent')::numeric;
  v_saved public.bulk_transfer_settings%ROWTYPE;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = v_admin AND role = 'admin' AND coalesce(status, 'active') = 'active'
  ) THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  IF v_enabled IS NULL
    OR v_max_recipients IS NULL OR v_max_recipients NOT BETWEEN 2 AND 50
    OR v_max_batch IS NULL OR v_max_batch NOT BETWEEN 200 AND 25000000 OR v_max_batch <> round(v_max_batch, 2)
    OR v_daily_limit IS NULL OR v_daily_limit NOT BETWEEN 200 AND 50000000 OR v_daily_limit < v_max_batch OR v_daily_limit <> round(v_daily_limit, 2)
    OR v_small_fee IS NULL OR v_small_fee NOT BETWEEN 0 AND 5000 OR v_small_fee <> round(v_small_fee, 2)
    OR v_medium_fee IS NULL OR v_medium_fee NOT BETWEEN 0 AND 5000 OR v_medium_fee <> round(v_medium_fee, 2)
    OR v_large_fee IS NULL OR v_large_fee NOT BETWEEN 0 AND 5000 OR v_large_fee <> round(v_large_fee, 2)
    OR v_vat_percent IS NULL OR v_vat_percent NOT BETWEEN 0 AND 100 OR v_vat_percent <> round(v_vat_percent, 2)
  THEN
    RAISE EXCEPTION 'Enter valid bulk transfer limits and fees.';
  END IF;

  PERFORM 1 FROM public.bulk_transfer_settings WHERE singleton FOR UPDATE;

  UPDATE public.bulk_transfer_settings
  SET enabled = v_enabled,
      max_recipients = v_max_recipients,
      max_batch_amount = v_max_batch,
      daily_amount_limit = v_daily_limit,
      small_fee = v_small_fee,
      medium_fee = v_medium_fee,
      large_fee = v_large_fee,
      vat_percent = v_vat_percent,
      revision = gen_random_uuid()
  WHERE singleton
  RETURNING * INTO STRICT v_saved;

  INSERT INTO public.admin_audit_logs (admin_id, action, target_type, summary, metadata)
  VALUES (
    v_admin,
    'bulk_transfer_settings_updated',
    'system',
    'Updated bulk transfer fees and limits',
    to_jsonb(v_saved) - ARRAY['revision', 'singleton']
  );

  RETURN to_jsonb(v_saved) - ARRAY['revision', 'singleton'];
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_bulk_transfer_settings(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_bulk_transfer_settings(jsonb) TO authenticated;

-- ============================================================================
-- 4. vote_adashe_proposal(uuid, boolean)
--    Expand canonical pre-lock profile set for cancel_and_refund_cycle (all
--    active/defaulted circle members <=20 + paid payers) and replace_member
--    (voter + replacement user) to eliminate mid-vote race windows.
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
  v_pre_payload jsonb;
  v_pre_replacement_uid uuid;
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
  SELECT group_id, proposal_type, cycle_id, payload
  INTO v_pre_group_id, v_pre_type, v_pre_cycle_id, v_pre_payload
  FROM public.adashe_governance_proposals
  WHERE id = p_proposal_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Proposal not found.');
  END IF;

  IF v_pre_type = 'cancel_and_refund_cycle' THEN
    SELECT array_agg(DISTINCT x ORDER BY x) INTO v_lock_profile_ids
    FROM (
      SELECT v_uid AS x
      UNION
      SELECT user_id AS x
      FROM public.adashe_members
      WHERE group_id = v_pre_group_id AND status IN ('active', 'defaulted')
      UNION
      SELECT user_id AS x
      FROM public.adashe_cycle_contributions
      WHERE cycle_id = v_pre_cycle_id AND status = 'paid'
    ) s
    WHERE x IS NOT NULL;
  ELSIF v_pre_type = 'replace_member'
    AND coalesce(v_pre_payload->>'replacement_user_id', '') ~ '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN
    v_pre_replacement_uid := (v_pre_payload->>'replacement_user_id')::uuid;
    SELECT array_agg(DISTINCT x ORDER BY x) INTO v_lock_profile_ids
    FROM unnest(ARRAY[v_uid, v_pre_replacement_uid]) AS x;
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

REVOKE ALL ON FUNCTION public.vote_adashe_proposal(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vote_adashe_proposal(uuid, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
