-- Keep earlier lead attribution and delivered notifications unchanged.
ALTER TABLE crm.contacts DROP CONSTRAINT contacts_fair_campaign_check;
ALTER TABLE crm.contacts ADD CONSTRAINT contacts_fair_campaign_check
    CHECK (fair_campaign IN ('soacha_2026','kennedy_2026_12_06','suba_2026_12_13','pasadia_2026_12_20'));
ALTER TABLE crm.contacts ALTER COLUMN fair_campaign SET DEFAULT 'pasadia_2026_12_20';

ALTER TABLE crm.lead_notice_config DROP CONSTRAINT lead_notice_config_report_fair_check;
ALTER TABLE crm.lead_notice_config ADD CONSTRAINT lead_notice_config_report_fair_check
    CHECK (report_fair IN ('all','soacha_2026','kennedy_2026_12_06','suba_2026_12_13','pasadia_2026_12_20'));
UPDATE crm.lead_notice_config SET report_fair='pasadia_2026_12_20'
    WHERE singleton AND report_fair='suba_2026_12_13';
