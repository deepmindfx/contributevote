-- Migration: 20261209140000_fix_contribution_history_outside_attribution.sql
-- Purpose:
--   Prevent unassigned outside bank transfers (which store transactions.user_id = group.creator_id
--   with metadata.outside_group_transfer = 'true' and metadata.requiresVerification = 'true')
--   from appearing inside the group creator's personal contribution history or PDF report.
--   Once an admin links the transfer to a registered member (requiresVerification = 'false'),
--   it appears accurately under that member's contribution history.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_group_contribution_history(p_group_id uuid, p_contributor_id uuid)
RETURNS TABLE(
  id uuid,
  amount numeric,
  created_at timestamp with time zone,
  description text,
  payment_method text,
  reference_id text,
  status text,
  voting_rights_granted boolean
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_contributor public.contributors%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN RETURN; END IF;
  SELECT c.* INTO v_contributor FROM public.contributors c WHERE c.id = p_contributor_id AND c.group_id = p_group_id;
  IF NOT FOUND OR (
    v_contributor.user_id IS DISTINCT FROM v_user
    AND NOT public.can_manage_group_roster(p_group_id)
    AND NOT EXISTS (SELECT FROM public.contributors c WHERE c.group_id = p_group_id AND c.user_id = v_user)
  ) THEN RETURN; END IF;

  IF v_contributor.user_id IS NULL AND v_contributor.join_method = 'bank_transfer' THEN
    RETURN QUERY SELECT
      v_contributor.id,
      v_contributor.total_contributed,
      coalesce(v_contributor.last_contribution_at, v_contributor.joined_at),
      'Outside bank contribution'::text,
      'bank_transfer'::text,
      CASE
        WHEN public.can_manage_group_roster(p_group_id) AND NULLIF(btrim(v_contributor.metadata->>'paymentReference'), '') IS NOT NULL
          THEN btrim(v_contributor.metadata->>'paymentReference')
        ELSE 'GROUP-' || upper(left(md5(v_contributor.id::text), 12))
      END,
      'completed'::text,
      false;
    RETURN;
  END IF;

  RETURN QUERY SELECT
    t.id,
    t.amount,
    t.created_at,
    CASE WHEN t.user_id = v_user THEN coalesce(t.description, 'Group contribution') ELSE 'Group contribution' END,
    coalesce(t.payment_method, 'wallet')::text,
    CASE WHEN t.user_id = v_user AND t.reference_id IS NOT NULL THEN t.reference_id
         ELSE 'GROUP-' || upper(left(md5(t.id::text), 12)) END,
    t.status::text,
    coalesce(t.metadata->>'votingRightsGranted', CASE WHEN t.payment_method = 'wallet' THEN 'true' ELSE 'false' END) = 'true'
  FROM public.transactions t
  WHERE t.user_id = v_contributor.user_id
    AND t.contribution_id = p_group_id
    AND t.type IN ('contribution', 'deposit')
    AND t.status IN ('completed', 'successful')
    AND NOT (
      coalesce(t.metadata->>'outside_group_transfer', 'false') = 'true'
      AND coalesce(t.metadata->>'requiresVerification', 'false') = 'true'
    )
    AND (t.user_id = v_user OR (NOT coalesce(v_contributor.anonymous, false) AND NOT coalesce(t.anonymous, false)))
  ORDER BY t.created_at DESC, t.id DESC;
END;
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
