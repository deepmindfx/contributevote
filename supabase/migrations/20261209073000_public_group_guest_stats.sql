-- Migration: 20261209073000_public_group_guest_stats.sql
-- Purpose: Allow unauthenticated (guest / anon) visitors viewing PUBLIC active groups
--          to see transparent contributor stats (respecting anonymous flags) and include
--          them when sharing public group cards, without exposing private PII or private groups.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_public_group_contributors(p_group_id UUID)
RETURNS TABLE (
  contributor_name TEXT,
  total_contributed NUMERIC,
  contribution_count INTEGER,
  last_contribution_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.contribution_groups g
    WHERE g.id = p_group_id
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
$$;

REVOKE ALL ON FUNCTION public.get_public_group_contributors(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_group_contributors(uuid) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
