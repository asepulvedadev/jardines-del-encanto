-- Owner-confirmed midnight acquisition cutoff and 06:00 reporting restart, Colombia.
ALTER TABLE crm.contacts ALTER COLUMN fair_campaign SET DEFAULT
    CASE WHEN now() < TIMESTAMPTZ '2026-11-30 00:00:00-05:00'
         THEN 'soacha_2026' ELSE 'kennedy_2026_12_06' END;
UPDATE crm.contacts SET fair_campaign =
    CASE WHEN created_at < TIMESTAMPTZ '2026-11-30 00:00:00-05:00'
         THEN 'soacha_2026' ELSE 'kennedy_2026_12_06' END
WHERE fair_campaign IS DISTINCT FROM
    CASE WHEN created_at < TIMESTAMPTZ '2026-11-30 00:00:00-05:00'
         THEN 'soacha_2026' ELSE 'kennedy_2026_12_06' END;

ALTER TABLE crm.lead_notice_config
    ADD COLUMN report_fair text NOT NULL DEFAULT 'all'
      CHECK (report_fair IN ('all','soacha_2026','kennedy_2026_12_06')),
    ADD COLUMN report_starts_at timestamptz;
-- Preserve recipient authority, per-contact notices and accepted/unknown delivery history.
UPDATE crm.lead_notice_config SET report_fair='kennedy_2026_12_06',
    report_starts_at=TIMESTAMPTZ '2026-11-30 06:00:00-05:00',
    next_hour=TIMESTAMPTZ '2026-11-30 06:00:00-05:00',
    next_daily=TIMESTAMPTZ '2026-11-30 22:00:00-05:00'
WHERE singleton;
UPDATE crm.lead_notice_deliveries d SET state='cancelled',
    error='fair_campaign_restarted',finished_at=now()
FROM crm.lead_notice_events e
WHERE e.id=d.event_id AND e.kind IN ('hourly','daily') AND d.state='pending';
