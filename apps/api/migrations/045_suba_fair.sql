-- Preserve every existing attribution and delivery record. Only future contacts start in Suba.
ALTER TABLE crm.contacts DROP CONSTRAINT contacts_fair_campaign_check;
ALTER TABLE crm.contacts ADD CONSTRAINT contacts_fair_campaign_check
    CHECK (fair_campaign IN ('soacha_2026','kennedy_2026_12_06','suba_2026_12_13'));
ALTER TABLE crm.contacts ALTER COLUMN fair_campaign SET DEFAULT 'suba_2026_12_13';
ALTER TABLE crm.lead_notice_config DROP CONSTRAINT lead_notice_config_report_fair_check;
ALTER TABLE crm.lead_notice_config ADD CONSTRAINT lead_notice_config_report_fair_check
    CHECK (report_fair IN ('all','soacha_2026','kennedy_2026_12_06','suba_2026_12_13'));
-- Keep configured recipients, enabled state and scheduling; no historical delivery replay.
UPDATE crm.lead_notice_config SET report_fair='suba_2026_12_13' WHERE singleton;
