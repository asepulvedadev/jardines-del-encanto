-- Serialize the cutover with the existing dispatcher and recipient revocation.
SELECT pg_advisory_xact_lock(9142072);
SELECT pg_advisory_xact_lock(9142040);
SELECT pg_advisory_xact_lock(2026111105);

ALTER TABLE crm.lead_notice_config ADD COLUMN mode text NOT NULL DEFAULT 'pasadia'
    CHECK (mode IN ('leads', 'pasadia'));
ALTER TABLE crm.lead_notice_events DROP CONSTRAINT lead_notice_events_kind_check;
ALTER TABLE crm.lead_notice_events ADD CONSTRAINT lead_notice_events_kind_check
    CHECK (kind IN ('lead', 'hourly', 'daily', 'pasadia'));

-- Preserve all configured recipients, enabled state and completed deliveries.
-- The new epoch invalidates any already collected pending legacy work.
UPDATE crm.lead_notice_config SET epoch=gen_random_uuid() WHERE singleton;
UPDATE crm.lead_notice_deliveries d SET
    state=CASE WHEN d.state='reserved' THEN 'unknown' ELSE 'cancelled' END,
    error=CASE WHEN d.state='reserved' THEN 'notice_interrupted' ELSE 'notice_pasadia_cutover' END,
    finished_at=now()
FROM crm.lead_notice_events e
WHERE e.id=d.event_id AND e.kind IN ('lead','hourly','daily') AND d.state IN ('pending','reserved');

CREATE OR REPLACE FUNCTION crm.queue_new_lead_notice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cfg crm.lead_notice_config; event_key text;
BEGIN
 SELECT * INTO cfg FROM crm.lead_notice_config WHERE singleton AND enabled AND mode='leads';
 IF NOT FOUND THEN RETURN NEW; END IF;
 event_key := 'lead:' || NEW.id::text;
 INSERT INTO crm.lead_notice_events(id,epoch,kind,contact_id,cutoff,payload)
 VALUES(event_key,cfg.epoch,'lead',NEW.id,NEW.created_at,
        jsonb_build_object('name',NEW.name,'phone',NEW.phone,'source',NEW.source));
 INSERT INTO crm.lead_notice_deliveries(event_id,recipient_phone,conversation_id)
 SELECT event_key,r->>'phone',r->>'conversation_id' FROM jsonb_array_elements(cfg.recipients) r;
 RETURN NEW;
END $$;

-- The retiring worker can still wake during a rolling release; do not allow it
-- to enqueue a scheduled notice after the cutover has committed.
CREATE FUNCTION crm.guard_legacy_notice_schedule() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM crm.lead_notice_config c
            WHERE c.singleton AND c.enabled AND c.mode='leads' AND c.epoch=NEW.epoch)
 THEN RETURN NEW; END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER guard_legacy_notice_schedule BEFORE INSERT ON crm.lead_notice_events
 FOR EACH ROW WHEN (NEW.kind IN ('hourly','daily')) EXECUTE FUNCTION crm.guard_legacy_notice_schedule();

CREATE FUNCTION crm.queue_pasadia_notice() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE cfg crm.lead_notice_config; event_key text;
BEGIN
 SELECT * INTO cfg FROM crm.lead_notice_config WHERE singleton AND enabled AND mode='pasadia';
 IF NOT FOUND THEN RETURN NEW; END IF;
 -- A malformed historical roster must never block a registration or route
 -- a notice to just one of the two approved destinations.
 IF (SELECT count(DISTINCT recipient->>'phone')
     FROM jsonb_array_elements(cfg.recipients) recipient
     WHERE recipient->>'phone' ~ '^[+][1-9][0-9]{7,14}$') <> 2 THEN RETURN NEW; END IF;
 event_key := 'pasadia:' || NEW.id::text;
 INSERT INTO crm.lead_notice_events(id,epoch,kind,cutoff,payload)
 VALUES(event_key,cfg.epoch,'pasadia',NEW.created_at,
        jsonb_build_object('name',NEW.name,'phone','+' || NEW.phone,
                           'people',NEW.with_transport + NEW.without_transport));
 INSERT INTO crm.lead_notice_deliveries(event_id,recipient_phone,conversation_id)
 SELECT event_key,r->>'phone',r->>'conversation_id' FROM jsonb_array_elements(cfg.recipients) r;
 RETURN NEW;
END $$;
CREATE TRIGGER pasadia_notice_registration_insert AFTER INSERT ON crm.pasadia_registrations
 FOR EACH ROW EXECUTE FUNCTION crm.queue_pasadia_notice();
REVOKE ALL ON FUNCTION crm.guard_legacy_notice_schedule(), crm.queue_pasadia_notice() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.guard_legacy_notice_schedule(), crm.queue_pasadia_notice() TO jardines_crm_app;
