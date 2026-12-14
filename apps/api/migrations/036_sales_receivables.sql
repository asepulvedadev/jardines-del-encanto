-- Explicit migration only. Sales are independent of drawing occurrences and pipeline stages.
CREATE TABLE crm.sales (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    contact_id uuid NOT NULL REFERENCES crm.contacts(id),
    block varchar(32) NOT NULL CHECK (block ~ '^[A-Z0-9-]+$'),
    lot varchar(32) NOT NULL CHECK (lot ~ '^[A-Z0-9-]+$'),
    agreed_price bigint NOT NULL CHECK (agreed_price BETWEEN 1 AND 1000000000000),
    initial_amount bigint NOT NULL CHECK (initial_amount BETWEEN 1 AND agreed_price),
    initial_due_date date NOT NULL,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (block, lot)
);
CREATE INDEX sales_contact ON crm.sales(contact_id, created_at);
CREATE TABLE crm.sale_installments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id uuid NOT NULL REFERENCES crm.sales(id),
    position integer NOT NULL CHECK (position >= 0),
    due_date date NOT NULL,
    amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 1000000000000),
    UNIQUE (sale_id, id),
    UNIQUE (sale_id, position)
);
CREATE TABLE crm.sale_payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id uuid NOT NULL REFERENCES crm.sales(id),
    amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 1000000000000),
    paid_on date NOT NULL,
    kind text NOT NULL CHECK (kind IN ('initial', 'installment')),
    installment_id uuid,
    reference varchar(160) NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((kind = 'initial' AND installment_id IS NULL)
        OR (kind = 'installment' AND installment_id IS NOT NULL)),
    FOREIGN KEY (sale_id, installment_id) REFERENCES crm.sale_installments(sale_id, id),
    UNIQUE (sale_id, id)
);
CREATE INDEX sale_payments_sale ON crm.sale_payments(sale_id, created_at);
CREATE TABLE crm.sale_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id uuid NOT NULL REFERENCES crm.sales(id),
    kind text NOT NULL CHECK (kind IN ('contract', 'receipt')),
    filename varchar(120) NOT NULL,
    mime_type text NOT NULL CHECK (mime_type IN ('application/pdf','image/png','image/jpeg')),
    size integer NOT NULL CHECK (size BETWEEN 1 AND 5242880),
    content bytea NOT NULL CHECK (octet_length(content) = size),
    payment_id uuid,
    signed_on date,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((kind = 'contract' AND payment_id IS NULL)
        OR (kind = 'receipt' AND payment_id IS NOT NULL AND signed_on IS NULL)),
    FOREIGN KEY (sale_id, payment_id) REFERENCES crm.sale_payments(sale_id, id)
);
CREATE INDEX sale_documents_sale ON crm.sale_documents(sale_id, created_at);
CREATE TABLE crm.sale_history (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id uuid NOT NULL REFERENCES crm.sales(id),
    actor_id uuid NOT NULL REFERENCES crm.users(id),
    body varchar(2000) NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sale_history_sale ON crm.sale_history(sale_id, created_at);
CREATE TABLE crm.sale_requests (
    request_id uuid PRIMARY KEY,
    fingerprint char(64) NOT NULL,
    sale_id uuid NOT NULL REFERENCES crm.sales(id),
    created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON crm.sales, crm.sale_installments, crm.sale_payments,
    crm.sale_documents, crm.sale_history, crm.sale_requests FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON crm.sales TO jardines_crm_app;
GRANT SELECT, INSERT, DELETE ON crm.sale_installments TO jardines_crm_app;
GRANT SELECT, INSERT ON crm.sale_payments, crm.sale_documents,
    crm.sale_history, crm.sale_requests TO jardines_crm_app;
