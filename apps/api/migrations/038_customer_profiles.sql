-- Customer display data is separate from original acquisition and source-ledger identity.
CREATE TABLE crm.customer_profiles (
    contact_id uuid PRIMARY KEY REFERENCES crm.contacts(id),
    display_name varchar(120) NOT NULL CHECK (length(btrim(display_name)) > 0),
    notes varchar(2000) NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON crm.customer_profiles FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON crm.customer_profiles TO jardines_crm_app;
