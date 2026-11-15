-- Rename Lord Default Voice display name to "Lord" and update description.
-- Forward-only, production-safe, idempotent. Voice ID remains unchanged.

UPDATE public.fish_voice_catalog
SET
  name = 'Lord',
  description = 'The original LORD voice and default voice for all users and sessions.',
  is_default = true
WHERE id = '9588f14d88ab4ad2b0e43d3edd6f4e0c';

-- Idempotency guard: ensure only the Lord voice is default among approved voices.
UPDATE public.fish_voice_catalog
SET is_default = (id = '9588f14d88ab4ad2b0e43d3edd6f4e0c')
WHERE id IN (
  '9588f14d88ab4ad2b0e43d3edd6f4e0c',
  '9de091e13a954983acda089d1c3e83ec',
  'b5b2d75e20714cea8a93411b36bda311',
  'ef9c79b62ef34530bf452c0e50e3c260'
);
