-- Migration: 20261209110000_ai_group_copy_quota.sql
-- Purpose: Protect Google AI Studio free-tier quota with a per-user sliding window
--          rate limit for AI group title & description generation (`ai-group-copy`).

BEGIN;

CREATE TABLE IF NOT EXISTS public.ai_copy_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_copy_usage_user_created_idx
  ON public.ai_copy_usage (user_id, created_at DESC);

ALTER TABLE public.ai_copy_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_copy_usage FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ai_copy_usage TO service_role;

CREATE OR REPLACE FUNCTION public.service_claim_ai_copy_quota(
  p_user_id uuid,
  p_limit integer DEFAULT 20,
  p_window_minutes integer DEFAULT 60
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := greatest(1, least(100, coalesce(p_limit, 20)));
  v_window interval := make_interval(mins => greatest(1, least(1440, coalesce(p_window_minutes, 60))));
  v_recent integer;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'remaining', 0);
  END IF;

  -- Serialize per user so parallel taps cannot bypass the hourly quota
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;

  -- Opportunistically prune old usage rows older than 24h for this user
  DELETE FROM public.ai_copy_usage
  WHERE user_id = p_user_id
    AND created_at < now() - interval '24 hours';

  SELECT count(*)::integer INTO v_recent
  FROM public.ai_copy_usage
  WHERE user_id = p_user_id
    AND created_at >= now() - v_window;

  IF v_recent >= v_limit THEN
    RETURN jsonb_build_object('allowed', false, 'remaining', 0);
  END IF;

  INSERT INTO public.ai_copy_usage (user_id) VALUES (p_user_id);

  RETURN jsonb_build_object('allowed', true, 'remaining', greatest(0, v_limit - v_recent - 1));
END;
$$;

REVOKE ALL ON FUNCTION public.service_claim_ai_copy_quota(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_claim_ai_copy_quota(uuid, integer, integer) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
