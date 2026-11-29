ALTER TABLE public.user_settings
  ALTER COLUMN voice_rate SET DEFAULT 1.15;

-- Existing 1.0 values came from the previous application default. Preserve
-- user-selected rates while moving accounts still on that default forward.
UPDATE public.user_settings
SET voice_rate = 1.15
WHERE voice_rate = 1.0;
