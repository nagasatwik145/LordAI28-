-- Final Voice Studio catalog: exactly four approved assistant voices.
-- Forward-only, production-safe migration. Clears the existing default before
-- assigning a new one to satisfy fish_voice_catalog_one_default.
-- Preserves valid user selections of Lord-Tutor, Potato, and Victor.
-- Migrates users with the previous/obsolete default or invalid/obsolete voice
-- references to the new Lord Default Voice (voice_id = NULL => app default).

-- 1) Clear current default flag to avoid unique-constraint conflicts.
UPDATE public.fish_voice_catalog
SET is_default = false
WHERE is_default = true;

-- 2) Upsert the four approved voices with Lord Default Voice as the only default.
INSERT INTO public.fish_voice_catalog (id, name, description, category, is_default)
VALUES
  ('9588f14d88ab4ad2b0e43d3edd6f4e0c', 'Lord Default Voice', 'The default LORD voice for new users and sessions.', 'assistant', true),
  ('9de091e13a954983acda089d1c3e83ec', 'Lord-Tutor', 'Optimized for tutoring and educational content.', 'assistant', false),
  ('b5b2d75e20714cea8a93411b36bda311', 'Potato', 'An optional assistant voice for variety.', 'assistant', false),
  ('ef9c79b62ef34530bf452c0e50e3c260', 'Victor', 'A clear, confident assistant voice option.', 'assistant', false)
ON CONFLICT (id) DO UPDATE
SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  category = EXCLUDED.category,
  is_default = EXCLUDED.is_default;

-- 3) Explicitly migrate existing users who have the old default or any
--    non-approved/obsolete voice to the new default (NULL => Lord Default Voice).
--    Valid selections of Lord-Tutor, Potato, and Victor are preserved.
UPDATE public.user_settings
SET voice_id = NULL
WHERE voice_id IS NOT NULL
  AND voice_id NOT IN (
    '9588f14d88ab4ad2b0e43d3edd6f4e0c',
    '9de091e13a954983acda089d1c3e83ec',
    'b5b2d75e20714cea8a93411b36bda311',
    'ef9c79b62ef34530bf452c0e50e3c260'
  );

-- 4) Remove obsolete catalog entries only when not referenced by user settings.
--    FK is ON DELETE SET NULL in current schema, but guard explicitly for safety.
DELETE FROM public.fish_voice_catalog
WHERE id NOT IN (
  '9588f14d88ab4ad2b0e43d3edd6f4e0c',
  '9de091e13a954983acda089d1c3e83ec',
  'b5b2d75e20714cea8a93411b36bda311',
  'ef9c79b62ef34530bf452c0e50e3c260'
)
AND NOT EXISTS (
  SELECT 1
  FROM public.user_settings us
  WHERE us.voice_id = public.fish_voice_catalog.id
);

-- 5) Idempotency guard: ensure exactly one default remains.
UPDATE public.fish_voice_catalog
SET is_default = (id = '9588f14d88ab4ad2b0e43d3edd6f4e0c')
WHERE id IN (
  '9588f14d88ab4ad2b0e43d3edd6f4e0c',
  '9de091e13a954983acda089d1c3e83ec',
  'b5b2d75e20714cea8a93411b36bda311',
  'ef9c79b62ef34530bf452c0e50e3c260'
);