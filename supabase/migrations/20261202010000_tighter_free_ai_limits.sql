-- Flashlark v1 is free, so AI limits are tightened to keep Gemini costs small.
-- Only numbers change: no tables, columns, or data are removed. Safe to run again.
--
-- Rough worst case with gemini-2.5-flash-lite: about 1-2 USD per day for the whole app.
-- To change a limit later, edit these numbers in Supabase -> Table Editor ->
-- ai_runtime_config / ai_endpoint_policies.

BEGIN;

UPDATE public.ai_runtime_config
SET
  daily_request_unit_budget = 5000,        -- whole app per day (was 50000)
  daily_heavy_request_unit_budget = 2500,  -- whole app per day, deck generation/import (was 25000)
  per_user_hourly_unit_limit = 40,         -- one person per hour (was 80)
  per_user_daily_unit_limit = 100,         -- one person per day (was 300)
  updated_at = clock_timestamp()
WHERE singleton;

-- Per person per day: how many times each AI feature can be used.
UPDATE public.ai_endpoint_policies AS p
SET
  hour_limit = v.hour_limit,
  day_limit = v.day_limit,
  updated_at = clock_timestamp()
FROM (
  VALUES
    ('getTranslations', 40, 150),            -- was 60 / 200
    ('generateAssociation', 20, 60),         -- was 40 / 120
    ('generateStudyText', 10, 20),           -- was 25 / 60
    ('generateDeckWithAI', 5, 10),           -- was 12 / 30
    ('importManualCardsFromText', 5, 10),    -- was 12 / 30
    ('importManualCardsFromImage', 3, 5),    -- was 8 / 15
    ('generateDeckFromUrl', 3, 5)            -- was 8 / 15
) AS v(endpoint, hour_limit, day_limit)
WHERE p.endpoint = v.endpoint;

COMMIT;
