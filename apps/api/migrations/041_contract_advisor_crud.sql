-- Standalone after 040; independent of dormant dossier migration 039.
-- Operational archives are append-only and never alter the financial ledger.
CREATE TABLE crm.contract_customer_cancellations (
    contact_id uuid PRIMARY KEY REFERENCES crm.contacts(id),
    actor_id uuid NOT NULL REFERENCES crm.users(id),
    reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE crm.contract_sale_cancellations (
    sale_id uuid PRIMARY KEY REFERENCES crm.sales(id),
    actor_id uuid NOT NULL REFERENCES crm.users(id),
    reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE crm.contract_advisor_requests (
    request_id uuid PRIMARY KEY,
    actor_id uuid NOT NULL REFERENCES crm.users(id),
    contact_id uuid NOT NULL REFERENCES crm.contacts(id),
    sale_id uuid REFERENCES crm.sales(id),
    fingerprint text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE crm.contract_reviewed_inputs (
    sale_id uuid NOT NULL REFERENCES crm.sales(id),
    sale_version integer NOT NULL CHECK (sale_version > 0),
    actor_id uuid NOT NULL REFERENCES crm.users(id),
    contract_input jsonb NOT NULL CHECK (jsonb_typeof(contract_input) = 'object'),
    annex_document_id uuid REFERENCES crm.sale_documents(id),
    annex_start integer CHECK (annex_start >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(sale_id,sale_version),
    CHECK ((annex_document_id IS NULL) = (annex_start IS NULL))
);
CREATE TABLE crm.contract_customer_history (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contact_id uuid NOT NULL REFERENCES crm.contacts(id),
    actor_id uuid NOT NULL REFERENCES crm.users(id),
    body text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contract_customer_history_contact ON crm.contract_customer_history(contact_id,created_at);
REVOKE ALL ON crm.contract_customer_cancellations, crm.contract_sale_cancellations,
    crm.contract_advisor_requests, crm.contract_reviewed_inputs, crm.contract_customer_history FROM PUBLIC;
GRANT SELECT, INSERT ON crm.contract_customer_cancellations, crm.contract_sale_cancellations,
    crm.contract_advisor_requests, crm.contract_reviewed_inputs, crm.contract_customer_history TO jardines_crm_app;
