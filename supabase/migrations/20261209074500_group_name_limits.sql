-- Migration: 20261209074500_group_name_limits.sql
-- Purpose: Enforce realistic limits on contribution group names (3–35 visible chars,
--          at least 2 letters, no URLs or spam/HTML symbols; emojis are allowed for display
--          and stripped automatically when creating Flutterwave bank accounts).
--          Applies on INSERT or when `name` is changed on UPDATE.

BEGIN;

CREATE OR REPLACE FUNCTION public.guard_group_name_format()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_name text;
  v_visible_len integer;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.name IS NOT DISTINCT FROM OLD.name THEN
    RETURN NEW;
  END IF;

  -- Normalize smart apostrophes/dashes and collapse whitespace
  v_name := btrim(regexp_replace(
    replace(replace(replace(replace(replace(
      coalesce(NEW.name, ''),
      E'\u2018', ''''),
      E'\u2019', ''''),
      E'\u2032', ''''),
      E'\u2013', '-'),
      E'\u2014', '-'),
    '\s+', ' ', 'g'
  ));

  -- Count visible characters (ignore emoji variation selectors)
  v_visible_len := char_length(replace(replace(v_name, E'\uFE0F', ''), E'\uFE0E', ''));

  IF v_visible_len < 3 OR v_visible_len > 35 THEN
    RAISE EXCEPTION 'Group name must be between 3 and 35 characters (used as the bank account name).';
  END IF;

  -- In PostgreSQL POSIX regex, literal ']' must come first inside [...]; check backslash explicitly via chr(92)
  IF v_name ~ '[]<>@#$%*/|{}[^=;:?"`~+!()_[:cntrl:]]' OR strpos(v_name, chr(92)) > 0 THEN
    RAISE EXCEPTION 'Group name cannot contain special symbols or control characters.';
  END IF;

  IF char_length(regexp_replace(v_name, '[^A-Za-z]', '', 'g')) < 2 THEN
    RAISE EXCEPTION 'Group name must include at least 2 letters.';
  END IF;

  IF v_name ~* '(https?://|www\.|\.(com|ng|net|org|io|co)\y)' THEN
    RAISE EXCEPTION 'Group name cannot contain website links.';
  END IF;

  NEW.name := v_name;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_group_name_format ON public.contribution_groups;
CREATE TRIGGER guard_group_name_format
  BEFORE INSERT OR UPDATE OF name ON public.contribution_groups
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_group_name_format();

REVOKE ALL ON FUNCTION public.guard_group_name_format() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
