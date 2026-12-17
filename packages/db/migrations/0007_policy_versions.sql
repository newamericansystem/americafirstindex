-- Terms and Privacy Policy versions recorded with each consent (step 8). Bump a version when its text changes.
INSERT INTO site_settings (key, value, is_public) VALUES
  ('policies.versions', '{"terms":"2026-12-01","privacy":"2026-12-01"}', true)
ON CONFLICT (key) DO NOTHING;
