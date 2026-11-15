
-- LORD AI: Enforce the final four-voice catalog.

-- 1. Clear existing default first to avoid unique constraint violations.
UPDATE public.fish_voice_catalog
SET is_default = FALSE
WHERE is_default = TRUE;

-- 2. Insert or update the four approved voices.
INSERT INTO public.fish_voice_catalog
    (id, name, description, category, is_default)
VALUES
(
    '9588f14d88ab4ad2b0e43d3edd6f4e0c',
    'Lord Default Voice',
    'The default LORD voice for all users and new sessions.',
    'assistant',
    TRUE
),
(
    '9de091e13a954983acda089d1c3e83ec',
    'Lord-Tutor',
    'Optimized for tutoring and educational content.',
    'assistant',
    FALSE
),
(
    'b5b2d75e20714cea8a93411b36bda311',
    'Potato',
    'An optional assistant voice for variety.',
    'assistant',
    FALSE
),
(
    'ef9c79b62ef34530bf452c0e50e3c260',
    'Victor',
    'An additional optional assistant voice.',
    'assistant',
    FALSE
)
ON CONFLICT (id) DO UPDATE
SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    category = EXCLUDED.category,
    is_default = EXCLUDED.is_default;

-- 3. Reset invalid user voice preferences.
UPDATE public.user_settings
SET voice_id = NULL
WHERE voice_id IS NOT NULL
AND voice_id NOT IN (
    '9588f14d88ab4ad2b0e43d3edd6f4e0c',
    '9de091e13a954983acda089d1c3e83ec',
    'b5b2d75e20714cea8a93411b36bda311',
    'ef9c79b62ef34530bf452c0e50e3c260'
);

-- 4. Remove all unapproved voices.
DELETE FROM public.fish_voice_catalog
WHERE id NOT IN (
    '9588f14d88ab4ad2b0e43d3edd6f4e0c',
    '9de091e13a954983acda089d1c3e83ec',
    'b5b2d75e20714cea8a93411b36bda311',
    'ef9c79b62ef34530bf452c0e50e3c260'
);

-- 5. Verify final catalog.
SELECT id, name, category, is_default
FROM public.fish_voice_catalog
ORDER BY
    is_default DESC,
    name ASC;
