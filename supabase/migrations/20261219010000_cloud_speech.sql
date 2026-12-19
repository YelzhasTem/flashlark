-- Cloud voices for read-aloud (Google Cloud Text-to-Speech).
-- Adds a private storage bucket that keeps every spoken word as an MP3, so each word is paid
-- for once, and a small daily character counter so cloud speech can never cost much.
-- Nothing is removed or changed in existing tables. Safe to run again.
--
-- Limits (characters sent to Google per day, cached words do not count):
--   one person: 5 000, whole app: 30 000 (about 900 000 a month, inside Google's free
--   1 million characters a month for Chirp 3 HD voices).
-- Past a limit the app quietly falls back to the phone's own voice.
-- To change a limit later, edit public.cloud_speech_config in the Table Editor.

BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('speech-cache', 'speech-cache', false, 1048576, ARRAY['audio/mpeg'])
ON CONFLICT (id) DO NOTHING;
-- No storage policies: only the server (service role) reads and writes this bucket.

CREATE TABLE IF NOT EXISTS public.cloud_speech_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  per_user_daily_chars integer NOT NULL DEFAULT 5000 CHECK (per_user_daily_chars >= 0),
  global_daily_chars integer NOT NULL DEFAULT 30000 CHECK (global_daily_chars >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.cloud_speech_config (singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.cloud_speech_usage (
  usage_day date NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  chars integer NOT NULL DEFAULT 0,
  PRIMARY KEY (usage_day, user_id)
);

ALTER TABLE public.cloud_speech_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cloud_speech_usage ENABLE ROW LEVEL SECURITY;
-- No policies: app users cannot read or change these tables.
REVOKE ALL ON public.cloud_speech_config FROM anon, authenticated;
REVOKE ALL ON public.cloud_speech_usage FROM anon, authenticated;

-- Reserves p_chars for today. Returns false (and reserves nothing) when a limit would be passed.
CREATE OR REPLACE FUNCTION public.consume_cloud_speech_chars(p_user_id uuid, p_chars integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_day date := (now() AT TIME ZONE 'utc')::date;
  v_config public.cloud_speech_config%ROWTYPE;
  v_user_used integer;
  v_global_used integer;
BEGIN
  IF p_user_id IS NULL OR p_chars IS NULL OR p_chars <= 0 OR p_chars > 1000 THEN
    RETURN false;
  END IF;

  SELECT * INTO v_config FROM public.cloud_speech_config WHERE singleton;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- One counter update at a time, so two requests cannot both pass the last free characters.
  PERFORM pg_advisory_xact_lock(hashtext('cloud_speech_usage'));

  SELECT COALESCE(SUM(chars), 0) INTO v_global_used
  FROM public.cloud_speech_usage WHERE usage_day = v_day;
  SELECT COALESCE(SUM(chars), 0) INTO v_user_used
  FROM public.cloud_speech_usage WHERE usage_day = v_day AND user_id = p_user_id;

  IF v_global_used + p_chars > v_config.global_daily_chars
     OR v_user_used + p_chars > v_config.per_user_daily_chars THEN
    RETURN false;
  END IF;

  INSERT INTO public.cloud_speech_usage (usage_day, user_id, chars)
  VALUES (v_day, p_user_id, p_chars)
  ON CONFLICT (usage_day, user_id)
  DO UPDATE SET chars = public.cloud_speech_usage.chars + EXCLUDED.chars;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_cloud_speech_chars(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_cloud_speech_chars(uuid, integer) TO service_role;

COMMIT;
