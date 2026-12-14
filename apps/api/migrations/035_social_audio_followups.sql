-- Separate per-input reply reservations from once-only welcome receipts.
ALTER TABLE crm.social_onboarding_inputs
 ADD COLUMN followup jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(followup)='object');
CREATE INDEX social_audio_followups_daily ON crm.social_onboarding_inputs(created_at)
 WHERE followup <> '{}'::jsonb;
