-- Migration: 20261209113000_admin_ai_settings.sql
-- Purpose: Allow Super Admins to securely configure, rotate, toggle, and test the
--          Google AI Studio (Gemini) API key and model directly from Admin Settings,
--          using the exact same masked-secret & RLS security pattern as Flutterwave keys.

BEGIN;

CREATE TABLE IF NOT EXISTS public.platform_ai_settings (
  id text PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  provider text NOT NULL DEFAULT 'google_ai_studio',
  enabled boolean NOT NULL DEFAULT true,
  gemini_api_key text,
  gemini_model text NOT NULL DEFAULT 'gemini-2.5-flash-lite',
  hourly_limit_per_user integer NOT NULL DEFAULT 20 CHECK (hourly_limit_per_user BETWEEN 1 AND 100),
  allow_cover_photo_analysis boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.platform_ai_settings (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

-- Strictly server-side / admin-RPC only: zero direct access for anon or authenticated users
ALTER TABLE public.platform_ai_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_ai_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.platform_ai_settings TO service_role;

CREATE OR REPLACE FUNCTION public.admin_get_ai_settings()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.platform_ai_settings%ROWTYPE;
BEGIN
  IF NOT coalesce(public.is_admin(), false) THEN
    RETURN json_build_object('success', false, 'error', 'Admin access required');
  END IF;

  INSERT INTO public.platform_ai_settings (id)
  VALUES ('default')
  ON CONFLICT (id) DO NOTHING;

  SELECT * INTO v_row
  FROM public.platform_ai_settings
  WHERE id = 'default';

  RETURN json_build_object(
    'success', true,
    'data', json_build_object(
      'provider', v_row.provider,
      'enabled', coalesce(v_row.enabled, true),
      'has_api_key', (v_row.gemini_api_key IS NOT NULL AND length(trim(v_row.gemini_api_key)) > 0),
      'api_key_masked', public._mask_secret(v_row.gemini_api_key),
      'gemini_model', coalesce(nullif(trim(v_row.gemini_model), ''), 'gemini-2.5-flash-lite'),
      'hourly_limit_per_user', coalesce(v_row.hourly_limit_per_user, 20),
      'allow_cover_photo_analysis', coalesce(v_row.allow_cover_photo_analysis, true),
      'updated_at', v_row.updated_at
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_ai_settings(
  p_enabled boolean DEFAULT NULL,
  p_api_key text DEFAULT NULL,
  p_clear_api_key boolean DEFAULT false,
  p_model text DEFAULT NULL,
  p_hourly_limit integer DEFAULT NULL,
  p_allow_cover_photo boolean DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_existing public.platform_ai_settings%ROWTYPE;
  v_model text;
  v_limit integer;
  v_changed text[] := ARRAY[]::text[];
BEGIN
  IF NOT coalesce(public.is_admin(), false) THEN
    RETURN json_build_object('success', false, 'error', 'Admin access required');
  END IF;

  INSERT INTO public.platform_ai_settings (id)
  VALUES ('default')
  ON CONFLICT (id) DO NOTHING;

  SELECT * INTO v_existing
  FROM public.platform_ai_settings
  WHERE id = 'default'
  FOR UPDATE;

  v_model := coalesce(nullif(trim(p_model), ''), v_existing.gemini_model, 'gemini-2.5-flash-lite');
  IF v_model !~ '^[a-z0-9][a-z0-9._-]{2,63}$' THEN
    RETURN json_build_object('success', false, 'error', 'Enter a valid Gemini model ID (e.g. gemini-2.5-flash-lite).');
  END IF;

  v_limit := coalesce(p_hourly_limit, v_existing.hourly_limit_per_user, 20);
  IF v_limit < 1 OR v_limit > 100 THEN
    RETURN json_build_object('success', false, 'error', 'Hourly limit per user must be between 1 and 100.');
  END IF;

  IF p_enabled IS NOT NULL AND p_enabled <> coalesce(v_existing.enabled, true) THEN
    v_changed := array_append(v_changed, 'enabled:' || p_enabled::text);
  END IF;
  IF coalesce(p_clear_api_key, false) THEN
    v_changed := array_append(v_changed, 'api_key:cleared');
  ELSIF p_api_key IS NOT NULL AND length(trim(p_api_key)) > 0 THEN
    v_changed := array_append(v_changed, 'api_key:updated');
  END IF;
  IF p_model IS NOT NULL AND v_model <> coalesce(v_existing.gemini_model, '') THEN
    v_changed := array_append(v_changed, 'model:' || v_model);
  END IF;
  IF p_hourly_limit IS NOT NULL AND v_limit <> coalesce(v_existing.hourly_limit_per_user, 20) THEN
    v_changed := array_append(v_changed, 'hourly_limit:' || v_limit::text);
  END IF;
  IF p_allow_cover_photo IS NOT NULL AND p_allow_cover_photo <> coalesce(v_existing.allow_cover_photo_analysis, true) THEN
    v_changed := array_append(v_changed, 'allow_cover_photo:' || p_allow_cover_photo::text);
  END IF;

  UPDATE public.platform_ai_settings
  SET
    enabled = coalesce(p_enabled, enabled, true),
    gemini_api_key = CASE
      WHEN coalesce(p_clear_api_key, false) THEN NULL
      WHEN p_api_key IS NOT NULL AND length(trim(p_api_key)) > 0 THEN trim(p_api_key)
      ELSE gemini_api_key
    END,
    gemini_model = v_model,
    hourly_limit_per_user = v_limit,
    allow_cover_photo_analysis = coalesce(p_allow_cover_photo, allow_cover_photo_analysis, true),
    updated_by = v_admin_id,
    updated_at = now()
  WHERE id = 'default';

  INSERT INTO public.admin_audit_logs (admin_id, action, target_type, target_id, summary, metadata)
  VALUES (
    v_admin_id,
    'update_ai_settings',
    'system',
    NULL,
    format('Updated Gemini AI assistant settings (model: %s)', v_model),
    jsonb_build_object('model', v_model, 'updated_fields', to_jsonb(v_changed))
  );

  RETURN public.admin_get_ai_settings();
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_ai_settings() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_ai_settings() TO authenticated;

REVOKE ALL ON FUNCTION public.admin_save_ai_settings(boolean, text, boolean, text, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_ai_settings(boolean, text, boolean, text, integer, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
