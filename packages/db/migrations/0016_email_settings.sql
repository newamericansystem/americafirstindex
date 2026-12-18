-- Step 10 settings (Admin edits them in step 11's settings UI). The postal address is the organization's, as the
-- human supplied it; voter info URLs start empty (staff fill them in; the site falls back to https://vote.gov/).
INSERT INTO site_settings (key, value, is_public) VALUES
  ('email.footer', '{"orgName":"America First Index","postalAddress":"5900 BALCONES DRIVE SUITE 23684\nAUSTIN TX 78731"}', false),
  ('reminders.schedule', '[{"kind":"registration","daysBefore":[14,3]},{"kind":"absentee_request","daysBefore":[7]},{"kind":"early_voting_start","daysBefore":[0]},{"kind":"election_day","daysBefore":[1,0]}]', false),
  ('reminders.sendHourLocal', '9', false),
  ('states.voterInfoUrls', '{}', true)
ON CONFLICT (key) DO NOTHING;
