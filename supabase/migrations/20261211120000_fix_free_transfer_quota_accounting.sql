-- ============================================================================
-- Migration: 20261211120000_fix_free_transfer_quota_accounting.sql
-- Purpose:
--   Fix wallet_transfer_allowance(uuid, timestamptz) so paid transfers above
--   free_transfer_max_amount (fee_reason = 'standard') or fee-disabled/Friday
--   transfers do NOT consume the user's daily_free_transfers quota.
--   Only transfers that actually used the daily free allowance
--   (fee_reason = 'daily', plus legacy rows without fee_reason where fee = 0)
--   count against daily_free_transfers.
-- ============================================================================

BEGIN;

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
    WHERE t.user_id = p_user_id
      AND t.type = 'transfer'
      AND t.payment_method = 'bank_transfer'
      AND t.status IN ('pending', 'completed')
      AND (
        t.metadata->>'fee_reason' = 'daily'
        OR (
          t.metadata->>'fee_reason' IS NULL
          AND coalesce(t.metadata->>'fee', '0') IN ('0', '0.0', '0.00')
        )
      )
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

NOTIFY pgrst, 'reload schema';

COMMIT;
