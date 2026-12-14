-- Explicit application-only erasure of one contract aggregate. No customer deletion.
-- Retired opaque operation IDs prevent stale requests from recreating erased contracts.
CREATE TABLE crm.contract_retired_requests (request_id uuid PRIMARY KEY);
CREATE TABLE crm.contract_retired_sources (source_key_hash char(64) PRIMARY KEY);
CREATE TABLE crm.contract_deletions (
    request_id uuid PRIMARY KEY,
    actor_id uuid NOT NULL REFERENCES crm.users(id),
    sale_id uuid NOT NULL,
    expected_version integer NOT NULL CHECK (expected_version > 0)
);
REVOKE ALL ON crm.contract_retired_requests,crm.contract_retired_sources,crm.contract_deletions FROM PUBLIC;
GRANT SELECT ON crm.contract_retired_requests,crm.contract_retired_sources TO jardines_crm_app;

CREATE FUNCTION crm.delete_contract(p_sale uuid,p_actor uuid,p_version integer,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    v_role text;
    v_contact uuid;
    v_sale crm.sales%ROWTYPE;
    v_previous crm.contract_deletions%ROWTYPE;
    v_dossiers uuid[] := ARRAY[]::uuid[];
BEGIN
    SELECT role INTO v_role FROM crm.users WHERE id=p_actor AND enabled FOR SHARE;
    IF v_role IS NULL OR v_role NOT IN ('admin','contracts_advisor') THEN
        RAISE EXCEPTION 'sale_not_found';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,9180142));
    SELECT * INTO v_previous FROM crm.contract_deletions WHERE request_id=p_request;
    IF FOUND THEN
        IF v_previous.actor_id <> p_actor THEN RAISE EXCEPTION 'sale_not_found'; END IF;
        IF v_previous.sale_id <> p_sale OR v_previous.expected_version <> p_version THEN
            RAISE EXCEPTION 'idempotency_conflict';
        END IF;
        RETURN jsonb_build_object('id',p_sale,'deleted',true,'lot_released',true);
    END IF;
    SELECT contact_id INTO v_contact FROM crm.sales WHERE id=p_sale;
    IF v_contact IS NULL THEN RAISE EXCEPTION 'sale_not_found'; END IF;
    -- Same customer-before-sale order as adviser revision and contract intake.
    PERFORM 1 FROM crm.contacts WHERE id=v_contact FOR UPDATE;
    SELECT * INTO v_sale FROM crm.sales WHERE id=p_sale FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'sale_not_found'; END IF;
    IF v_role <> 'admin' AND NOT EXISTS (
        SELECT 1 FROM crm.contract_customer_owners WHERE contact_id=v_contact AND owner_id=p_actor
    ) THEN RAISE EXCEPTION 'sale_not_found'; END IF;
    IF v_sale.version <> p_version THEN RAISE EXCEPTION 'sale_version_conflict'; END IF;

    INSERT INTO crm.contract_retired_requests(request_id)
        SELECT request_id FROM crm.sale_requests WHERE sale_id=p_sale
        UNION SELECT request_id FROM crm.contract_advisor_requests WHERE sale_id=p_sale
        ON CONFLICT DO NOTHING;
    IF v_sale.import_source_key IS NOT NULL THEN
        INSERT INTO crm.contract_retired_sources(source_key_hash)
        VALUES(encode(sha256(convert_to(v_sale.import_source_key,'UTF8')),'hex'))
        ON CONFLICT DO NOTHING;
    END IF;
    -- Dossiers may be absent in production; never enable their dormant schema here.
    IF to_regclass('crm.customer_dossiers') IS NOT NULL THEN
        SELECT coalesce(array_agg(id),ARRAY[]::uuid[]) INTO v_dossiers
            FROM crm.customer_dossiers WHERE sale_id=p_sale;
        INSERT INTO crm.contract_retired_requests(request_id)
            SELECT request_id FROM crm.dossier_requests
            WHERE result->>'id'=p_sale::text OR result->>'sale_id'=p_sale::text
                OR result->>'id'=ANY(v_dossiers::text[])
            UNION SELECT request_id FROM crm.dossier_links
            WHERE dossier_id=ANY(v_dossiers) AND request_id IS NOT NULL
            ON CONFLICT DO NOTHING;
        DELETE FROM crm.dossier_requests
            WHERE result->>'id'=p_sale::text OR result->>'sale_id'=p_sale::text
                OR result->>'id'=ANY(v_dossiers::text[]);
        DELETE FROM crm.customer_dossiers WHERE sale_id=p_sale;
    END IF;
    DELETE FROM crm.contract_reviewed_inputs WHERE sale_id=p_sale;
    DELETE FROM crm.contract_advisor_requests WHERE sale_id=p_sale;
    DELETE FROM crm.contract_sale_cancellations WHERE sale_id=p_sale;
    -- No broad cascades: a foreign sale referencing these documents must roll back.
    DELETE FROM crm.sale_documents WHERE sale_id=p_sale;
    DELETE FROM crm.sale_payments WHERE sale_id=p_sale;
    DELETE FROM crm.sale_installments WHERE sale_id=p_sale;
    DELETE FROM crm.sale_history WHERE sale_id=p_sale;
    DELETE FROM crm.sale_requests WHERE sale_id=p_sale;
    DELETE FROM crm.sales WHERE id=p_sale;
    INSERT INTO crm.contract_deletions(request_id,actor_id,sale_id,expected_version)
        VALUES(p_request,p_actor,p_sale,p_version);
    RETURN jsonb_build_object('id',p_sale,'deleted',true,'lot_released',true);
END
$$;
REVOKE ALL ON FUNCTION crm.delete_contract(uuid,uuid,integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.delete_contract(uuid,uuid,integer,uuid) TO jardines_crm_app;
