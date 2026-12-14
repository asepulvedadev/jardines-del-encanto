CREATE TABLE crm.standalone_receipts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    actor_id uuid NOT NULL REFERENCES crm.users(id),
    request_id uuid NOT NULL,
    fingerprint text NOT NULL,
    snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
    pdf_sha256 text NOT NULL UNIQUE CHECK (pdf_sha256 ~ '^[0-9a-f]{64}$'),
    pdf bytea NOT NULL CHECK (octet_length(pdf) BETWEEN 1 AND 2097152),
    linked_at timestamptz,
    sale_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(actor_id, request_id),
    CHECK ((linked_at IS NULL) = (sale_id IS NULL))
);
-- Deliberately keep the sale ID as a historical pointer if the contract is deleted.
-- A consumed receipt must never become available again.
CREATE INDEX standalone_receipts_actor_number ON crm.standalone_receipts(actor_id, number DESC);
REVOKE ALL ON crm.standalone_receipts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE (linked_at, sale_id) ON crm.standalone_receipts TO jardines_crm_app;
GRANT USAGE, SELECT ON SEQUENCE crm.standalone_receipts_number_seq TO jardines_crm_app;
