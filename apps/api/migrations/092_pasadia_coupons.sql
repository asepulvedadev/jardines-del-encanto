-- Existing registrations came from staff and did not prove a payment.
ALTER TABLE crm.pasadia_registrations
    ALTER COLUMN actor_id DROP NOT NULL,
    ADD COLUMN origin text NOT NULL DEFAULT 'crm',
    ADD COLUMN public_consent_at timestamptz,
    ADD COLUMN code uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    ADD COLUMN paid boolean NOT NULL DEFAULT false,
    ADD COLUMN version integer NOT NULL DEFAULT 1,
    ADD CONSTRAINT pasadia_registration_origin_check CHECK (
        (origin = 'crm' AND actor_id IS NOT NULL AND public_consent_at IS NULL)
        OR (origin = 'web' AND actor_id IS NULL AND public_consent_at IS NOT NULL)
    );
CREATE UNIQUE INDEX pasadia_web_request_once
    ON crm.pasadia_registrations(event_key, request_id) WHERE origin = 'web';

CREATE TABLE crm.pasadia_payment_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    registration_id bigint NOT NULL REFERENCES crm.pasadia_registrations(id),
    actor_id uuid NOT NULL REFERENCES crm.users(id),
    paid boolean NOT NULL,
    version integer NOT NULL CHECK (version > 1),
    recorded_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (registration_id, version)
);
GRANT UPDATE (paid, version) ON crm.pasadia_registrations TO jardines_crm_app;
GRANT INSERT ON crm.pasadia_payment_events TO jardines_crm_app;
GRANT USAGE ON SEQUENCE crm.pasadia_payment_events_id_seq TO jardines_crm_app;
