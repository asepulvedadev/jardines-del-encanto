CREATE TABLE crm.pasadia_registrations (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_key text NOT NULL CHECK (event_key = 'acacias-2026-12-20'),
    actor_id uuid NOT NULL REFERENCES crm.users(id),
    request_id uuid NOT NULL,
    name varchar(120) NOT NULL CHECK (char_length(trim(name)) >= 2),
    phone varchar(12) NOT NULL CHECK (phone ~ '^573[0-9]{9}$'),
    with_transport smallint NOT NULL CHECK (with_transport >= 0),
    without_transport smallint NOT NULL CHECK (without_transport >= 0),
    total integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (with_transport + without_transport BETWEEN 1 AND 50),
    CHECK (total = with_transport * 80000 + without_transport * 40000),
    UNIQUE (event_key, phone),
    UNIQUE (event_key, actor_id, request_id)
);

CREATE INDEX pasadia_registration_owner ON crm.pasadia_registrations(event_key, actor_id);
GRANT SELECT, INSERT ON crm.pasadia_registrations TO jardines_crm_app;
GRANT USAGE ON SEQUENCE crm.pasadia_registrations_id_seq TO jardines_crm_app;
