-- Freeze existing acquisition history; change only the default for future contacts.
-- DDL and the default switch share the migration runner's transaction and table lock.
ALTER TABLE crm.contacts ADD COLUMN fair_campaign text NOT NULL DEFAULT 'soacha_2026'
    CHECK (fair_campaign IN ('soacha_2026','kennedy_2026_12_06'));
ALTER TABLE crm.contacts ALTER COLUMN fair_campaign SET DEFAULT 'kennedy_2026_12_06';
CREATE INDEX contacts_fair_campaign_created ON crm.contacts(fair_campaign,created_at DESC,id);
