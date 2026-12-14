-- Independent of dossier registration (039); no existing customer is assigned or backfilled.
ALTER TABLE crm.users DROP CONSTRAINT users_role_check;
ALTER TABLE crm.users ADD CONSTRAINT users_role_check
    CHECK (role IN ('admin', 'advisor', 'contracts_advisor'));

CREATE TABLE crm.contract_customer_owners (
    contact_id uuid PRIMARY KEY REFERENCES crm.contacts(id),
    owner_id uuid NOT NULL REFERENCES crm.users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contract_customer_owner ON crm.contract_customer_owners(owner_id, created_at DESC);
REVOKE ALL ON crm.contract_customer_owners FROM PUBLIC;
-- There is deliberately no runtime reassignment, delete, or update privilege.
GRANT SELECT, INSERT ON crm.contract_customer_owners TO jardines_crm_app;
