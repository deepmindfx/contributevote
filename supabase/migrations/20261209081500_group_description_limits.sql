-- Migration: 20261209081500_group_description_limits.sql
-- Purpose: Enforce standard input rules on contribution group descriptions
--          (optional; up to 500 visible characters and 8 lines; plain text, punctuation,
--          and emojis allowed; no HTML/code symbols, control characters, external URLs,
--          or repeated-character spam). Applies on INSERT or when `description` changes.

BEGIN;

CREATE OR REPLACE FUNCTION public.guard_group_description_format()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_desc text;
  v_visible_len integer;
  v_line_count integer;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.description IS NOT DISTINCT FROM OLD.description THEN
    RETURN NEW;
  END IF;

  -- Normalize line endings, tabs, smart quotes/dashes, excessive spaces, and blank lines
  v_desc := replace(replace(coalesce(NEW.description, ''), E'\r\n', E'\n'), E'\r', E'\n');
  v_desc := replace(v_desc, E'\t', ' ');
  v_desc := replace(replace(replace(replace(replace(replace(replace(
    v_desc,
    E'\u2018', ''''),
    E'\u2019', ''''),
    E'\u2032', ''''),
    E'\u201C', '"'),
    E'\u201D', '"'),
    E'\u2013', '-'),
    E'\u2014', '-');
  v_desc := regexp_replace(v_desc, '[ ]{3,}', ' ', 'g');
  v_desc := regexp_replace(v_desc, '[ ]+' || E'\n', E'\n', 'g');
  v_desc := regexp_replace(v_desc, E'\n{3,}', E'\n\n', 'g');
  v_desc := btrim(v_desc, E' \t\n\r');

  -- Description is optional
  IF v_desc = '' THEN
    NEW.description := '';
    RETURN NEW;
  END IF;

  -- Count visible characters (ignore emoji variation selectors)
  v_visible_len := char_length(replace(replace(v_desc, E'\uFE0F', ''), E'\uFE0E', ''));
  IF v_visible_len > 500 THEN
    RAISE EXCEPTION 'Group description must be 500 characters or fewer.';
  END IF;

  v_line_count := coalesce(array_length(string_to_array(v_desc, E'\n'), 1), 0);
  IF v_line_count > 8 THEN
    RAISE EXCEPTION 'Group description can use at most 8 lines.';
  END IF;

  IF replace(v_desc, E'\n', '') ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Group description cannot contain hidden control characters.';
  END IF;

  IF v_desc ~ '[<>{}`]' OR strpos(v_desc, chr(92)) > 0 THEN
    RAISE EXCEPTION 'Group description cannot contain HTML or code symbols (< > { } \ `).';
  END IF;

  IF v_desc ~* '(https?://|www\.|\y[a-z0-9-]+\.(com|ng|net|org|io|co|me|ly|xyz|app|site|link|gg)\y)' THEN
    RAISE EXCEPTION 'Group description cannot include website links or URLs.';
  END IF;

  IF v_desc ~ '(.)\1{9,}' THEN
    RAISE EXCEPTION 'Group description cannot repeat the same character many times.';
  END IF;

  IF char_length(regexp_replace(v_desc, '[^A-Za-z0-9]', '', 'g')) < 3 THEN
    RAISE EXCEPTION 'Group description must include at least 3 letters or numbers (or leave it blank).';
  END IF;

  NEW.description := v_desc;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_group_description_format ON public.contribution_groups;
CREATE TRIGGER guard_group_description_format
  BEFORE INSERT OR UPDATE OF description ON public.contribution_groups
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_group_description_format();

REVOKE ALL ON FUNCTION public.guard_group_description_format() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
