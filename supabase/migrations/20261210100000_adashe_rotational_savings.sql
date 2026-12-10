-- =============================================================================
-- CollectiPay: Adashe (Rotational Savings / Ajo · Esusu · Susu · Chama)
-- Migration: 20261210100000_adashe_rotational_savings.sql
--
-- Zero-breakage additive schema, anti-fraud failsafes, immutable audit log,
-- canonical lock-ordered SECURITY DEFINER RPCs, and cron lifecycle processor.
-- =============================================================================

BEGIN;

-- =============================================================================
-- SECTION 1: Additive Columns, Constraints, Pricing, AML & Notification Categories
-- =============================================================================

ALTER TABLE public.contribution_groups
  ADD COLUMN IF NOT EXISTS group_type TEXT NOT NULL DEFAULT 'standard';

ALTER TABLE public.contribution_groups
  DROP CONSTRAINT IF EXISTS contribution_groups_group_type_check;
ALTER TABLE public.contribution_groups
  ADD CONSTRAINT contribution_groups_group_type_check
  CHECK (group_type IN ('standard', 'adashe'));

ALTER TABLE public.contribution_groups
  DROP CONSTRAINT IF EXISTS contribution_groups_adashe_invariants_check;
ALTER TABLE public.contribution_groups
  ADD CONSTRAINT contribution_groups_adashe_invariants_check
  CHECK (
    group_type <> 'adashe'
    OR (
      privacy = 'private'
      AND enable_voting_rights = true
      AND account_number IS NULL
      AND account_reference IS NULL
    )
  );

CREATE INDEX IF NOT EXISTS idx_contribution_groups_group_type
  ON public.contribution_groups (group_type);

-- Platform pricing toggles for future Adashe payout fees (0% at V1 launch)
ALTER TABLE public.platform_pricing
  ADD COLUMN IF NOT EXISTS adashe_payout_fees_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS adashe_payout_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS adashe_payout_fee_cap NUMERIC(10,2) NOT NULL DEFAULT 2500;

ALTER TABLE public.platform_pricing
  DROP CONSTRAINT IF EXISTS platform_pricing_adashe_payout_percent_check;
ALTER TABLE public.platform_pricing
  ADD CONSTRAINT platform_pricing_adashe_payout_percent_check
  CHECK (adashe_payout_percent >= 0 AND adashe_payout_percent <= 20);

ALTER TABLE public.platform_pricing
  DROP CONSTRAINT IF EXISTS platform_pricing_adashe_payout_fee_cap_check;
ALTER TABLE public.platform_pricing
  ADD CONSTRAINT platform_pricing_adashe_payout_fee_cap_check
  CHECK (adashe_payout_fee_cap >= 0 AND adashe_payout_fee_cap <= 50000);

-- Extend platform_fee_ledger source constraint to allow 'adashe_payout'
ALTER TABLE public.platform_fee_ledger
  DROP CONSTRAINT IF EXISTS platform_fee_ledger_source_check;
ALTER TABLE public.platform_fee_ledger
  ADD CONSTRAINT platform_fee_ledger_source_check
  CHECK (source = ANY (ARRAY[
    'bank_transfer'::text,
    'group_withdrawal'::text,
    'group_creation'::text,
    'adashe_payout'::text
  ]));

-- Extend aml_alerts alert_type constraint to allow 'adashe_post_payout_default'
ALTER TABLE public.aml_alerts
  DROP CONSTRAINT IF EXISTS aml_alerts_alert_type_check;
ALTER TABLE public.aml_alerts
  ADD CONSTRAINT aml_alerts_alert_type_check
  CHECK (alert_type = ANY (ARRAY[
    'large_transaction'::text,
    'structuring'::text,
    'velocity_burst'::text,
    'rapid_passthrough'::text,
    'unverified_high_volume'::text,
    'external_payment_risk'::text,
    'rapid_group_churn'::text,
    'manual_flag'::text,
    'adashe_post_payout_default'::text
  ]));

-- Update notification_category to classify Adashe alerts cleanly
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
        'adashe_payment_received', 'adashe_cycle_reminder', 'adashe_cycle_due',
        'adashe_grace_warning', 'adashe_member_overdue',
        'adashe_circle_started', 'adashe_circle_completed'
      ) THEN 'group'
    ELSE 'activity'
  END
$function$;


-- =============================================================================
-- SECTION 2: 8 New Additive Adashe Tables, Indexes, Immutability & RLS
-- =============================================================================

-- 2.1 adashe_circles
CREATE TABLE IF NOT EXISTS public.adashe_circles (
  group_id UUID PRIMARY KEY REFERENCES public.contribution_groups(id) ON DELETE CASCADE,
  member_limit INTEGER NOT NULL CHECK (member_limit BETWEEN 2 AND 20),
  contribution_amount NUMERIC(12,2) NOT NULL CHECK (
    contribution_amount BETWEEN 1000 AND 500000
    AND contribution_amount = round(contribution_amount, 2)
  ),
  frequency TEXT NOT NULL CHECK (frequency IN ('weekly', 'biweekly', 'monthly')),
  start_date TIMESTAMPTZ NOT NULL,
  grace_period_hours INTEGER NOT NULL DEFAULT 48 CHECK (grace_period_hours BETWEEN 12 AND 168),
  payout_order_mode TEXT NOT NULL DEFAULT 'random_draw' CHECK (payout_order_mode IN ('random_draw', 'join_order', 'voted_custom')),
  circle_status TEXT NOT NULL DEFAULT 'forming' CHECK (circle_status IN ('forming', 'voting_schedule', 'active', 'paused', 'completed', 'cancelled')),
  current_cycle_number INTEGER NOT NULL DEFAULT 0 CHECK (current_cycle_number >= 0),
  schedule_locked_at TIMESTAMPTZ,
  draw_seed TEXT,
  fee_percent_snapshot NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (fee_percent_snapshot >= 0 AND fee_percent_snapshot <= 20),
  fee_cap_snapshot NUMERIC(10,2) NOT NULL DEFAULT 2500 CHECK (fee_cap_snapshot >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT adashe_circles_max_pot_check CHECK (contribution_amount * member_limit <= 5000000)
);

-- 2.2 adashe_members
CREATE TABLE IF NOT EXISTS public.adashe_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.adashe_circles(group_id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id),
  status TEXT NOT NULL CHECK (status IN ('pending_approval', 'active', 'removed', 'defaulted')),
  payout_position INTEGER CHECK (payout_position IS NULL OR payout_position BETWEEN 1 AND 20),
  has_received_payout BOOLEAN NOT NULL DEFAULT false,
  received_payout_at TIMESTAMPTZ,
  approved_by UUID REFERENCES public.profiles(id),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (group_id, user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_adashe_members_group_payout_position_unique
  ON public.adashe_members (group_id, payout_position)
  WHERE payout_position IS NOT NULL AND status IN ('active', 'defaulted');

CREATE INDEX IF NOT EXISTS idx_adashe_members_user_status
  ON public.adashe_members (user_id, status);

-- 2.3 adashe_cycles
CREATE TABLE IF NOT EXISTS public.adashe_cycles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.adashe_circles(group_id) ON DELETE CASCADE,
  cycle_number INTEGER NOT NULL CHECK (cycle_number >= 1),
  recipient_user_id UUID NOT NULL REFERENCES public.profiles(id),
  expected_amount NUMERIC(12,2) NOT NULL CHECK (expected_amount > 0),
  collected_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (collected_amount >= 0),
  paid_count INTEGER NOT NULL DEFAULT 0 CHECK (paid_count >= 0),
  due_date TIMESTAMPTZ NOT NULL,
  grace_ends_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'collecting', 'ready_for_payout', 'paid_out', 'refunded', 'cancelled')),
  payout_transaction_id UUID REFERENCES public.transactions(id),
  paid_out_at TIMESTAMPTZ,
  reminder_24h_sent_at TIMESTAMPTZ,
  due_notice_sent_at TIMESTAMPTZ,
  grace_notice_sent_at TIMESTAMPTZ,
  overdue_flagged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (group_id, cycle_number)
);

CREATE INDEX IF NOT EXISTS idx_adashe_cycles_status_due
  ON public.adashe_cycles (status, due_date);

-- 2.4 adashe_cycle_contributions
CREATE TABLE IF NOT EXISTS public.adashe_cycle_contributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id UUID NOT NULL REFERENCES public.adashe_cycles(id) ON DELETE CASCADE,
  group_id UUID NOT NULL REFERENCES public.adashe_circles(group_id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id),
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  transaction_id UUID NOT NULL REFERENCES public.transactions(id),
  refund_transaction_id UUID REFERENCES public.transactions(id),
  status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'refunded')),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  refunded_at TIMESTAMPTZ,
  UNIQUE (cycle_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_adashe_cycle_contributions_group_user
  ON public.adashe_cycle_contributions (group_id, user_id);

-- 2.5 adashe_contribution_attempts
CREATE TABLE IF NOT EXISTS public.adashe_contribution_attempts (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  attempt_id TEXT NOT NULL,
  cycle_id UUID NOT NULL REFERENCES public.adashe_cycles(id) ON DELETE CASCADE,
  response JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, attempt_id)
);

-- 2.6 adashe_governance_proposals
CREATE TABLE IF NOT EXISTS public.adashe_governance_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.adashe_circles(group_id) ON DELETE CASCADE,
  cycle_id UUID REFERENCES public.adashe_cycles(id),
  proposal_type TEXT NOT NULL CHECK (proposal_type IN (
    'lock_schedule',
    'swap_positions',
    'extend_grace',
    'pause_circle',
    'resume_circle',
    'replace_member',
    'cancel_and_refund_cycle'
  )),
  proposed_by UUID NOT NULL REFERENCES public.profiles(id),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'executed')),
  eligible_voter_ids UUID[] NOT NULL,
  total_eligible_voters INTEGER NOT NULL CHECK (total_eligible_voters >= 1),
  approval_threshold NUMERIC(5,2) NOT NULL DEFAULT 60 CHECK (approval_threshold BETWEEN 50 AND 100),
  voting_deadline TIMESTAMPTZ NOT NULL,
  executed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adashe_proposals_group_status
  ON public.adashe_governance_proposals (group_id, status);

CREATE INDEX IF NOT EXISTS idx_adashe_proposals_status_deadline
  ON public.adashe_governance_proposals (status, voting_deadline);

-- 2.7 adashe_governance_votes
CREATE TABLE IF NOT EXISTS public.adashe_governance_votes (
  proposal_id UUID NOT NULL REFERENCES public.adashe_governance_proposals(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id),
  vote BOOLEAN NOT NULL,
  voted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (proposal_id, user_id)
);

-- 2.8 adashe_audit_events (immutable append-only)
CREATE TABLE IF NOT EXISTS public.adashe_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.adashe_circles(group_id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES public.profiles(id),
  event_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_adashe_audit_events_group_created
  ON public.adashe_audit_events (group_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_adashe_audit_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  RAISE EXCEPTION 'Adashe audit events are immutable and cannot be modified or deleted.'
    USING ERRCODE = '42501';
END;
$function$;

DROP TRIGGER IF EXISTS trg_prevent_adashe_audit_mutation ON public.adashe_audit_events;
CREATE TRIGGER trg_prevent_adashe_audit_mutation
  BEFORE UPDATE OR DELETE ON public.adashe_audit_events
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_adashe_audit_mutation();

-- updated_at triggers
DROP TRIGGER IF EXISTS trg_adashe_circles_updated_at ON public.adashe_circles;
CREATE TRIGGER trg_adashe_circles_updated_at
  BEFORE UPDATE ON public.adashe_circles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_adashe_members_updated_at ON public.adashe_members;
CREATE TRIGGER trg_adashe_members_updated_at
  BEFORE UPDATE ON public.adashe_members
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_adashe_cycles_updated_at ON public.adashe_cycles;
CREATE TRIGGER trg_adashe_cycles_updated_at
  BEFORE UPDATE ON public.adashe_cycles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_adashe_proposals_updated_at ON public.adashe_governance_proposals;
CREATE TRIGGER trg_adashe_proposals_updated_at
  BEFORE UPDATE ON public.adashe_governance_proposals
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Partial unique ledger indexes on public.transactions(reference_id)
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_adashe_pay_ref_unique
  ON public.transactions (reference_id)
  WHERE reference_id LIKE 'ADASHE_PAY_%' AND reference_id NOT LIKE 'ADASHE_PAYOUT_%';

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_adashe_payout_ref_unique
  ON public.transactions (reference_id)
  WHERE reference_id LIKE 'ADASHE_PAYOUT_%';

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_adashe_refund_ref_unique
  ON public.transactions (reference_id)
  WHERE reference_id LIKE 'ADASHE_REFUND_%';


-- =============================================================================
-- SECTION 3: Updated Visibility, Guards, Discovery & Group Lifecycle RPCs
-- =============================================================================

-- 3.1 can_view_group: allow pending/active/defaulted Adashe circle members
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
        OR EXISTS (
          SELECT FROM public.contributors c
          WHERE c.group_id = g.id AND c.user_id = auth.uid()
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

-- 3.2 RLS & Privileges on all 8 Adashe tables (zero direct client writes)
ALTER TABLE public.adashe_circles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adashe_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adashe_cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adashe_cycle_contributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adashe_contribution_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adashe_governance_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adashe_governance_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.adashe_audit_events ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE
  public.adashe_circles,
  public.adashe_members,
  public.adashe_cycles,
  public.adashe_cycle_contributions,
  public.adashe_contribution_attempts,
  public.adashe_governance_proposals,
  public.adashe_governance_votes,
  public.adashe_audit_events
FROM PUBLIC, anon, authenticated;

REVOKE SELECT ON TABLE
  public.adashe_circles,
  public.adashe_members,
  public.adashe_cycles,
  public.adashe_cycle_contributions,
  public.adashe_contribution_attempts,
  public.adashe_governance_proposals,
  public.adashe_governance_votes,
  public.adashe_audit_events
FROM PUBLIC, anon;

GRANT SELECT ON TABLE
  public.adashe_circles,
  public.adashe_members,
  public.adashe_cycles,
  public.adashe_cycle_contributions,
  public.adashe_governance_proposals,
  public.adashe_governance_votes,
  public.adashe_audit_events
TO authenticated;

REVOKE SELECT ON TABLE public.adashe_contribution_attempts FROM authenticated;

DROP POLICY IF EXISTS "Adashe circle members can view circle" ON public.adashe_circles;
CREATE POLICY "Adashe circle members can view circle"
  ON public.adashe_circles FOR SELECT TO authenticated
  USING (public.can_view_group(group_id));

DROP POLICY IF EXISTS "Adashe circle members can view members" ON public.adashe_members;
CREATE POLICY "Adashe circle members can view members"
  ON public.adashe_members FOR SELECT TO authenticated
  USING (public.can_view_group(group_id));

DROP POLICY IF EXISTS "Adashe circle members can view cycles" ON public.adashe_cycles;
CREATE POLICY "Adashe circle members can view cycles"
  ON public.adashe_cycles FOR SELECT TO authenticated
  USING (public.can_view_group(group_id));

DROP POLICY IF EXISTS "Adashe circle members can view cycle contributions" ON public.adashe_cycle_contributions;
CREATE POLICY "Adashe circle members can view cycle contributions"
  ON public.adashe_cycle_contributions FOR SELECT TO authenticated
  USING (public.can_view_group(group_id));

DROP POLICY IF EXISTS "Adashe circle members can view proposals" ON public.adashe_governance_proposals;
CREATE POLICY "Adashe circle members can view proposals"
  ON public.adashe_governance_proposals FOR SELECT TO authenticated
  USING (public.can_view_group(group_id));

DROP POLICY IF EXISTS "Adashe circle members can view proposal votes" ON public.adashe_governance_votes;
CREATE POLICY "Adashe circle members can view proposal votes"
  ON public.adashe_governance_votes FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.adashe_governance_proposals p
      WHERE p.id = proposal_id AND public.can_view_group(p.group_id)
    )
  );

DROP POLICY IF EXISTS "Adashe circle members can view audit events" ON public.adashe_audit_events;
CREATE POLICY "Adashe circle members can view audit events"
  ON public.adashe_audit_events FOR SELECT TO authenticated
  USING (public.can_view_group(group_id));

-- Add core Adashe tables to supabase_realtime publication idempotently
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'adashe_circles',
    'adashe_members',
    'adashe_cycles',
    'adashe_cycle_contributions',
    'adashe_governance_proposals',
    'adashe_governance_votes'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
    END IF;
  END LOOP;
END $$;

-- 3.3 guard_group_finance_fields: lock group_type and Adashe schedule/financial columns
CREATE OR REPLACE FUNCTION public.guard_group_finance_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.current_amount, 0) <> 0
      OR NEW.creator_id IS DISTINCT FROM auth.uid()
      OR NEW.account_number IS NOT NULL
      OR NEW.account_reference IS NOT NULL
      OR coalesce(NEW.group_type, 'standard') <> 'standard' THEN
      RAISE EXCEPTION 'Financial group fields are managed by CollectiPay';
    END IF;
  ELSE
    IF NEW.group_type IS DISTINCT FROM OLD.group_type THEN
      RAISE EXCEPTION 'Group type is immutable and managed by CollectiPay';
    END IF;

    IF NEW.current_amount IS DISTINCT FROM OLD.current_amount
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
      OR ((NEW.status IS DISTINCT FROM OLD.status
        OR NEW.archived IS DISTINCT FROM OLD.archived
        OR NEW.archived_by IS DISTINCT FROM OLD.archived_by
        OR NEW.archived_at IS DISTINCT FROM OLD.archived_at)
        AND NOT coalesce(public.is_admin(), false)) THEN
      RAISE EXCEPTION 'Financial group fields are managed by CollectiPay';
    END IF;

    IF OLD.group_type = 'adashe' AND (
      NEW.target_amount IS DISTINCT FROM OLD.target_amount
      OR NEW.contribution_amount IS DISTINCT FROM OLD.contribution_amount
      OR NEW.frequency IS DISTINCT FROM OLD.frequency
      OR NEW.start_date IS DISTINCT FROM OLD.start_date
      OR NEW.end_date IS DISTINCT FROM OLD.end_date
      OR NEW.privacy IS DISTINCT FROM OLD.privacy
    ) THEN
      RAISE EXCEPTION 'Adashe circle rules and schedule fields are managed by CollectiPay';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- 3.4 guard_unpaid_group_join: block direct client inserts into contributors for Adashe circles
CREATE OR REPLACE FUNCTION public.guard_unpaid_group_join()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND (
    NEW.user_id IS DISTINCT FROM auth.uid()
    OR NEW.user_id IS NULL
    OR coalesce(NEW.has_voting_rights, false)
    OR coalesce(NEW.amount, 0) <> 0
    OR coalesce(NEW.total_contributed, 0) <> 0
    OR coalesce(NEW.contribution_count, 0) <> 0
    OR NOT EXISTS (
      SELECT 1 FROM public.contribution_groups g
      WHERE g.id = NEW.group_id
        AND g.group_type = 'standard'
        AND g.status = 'active'
        AND NOT coalesce(g.archived, false)
        AND (g.privacy = 'public' OR g.creator_id = auth.uid())
    )
  ) THEN
    RAISE EXCEPTION 'Voting rights come from a verified contribution';
  END IF;
  RETURN NEW;
END;
$function$;

-- 3.5 get_public_group_creators: strictly standard public groups
CREATE OR REPLACE FUNCTION public.get_public_group_creators(p_group_ids uuid[])
 RETURNS TABLE(group_id uuid, creator_name text, creator_avatar text, is_verified_organizer boolean, organizer_badge_label text, contributor_count integer)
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
    AND g.group_type = 'standard'
    AND g.privacy = 'public'
    AND coalesce(g.archived, false) = false;
END;
$function$;

-- 3.6 get_public_group_contributors: strictly standard public groups
CREATE OR REPLACE FUNCTION public.get_public_group_contributors(p_group_id uuid)
 RETURNS TABLE(contributor_name text, total_contributed numeric, contribution_count integer, last_contribution_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.contribution_groups g
    WHERE g.id = p_group_id
      AND g.group_type = 'standard'
      AND g.privacy = 'public'
      AND g.status = 'active'
      AND coalesce(g.archived, false) = false
  ) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    CASE
      WHEN coalesce(c.anonymous, false) = true THEN 'Anonymous'
      WHEN c.join_method = 'bank_transfer'
        AND NULLIF(btrim(c.metadata->>'senderName'), '') IS NOT NULL
        AND lower(btrim(c.metadata->>'senderName')) NOT IN (
          'collectipay', 'flutterwave', 'paystack',
          'anonymous', 'anonymous customer', 'unknown',
          'unknown customer', 'unknown sender', 'customer',
          'n/a', 'null', 'undefined'
        )
        THEN btrim(c.metadata->>'senderName')
      ELSE COALESCE(NULLIF(btrim(p.name), ''), 'Contributor')
    END AS contributor_name,
    c.total_contributed::NUMERIC,
    c.contribution_count,
    c.last_contribution_at
  FROM public.contributors c
  LEFT JOIN public.profiles p ON c.user_id = p.id
  WHERE c.group_id = p_group_id
    AND coalesce(c.total_contributed, 0) > 0
  ORDER BY c.total_contributed DESC, c.joined_at DESC
  LIMIT 100;
END;
$function$;

-- 3.7 archive_group: protect active/forming Adashe circles from premature archiving
CREATE OR REPLACE FUNCTION public.archive_group(p_group_id uuid, p_user_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RETURN json_build_object('success', false, 'error', 'Only the group owner can archive it.');
  END IF;

  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id AND creator_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Only an active owned group can be archived.');
  END IF;

  IF coalesce(v_group.archived, false) THEN
    RETURN json_build_object('success', false, 'error', 'This group is already archived.');
  END IF;

  IF v_group.group_type = 'adashe' THEN
    SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;
    IF NOT FOUND OR v_circle.circle_status NOT IN ('completed', 'cancelled') OR coalesce(v_group.current_amount, 0) <> 0 THEN
      RETURN json_build_object(
        'success', false,
        'error', 'Only completed or cancelled Adashe circles with zero held balance can be archived.'
      );
    END IF;

    UPDATE public.contribution_groups
    SET archived = true,
        archived_at = now(),
        archived_by = p_user_id,
        updated_at = now()
    WHERE id = p_group_id;

    RETURN json_build_object('success', true);
  END IF;

  IF coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN json_build_object('success', false, 'error', 'Only an active owned group can be archived.');
  END IF;

  UPDATE public.contribution_groups
  SET archived = true,
      archived_at = now(),
      archived_by = p_user_id,
      status = 'completed',
      updated_at = now()
  WHERE id = p_group_id;

  RETURN json_build_object('success', true);
END;
$function$;

-- 3.8 unarchive_group: preserve completed/cancelled Adashe terminal status
CREATE OR REPLACE FUNCTION public.unarchive_group(p_group_id uuid, p_user_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group public.contribution_groups%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RETURN json_build_object('success', false, 'error', 'Only the group owner can unarchive it.');
  END IF;

  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id
    AND creator_id = auth.uid()
    AND archived
    AND archived_by = auth.uid()
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'This group cannot be unarchived while it is under review.');
  END IF;

  IF v_group.group_type = 'adashe' THEN
    UPDATE public.contribution_groups
    SET archived = false,
        archived_at = NULL,
        archived_by = NULL,
        updated_at = now()
    WHERE id = p_group_id;
    RETURN json_build_object('success', true);
  END IF;

  IF v_group.status IS DISTINCT FROM 'completed' THEN
    RETURN json_build_object('success', false, 'error', 'This group cannot be unarchived while it is under review.');
  END IF;

  UPDATE public.contribution_groups
  SET archived = false,
      archived_at = NULL,
      archived_by = NULL,
      status = 'active',
      updated_at = now()
  WHERE id = p_group_id;

  RETURN json_build_object('success', true);
END;
$function$;

-- 3.9 delete_empty_group: allow deleting Adashe only while forming with zero cycles/payments
CREATE OR REPLACE FUNCTION public.delete_empty_group(p_group_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
BEGIN
  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id
    AND creator_id = auth.uid()
    AND current_amount = 0
    AND account_number IS NULL
    AND account_reference IS NULL
  FOR UPDATE;

  IF NOT FOUND
    OR EXISTS (SELECT FROM public.transactions WHERE contribution_id = p_group_id)
    OR EXISTS (SELECT FROM public.group_bank_account_setups WHERE group_id = p_group_id)
    OR EXISTS (SELECT FROM public.contributors WHERE group_id = p_group_id AND coalesce(total_contributed, 0) <> 0) THEN
    RAISE EXCEPTION 'This group cannot be deleted. Archive groups with bank setup or a payment history.';
  END IF;

  IF v_group.group_type = 'adashe' THEN
    SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;
    IF v_circle.circle_status IS DISTINCT FROM 'forming'
      OR EXISTS (SELECT 1 FROM public.adashe_cycles WHERE group_id = p_group_id)
      OR EXISTS (SELECT 1 FROM public.adashe_cycle_contributions WHERE group_id = p_group_id) THEN
      RAISE EXCEPTION 'Active, scheduled, or completed Adashe circles cannot be deleted.';
    END IF;
  END IF;

  DELETE FROM public.contribution_groups WHERE id = p_group_id;
END;
$function$;

-- 3.10 admin_update_group_status: keep adashe_circles in sync and block stranding held cycle funds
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
      ELSIF v_next_status = 'cancelled' AND v_circle.circle_status IN ('forming', 'voting_schedule') THEN
        UPDATE public.adashe_circles
        SET circle_status = 'cancelled', updated_at = now()
        WHERE group_id = p_group_id;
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


-- =============================================================================
-- SECTION 4: Failsafe Anti-Fraud Triggers & Standard Money RPC Guards
-- =============================================================================

-- 4.1 BEFORE INSERT failsafe trigger on withdrawal_requests
CREATE OR REPLACE FUNCTION public.guard_adashe_no_standard_withdrawal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.contribution_groups
    WHERE id = NEW.contribution_id AND group_type = 'adashe'
  ) THEN
    RAISE EXCEPTION 'Standard withdrawals are disabled for Adashe circles. Payouts are credited automatically when a round completes.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS guard_adashe_no_standard_withdrawal ON public.withdrawal_requests;
CREATE TRIGGER guard_adashe_no_standard_withdrawal
  BEFORE INSERT ON public.withdrawal_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_adashe_no_standard_withdrawal();

-- 4.2 BEFORE INSERT failsafe trigger on group_refund_requests
CREATE OR REPLACE FUNCTION public.guard_adashe_no_standard_refund()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.contribution_groups
    WHERE id = NEW.group_id AND group_type = 'adashe'
  ) THEN
    RAISE EXCEPTION 'Standard group refunds are disabled for Adashe circles. Use the Adashe cancel-and-refund vote instead.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS guard_adashe_no_standard_refund ON public.group_refund_requests;
CREATE TRIGGER guard_adashe_no_standard_refund
  BEFORE INSERT ON public.group_refund_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_adashe_no_standard_refund();

-- 4.3 submit_wallet_contribution
CREATE OR REPLACE FUNCTION public.submit_wallet_contribution(
  p_group_id uuid,
  p_amount numeric,
  p_anonymous boolean,
  p_pin text,
  p_attempt_id uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_group record;
  v_attempt public.wallet_contribution_attempts%ROWTYPE;
  v_result jsonb;
BEGIN
  IF v_user IS NULL OR p_attempt_id IS NULL OR p_group_id IS NULL OR p_anonymous IS NULL
    OR p_amount IS NULL OR p_amount NOT BETWEEN 100 AND 99999999.99 OR p_amount <> round(p_amount, 2) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Review this contribution and try again.');
  END IF;

  SELECT id, group_type INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id;
  IF FOUND AND v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Adashe circles do not accept standard wallet contributions. Pay your active round inside the circle.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('wallet-contribution:' || v_user || ':' || p_attempt_id, 0));
  SELECT * INTO v_attempt FROM public.wallet_contribution_attempts WHERE user_id = v_user AND attempt_id = p_attempt_id;
  IF FOUND THEN
    IF (v_attempt.group_id, v_attempt.amount, v_attempt.anonymous) IS DISTINCT FROM (p_group_id, p_amount, p_anonymous) THEN
      RETURN jsonb_build_object('success', false, 'error', 'This confirmation belongs to another contribution.');
    END IF;
    RETURN v_attempt.result || jsonb_build_object('replayed', true);
  END IF;

  v_result := public.contribute_from_wallet(v_user, p_group_id, p_amount, p_anonymous, p_pin)::jsonb;
  IF v_result->>'success' = 'true' THEN
    INSERT INTO public.wallet_contribution_attempts(user_id, attempt_id, group_id, amount, anonymous, result)
      VALUES(v_user, p_attempt_id, p_group_id, p_amount, p_anonymous, v_result);
  END IF;
  RETURN v_result;
END;
$function$;

-- 4.4 contribute_from_wallet
CREATE OR REPLACE FUNCTION public.contribute_from_wallet(
  p_user_id uuid,
  p_group_id uuid,
  p_amount numeric,
  p_anonymous boolean DEFAULT NULL::boolean,
  p_pin text DEFAULT NULL::text
)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_caller uuid := auth.uid();
  v_user record;
  v_group record;
  v_pin_check json;
  v_user_balance numeric;
  v_new_balance numeric;
  v_transaction_id uuid;
  v_contributor_id uuid;
  v_ref text;
  v_anonymous boolean;
BEGIN
  IF v_caller IS NOT NULL AND v_caller <> p_user_id AND NOT public.is_admin() THEN
    RETURN json_build_object('success', false, 'error', 'Unauthorized contribution attempt');
  END IF;

  IF p_amount IS NULL OR p_amount < 100 OR p_amount > 99999999.99 OR p_amount <> round(p_amount, 2) THEN
    RETURN json_build_object('success', false, 'error', 'Enter a contribution of at least ' || chr(8358) || '100 with no more than two decimal places');
  END IF;

  SELECT id, wallet_balance, status, name, preferences
  INTO v_user
  FROM public.profiles
  WHERE id = p_user_id
  FOR NO KEY UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'User profile not found');
  END IF;

  IF COALESCE(v_user.status, 'active') <> 'active' THEN
    RETURN json_build_object(
      'success', false,
      'error', format('Your account is currently %s and cannot make contributions. Contact support.', v_user.status)
    );
  END IF;

  IF v_caller IS NOT NULL THEN
    v_pin_check := public.check_wallet_pin(p_user_id, p_pin);
    IF (v_pin_check->>'success')::boolean IS DISTINCT FROM true THEN RETURN v_pin_check; END IF;
  END IF;

  v_anonymous := coalesce(p_anonymous, (v_user.preferences->>'anonymousContributions') = 'true', false);
  v_user_balance := COALESCE(v_user.wallet_balance, 0);
  IF v_user_balance < p_amount THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Insufficient wallet balance',
      'current_balance', v_user_balance,
      'required', p_amount
    );
  END IF;

  SELECT id, name, status, archived, current_amount, enable_voting_rights, privacy, creator_id, group_type
  INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Group not found');
  END IF;

  IF v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Adashe circles do not accept standard wallet contributions. Pay your active round inside the circle.'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(v_group.archived, false) = true THEN
    RETURN json_build_object('success', false, 'error', 'This group has been archived and is no longer accepting contributions');
  END IF;

  IF COALESCE(v_group.status, 'active') <> 'active' THEN
    RETURN json_build_object(
      'success', false,
      'error', format('This group is currently %s and cannot receive contributions', v_group.status)
    );
  END IF;

  IF v_group.privacy IS DISTINCT FROM 'public' AND v_group.creator_id IS DISTINCT FROM p_user_id
    AND NOT EXISTS (SELECT FROM public.contributors WHERE group_id = p_group_id AND user_id = p_user_id) THEN
    RETURN json_build_object('success', false, 'error', 'Join this private group before contributing.');
  END IF;

  v_new_balance := v_user_balance - p_amount;

  UPDATE public.profiles
  SET wallet_balance = v_new_balance,
      updated_at = now()
  WHERE id = p_user_id;

  UPDATE public.contribution_groups
  SET current_amount = COALESCE(current_amount, 0) + p_amount,
      updated_at = now()
  WHERE id = p_group_id;

  INSERT INTO public.contributors (
    group_id, user_id, amount, total_contributed, contribution_count,
    has_voting_rights, join_method, anonymous, joined_at, last_contribution_at
  ) VALUES (
    p_group_id, p_user_id, p_amount, p_amount, 1,
    true, 'wallet', v_anonymous, now(), now()
  )
  ON CONFLICT (group_id, user_id) DO UPDATE
  SET total_contributed = COALESCE(public.contributors.total_contributed, 0) + p_amount,
      contribution_count = COALESCE(public.contributors.contribution_count, 0) + 1,
      has_voting_rights = true,
      anonymous = coalesce(public.contributors.anonymous, false) OR EXCLUDED.anonymous,
      last_contribution_at = now(),
      updated_at = now()
  RETURNING id INTO v_contributor_id;

  v_ref := 'WALLET_' || gen_random_uuid()::text;

  INSERT INTO public.transactions (
    user_id, contribution_id, type, amount, description, status,
    payment_method, reference_id, anonymous, balance_before, balance_after, metadata
  ) VALUES (
    p_user_id, p_group_id, 'contribution', p_amount,
    'Contribution to ' || v_group.name || ' from wallet', 'completed',
    'wallet', v_ref, v_anonymous, v_user_balance, v_new_balance,
    jsonb_build_object(
      'source', 'wallet',
      'instant_voting_rights', COALESCE(v_group.enable_voting_rights, true),
      'contributor_id', v_contributor_id,
      'pin_verified', (v_caller IS NOT NULL)
    )
  )
  RETURNING id INTO v_transaction_id;

  RETURN json_build_object(
    'success', true,
    'message', 'Contribution successful',
    'transaction_id', v_transaction_id,
    'reference', v_ref,
    'contributor_id', v_contributor_id,
    'new_balance', v_new_balance,
    'voting_rights_granted', COALESCE(v_group.enable_voting_rights, true)
  );
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE;
  WHEN OTHERS THEN
    RETURN json_build_object('success', false, 'error', SQLERRM);
END;
$function$;

-- 4.5 create_scheduled_contribution
CREATE OR REPLACE FUNCTION public.create_scheduled_contribution(
  p_group_id uuid,
  p_amount numeric,
  p_scheduled_date timestamp with time zone,
  p_pin text,
  p_request_id text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_status text;
  v_req_id text := nullif(btrim(coalesce(p_request_id, '')), '');
  v_existing public.scheduled_contributions%ROWTYPE;
  v_pin json;
  v_group record;
  v_row public.scheduled_contributions%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  SELECT coalesce(status, 'active') INTO v_status
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User profile not found');
  END IF;

  IF v_status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', format('Your account is currently %s and cannot schedule contributions.', v_status));
  END IF;

  IF v_req_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.scheduled_contributions
    WHERE user_id = v_uid AND request_id = v_req_id;
    IF FOUND THEN
      IF v_existing.group_id IS DISTINCT FROM p_group_id
         OR v_existing.amount IS DISTINCT FROM p_amount THEN
        RETURN jsonb_build_object('success', false, 'error', 'This request ID was already used for a different scheduled contribution.');
      END IF;
      RETURN jsonb_build_object(
        'success', true,
        'id', v_existing.id,
        'schedule', to_jsonb(v_existing),
        'idempotent', true
      );
    END IF;
  END IF;

  v_pin := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_pin::jsonb;
  END IF;

  IF p_group_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Select a contribution group.');
  END IF;

  IF p_amount IS NULL OR p_amount < 100 OR p_amount > 99999999.99 OR p_amount <> round(p_amount, 2) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Enter a contribution of at least ' || chr(8358) || '100 with no more than two decimal places.');
  END IF;

  IF p_scheduled_date IS NULL OR p_scheduled_date <= now() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Scheduled date must be in the future.');
  END IF;

  SELECT id, name, status, archived, privacy, creator_id, group_type
  INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Group not found.');
  END IF;

  IF v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Scheduled contributions are not available for Adashe circles.'
      USING ERRCODE = '42501';
  END IF;

  IF coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This group is not active and cannot accept scheduled contributions.');
  END IF;

  IF v_group.privacy IS DISTINCT FROM 'public'
     AND v_group.creator_id IS DISTINCT FROM v_uid
     AND NOT EXISTS (SELECT 1 FROM public.contributors WHERE group_id = p_group_id AND user_id = v_uid) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Join this private group before scheduling a contribution.');
  END IF;

  INSERT INTO public.scheduled_contributions (
    user_id, group_id, amount, scheduled_date, status, request_id
  ) VALUES (
    v_uid, p_group_id, p_amount, p_scheduled_date, 'pending', v_req_id
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'success', true,
    'id', v_row.id,
    'schedule', to_jsonb(v_row),
    'idempotent', false
  );
END;
$function$;

-- 4.6 create_recurring_contribution
CREATE OR REPLACE FUNCTION public.create_recurring_contribution(
  p_group_id uuid,
  p_amount numeric,
  p_frequency text,
  p_next_date timestamp with time zone,
  p_pin text,
  p_request_id text DEFAULT NULL::text,
  p_end_date timestamp with time zone DEFAULT NULL::timestamp with time zone
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_status text;
  v_req_id text := nullif(btrim(coalesce(p_request_id, '')), '');
  v_freq text := lower(btrim(coalesce(p_frequency, '')));
  v_existing public.recurring_contributions%ROWTYPE;
  v_pin json;
  v_group record;
  v_row public.recurring_contributions%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  SELECT coalesce(status, 'active') INTO v_status
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User profile not found');
  END IF;

  IF v_status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', format('Your account is currently %s and cannot set up recurring contributions.', v_status));
  END IF;

  IF v_req_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.recurring_contributions
    WHERE user_id = v_uid AND request_id = v_req_id;
    IF FOUND THEN
      IF v_existing.group_id IS DISTINCT FROM p_group_id
         OR v_existing.amount IS DISTINCT FROM p_amount
         OR v_existing.frequency IS DISTINCT FROM v_freq THEN
        RETURN jsonb_build_object('success', false, 'error', 'This request ID was already used for a different recurring contribution.');
      END IF;
      RETURN jsonb_build_object(
        'success', true,
        'id', v_existing.id,
        'recurring', to_jsonb(v_existing),
        'idempotent', true
      );
    END IF;
  END IF;

  v_pin := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_pin::jsonb;
  END IF;

  IF p_group_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Select a contribution group.');
  END IF;

  IF p_amount IS NULL OR p_amount < 100 OR p_amount > 99999999.99 OR p_amount <> round(p_amount, 2) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Enter a contribution of at least ' || chr(8358) || '100 with no more than two decimal places.');
  END IF;

  IF v_freq NOT IN ('daily', 'weekly', 'monthly') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Frequency must be daily, weekly, or monthly.');
  END IF;

  IF p_next_date IS NULL OR p_next_date <= now() THEN
    RETURN jsonb_build_object('success', false, 'error', 'First contribution date must be in the future.');
  END IF;

  IF p_end_date IS NOT NULL AND p_end_date <= p_next_date THEN
    RETURN jsonb_build_object('success', false, 'error', 'End date must be after the first scheduled contribution date.');
  END IF;

  SELECT id, name, status, archived, privacy, creator_id, group_type
  INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Group not found.');
  END IF;

  IF v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Recurring contributions are not available for Adashe circles.'
      USING ERRCODE = '42501';
  END IF;

  IF coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This group is not active and cannot accept recurring contributions.');
  END IF;

  IF v_group.privacy IS DISTINCT FROM 'public'
     AND v_group.creator_id IS DISTINCT FROM v_uid
     AND NOT EXISTS (SELECT 1 FROM public.contributors WHERE group_id = p_group_id AND user_id = v_uid) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Join this private group before setting up a recurring contribution.');
  END IF;

  INSERT INTO public.recurring_contributions (
    user_id, group_id, amount, frequency, start_date, end_date,
    next_contribution_date, is_active, request_id, failure_count, last_failure_reason
  ) VALUES (
    v_uid, p_group_id, p_amount, v_freq, p_next_date, p_end_date,
    p_next_date, true, v_req_id, 0, NULL
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'success', true,
    'id', v_row.id,
    'recurring', to_jsonb(v_row),
    'idempotent', false
  );
END;
$function$;

-- 4.7 submit_group_withdrawal
CREATE OR REPLACE FUNCTION public.submit_group_withdrawal(
  p_group_id uuid,
  p_amount numeric,
  p_purpose text,
  p_pin text,
  p_expected_fee numeric,
  p_attempt_id uuid,
  p_instant boolean
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_purpose text := trim(p_purpose);
  v_group record;
  v_attempt public.group_withdrawal_attempts%ROWTYPE;
  v_result jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in to request a withdrawal'; END IF;
  IF p_attempt_id IS NULL OR p_group_id IS NULL OR p_instant IS NULL OR p_expected_fee IS NULL
    OR p_amount IS NULL OR p_amount < 0.01 OR p_amount <> round(p_amount, 2)
    OR char_length(coalesce(v_purpose, '')) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Review the withdrawal details';
  END IF;

  SELECT id, group_type INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id;
  IF FOUND AND v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Standard withdrawals are disabled for Adashe circles. Payouts are credited automatically when a round completes.'
      USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.platform_pricing WHERE singleton FOR SHARE;
  PERFORM 1 FROM public.profiles WHERE id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account unavailable'; END IF;
  SELECT * INTO v_attempt FROM public.group_withdrawal_attempts WHERE user_id = v_user AND attempt_id = p_attempt_id;
  IF FOUND THEN
    IF (v_attempt.group_id, v_attempt.amount, v_attempt.purpose, v_attempt.expected_fee, v_attempt.instant)
      IS DISTINCT FROM (p_group_id, p_amount, v_purpose, p_expected_fee, p_instant) THEN
      RAISE EXCEPTION 'This withdrawal confirmation belongs to different payment details';
    END IF;
    RETURN v_attempt.result;
  END IF;

  IF p_instant THEN
    v_result := public.process_priced_instant_withdrawal(p_group_id, p_amount, v_purpose, p_pin, p_expected_fee)::jsonb;
  ELSE
    v_result := public.create_priced_withdrawal_request(p_group_id, p_amount, v_purpose, p_pin, p_expected_fee);
  END IF;
  IF (v_result->>'success')::boolean IS TRUE THEN
    INSERT INTO public.group_withdrawal_attempts
      (user_id, attempt_id, group_id, amount, purpose, expected_fee, instant, result)
    VALUES (v_user, p_attempt_id, p_group_id, p_amount, v_purpose, p_expected_fee, p_instant, v_result);
  END IF;
  RETURN v_result;
END;
$function$;

-- 4.8 create_withdrawal_request_safe (defense-in-depth)
CREATE OR REPLACE FUNCTION public.create_withdrawal_request_safe(
  p_group_id uuid,
  p_amount numeric,
  p_purpose text,
  p_pin text DEFAULT NULL::text
)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Profile not found');
  END IF;

  IF coalesce(v_requester.status, 'active') <> 'active' THEN
    RETURN json_build_object('success', false, 'error', format('Your account is currently %s.', v_requester.status));
  END IF;

  v_pin_check := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin_check->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_pin_check;
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount <> round(p_amount, 2) THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal amount must be greater than zero');
  END IF;

  IF trim(coalesce(p_purpose, '')) = '' THEN
    RETURN json_build_object('success', false, 'error', 'Please explain the purpose of this withdrawal');
  END IF;

  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Group not found');
  END IF;

  IF v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Standard withdrawals are disabled for Adashe circles.'
      USING ERRCODE = '42501';
  END IF;

  IF v_group.creator_id IS DISTINCT FROM v_uid THEN
    RETURN json_build_object('success', false, 'error', 'Only the group creator can request withdrawals');
  END IF;

  IF coalesce(v_group.archived, false) = true OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN json_build_object(
      'success', false,
      'error', format('Withdrawals are disabled while this group is %s.', CASE WHEN v_group.archived THEN 'archived' ELSE v_group.status END)
    );
  END IF;

  IF v_group.enable_voting_rights = false THEN
    RETURN json_build_object('success', false, 'error', 'This group uses direct admin withdrawals rather than voting');
  END IF;

  UPDATE public.withdrawal_requests
  SET status = 'rejected', updated_at = now()
  WHERE contribution_id = p_group_id AND status = 'pending' AND deadline <= clock_timestamp();

  SELECT coalesce(sum(amount), 0) INTO v_pending_total
  FROM public.withdrawal_requests
  WHERE contribution_id = p_group_id
    AND status IN ('pending', 'approved');

  v_available := coalesce(v_group.current_amount, 0) - v_pending_total;

  IF p_amount > v_available THEN
    RETURN json_build_object(
      'success', false,
      'error', format('Amount exceeds available unencumbered pool balance (%s%s).', chr(8358), to_char(greatest(v_available, 0), 'FM999,999,999,990.00'))
    );
  END IF;

  SELECT count(DISTINCT c.user_id) INTO v_eligible_voters
  FROM public.contributors c
  JOIN public.profiles p ON p.id = c.user_id
  WHERE c.group_id = p_group_id
    AND c.has_voting_rights = true
    AND c.user_id IS NOT NULL
    AND c.user_id <> v_uid
    AND coalesce(p.status, 'active') = 'active';

  IF v_eligible_voters = 0 THEN
    RETURN json_build_object(
      'success', false,
      'error', 'At least one other active contributor with verified voting rights is required before opening a withdrawal vote.'
    );
  END IF;

  v_requester_name := coalesce(v_requester.name, v_requester.email, 'Group Admin');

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
  JOIN public.profiles p ON p.id = c.user_id
  WHERE c.group_id = p_group_id
    AND c.has_voting_rights = true
    AND c.user_id IS NOT NULL
    AND c.user_id <> v_uid
    AND coalesce(p.status, 'active') = 'active';

  RETURN json_build_object(
    'success', true,
    'id', v_request_id,
    'deadline', v_deadline,
    'eligible_voters', v_eligible_voters
  );
END;
$function$;

-- 4.9 process_instant_withdrawal (defense-in-depth)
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
 SET search_path TO ''
AS $function$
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

  IF v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Instant withdrawals are disabled for Adashe circles.'
      USING ERRCODE = '42501';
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
$function$;

-- 4.10 create_group_refund_request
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
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_group public.contribution_groups%ROWTYPE;
  v_pin json;
  v_voters integer;
  v_request public.group_refund_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'Sign in to request a refund.');
  END IF;
  IF length(trim(coalesce(p_reason, ''))) NOT BETWEEN 20 AND 1000
    OR p_refund_type IS NULL
    OR p_refund_type NOT IN ('full', 'partial')
    OR (p_refund_type = 'partial' AND (p_percent IS NULL OR p_percent NOT BETWEEN 1 AND 100 OR p_percent <> round(p_percent, 2))) THEN
    RETURN jsonb_build_object('error', 'Enter a reason and a valid refund percentage.');
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = v_uid AND coalesce(status, 'active') = 'active' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'An active wallet is required.');
  END IF;

  v_pin := public.check_wallet_pin(v_uid, p_pin);
  IF (v_pin->>'success')::boolean IS DISTINCT FROM true THEN
    RETURN v_pin::jsonb;
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id FOR UPDATE;
  IF FOUND AND v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Standard group refunds are disabled for Adashe circles. Use the Adashe cancel-and-refund vote instead.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT FOUND OR v_group.creator_id IS DISTINCT FROM v_uid
     OR coalesce(v_group.archived, false) = true
     OR coalesce(v_group.status, 'active') <> 'active'
     OR coalesce(v_group.current_amount, 0) <= 0 THEN
    RETURN jsonb_build_object('error', 'An active group with a remaining balance is required.');
  END IF;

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

  SELECT count(DISTINCT c.user_id) INTO v_voters
  FROM public.contributors c
  JOIN public.profiles p ON p.id = c.user_id
  WHERE c.group_id = p_group_id
    AND c.has_voting_rights
    AND c.user_id IS NOT NULL
    AND coalesce(p.status, 'active') = 'active';
  IF v_voters = 0 THEN
    RETURN jsonb_build_object('error', 'This group needs active contributors with voting rights to open a refund vote.');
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

  INSERT INTO public.notifications (user_id, type, title, message, related_id)
  SELECT DISTINCT c.user_id, 'refund_request', 'Group refund vote opened',
    'Vote on the refund for ' || v_group.name || '.', p_group_id
  FROM public.contributors c
  JOIN public.profiles p ON p.id = c.user_id
  WHERE c.group_id = p_group_id
    AND c.has_voting_rights
    AND c.user_id IS NOT NULL
    AND coalesce(p.status, 'active') = 'active';

  RETURN jsonb_build_object('request', to_jsonb(v_request));
END;
$function$;

-- 4.10b process_group_refund (defense-in-depth)
CREATE OR REPLACE FUNCTION public.process_group_refund(p_refund_request_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group_id uuid;
  v_request public.group_refund_requests%ROWTYPE;
  v_group public.contribution_groups%ROWTYPE;
  v_share record;
  v_total_cents numeric;
  v_payable_cents numeric;
  v_scale numeric;
  v_percent numeric;
  v_paid numeric := 0;
  v_count integer := 0;
  v_amount numeric;
  v_balance numeric;
  v_transaction_id uuid;
  v_wallet_ids uuid[];
BEGIN
  SELECT group_id INTO v_group_id
  FROM public.group_refund_requests
  WHERE id = p_refund_request_id;
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Refund request not found.');
  END IF;

  SELECT coalesce(array_agg(DISTINCT c.user_id ORDER BY c.user_id), '{}') INTO v_wallet_ids
  FROM public.contributors c
  WHERE c.group_id = v_group_id AND c.total_contributed > 0 AND c.user_id IS NOT NULL;

  PERFORM 1 FROM public.profiles p WHERE p.id = ANY(v_wallet_ids) ORDER BY p.id FOR UPDATE;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = v_group_id FOR UPDATE;
  IF FOUND AND v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Standard group refunds are disabled for Adashe circles.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request FROM public.group_refund_requests WHERE id = p_refund_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Refund request not found.');
  END IF;
  IF v_request.status = 'executed' THEN
    RETURN json_build_object('success', true, 'already_executed', true);
  END IF;
  IF v_request.status <> 'approved' OR NOT v_request.verified_request THEN
    RETURN json_build_object('success', false, 'error', 'Refund must be approved through a verified vote first.');
  END IF;

  IF v_group.id IS NULL OR coalesce(v_group.status, 'active') = 'frozen' THEN
    RETURN json_build_object('success', false, 'error', 'Group refunds are temporarily unavailable.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.contributors c LEFT JOIN public.profiles p ON p.id = c.user_id
    WHERE c.group_id = v_group.id AND c.total_contributed > 0 AND (c.user_id IS NULL OR p.id IS NULL)
  ) THEN
    RETURN json_build_object('success', false, 'error', 'Link all paid contributions to registered wallets before settling this refund.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.contributors c
    WHERE c.group_id = v_group.id AND c.total_contributed > 0 AND NOT (c.user_id = ANY(v_wallet_ids))
  ) THEN
    RETURN json_build_object('success', false, 'error', 'Contributors changed during settlement. This refund will be retried.');
  END IF;

  v_percent := CASE WHEN v_request.refund_type = 'full' THEN 100 ELSE v_request.partial_percentage END;
  IF v_percent IS NULL OR v_percent NOT BETWEEN 1 AND 100 THEN
    RETURN json_build_object('success', false, 'error', 'Refund percentage is invalid.');
  END IF;

  SELECT coalesce(sum(round(total_contributed * 100)), 0) INTO v_total_cents
  FROM public.contributors
  WHERE group_id = v_group.id AND total_contributed > 0;

  v_payable_cents := round(greatest(floor(coalesce(v_group.current_amount, 0) * 100), 0) * v_percent / 100);
  IF v_total_cents <= 0 OR v_payable_cents <= 0 THEN
    RETURN json_build_object('success', false, 'error', 'There is no remaining balance to refund.');
  END IF;
  v_scale := v_payable_cents / v_total_cents;

  FOR v_share IN
    WITH eligible AS (
      SELECT id, user_id, total_contributed, round(total_contributed * 100) * v_scale AS exact
      FROM public.contributors
      WHERE group_id = v_group.id AND total_contributed > 0
    ), ranked AS (
      SELECT *, floor(exact) AS base, sum(floor(exact)) OVER () AS total_base,
        row_number() OVER (ORDER BY exact - floor(exact) DESC, user_id, id) AS rank
      FROM eligible
    )
    SELECT *, base + CASE WHEN rank <= v_payable_cents - total_base THEN 1 ELSE 0 END AS cents
    FROM ranked
    ORDER BY user_id, id
  LOOP
    v_amount := v_share.cents / 100;
    IF v_amount <= 0 THEN CONTINUE; END IF;

    UPDATE public.profiles
    SET wallet_balance = coalesce(wallet_balance, 0) + v_amount,
        updated_at = now()
    WHERE id = v_share.user_id
    RETURNING wallet_balance INTO STRICT v_balance;

    UPDATE public.contributors
    SET total_contributed = greatest(total_contributed - v_amount, 0),
        updated_at = now()
    WHERE id = v_share.id;

    INSERT INTO public.transactions (
      user_id, contribution_id, type, amount, description, status, payment_method,
      reference_id, balance_before, balance_after, metadata
    ) VALUES (
      v_share.user_id, v_group.id, 'refund', v_amount, 'Group refund from ' || v_group.name,
      'completed', 'wallet', 'REFUND_' || v_request.id || '_' || v_share.user_id,
      v_balance - v_amount, v_balance,
      jsonb_build_object(
        'refund_request_id', v_request.id,
        'original_contribution', v_share.total_contributed,
        'refund_percentage', v_percent
      )
    )
    RETURNING id INTO v_transaction_id;

    INSERT INTO public.refund_transactions (
      refund_request_id, user_id, group_id, original_contribution,
      refund_amount, refund_percentage, status, transaction_id, completed_at
    ) VALUES (
      v_request.id, v_share.user_id, v_group.id, v_share.total_contributed,
      v_amount, v_percent, 'completed', v_transaction_id, now()
    );

    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    VALUES (
      v_share.user_id,
      'refund_completed',
      'Group refund received',
      format('%s%s returned to your wallet.', chr(8358), v_amount),
      v_group.id
    );

    v_paid := v_paid + v_amount;
    v_count := v_count + 1;
  END LOOP;

  IF v_paid * 100 <> v_payable_cents THEN
    RAISE EXCEPTION 'Refund allocation does not match the group debit';
  END IF;

  UPDATE public.contribution_groups
  SET current_amount = current_amount - v_paid,
      updated_at = now()
  WHERE id = v_group.id;

  UPDATE public.group_refund_requests
  SET status = 'executed',
      executed_at = now(),
      updated_at = now(),
      execution_details = jsonb_build_object(
        'total_refunded', v_paid,
        'refunds_processed', v_count,
        'refunds_failed', 0
      )
  WHERE id = v_request.id;

  RETURN json_build_object('success', true, 'total_refunded', v_paid, 'refunds_processed', v_count);
END;
$function$;

-- 4.11 service_apply_checkout
CREATE OR REPLACE FUNCTION public.service_apply_checkout(
  p_reference text,
  p_provider_reference text,
  p_amount numeric,
  p_currency text,
  p_method text,
  p_expected_user uuid DEFAULT NULL::uuid,
  p_metadata jsonb DEFAULT NULL::jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_checkout public.checkout_intents%ROWTYPE;
  v_before numeric;
  v_after numeric;
  v_tx uuid;
BEGIN
  SELECT * INTO v_checkout FROM public.checkout_intents WHERE reference = p_reference FOR UPDATE;
  IF NOT FOUND OR (p_expected_user IS NOT NULL AND p_expected_user IS DISTINCT FROM v_checkout.user_id) THEN
    RAISE EXCEPTION 'Checkout does not belong to this account';
  END IF;
  IF p_currency IS DISTINCT FROM 'NGN' OR p_amount IS DISTINCT FROM v_checkout.amount
    OR nullif(trim(p_provider_reference), '') IS NULL THEN
    RAISE EXCEPTION 'Verified payment does not match the checkout';
  END IF;
  IF v_checkout.processed_at IS NOT NULL THEN
    IF p_provider_reference IS DISTINCT FROM v_checkout.provider_reference THEN RAISE EXCEPTION 'Payment reference mismatch'; END IF;
    RETURN jsonb_build_object('amount', v_checkout.amount, 'contributionId', v_checkout.group_id, 'alreadyProcessed', true);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_provider_reference, 0));
  IF EXISTS (SELECT FROM public.flutterwave_payment_aliases WHERE alias = p_provider_reference)
    OR EXISTS (
      SELECT FROM public.transactions t WHERE t.type IN ('deposit', 'contribution') AND t.status = 'completed'
        AND (t.reference_id = p_provider_reference OR t.metadata->>'flutterwaveId' = p_provider_reference)
    ) THEN RAISE EXCEPTION 'The provider payment already belongs to another ledger entry'; END IF;
  UPDATE public.checkout_intents SET provider_reference = p_provider_reference WHERE reference = p_reference;
  IF v_checkout.group_id IS NOT NULL THEN
    PERFORM 1 FROM public.profiles WHERE id = v_checkout.user_id FOR KEY SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Checkout owner is unavailable'; END IF;
    IF EXISTS (
      SELECT 1 FROM public.contribution_groups
      WHERE id = v_checkout.group_id AND group_type = 'adashe'
    ) THEN
      RAISE EXCEPTION 'Adashe circles only accept instant CollectiPay wallet payments.'
        USING ERRCODE = '42501';
    END IF;
    UPDATE public.contribution_groups g
    SET current_amount = coalesce(g.current_amount, 0) + v_checkout.amount, updated_at = now()
    WHERE g.id = v_checkout.group_id
      AND g.group_type = 'standard'
      AND g.status = 'active'
      AND NOT coalesce(g.archived, false)
      AND (g.privacy = 'public' OR g.creator_id = v_checkout.user_id OR EXISTS (
        SELECT FROM public.contributors c WHERE c.group_id = g.id AND c.user_id = v_checkout.user_id
      ));
    IF NOT FOUND THEN RAISE EXCEPTION 'Verified payment requires review because the group is no longer eligible'; END IF;
    INSERT INTO public.contributors
      (group_id, user_id, amount, total_contributed, contribution_count, has_voting_rights, join_method, anonymous, last_contribution_at)
    VALUES (v_checkout.group_id, v_checkout.user_id, v_checkout.amount, v_checkout.amount, 1, true, 'app_checkout', v_checkout.anonymous, now())
    ON CONFLICT (group_id, user_id) DO UPDATE
    SET amount = coalesce(public.contributors.amount, 0) + EXCLUDED.amount,
      total_contributed = coalesce(public.contributors.total_contributed, 0) + EXCLUDED.total_contributed,
      contribution_count = coalesce(public.contributors.contribution_count, 0) + 1, has_voting_rights = true,
      anonymous = coalesce(public.contributors.anonymous, false) OR EXCLUDED.anonymous,
      last_contribution_at = now(), updated_at = now();
  ELSE
    SELECT coalesce(wallet_balance, 0) INTO v_before FROM public.profiles WHERE id = v_checkout.user_id FOR UPDATE;
    v_after := v_before + v_checkout.amount;
    UPDATE public.profiles SET wallet_balance = v_after, updated_at = now() WHERE id = v_checkout.user_id;
  END IF;
  INSERT INTO public.transactions (user_id, contribution_id, type, amount, status, payment_method, reference_id, description, balance_before, balance_after, anonymous, metadata)
  VALUES (v_checkout.user_id, v_checkout.group_id, CASE WHEN v_checkout.group_id IS NULL THEN 'deposit' ELSE 'contribution' END,
    v_checkout.amount, 'completed', coalesce(p_method, 'card'), p_provider_reference,
    CASE WHEN v_checkout.group_id IS NULL THEN 'Wallet funding through CollectiPay' ELSE 'Contribution through CollectiPay checkout' END,
    v_before, v_after, v_checkout.anonymous,
    jsonb_build_object('txRef', p_reference, 'votingRightsGranted', v_checkout.group_id IS NOT NULL) || coalesce(p_metadata, '{}'::jsonb))
  RETURNING id INTO v_tx;
  INSERT INTO public.flutterwave_payment_aliases(alias, transaction_id) VALUES(p_provider_reference, v_tx);
  UPDATE public.checkout_intents SET processed_at = now(), transaction_id = v_tx WHERE reference = p_reference;
  INSERT INTO public.external_payment_tracks (reference_id, source_channel, group_id, user_id, transaction_id, amount, verification_status, aml_risk_level)
  VALUES (p_provider_reference, 'card_checkout', v_checkout.group_id, v_checkout.user_id, v_tx, v_checkout.amount, 'verified',
    CASE WHEN v_checkout.amount >= 2000000 THEN 'critical' WHEN v_checkout.amount >= 500000 THEN 'high'
      WHEN v_checkout.amount >= 250000 THEN 'medium' ELSE 'low' END)
  ON CONFLICT (reference_id) DO NOTHING;
  IF v_checkout.amount >= 500000 THEN
    INSERT INTO public.aml_alerts (alert_key, user_id, group_id, transaction_id, alert_type, severity, status, risk_score, amount, title, description)
    VALUES ('checkout:' || p_reference, v_checkout.user_id, v_checkout.group_id, v_tx, 'external_payment_risk',
      CASE WHEN v_checkout.amount >= 2000000 THEN 'critical' ELSE 'high' END, 'open',
      CASE WHEN v_checkout.amount >= 2000000 THEN 92 ELSE 78 END, v_checkout.amount,
      'High-value checkout', 'CollectiPay checkout requires a compliance review.')
    ON CONFLICT (alert_key) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('amount', v_checkout.amount, 'contributionId', v_checkout.group_id, 'alreadyProcessed', false);
END;
$function$;

-- 4.12 service_claim_group_bank_setup
CREATE OR REPLACE FUNCTION public.service_claim_group_bank_setup(p_user_id uuid, p_group_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_group public.contribution_groups%ROWTYPE;
  v_setup public.group_bank_account_setups%ROWTYPE;
BEGIN
  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = p_group_id AND creator_id = p_user_id
    AND coalesce(status, 'active') = 'active' AND NOT coalesce(archived, false)
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'An active owned group is required'; END IF;
  IF v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Adashe circles do not support direct group virtual bank accounts.'
      USING ERRCODE = '42501';
  END IF;
  IF coalesce(v_group.account_number, '') ~ '^[0-9]{10}$' THEN
    RETURN jsonb_build_object('account', coalesce(v_group.account_details, '{}'::jsonb) || jsonb_build_object(
      'account_number', v_group.account_number, 'bank_name', v_group.bank_name, 'order_ref', v_group.account_reference));
  END IF;

  INSERT INTO public.group_bank_account_setups(group_id) VALUES (p_group_id) ON CONFLICT DO NOTHING
    RETURNING * INTO v_setup;
  IF FOUND THEN RETURN jsonb_build_object('attempt_id', v_setup.attempt_id); END IF;
  SELECT * INTO v_setup FROM public.group_bank_account_setups WHERE group_id = p_group_id;
  RETURN jsonb_build_object('provider_account', v_setup.provider_account);
END;
$function$;

-- 4.13 assign_group_bank_transfer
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
  v_is_admin boolean := coalesce(public.is_admin(), false);
BEGIN
  IF auth.uid() IS NULL OR v_account IS NULL OR v_account = '' OR p_grant_vote IS NULL THEN
    RAISE EXCEPTION 'Select a payment and enter a registered member''s email or user ID';
  END IF;

  SELECT * INTO v_payment FROM public.external_payment_tracks WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_payment.source_channel <> 'group_bank_transfer' OR v_payment.group_id IS NULL THEN
    RAISE EXCEPTION 'Confirmed outside bank transfer not found';
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = v_payment.group_id;
  IF NOT FOUND OR (v_group.creator_id IS DISTINCT FROM auth.uid() AND NOT v_is_admin) THEN
    RAISE EXCEPTION 'Group administrator access required';
  END IF;

  IF v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Adashe circles do not support outside bank transfer assignment.'
      USING ERRCODE = '42501';
  END IF;

  IF v_payment.contribution_assigned_at IS NOT NULL THEN
    RAISE EXCEPTION 'This transfer is already assigned';
  END IF;
  IF v_payment.verification_status = 'blocked'
    OR (v_payment.verification_status = 'flagged' AND NOT v_is_admin) THEN
    RAISE EXCEPTION 'This payment needs platform review before it can be assigned';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.transactions
    WHERE id = v_payment.transaction_id
      AND type = 'contribution'
      AND status = 'completed'
      AND contribution_id = v_group.id
      AND amount = v_payment.amount
      AND reference_id = v_payment.reference_id
  ) THEN
    RAISE EXCEPTION 'This transfer has no matching completed contribution';
  END IF;

  IF v_account ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    SELECT p.id INTO v_recipient
    FROM public.profiles p
    JOIN auth.users u ON p.id = u.id
    WHERE p.id = v_account::uuid
      AND coalesce(p.status, 'active') = 'active'
      AND u.email_confirmed_at IS NOT NULL
    FOR KEY SHARE OF p;
  ELSE
    SELECT p.id INTO v_recipient
    FROM public.profiles p
    JOIN auth.users u ON p.id = u.id
    WHERE lower(u.email) = v_account
      AND coalesce(p.status, 'active') = 'active'
      AND u.email_confirmed_at IS NOT NULL
    FOR KEY SHARE OF p;
  END IF;

  IF v_recipient IS NULL THEN
    RAISE EXCEPTION 'The contributor must register and verify their email before this transfer can be assigned';
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = v_payment.group_id FOR UPDATE;
  IF NOT FOUND OR (v_group.creator_id IS DISTINCT FROM auth.uid() AND NOT v_is_admin) THEN
    RAISE EXCEPTION 'Group administrator access required';
  END IF;

  IF v_group.group_type = 'adashe' THEN
    RAISE EXCEPTION 'Adashe circles do not support outside bank transfer assignment.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT v_is_admin AND v_recipient = v_group.creator_id THEN
    RAISE EXCEPTION 'Group creators cannot assign outside bank transfers to themselves. Contact platform support for review.';
  END IF;

  IF NOT v_is_admin AND EXISTS (
    SELECT 1 FROM public.group_refund_requests
    WHERE group_id = v_group.id
      AND status IN ('pending', 'approved')
  ) THEN
    RAISE EXCEPTION 'Outside bank transfers cannot be assigned while a group refund request is open or approved.';
  END IF;

  v_anonymous_id := public.unassigned_group_bank_contributor(
    v_group.id, v_payment.reference_id, v_payment.amount, v_payment.sender_name, v_payment.created_at
  );
  IF v_anonymous_id IS NULL THEN
    RAISE EXCEPTION 'No matching unassigned contributor was found. This transfer may already be linked.';
  END IF;

  DELETE FROM public.contributors WHERE id = v_anonymous_id AND user_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This transfer has already been linked';
  END IF;

  INSERT INTO public.contributors (
    group_id, user_id, amount, total_contributed, contribution_count,
    has_voting_rights, join_method, anonymous, last_contribution_at
  )
  VALUES (
    v_group.id, v_recipient, v_payment.amount, v_payment.amount, 1,
    p_grant_vote, 'verified_bank_transfer', false, now()
  )
  ON CONFLICT (group_id, user_id) DO UPDATE
  SET amount = coalesce(public.contributors.amount, 0) + EXCLUDED.amount,
      total_contributed = coalesce(public.contributors.total_contributed, 0) + EXCLUDED.total_contributed,
      contribution_count = coalesce(public.contributors.contribution_count, 0) + 1,
      has_voting_rights = coalesce(public.contributors.has_voting_rights, false) OR EXCLUDED.has_voting_rights,
      last_contribution_at = now(),
      updated_at = now();

  UPDATE public.transactions
  SET user_id = v_recipient,
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'requiresVerification', false,
        'votingRightsGranted', p_grant_vote
      ),
      updated_at = now()
  WHERE id = v_payment.transaction_id;

  UPDATE public.external_payment_tracks
  SET assigned_contributor_id = v_recipient,
      contribution_assigned_at = now(),
      user_id = v_recipient,
      verification_status = 'verified',
      reviewed_by = auth.uid(),
      reviewed_at = now()
  WHERE id = p_payment_id;

  INSERT INTO public.notifications (user_id, type, title, message, related_id)
  VALUES (
    v_recipient,
    'contribution_verified',
    'Bank contribution verified',
    'Your bank contribution to ' || v_group.name || ' was linked to your account.',
    v_group.id
  );
END;
$function$;

-- 4.14 service_apply_verified_group_bank_payment: route Adashe payments to inbound_payment_review
CREATE OR REPLACE FUNCTION public.service_apply_verified_group_bank_payment(
  p_group_id uuid,
  p_destination text,
  p_provider_id text,
  p_reference text,
  p_amount numeric,
  p_currency text,
  p_metadata jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_aliases text[];
  v_alias text;
  v_existing uuid[];
  v_group public.contribution_groups%ROWTYPE;
  v_tx uuid;
  v_result jsonb;
BEGIN
  IF p_group_id IS NULL
    OR coalesce(p_destination, '') !~ '^[0-9]{10}$'
    OR coalesce(p_provider_id, '') !~ '^[1-9][0-9]{0,19}$'
    OR length(coalesce(p_reference, '')) NOT BETWEEN 1 AND 180
    OR p_currency IS DISTINCT FROM 'NGN'
    OR p_amount IS NULL
    OR p_amount NOT BETWEEN 0.01 AND 9999999999999.99
    OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'A verified group payment is required';
  END IF;

  v_aliases := ARRAY(SELECT DISTINCT a FROM unnest(ARRAY[p_provider_id, p_reference]) a ORDER BY a);
  FOREACH v_alias IN ARRAY v_aliases LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_alias, 0));
  END LOOP;

  SELECT array_agg(DISTINCT t.id) INTO v_existing
  FROM public.transactions t
  WHERE t.id IN (SELECT a.transaction_id FROM public.flutterwave_payment_aliases a WHERE a.alias = ANY(v_aliases))
     OR (t.status = 'completed' AND t.type IN ('deposit', 'contribution') AND
        (t.reference_id = ANY(v_aliases) OR t.metadata->>'flutterwaveId' = ANY(v_aliases)));

  IF coalesce(cardinality(v_existing), 0) > 0 THEN
    IF cardinality(v_existing) <> 1 OR NOT EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.id = v_existing[1]
        AND t.status = 'completed'
        AND t.type = 'contribution'
        AND t.contribution_id = p_group_id
        AND t.amount = p_amount
        AND t.payment_method = 'bank_transfer'
        AND (t.metadata->>'outside_group_transfer' = 'true' OR t.metadata->>'requiresVerification' = 'true')
    ) THEN
      RAISE EXCEPTION 'Provider payment identity requires reconciliation';
    END IF;
    v_tx := v_existing[1];
    v_result := jsonb_build_object('alreadyProcessed', true, 'amount', p_amount, 'groupId', p_group_id);
  ELSE
    PERFORM 1 FROM public.profiles
    WHERE id = (SELECT creator_id FROM public.contribution_groups WHERE id = p_group_id)
    FOR KEY SHARE;

    SELECT * INTO v_group
    FROM public.contribution_groups
    WHERE id = p_group_id AND account_number = p_destination
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Payment destination changed';
    END IF;

    IF v_group.group_type = 'adashe' THEN
      INSERT INTO public.inbound_payment_review (
        provider_id, provider_reference, amount, reason, next_attempt_at
      )
      VALUES (
        p_provider_id, p_reference, p_amount, 'adashe_group_bank_transfer_blocked', now() + interval '1 hour'
      )
      ON CONFLICT (provider_id) DO UPDATE
        SET reason = 'adashe_group_bank_transfer_blocked',
            attempts = public.inbound_payment_review.attempts + 1,
            next_attempt_at = now() + interval '1 hour',
            resolved_at = NULL;
      RETURN NULL;
    END IF;

    IF coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
      INSERT INTO public.inbound_payment_review (
        provider_id, provider_reference, amount, reason, next_attempt_at
      )
      VALUES (
        p_provider_id, p_reference, p_amount, 'group_inactive_or_archived', now() + interval '1 hour'
      )
      ON CONFLICT (provider_id) DO UPDATE
        SET reason = 'group_inactive_or_archived',
            attempts = public.inbound_payment_review.attempts + 1,
            next_attempt_at = now() + interval '1 hour',
            resolved_at = NULL;
      RETURN NULL;
    END IF;

    v_result := public.service_record_outside_group_payment(
      p_group_id,
      p_reference,
      p_amount,
      p_metadata->>'senderName',
      p_metadata->>'senderBank',
      coalesce(p_metadata, '{}') || jsonb_build_object('accountNumber', p_destination, 'flutterwaveId', p_provider_id)
    );
    SELECT id INTO STRICT v_tx
    FROM public.transactions
    WHERE reference_id = p_reference
      AND contribution_id = p_group_id
      AND type = 'contribution'
      AND status = 'completed'
      AND amount = p_amount;
  END IF;

  INSERT INTO public.flutterwave_payment_aliases (alias, transaction_id)
  SELECT a, v_tx FROM unnest(v_aliases) a
  ON CONFLICT DO NOTHING;

  RETURN v_result || jsonb_build_object('transactionId', v_tx);
END;
$function$;


-- =============================================================================
-- SECTION 5: Updated Invitation RPCs for Adashe Support
-- =============================================================================

-- 5.1 create_group_invitation
CREATE OR REPLACE FUNCTION public.create_group_invitation(p_group_id uuid, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_sender uuid := auth.uid();
  v_email text := lower(btrim(p_email));
  v_recipient uuid;
  v_group record;
  v_circle public.adashe_circles%ROWTYPE;
  v_active_count integer;
  v_invitation public.group_invitations%ROWTYPE;
BEGIN
  IF v_sender IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sign in to invite someone.');
  END IF;
  IF v_email IS NULL OR length(v_email) > 254 OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Enter a valid email address.');
  END IF;

  SELECT g.id, g.name, g.group_type INTO v_group
  FROM public.contribution_groups g
  WHERE g.id = p_group_id AND g.creator_id = v_sender AND g.status = 'active' AND NOT coalesce(g.archived, false)
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the creator of an active group can send invitations.');
  END IF;

  IF v_group.group_type = 'adashe' THEN
    SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;
    IF NOT FOUND OR v_circle.circle_status <> 'forming' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Invitations can only be sent while this Adashe circle is forming.');
    END IF;
    SELECT count(*)::integer INTO v_active_count
    FROM public.adashe_members
    WHERE group_id = p_group_id AND status = 'active';
    IF v_active_count >= v_circle.member_limit THEN
      RETURN jsonb_build_object('success', false, 'error', 'This Adashe circle is already full.');
    END IF;
  END IF;

  SELECT p.id INTO v_recipient
  FROM auth.users u JOIN public.profiles p ON p.id = u.id
  WHERE lower(u.email) = v_email AND u.email_confirmed_at IS NOT NULL
  LIMIT 1;

  IF v_email = lower(auth.jwt()->>'email')
    OR EXISTS (SELECT 1 FROM public.contributors WHERE group_id = p_group_id AND user_id = v_recipient)
    OR EXISTS (SELECT 1 FROM public.adashe_members WHERE group_id = p_group_id AND user_id = v_recipient AND status = 'active') THEN
    RETURN jsonb_build_object('success', false, 'error', 'This person already belongs to the group.');
  END IF;

  UPDATE public.group_invitations SET status = 'expired'
  WHERE group_id = p_group_id AND invitee_email = v_email AND status = 'pending' AND expires_at <= now();

  SELECT * INTO v_invitation FROM public.group_invitations
  WHERE group_id = p_group_id AND invitee_email = v_email AND status = 'pending';
  IF FOUND THEN
    RETURN jsonb_build_object('success', true, 'token', v_invitation.token);
  END IF;

  INSERT INTO public.group_invitations (group_id, inviter_id, invitee_email, invitee_id, token, expires_at)
  VALUES (p_group_id, v_sender, v_email, v_recipient, 'inv_' || replace(gen_random_uuid()::text, '-', ''), now() + interval '7 days')
  RETURNING * INTO v_invitation;

  IF v_recipient IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    VALUES (
      v_recipient,
      'group_invitation',
      CASE WHEN v_group.group_type = 'adashe' THEN 'Adashe circle invitation' ELSE 'Group invitation' END,
      'You were invited to join ' || v_group.name || '.',
      v_invitation.id
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'token', v_invitation.token);
END;
$function$;

-- 5.2 get_invitation_by_token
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

-- 5.3 accept_group_invitation
CREATE OR REPLACE FUNCTION public.accept_group_invitation(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_email text;
  v_profile record;
  v_invitation public.group_invitations%ROWTYPE;
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_active_count integer;
  v_user_circles integer;
BEGIN
  SELECT lower(email) INTO v_email FROM auth.users
  WHERE id = v_user AND email_confirmed_at IS NOT NULL;
  IF v_email IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sign in with the verified email that received this invitation.');
  END IF;

  -- Lock profile first to uphold canonical lock order
  SELECT id, name, bvn, coalesce(status, 'active') AS status, coalesce(role, 'user') AS role
  INTO v_profile
  FROM public.profiles
  WHERE id = v_user
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Your profile could not be found.');
  END IF;

  SELECT * INTO v_invitation FROM public.group_invitations WHERE token = p_token FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invitation not found.');
  END IF;
  IF lower(v_invitation.invitee_email) IS DISTINCT FROM v_email THEN
    RETURN jsonb_build_object('success', false, 'error', 'Use the email this invitation was sent to.');
  END IF;
  IF v_invitation.status = 'accepted' AND v_invitation.invitee_id = v_user THEN
    RETURN jsonb_build_object('success', true, 'group_id', v_invitation.group_id);
  END IF;
  IF v_invitation.status <> 'pending' OR v_invitation.expires_at <= now() THEN
    RETURN jsonb_build_object('success', false, 'error', 'This invitation has expired or been revoked.');
  END IF;

  SELECT * INTO v_group
  FROM public.contribution_groups
  WHERE id = v_invitation.group_id AND status = 'active' AND NOT coalesce(archived, false)
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'This group is no longer accepting members.');
  END IF;

  IF v_group.group_type = 'adashe' THEN
    IF v_profile.status <> 'active' THEN
      RETURN jsonb_build_object('success', false, 'code', 'ACCOUNT_RESTRICTED', 'error', format('Your account is currently %s and cannot join Adashe circles.', v_profile.status));
    END IF;
    IF v_profile.bvn IS NULL OR btrim(v_profile.bvn) !~ '^[0-9]{11}$' THEN
      RETURN jsonb_build_object('success', false, 'code', 'BVN_REQUIRED', 'error', 'Verify your 11-digit BVN before joining an Adashe circle.');
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.aml_alerts
      WHERE user_id = v_user
        AND alert_type = 'adashe_post_payout_default'
        AND status IN ('open', 'investigating', 'escalated')
    ) THEN
      RETURN jsonb_build_object('success', false, 'code', 'ADASHE_DEFAULT_BLOCKED', 'error', 'Your account has an unresolved Adashe default review and cannot join new circles.');
    END IF;

    SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = v_group.id FOR UPDATE;
    IF NOT FOUND OR v_circle.circle_status <> 'forming' THEN
      RETURN jsonb_build_object('success', false, 'error', 'This Adashe circle has already started or closed.');
    END IF;

    SELECT count(*)::integer INTO v_active_count
    FROM public.adashe_members
    WHERE group_id = v_group.id AND status = 'active';
    IF v_active_count >= v_circle.member_limit AND NOT EXISTS (
      SELECT 1 FROM public.adashe_members WHERE group_id = v_group.id AND user_id = v_user AND status = 'active'
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'All spots in this Adashe circle are already filled.');
    END IF;

    SELECT count(*)::integer INTO v_user_circles
    FROM public.adashe_members m
    JOIN public.adashe_circles c ON c.group_id = m.group_id
    WHERE m.user_id = v_user
      AND m.group_id <> v_group.id
      AND m.status IN ('pending_approval', 'active', 'defaulted')
      AND c.circle_status IN ('forming', 'voting_schedule', 'active', 'paused');
    IF v_profile.role <> 'admin' AND v_user_circles >= 3 THEN
      RETURN jsonb_build_object('success', false, 'code', 'ADASHE_CIRCLE_LIMIT', 'error', 'You can be in at most 3 active or forming Adashe circles at the same time.');
    END IF;

    INSERT INTO public.adashe_members (group_id, user_id, status, approved_by, joined_at)
    VALUES (v_group.id, v_user, 'active', v_invitation.inviter_id, now())
    ON CONFLICT (group_id, user_id) DO UPDATE
    SET status = 'active',
        approved_by = v_invitation.inviter_id,
        updated_at = now();

    INSERT INTO public.contributors
      (group_id, user_id, amount, total_contributed, contribution_count, has_voting_rights, join_method, anonymous)
    VALUES (v_group.id, v_user, 0, 0, 0, true, 'invitation', false)
    ON CONFLICT (group_id, user_id) DO UPDATE
    SET has_voting_rights = true, updated_at = now();

    INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
    VALUES (
      v_group.id,
      v_user,
      'member_joined_via_invite',
      coalesce(NULLIF(btrim(v_profile.name), ''), 'A member') || ' joined the circle via direct invitation.',
      jsonb_build_object('invitation_id', v_invitation.id, 'inviter_id', v_invitation.inviter_id)
    );

    IF v_group.creator_id IS NOT NULL AND v_group.creator_id <> v_user THEN
      INSERT INTO public.notifications (user_id, type, title, message, related_id)
      VALUES (
        v_group.creator_id,
        'adashe_member_joined',
        'New Adashe member joined',
        coalesce(NULLIF(btrim(v_profile.name), ''), 'A member') || ' accepted your invite to ' || v_group.name || '.',
        v_group.id
      );
    END IF;
  ELSE
    INSERT INTO public.contributors
      (group_id, user_id, amount, total_contributed, contribution_count, has_voting_rights, join_method, anonymous)
    SELECT v_invitation.group_id, v_user, 0, 0, 0, false, 'invitation', false
    WHERE NOT EXISTS (
      SELECT 1 FROM public.contributors WHERE group_id = v_invitation.group_id AND user_id = v_user
    )
    ON CONFLICT DO NOTHING;
  END IF;

  UPDATE public.group_invitations SET status = 'accepted', invitee_id = v_user, accepted_at = now()
  WHERE id = v_invitation.id;
  RETURN jsonb_build_object('success', true, 'group_id', v_invitation.group_id);
END;
$function$;


-- =============================================================================
-- SECTION 6: Internal Adashe Helper Functions (Zero Direct External Access)
-- =============================================================================

-- 6.1 Africa/Lagos (WAT) cycle due-date calculator with clean month-end clamping
CREATE OR REPLACE FUNCTION public.adashe_compute_cycle_due_date(
  p_start_date timestamptz,
  p_frequency text,
  p_cycle_number integer
)
 RETURNS timestamptz
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  v_offset integer := GREATEST(coalesce(p_cycle_number, 1) - 1, 0);
  v_local timestamp;
  v_target timestamp;
BEGIN
  IF v_offset = 0 THEN
    RETURN p_start_date;
  END IF;
  v_local := p_start_date AT TIME ZONE 'Africa/Lagos';
  IF p_frequency = 'weekly' THEN
    v_target := v_local + make_interval(days => v_offset * 7);
  ELSIF p_frequency = 'biweekly' THEN
    v_target := v_local + make_interval(days => v_offset * 14);
  ELSE
    -- PostgreSQL interval month addition clamps Jan 31 + 1 month -> Feb 28/29 automatically
    v_target := v_local + make_interval(months => v_offset);
  END IF;
  RETURN v_target AT TIME ZONE 'Africa/Lagos';
END;
$function$;

-- 6.2 Internal schedule lock & Cycle 1..N generator (caller MUST hold locks on group & circle)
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

  -- Clear any temporary positions before writing 1..N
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

  -- Notify every active member of their turn & Round 1 open
  FOR v_i IN 1..v_n LOOP
    v_uid := p_ordered_user_ids[v_i];
    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    VALUES (
      v_uid,
      'adashe_circle_started',
      format('%s has started!', v_group.name),
      format('Turn order is locked — you are Turn #%s of %s. Round 1 (%s%s) is now open.',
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
$function$;

-- 6.3 Internal deterministic cycle payout engine (ZERO recipient parameter; internal only)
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
  -- Read IDs without locking first, then acquire canonical lock order:
  -- 1) profiles -> 2) contribution_groups -> 3) adashe_circles -> 4) adashe_cycles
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

  -- Cross-verify recipient matches locked payout_position and has never been paid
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
  IF v_circle.fee_percent_snapshot > 0 THEN
    v_fee := LEAST(round(v_gross * v_circle.fee_percent_snapshot / 100.0, 2), v_circle.fee_cap_snapshot);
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
      'adashe_event', 'cycle_payout',
      'group_id', v_group.id,
      'group_name', v_group.name,
      'cycle_id', v_cycle.id,
      'cycle_number', v_cycle.cycle_number,
      'gross_amount', v_gross,
      'fee', v_fee,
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

  v_is_final := (v_cycle.cycle_number >= v_circle.member_limit);

  IF v_is_final THEN
    UPDATE public.adashe_circles
    SET circle_status = 'completed', updated_at = now()
    WHERE group_id = v_group.id;

    UPDATE public.contribution_groups
    SET status = 'completed', updated_at = now()
    WHERE id = v_group.id;
  ELSE
    UPDATE public.adashe_cycles
    SET status = 'collecting', updated_at = now()
    WHERE group_id = v_group.id AND cycle_number = v_cycle.cycle_number + 1;

    UPDATE public.adashe_circles
    SET current_cycle_number = v_cycle.cycle_number + 1, updated_at = now()
    WHERE group_id = v_group.id;
  END IF;

  INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
  VALUES (
    v_group.id,
    v_recipient.id,
    'cycle_paid_out',
    format('Round %s pot (%s%s) paid automatically to %s.',
      v_cycle.cycle_number,
      chr(8358),
      to_char(v_net, 'FM999,999,999,990.00'),
      coalesce(NULLIF(btrim(v_recipient.name), ''), 'member')
    ),
    jsonb_build_object(
      'cycle_id', v_cycle.id,
      'cycle_number', v_cycle.cycle_number,
      'recipient_user_id', v_recipient.id,
      'transaction_id', v_tx_id,
      'reference_id', v_ref,
      'gross_amount', v_gross,
      'fee', v_fee,
      'net_amount', v_net
    )
  );

  IF v_is_final THEN
    INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
    VALUES (
      v_group.id,
      NULL,
      'circle_completed',
      format('All %s rounds completed. Every member has received their pot.', v_circle.member_limit),
      jsonb_build_object('total_cycles', v_circle.member_limit)
    );
  END IF;

  -- Notify recipient
  INSERT INTO public.notifications (user_id, type, title, message, related_id)
  VALUES (
    v_recipient.id,
    'adashe_payout_received',
    format('Round %s pot credited!', v_cycle.cycle_number),
    format('%s%s from "%s" has been credited directly to your CollectiPay wallet.',
      chr(8358),
      to_char(v_net, 'FM999,999,999,990.00'),
      v_group.name
    ),
    v_group.id
  );

  -- Notify other active members
  INSERT INTO public.notifications (user_id, type, title, message, related_id)
  SELECT
    m.user_id,
    CASE WHEN v_is_final THEN 'adashe_circle_completed' ELSE 'adashe_payment_received' END,
    CASE WHEN v_is_final THEN format('"%s" completed!', v_group.name) ELSE format('Round %s complete', v_cycle.cycle_number) END,
    CASE
      WHEN v_is_final THEN format('All %s rounds of "%s" are finished. Everyone has collected!', v_circle.member_limit, v_group.name)
      ELSE format('%s collected Round %s (%s%s). Round %s is now open.',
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


-- =============================================================================
-- SECTION 7: Adashe User & Service RPCs
-- =============================================================================

-- 7.1 create_adashe_circle
CREATE OR REPLACE FUNCTION public.create_adashe_circle(
  p_name text,
  p_description text,
  p_contribution_amount numeric,
  p_member_limit integer,
  p_frequency text,
  p_start_date timestamptz,
  p_grace_period_hours integer DEFAULT 48,
  p_payout_order_mode text DEFAULT 'random_draw',
  p_category text DEFAULT 'personal',
  p_voting_threshold numeric DEFAULT 60,
  p_cover_image_url text DEFAULT NULL,
  p_expected_fee numeric DEFAULT 0,
  p_request_id uuid DEFAULT NULL,
  p_pin text DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_expected_fee numeric := 0;
  v_new_free_remaining integer := 0;
  v_payload_hash bytea;
  v_request public.group_creation_requests%ROWTYPE;
  v_pin_check json;
  v_balance_before numeric;
  v_balance_after numeric;
  v_fee_tx_id uuid;
  v_pricing public.platform_pricing%ROWTYPE;
  v_fee_pct_snap numeric := 0;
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
    coalesce(groups_created_free_remaining, 0) AS free_remaining,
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

  -- Private circle pricing: first 3 private groups free, then ₦500
  IF v_profile.free_remaining > 0 THEN
    v_expected_fee := 0;
    v_new_free_remaining := GREATEST(v_profile.free_remaining - 1, 0);
  ELSE
    v_expected_fee := 500;
    v_new_free_remaining := 0;
  END IF;

  IF p_expected_fee IS DISTINCT FROM v_expected_fee OR (v_expected_fee > 0 AND p_request_id IS NULL) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'GROUP_CREATION_FEE_CHANGED',
      'required_amount', v_expected_fee,
      'free_remaining', v_profile.free_remaining,
      'privacy', 'private',
      'message', 'Review the current private circle creation fee before continuing.'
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
        'message', format('You need %s%s in your wallet to create this private circle. Current balance: %s%s.',
          chr(8358), v_expected_fee, chr(8358), v_profile.wallet_balance),
        'required_amount', v_expected_fee,
        'current_balance', v_profile.wallet_balance
      );
    END IF;
  END IF;

  -- Wrap debit + group/circle inserts in a subtransaction so any name/description/cover trigger
  -- validation error rolls back the fee debit cleanly while preserving PIN failure counters above.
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

    -- Snapshot payout pricing (0% at V1 launch)
    SELECT * INTO v_pricing FROM public.platform_pricing WHERE singleton;
    IF FOUND AND coalesce(v_pricing.adashe_payout_fees_enabled, false) THEN
      v_fee_pct_snap := coalesce(v_pricing.adashe_payout_percent, 0);
      v_fee_cap_snap := coalesce(v_pricing.adashe_payout_fee_cap, 2500);
    ELSE
      v_fee_pct_snap := 0;
      v_fee_cap_snap := coalesce(v_pricing.adashe_payout_fee_cap, 2500);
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
        groups_created_free_remaining = v_new_free_remaining,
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
        'fee_percent_snapshot', v_fee_pct_snap
      )
    );

    v_result := jsonb_build_object(
      'success', true,
      'group_id', v_group_id,
      'privacy', 'private',
      'group_type', 'adashe',
      'fee_charged', v_expected_fee,
      'free_remaining', v_new_free_remaining,
      'transaction_id', v_fee_tx_id,
      'pot_amount', v_pot_amount,
      'message', CASE
        WHEN v_expected_fee = 0 THEN 'Adashe circle created successfully (free)'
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
$function$;

-- 7.2 get_adashe_circle_details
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
  v_current_cycle_id uuid;
  v_members jsonb;
  v_cycles jsonb;
  v_current_payments jsonb;
  v_proposals jsonb;
  v_audit_events jsonb;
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
  ELSE
    v_current_payments := '[]'::jsonb;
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

  SELECT * INTO v_my_member
  FROM public.adashe_members
  WHERE group_id = p_group_id AND user_id = v_uid;

  IF FOUND THEN
    IF v_current_cycle_id IS NOT NULL THEN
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
      'current_amount', coalesce(v_group.current_amount, 0),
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
      'draw_seed', v_circle.draw_seed,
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

-- 7.3 get_adashe_join_preview (no member PII leak)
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
      'voting_threshold', coalesce(v_group.voting_threshold, 60),
      'my_status', v_my_status,
      'is_creator', (v_uid = v_group.creator_id),
      'user_bvn_verified', (v_user_bvn IS NOT NULL AND btrim(v_user_bvn) ~ '^[0-9]{11}$'),
      'user_active_circles_count', v_user_circles
    )
  );
END;
$function$;

-- 7.4 request_join_adashe_circle
CREATE OR REPLACE FUNCTION public.request_join_adashe_circle(p_group_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_profile record;
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_existing public.adashe_members%ROWTYPE;
  v_active_count integer := 0;
  v_user_circles integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sign in to request to join this Adashe circle.');
  END IF;

  -- Canonical lock order: profiles -> contribution_groups -> adashe_circles
  SELECT id, name, bvn, coalesce(status, 'active') AS status, coalesce(role, 'user') AS role
  INTO v_profile
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Your profile was not found.');
  END IF;

  IF v_profile.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'code', 'ACCOUNT_RESTRICTED', 'error', format('Your account is currently %s.', v_profile.status));
  END IF;

  IF v_profile.bvn IS NULL OR btrim(v_profile.bvn) !~ '^[0-9]{11}$' THEN
    RETURN jsonb_build_object('success', false, 'code', 'BVN_REQUIRED', 'error', 'Verify your 11-digit BVN before joining an Adashe circle.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.aml_alerts
    WHERE user_id = v_uid
      AND alert_type = 'adashe_post_payout_default'
      AND status IN ('open', 'investigating', 'escalated')
  ) THEN
    RETURN jsonb_build_object('success', false, 'code', 'ADASHE_DEFAULT_BLOCKED', 'error', 'Your account has an unresolved Adashe default review and cannot join new circles.');
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id FOR KEY SHARE;
  IF NOT FOUND OR v_group.group_type <> 'adashe' OR coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This Adashe circle is not accepting new members.');
  END IF;

  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_circle.circle_status <> 'forming' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This circle is already full or has already started.');
  END IF;

  SELECT * INTO v_existing
  FROM public.adashe_members
  WHERE group_id = p_group_id AND user_id = v_uid;

  IF FOUND THEN
    IF v_existing.status = 'active' THEN
      RETURN jsonb_build_object('success', true, 'status', 'active', 'group_id', p_group_id, 'already_member', true);
    ELSIF v_existing.status = 'pending_approval' THEN
      RETURN jsonb_build_object('success', true, 'status', 'pending_approval', 'group_id', p_group_id, 'already_requested', true);
    END IF;
  END IF;

  SELECT count(*)::integer INTO v_active_count
  FROM public.adashe_members
  WHERE group_id = p_group_id AND status = 'active';
  IF v_active_count >= v_circle.member_limit THEN
    RETURN jsonb_build_object('success', false, 'error', 'All spots in this Adashe circle are already filled.');
  END IF;

  SELECT count(*)::integer INTO v_user_circles
  FROM public.adashe_members m
  JOIN public.adashe_circles c ON c.group_id = m.group_id
  WHERE m.user_id = v_uid
    AND m.group_id <> p_group_id
    AND m.status IN ('pending_approval', 'active', 'defaulted')
    AND c.circle_status IN ('forming', 'voting_schedule', 'active', 'paused');

  IF v_profile.role <> 'admin' AND v_user_circles >= 3 THEN
    RETURN jsonb_build_object('success', false, 'code', 'ADASHE_CIRCLE_LIMIT', 'error', 'You can be in at most 3 active or forming Adashe circles at the same time.');
  END IF;

  INSERT INTO public.adashe_members (group_id, user_id, status, joined_at)
  VALUES (p_group_id, v_uid, 'pending_approval', now())
  ON CONFLICT (group_id, user_id) DO UPDATE
  SET status = 'pending_approval', payout_position = NULL, joined_at = now(), updated_at = now();

  INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary)
  VALUES (
    p_group_id,
    v_uid,
    'join_requested',
    coalesce(NULLIF(btrim(v_profile.name), ''), 'A user') || ' requested to join the circle.'
  );

  IF v_group.creator_id IS NOT NULL AND v_group.creator_id <> v_uid THEN
    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    VALUES (
      v_group.creator_id,
      'adashe_join_request',
      'New join request',
      coalesce(NULLIF(btrim(v_profile.name), ''), 'Someone') || ' requested to join "' || v_group.name || '". Tap to approve or decline.',
      p_group_id
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'status', 'pending_approval', 'group_id', p_group_id);
END;
$function$;

-- 7.5 review_adashe_join_request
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

  -- Canonical lock order: profiles -> contribution_groups -> adashe_circles
  SELECT id, name, bvn, coalesce(status, 'active') AS status, coalesce(role, 'user') AS role
  INTO v_target
  FROM public.profiles
  WHERE id = p_member_user_id
  FOR SHARE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Member profile not found.');
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_group.group_type <> 'adashe' OR v_group.creator_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the circle creator can review join requests.');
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

-- 7.6 leave_or_remove_adashe_member
CREATE OR REPLACE FUNCTION public.leave_or_remove_adashe_member(
  p_group_id uuid,
  p_member_user_id uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_member public.adashe_members%ROWTYPE;
  v_member_name text;
  v_active_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_group.group_type <> 'adashe' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adashe circle not found.');
  END IF;

  IF v_uid <> p_member_user_id AND v_uid <> v_group.creator_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the circle creator or the member themselves can do this.');
  END IF;

  IF p_member_user_id = v_group.creator_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'The circle creator cannot leave while forming. Delete the empty circle instead.');
  END IF;

  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_circle.circle_status <> 'forming' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Members can only leave or be removed before the circle starts.');
  END IF;

  SELECT * INTO v_member
  FROM public.adashe_members
  WHERE group_id = p_group_id AND user_id = p_member_user_id AND status IN ('active', 'pending_approval')
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Member is not currently in this circle.');
  END IF;

  SELECT coalesce(NULLIF(btrim(name), ''), 'Member') INTO v_member_name
  FROM public.profiles WHERE id = p_member_user_id;

  UPDATE public.adashe_members
  SET status = 'removed', payout_position = NULL, updated_at = now()
  WHERE id = v_member.id;

  DELETE FROM public.contributors
  WHERE group_id = p_group_id AND user_id = p_member_user_id AND coalesce(total_contributed, 0) = 0;

  SELECT count(*)::integer INTO v_active_count
  FROM public.adashe_members
  WHERE group_id = p_group_id AND status = 'active';

  INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
  VALUES (
    p_group_id,
    v_uid,
    CASE WHEN v_uid = p_member_user_id THEN 'member_left' ELSE 'member_removed' END,
    CASE
      WHEN v_uid = p_member_user_id THEN v_member_name || ' left the forming circle.'
      ELSE v_member_name || ' was removed from the forming circle.'
    END,
    jsonb_build_object('member_user_id', p_member_user_id)
  );

  IF v_uid = p_member_user_id AND v_group.creator_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    VALUES (
      v_group.creator_id,
      'adashe_member_left',
      'Member left circle',
      format('%s left "%s" (%s/%s spots filled).', v_member_name, v_group.name, v_active_count, v_circle.member_limit),
      p_group_id
    );
  ELSIF v_uid <> p_member_user_id THEN
    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    VALUES (
      p_member_user_id,
      'adashe_member_removed',
      'Removed from circle',
      format('You were removed from "%s" before it started.', v_group.name),
      p_group_id
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'status', 'removed', 'active_member_count', v_active_count);
END;
$function$;

-- 7.7 activate_adashe_circle
CREATE OR REPLACE FUNCTION public.activate_adashe_circle(
  p_group_id uuid,
  p_proposed_order uuid[] DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_group public.contribution_groups%ROWTYPE;
  v_circle public.adashe_circles%ROWTYPE;
  v_active_ids uuid[];
  v_ordered_ids uuid[];
  v_seed text;
  v_proposal_id uuid;
  v_deadline timestamptz := now() + interval '72 hours';
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.');
  END IF;

  SELECT * INTO v_group FROM public.contribution_groups WHERE id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_group.group_type <> 'adashe' OR v_group.creator_id IS DISTINCT FROM v_uid THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only the circle creator can start this circle.');
  END IF;

  IF coalesce(v_group.archived, false) OR coalesce(v_group.status, 'active') <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This circle is not active and cannot be started.');
  END IF;

  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;
  IF NOT FOUND OR v_circle.circle_status <> 'forming' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This circle is not in the forming state.');
  END IF;

  IF v_circle.schedule_locked_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Turn order is already locked and cannot be re-rolled.');
  END IF;

  SELECT coalesce(array_agg(user_id ORDER BY joined_at ASC, id ASC), '{}')
  INTO v_active_ids
  FROM public.adashe_members
  WHERE group_id = p_group_id AND status = 'active';

  IF coalesce(array_length(v_active_ids, 1), 0) <> v_circle.member_limit THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', format('All %s members must join before starting (currently %s/%s).',
        v_circle.member_limit, coalesce(array_length(v_active_ids, 1), 0), v_circle.member_limit)
    );
  END IF;

  IF v_circle.payout_order_mode = 'random_draw' THEN
    -- Single immutable CSPRNG draw; admin can never re-roll
    v_seed := encode(extensions.gen_random_bytes(16), 'hex');
    SELECT array_agg(m.user_id ORDER BY extensions.digest(v_seed || ':' || m.user_id::text, 'sha256'))
    INTO v_ordered_ids
    FROM public.adashe_members m
    WHERE m.group_id = p_group_id AND m.status = 'active';

    v_result := public.internal_lock_and_create_adashe_cycles(
      p_group_id,
      v_ordered_ids,
      v_seed,
      'schedule_locked_random_draw',
      'Fair Random Draw completed and locked turn order permanently.',
      v_uid
    );
    RETURN v_result;

  ELSIF v_circle.payout_order_mode = 'join_order' THEN
    v_ordered_ids := v_active_ids;
    v_result := public.internal_lock_and_create_adashe_cycles(
      p_group_id,
      v_ordered_ids,
      NULL,
      'schedule_locked_join_order',
      'Turn order locked by join order (first-come, first-served).',
      v_uid
    );
    RETURN v_result;

  ELSIF v_circle.payout_order_mode = 'voted_custom' THEN
    IF p_proposed_order IS NULL
      OR coalesce(array_length(p_proposed_order, 1), 0) <> v_circle.member_limit THEN
      RETURN jsonb_build_object('success', false, 'error', 'Provide a complete turn order containing every active member.');
    END IF;

    -- Verify p_proposed_order is an exact permutation of v_active_ids (no dupes, no foreign IDs)
    IF (SELECT count(DISTINCT x) FROM unnest(p_proposed_order) x) <> v_circle.member_limit
      OR EXISTS (SELECT 1 FROM unnest(p_proposed_order) x WHERE NOT (x = ANY(v_active_ids))) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Proposed turn order must include every active member exactly once.');
    END IF;

    UPDATE public.adashe_governance_proposals
    SET status = 'expired', updated_at = now()
    WHERE group_id = p_group_id AND proposal_type = 'lock_schedule' AND status = 'pending';

    UPDATE public.adashe_circles
    SET circle_status = 'voting_schedule', updated_at = now()
    WHERE group_id = p_group_id;

    INSERT INTO public.adashe_governance_proposals (
      group_id, proposal_type, proposed_by, payload, reason, status,
      eligible_voter_ids, total_eligible_voters, approval_threshold, voting_deadline
    ) VALUES (
      p_group_id,
      'lock_schedule',
      v_uid,
      jsonb_build_object('proposed_order', to_jsonb(p_proposed_order)),
      'Approve the proposed turn order to lock the schedule and start Round 1.',
      'pending',
      v_active_ids,
      v_circle.member_limit,
      coalesce(v_group.voting_threshold, 60),
      v_deadline
    )
    RETURNING id INTO v_proposal_id;

    -- Auto-record creator's approval vote (cannot self-execute because member_limit >= 2 -> 1/N <= 50% < 70%)
    INSERT INTO public.adashe_governance_votes (proposal_id, user_id, vote)
    VALUES (v_proposal_id, v_uid, true);

    INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
    VALUES (
      p_group_id,
      v_uid,
      'schedule_vote_opened',
      'Proposed a custom turn order for member vote.',
      jsonb_build_object('proposal_id', v_proposal_id, 'proposed_order', to_jsonb(p_proposed_order))
    );

    INSERT INTO public.notifications (user_id, type, title, message, related_id)
    SELECT
      m.user_id,
      'adashe_proposal_opened',
      'Vote on turn order',
      format('Review and approve the proposed turn order for "%s" so Round 1 can begin.', v_group.name),
      p_group_id
    FROM public.adashe_members m
    WHERE m.group_id = p_group_id AND m.status = 'active' AND m.user_id <> v_uid;

    RETURN jsonb_build_object(
      'success', true,
      'circle_status', 'voting_schedule',
      'proposal_id', v_proposal_id,
      'voting_deadline', v_deadline
    );
  END IF;

  RETURN jsonb_build_object('success', false, 'error', 'Unsupported payout order mode.');
END;
$function$;

-- 7.8 pay_adashe_cycle_contribution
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
  -- (guarantees canonical lock order even when this N-th payment immediately invokes internal_execute_adashe_cycle_payout)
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

  -- Canonical lock order: profiles -> contribution_groups -> adashe_circles -> adashe_cycles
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

  -- If member was flagged defaulted, cure their default status on payment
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

  -- Automatic deterministic payout on N/N paid (same atomic transaction!)
  IF v_new_paid_count = v_circle.member_limit THEN
    v_payout_triggered := true;
    v_payout := public.internal_execute_adashe_cycle_payout(p_cycle_id);
    -- Re-read payer balance in case payer was also this round's recipient!
    SELECT coalesce(wallet_balance, 0) INTO v_balance_after
    FROM public.profiles WHERE id = v_uid;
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

-- 7.9 create_adashe_proposal
CREATE OR REPLACE FUNCTION public.create_adashe_proposal(
  p_group_id uuid,
  p_proposal_type text,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_reason text DEFAULT NULL,
  p_pin text DEFAULT NULL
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

  SELECT * INTO v_circle FROM public.adashe_circles WHERE group_id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adashe circle details not found.');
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
    IF v_circle.circle_status NOT IN ('active', 'paused') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Only an active or paused circle can be cancelled and refunded.');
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

  -- For multi-voter proposals (excluding bilateral swap where only target votes), auto-record proposer's YES vote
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

-- 7.10 vote_adashe_proposal
CREATE OR REPLACE FUNCTION public.vote_adashe_proposal(
  p_proposal_id uuid,
  p_approve boolean
)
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
        OR v_from_pos <= v_circle.current_cycle_number
        OR v_target_pos <= v_circle.current_cycle_number
        OR (
          SELECT count(*) FROM public.adashe_cycles
          WHERE group_id = v_group.id
            AND cycle_number IN (v_from_pos, v_target_pos)
            AND status = 'upcoming'
        ) <> 2 THEN
        UPDATE public.adashe_governance_proposals SET status = 'rejected', updated_at = now() WHERE id = p_proposal_id;
        RETURN jsonb_build_object('success', false, 'error', 'One of the turns is no longer upcoming and cannot be swapped.');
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

  -- Branch B: Democratic majority proposals (>= 70% participation & >= approval_threshold)
  v_participation_pct := (v_cast::numeric / v_total::numeric) * 100.0;
  v_approval_pct := CASE WHEN v_cast > 0 THEN (v_yes::numeric / v_cast::numeric) * 100.0 ELSE 0 END;
  v_max_yes := v_yes + (v_total - v_cast);

  IF v_participation_pct >= 70.0 AND v_approval_pct >= v_proposal.approval_threshold THEN
    -- Execute proposal atomically
    IF v_proposal.proposal_type = 'lock_schedule' THEN
      IF v_circle.circle_status <> 'voting_schedule' THEN
        RAISE EXCEPTION 'Circle is no longer waiting for a schedule vote.';
      END IF;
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
      WHERE group_id = v_group.id AND cycle_number = v_circle.current_cycle_number AND status = 'collecting';

      INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
      VALUES (
        v_group.id, v_uid, 'grace_extended',
        format('Members voted to extend Round %s grace period by %s hours.', v_circle.current_cycle_number, v_extra_hours),
        jsonb_build_object('proposal_id', p_proposal_id, 'extra_hours', v_extra_hours)
      );

      INSERT INTO public.notifications (user_id, type, title, message, related_id)
      SELECT m.user_id, 'adashe_grace_extended', 'Round due date extended',
        format('Round %s in "%s" was extended by %s hours.', v_circle.current_cycle_number, v_group.name, v_extra_hours),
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

      IF NOT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = v_replacement_uid
          AND coalesce(status, 'active') = 'active'
          AND bvn IS NOT NULL AND btrim(bvn) ~ '^[0-9]{11}$'
      ) THEN
        RAISE EXCEPTION 'Replacement member is no longer eligible.';
      END IF;

      UPDATE public.adashe_members
      SET status = 'removed', payout_position = NULL, updated_at = now()
      WHERE group_id = v_group.id AND user_id = v_defaulter_uid;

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
      SELECT * INTO v_open_cycle
      FROM public.adashe_cycles
      WHERE group_id = v_group.id AND cycle_number = v_circle.current_cycle_number
      FOR UPDATE;

      IF FOUND AND v_open_cycle.status IN ('collecting', 'ready_for_payout') THEN
        -- Ensure every payer's profile was locked upfront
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

        UPDATE public.adashe_cycles
        SET status = 'refunded', updated_at = now()
        WHERE id = v_open_cycle.id;
      END IF;

      UPDATE public.adashe_cycles
      SET status = 'cancelled', updated_at = now()
      WHERE group_id = v_group.id AND status = 'upcoming';

      UPDATE public.contribution_groups
      SET current_amount = 0, status = 'cancelled', updated_at = now()
      WHERE id = v_group.id;

      UPDATE public.adashe_circles
      SET circle_status = 'cancelled', updated_at = now()
      WHERE group_id = v_group.id;

      INSERT INTO public.adashe_audit_events (group_id, actor_user_id, event_type, summary, metadata)
      VALUES (
        v_group.id,
        v_uid,
        'circle_cancelled_and_refunded',
        format('Members voted to cancel the circle. Refunded %s%s across %s Round %s payer(s).',
          chr(8358), to_char(v_total_refunded, 'FM999,999,999,990.00'), v_refund_count, v_circle.current_cycle_number),
        jsonb_build_object(
          'proposal_id', p_proposal_id,
          'cycle_number', v_circle.current_cycle_number,
          'total_refunded', v_total_refunded,
          'refunds_processed', v_refund_count
        )
      );
    END IF;

    v_final_status := 'executed';
    UPDATE public.adashe_governance_proposals
    SET status = 'executed', executed_at = now(), updated_at = now()
    WHERE id = p_proposal_id;

  ELSIF (v_max_yes::numeric / v_total::numeric) * 100.0 < v_proposal.approval_threshold OR v_cast >= v_total THEN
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

-- 7.11 get_my_adashe_proposals
CREATE OR REPLACE FUNCTION public.get_my_adashe_proposals()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_proposals jsonb;
  v_pending_action_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required.', 'proposals', '[]'::jsonb, 'pending_action_count', 0);
  END IF;

  WITH my_circles AS (
    SELECT DISTINCT g.id AS group_id
    FROM public.contribution_groups g
    LEFT JOIN public.adashe_members m ON m.group_id = g.id AND m.user_id = v_uid AND m.status IN ('active', 'defaulted')
    WHERE g.group_type = 'adashe'
      AND (g.creator_id = v_uid OR m.id IS NOT NULL)
  ),
  enriched AS (
    SELECT
      pr.id,
      pr.group_id,
      g.name AS group_name,
      pr.cycle_id,
      pr.proposal_type,
      pr.proposed_by,
      coalesce(NULLIF(btrim(pp.name), ''), 'Member') AS proposer_name,
      pr.payload,
      pr.reason,
      pr.status,
      pr.total_eligible_voters,
      pr.approval_threshold,
      pr.voting_deadline,
      pr.executed_at,
      pr.created_at,
      (SELECT count(*)::integer FROM public.adashe_governance_votes v WHERE v.proposal_id = pr.id AND v.vote = true) AS votes_for,
      (SELECT count(*)::integer FROM public.adashe_governance_votes v WHERE v.proposal_id = pr.id AND v.vote = false) AS votes_against,
      (SELECT v.vote FROM public.adashe_governance_votes v WHERE v.proposal_id = pr.id AND v.user_id = v_uid) AS my_vote,
      (v_uid = ANY(pr.eligible_voter_ids)) AS is_eligible,
      c.contribution_amount,
      c.member_limit,
      c.circle_status
    FROM public.adashe_governance_proposals pr
    JOIN my_circles mc ON mc.group_id = pr.group_id
    JOIN public.contribution_groups g ON g.id = pr.group_id
    JOIN public.adashe_circles c ON c.group_id = pr.group_id
    LEFT JOIN public.profiles pp ON pp.id = pr.proposed_by
    WHERE pr.status = 'pending' OR pr.created_at >= now() - interval '30 days'
  )
  SELECT
    coalesce(jsonb_agg(
      jsonb_build_object(
        'id', e.id,
        'group_id', e.group_id,
        'group_name', e.group_name,
        'cycle_id', e.cycle_id,
        'proposal_type', e.proposal_type,
        'proposed_by', e.proposed_by,
        'proposer_name', e.proposer_name,
        'payload', e.payload,
        'reason', e.reason,
        'status', e.status,
        'total_eligible_voters', e.total_eligible_voters,
        'approval_threshold', e.approval_threshold,
        'voting_deadline', e.voting_deadline,
        'executed_at', e.executed_at,
        'created_at', e.created_at,
        'votes_for', e.votes_for,
        'votes_against', e.votes_against,
        'my_vote', e.my_vote,
        'is_eligible', e.is_eligible,
        'can_vote', (e.status = 'pending' AND e.voting_deadline > now() AND e.is_eligible AND e.my_vote IS NULL),
        'contribution_amount', e.contribution_amount,
        'member_limit', e.member_limit,
        'circle_status', e.circle_status
      )
      ORDER BY
        CASE WHEN e.status = 'pending' AND e.voting_deadline > now() AND e.is_eligible AND e.my_vote IS NULL THEN 0
             WHEN e.status = 'pending' THEN 1
             ELSE 2 END,
        e.created_at DESC
    ), '[]'::jsonb),
    count(*) FILTER (
      WHERE e.status = 'pending' AND e.voting_deadline > now() AND e.is_eligible AND e.my_vote IS NULL
    )::integer
  INTO v_proposals, v_pending_action_count
  FROM enriched e;

  RETURN jsonb_build_object(
    'success', true,
    'proposals', v_proposals,
    'pending_action_count', coalesce(v_pending_action_count, 0)
  );
END;
$function$;

-- 7.12 service_process_adashe_lifecycle (service_role cron processor)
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
  -- Non-blocking advisory lock to prevent overlapping cron executions
  IF NOT pg_try_advisory_xact_lock(20261210, 40401) THEN
    RETURN jsonb_build_object('success', true, 'skipped', true, 'reason', 'lock_busy');
  END IF;

  -- 1. 24-hour upcoming due reminders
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

  -- 2. Due-date notices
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

  -- 3. Final grace-period warnings (within 12 hours of grace_ends_at)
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

  -- 4. Overdue flagging + post-payout AML escalation (NEVER silently cancels!)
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
  LOOP
    v_unpaid_names := '{}';

    FOR v_defaulter IN
      SELECT m.id AS member_id, m.user_id, m.has_received_payout, coalesce(NULLIF(btrim(p.name), ''), 'Member') AS member_name
      FROM public.adashe_members m
      LEFT JOIN public.profiles p ON p.id = m.user_id
      WHERE m.group_id = v_cycle.group_id
        AND m.status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM public.adashe_cycle_contributions cc
          WHERE cc.cycle_id = v_cycle.id AND cc.user_id = m.user_id AND cc.status = 'paid'
        )
    LOOP
      UPDATE public.adashe_members
      SET status = 'defaulted', updated_at = now()
      WHERE id = v_defaulter.member_id;

      v_unpaid_names := array_append(v_unpaid_names, v_defaulter.member_name);

      -- Hit-and-run deterrence: member already collected payout and now missed grace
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

  -- 5. Retry any stuck ready_for_payout cycles (e.g. if recipient was temporarily restricted)
  FOR v_cycle IN
    SELECT id FROM public.adashe_cycles
    WHERE status = 'ready_for_payout' AND payout_transaction_id IS NULL
    ORDER BY updated_at ASC
    LIMIT 25
  LOOP
    BEGIN
      v_payout_res := public.internal_execute_adashe_cycle_payout(v_cycle.id);
      IF (v_payout_res->>'success')::boolean IS TRUE THEN
        v_payouts_retried := v_payouts_retried + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- Isolated failure: do not abort the rest of the lifecycle sweep
      NULL;
    END;
  END LOOP;

  -- 6. Expire overdue pending governance proposals
  FOR v_prop IN
    SELECT id, group_id, proposal_type
    FROM public.adashe_governance_proposals
    WHERE status = 'pending' AND voting_deadline <= now()
    LIMIT 100
  LOOP
    UPDATE public.adashe_governance_proposals
    SET status = 'expired', updated_at = now()
    WHERE id = v_prop.id;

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


-- =============================================================================
-- SECTION 8: Explicit Least-Privilege Function Grants
-- =============================================================================

-- Internal-only helpers: NO external role may call directly
REVOKE ALL ON FUNCTION public.internal_lock_and_create_adashe_cycles(uuid, uuid[], text, text, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.internal_execute_adashe_cycle_payout(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Pure date helper: internal only (or safe immutable)
REVOKE ALL ON FUNCTION public.adashe_compute_cycle_due_date(timestamptz, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adashe_compute_cycle_due_date(timestamptz, text, integer)
  TO service_role;

-- Trigger functions: never directly callable
REVOKE ALL ON FUNCTION public.prevent_adashe_audit_mutation() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.guard_adashe_no_standard_withdrawal() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.guard_adashe_no_standard_refund() FROM PUBLIC, anon, authenticated, service_role;

-- Service-only cron lifecycle processor
REVOKE ALL ON FUNCTION public.service_process_adashe_lifecycle() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_process_adashe_lifecycle() TO service_role;

-- Authenticated Adashe user RPCs
REVOKE ALL ON FUNCTION public.create_adashe_circle(text, text, numeric, integer, text, timestamptz, integer, text, text, numeric, text, numeric, uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_adashe_circle(text, text, numeric, integer, text, timestamptz, integer, text, text, numeric, text, numeric, uuid, text)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_adashe_circle_details(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_adashe_circle_details(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_adashe_join_preview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_adashe_join_preview(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.request_join_adashe_circle(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_join_adashe_circle(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.review_adashe_join_request(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_adashe_join_request(uuid, uuid, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.leave_or_remove_adashe_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_or_remove_adashe_member(uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.activate_adashe_circle(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activate_adashe_circle(uuid, uuid[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.pay_adashe_cycle_contribution(uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pay_adashe_cycle_contribution(uuid, uuid, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_adashe_proposal(uuid, text, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_adashe_proposal(uuid, text, jsonb, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.vote_adashe_proposal(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vote_adashe_proposal(uuid, boolean) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_my_adashe_proposals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_adashe_proposals() TO authenticated, service_role;

-- Preserve exact live grants on updated existing functions
REVOKE ALL ON FUNCTION public.contribute_from_wallet(uuid, uuid, numeric, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.contribute_from_wallet(uuid, uuid, numeric, boolean, text) TO service_role;

REVOKE ALL ON FUNCTION public.create_withdrawal_request_safe(uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_withdrawal_request_safe(uuid, numeric, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.process_instant_withdrawal(uuid, uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_instant_withdrawal(uuid, uuid, numeric, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.process_group_refund(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_group_refund(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.service_apply_checkout(text, text, numeric, text, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_apply_checkout(text, text, numeric, text, text, uuid, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.service_claim_group_bank_setup(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_claim_group_bank_setup(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.service_apply_verified_group_bank_payment(uuid, text, text, text, numeric, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_apply_verified_group_bank_payment(uuid, text, text, text, numeric, text, jsonb) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
