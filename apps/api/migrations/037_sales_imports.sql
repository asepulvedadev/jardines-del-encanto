-- Source-ledger uncertainty is explicit; normal API inputs remain strictly complete.
ALTER TABLE crm.contacts ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE crm.sales
    ADD COLUMN terms_pending boolean NOT NULL DEFAULT false,
    ADD COLUMN opening_paid bigint NOT NULL DEFAULT 0 CHECK (opening_paid BETWEEN 0 AND agreed_price),
    ADD COLUMN import_source_key text UNIQUE,
    ADD COLUMN import_metadata jsonb,
    ALTER COLUMN initial_amount DROP NOT NULL,
    ALTER COLUMN initial_due_date DROP NOT NULL,
    ADD CONSTRAINT sales_complete_terms CHECK (
        terms_pending OR (initial_amount IS NOT NULL AND initial_due_date IS NOT NULL)
    );
