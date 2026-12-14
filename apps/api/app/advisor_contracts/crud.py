"""Owned operational mutations; immutable audit, original files and canonical ledger."""

import base64
import hashlib
from io import BytesIO
from uuid import UUID, uuid5

from fastapi import HTTPException
from psycopg.types.json import Jsonb
from pypdf import PdfReader, PdfWriter

from ..crm.models import ContactInput
from ..crm.services import capture_contact
from ..dossiers.files import inert_pages
from ..sales import contract_intake, contracts
from ..sales import services as sales
from ..sales.models import Document, SaleEdit
from . import services


def history(db, contact_id, actor, body):
    db.execute(
        "INSERT INTO crm.contract_customer_history(contact_id,actor_id,body) VALUES (%s,%s,%s)",
        (contact_id, actor["id"], body),
    )


def active_customer(db, contact_id, actor, *, lock=True):
    services.require_owner(db, contact_id, actor)
    contact = db.execute(
        "SELECT id,version FROM crm.contacts WHERE id=%s" + (" FOR UPDATE" if lock else ""),
        (contact_id,),
    ).fetchone()
    if services.cancellation(db, "customer", contact_id):
        raise HTTPException(409, "customer_cancelled")
    return contact


def owned_sale(db, sale_id, actor, *, active=True):
    # Authorization never returns PII; customer lock must always precede the sale lock.
    owned = db.execute(
        "SELECT s.contact_id FROM crm.sales s JOIN crm.contract_customer_owners o "
        "ON o.contact_id=s.contact_id WHERE s.id=%s AND (%s OR o.owner_id=%s)",
        (sale_id, actor["role"] == "admin", actor["id"]),
    ).fetchone()
    if owned is None:
        raise HTTPException(404, "sale_not_found")
    if active:
        active_customer(db, owned["contact_id"], actor)
    else:
        db.execute("SELECT id FROM crm.contacts WHERE id=%s FOR UPDATE", (owned["contact_id"],))
    row = sales.sale_row(db, sale_id, lock=True)
    if active and services.cancellation(db, "sale", sale_id):
        raise HTTPException(409, "contract_cancelled")
    return row


def request(db, operation, target, data, actor):
    """Serialise request IDs without serialising another owner's response first."""
    key = int.from_bytes(hashlib.sha256(data.request_id.bytes).digest()[:8], signed=True)
    db.execute("SELECT pg_advisory_xact_lock(%s)", (key,))
    fingerprint = sales.request_fingerprint(operation, target, data)
    previous = db.execute(
        "SELECT actor_id,contact_id,sale_id,fingerprint FROM crm.contract_advisor_requests "
        "WHERE request_id=%s",
        (data.request_id,),
    ).fetchone()
    from ..sales.deletion import require_live_request

    require_live_request(db, data.request_id)
    if previous:
        if previous["actor_id"] != actor["id"]:
            raise HTTPException(404, "customer_not_found")
        services.require_owner(db, previous["contact_id"], actor)
        if previous["fingerprint"] != fingerprint:
            raise HTTPException(409, "idempotency_conflict")
    return fingerprint, previous


def record(db, data, fingerprint, contact_id, actor, sale_id=None):
    db.execute(
        "INSERT INTO crm.contract_advisor_requests(request_id,actor_id,contact_id,sale_id,fingerprint) "
        "VALUES (%s,%s,%s,%s,%s)",
        (data.request_id, actor["id"], contact_id, sale_id, fingerprint),
    )


def create_customer(db, data, actor):
    fingerprint, previous = request(db, "advisor-customer-create", UUID(int=0), data, actor)
    if previous:
        return services.detail(db, previous["contact_id"], actor, snapshot=False)
    contact, _, created = capture_contact(
        db, ContactInput(name=data.name, phone=data.phone, source="in_person"), include_created=True
    )
    if (
        not created
        and db.execute(
            "SELECT 1 FROM crm.contract_customer_owners WHERE contact_id=%s", (contact["id"],)
        ).fetchone()
    ):
        raise HTTPException(409, "customer_not_available")
    services.intake_ownership(actor)(db, contact["id"], created, replay=False)
    active_customer(db, contact["id"], actor)
    db.execute(
        "INSERT INTO crm.customer_profiles(contact_id,display_name,notes) VALUES (%s,%s,%s) "
        "ON CONFLICT(contact_id) DO NOTHING",
        (contact["id"], data.name, data.notes),
    )
    history(db, contact["id"], actor, "Cliente registrado en la cartera del asesor.")
    record(db, data, fingerprint, contact["id"], actor)
    return services.detail(db, contact["id"], actor, snapshot=False)


def edit_customer(db, contact_id, data, actor):
    active_customer(db, contact_id, actor)
    result = sales.edit_customer(db, contact_id, data, actor, require_sale=False)
    history(
        db, contact_id, actor, "Información del cliente actualizada; datos de origen conservados."
    )
    return result


def cancel_customer(db, contact_id, data, actor):
    services.require_owner(db, contact_id, actor)
    fingerprint, previous = request(db, "advisor-customer-cancel", contact_id, data, actor)
    if previous:
        return services.detail(db, contact_id, actor, snapshot=False)
    contact = active_customer(db, contact_id, actor)
    if contact["version"] != data.version:
        raise HTTPException(409, "contact_version_conflict")
    # Customer lock prevents racing new contracts; lock the sales in canonical order.
    rows = db.execute(
        "SELECT id FROM crm.sales WHERE contact_id=%s ORDER BY id FOR UPDATE", (contact_id,)
    ).fetchall()
    db.execute(
        "INSERT INTO crm.contract_customer_cancellations(contact_id,actor_id,reason) VALUES (%s,%s,%s)",
        (contact_id, actor["id"], data.reason),
    )
    db.execute("UPDATE crm.contacts SET version=version+1 WHERE id=%s", (contact_id,))
    body = f"Cliente archivado en el CRM: {data.reason}. Sin eliminar pagos, contratos ni liberar lotes."
    history(db, contact_id, actor, body)
    for row in rows:
        sales.history(db, row["id"], actor, body)
    record(db, data, fingerprint, contact_id, actor)
    return services.detail(db, contact_id, actor, snapshot=False)


def cancel_sale(db, sale_id, data, actor):
    # Ownership is checked before request identity or replay serialization.
    services.require_sale_owner(db, sale_id, actor)
    fingerprint, previous = request(db, "advisor-sale-cancel", sale_id, data, actor)
    if previous:
        return services.sale_view(db, sale_id)
    row = owned_sale(db, sale_id, actor)
    if services.cancellation(db, "sale", sale_id):
        raise HTTPException(409, "contract_cancelled")
    sales.require_version(row, data.version)
    db.execute(
        "INSERT INTO crm.contract_sale_cancellations(sale_id,actor_id,reason) VALUES (%s,%s,%s)",
        (sale_id, actor["id"], data.reason),
    )
    sales.advance(
        db,
        sale_id,
        actor,
        f"Contrato archivado en el CRM: {data.reason}. Sin eliminar pagos, deuda ni liberar el lote.",
    )
    record(db, data, fingerprint, row["contact_id"], actor, sale_id)
    return services.sale_view(db, sale_id)


def metadata(db, sale_id):
    return db.execute(
        "SELECT contract_input,annex_document_id,annex_start FROM crm.contract_reviewed_inputs "
        "WHERE sale_id=%s ORDER BY sale_version DESC LIMIT 1",
        (sale_id,),
    ).fetchone()


def save_input(db, sale, data, actor, annex=None):
    # Whitelist the canonical reviewed fields. Intake attachments must never enter JSON.
    reviewed = {
        key: value
        for key, value in data.model_dump(mode="json").items()
        if key in contracts.ContractInput.model_fields
    }
    reviewed.update(sale_id=str(sale["id"]), version=sale["version"])
    db.execute(
        "INSERT INTO crm.contract_reviewed_inputs(sale_id,sale_version,actor_id,contract_input,"
        "annex_document_id,annex_start) VALUES (%s,%s,%s,%s,%s,%s)",
        (
            sale["id"],
            sale["version"],
            actor["id"],
            Jsonb(reviewed),
            annex["annex_document_id"] if annex else None,
            annex["annex_start"] if annex else None,
        ),
    )


def create_intake(db, data, actor):
    fingerprint, recorded = request(db, "contract-intake", UUID(int=0), data, actor)
    # Canonical intake keeps its historical response and request fingerprint unchanged.
    # Preflight replay ownership before the canonical helper can inspect replayed sale PII.
    previous = db.execute(
        "SELECT s.contact_id FROM crm.sale_requests r JOIN crm.sales s ON s.id=r.sale_id "
        "WHERE r.request_id=%s",
        (data.request_id,),
    ).fetchone()
    if previous:
        services.require_owner(db, previous["contact_id"], actor)
    sale = contract_intake.create(db, data, actor, ownership=services.intake_ownership(actor))
    if metadata(db, sale["id"]) is None and previous is None:
        annex = None
        if data.identity_front:
            packet = db.execute(
                "SELECT id FROM crm.sale_documents WHERE sale_id=%s AND filename=%s",
                (sale["id"], f"expediente-M{sale['block']}-L{sale['lot']}.pdf"),
            ).fetchone()
            original = db.execute(
                "SELECT content FROM crm.sale_documents WHERE sale_id=%s AND filename=%s",
                (sale["id"], f"contrato-M{sale['block']}-L{sale['lot']}-sin-firma.pdf"),
            ).fetchone()
            annex = {
                "annex_document_id": packet["id"],
                "annex_start": len(PdfReader(BytesIO(bytes(original["content"]))).pages),
            }
        save_input(db, sale, data, actor, annex)
    if recorded is None:
        record(db, data, fingerprint, sale["contact_id"], actor, sale["id"])
    return sale


def legacy_annex(db, sale):
    """Recover only a verified existing intake packet boundary; never guess identity fields."""
    packet = db.execute(
        "SELECT id,content FROM crm.sale_documents WHERE sale_id=%s AND filename=%s "
        "ORDER BY created_at,id LIMIT 1",
        (sale["id"], f"expediente-M{sale['block']}-L{sale['lot']}.pdf"),
    ).fetchone()
    if packet is None:
        return None
    original = db.execute(
        "SELECT content FROM crm.sale_documents WHERE sale_id=%s AND filename=%s "
        "ORDER BY created_at,id LIMIT 1",
        (sale["id"], f"contrato-M{sale['block']}-L{sale['lot']}-sin-firma.pdf"),
    ).fetchone()
    if original is None:
        raise HTTPException(409, "contract_revision_unavailable")
    pages = PdfReader(BytesIO(bytes(original["content"]))).pages
    packet_pages = PdfReader(BytesIO(bytes(packet["content"]))).pages
    if len(packet_pages) <= len(pages) or any(
        page.extract_text() != packet_pages[index].extract_text()
        for index, page in enumerate(pages)
    ):
        raise HTTPException(409, "contract_revision_unavailable")
    return {"contract_input": None, "annex_document_id": packet["id"], "annex_start": len(pages)}


def revision_terms(db, sale_id, data, actor, *, check_version=True):
    row = owned_sale(db, sale_id, actor)
    if data.sale_id != sale_id:
        raise HTTPException(409, "contract_terms_mismatch")
    if check_version:
        sales.require_version(row, data.version)
    lot = contracts.resolve_lot(data)
    if (lot["block"], lot["lot"]) != (row["block"], row["lot"]):
        raise HTTPException(409, "contract_terms_mismatch")
    current = sales.view(db, sale_id, row)
    if row["terms_pending"]:
        raise HTTPException(409, "contract_revision_unavailable")
    plan = contracts.calculate_plan(data)
    changed = not services.plan_matches_sale(current, plan)
    if changed and not services.terms_editable(current):
        raise HTTPException(409, "sale_terms_locked")
    prior = metadata(db, sale_id)
    if prior is None:
        prior = legacy_annex(db, current)
    if not services.terms_editable(current):
        reservation = services.known_reservation_amount(current, prior)
        if reservation is not None and data.reservation_amount != reservation:
            raise HTTPException(409, "sale_terms_locked")
    if services.reviewed_matches_sale(current, prior) and not services.terms_editable(current):
        old = prior["contract_input"]
        if any(
            old.get(k) != data.model_dump(mode="json").get(k)
            for k in (
                "list_price",
                "discount",
                "reservation_amount",
                "contract_date",
                "initial_due_date",
                "first_installment_date",
                "installment_count",
            )
        ):
            raise HTTPException(409, "sale_terms_locked")
    return row, lot, plan, changed, prior


def preview(db, sale_id, data, actor):
    _, lot, plan, _, _ = revision_terms(db, sale_id, data, actor)
    return {
        "plan": plan,
        "lot": lot,
        "template_version": contracts.TEMPLATE_VERSION,
        "pdf_base64": base64.b64encode(contracts.render_pdf(data, lot, plan)).decode(),
    }


def append_original_annexes(db, sale, original, data, actor, contract_document_id):
    if original is None or original["annex_document_id"] is None:
        return sale
    packet = db.execute(
        "SELECT content FROM crm.sale_documents WHERE id=%s AND sale_id=%s",
        (original["annex_document_id"], sale["id"]),
    ).fetchone()
    # Reuse the exact new canonical PDF, including the post-financial-edit version
    # in its reference checksum; never re-render from a stale input version.
    contract = db.execute(
        "SELECT content FROM crm.sale_documents WHERE sale_id=%s AND id=%s",
        (sale["id"], contract_document_id),
    ).fetchone()
    content = bytes(contract["content"])
    writer = PdfWriter()
    inert_pages(writer, content)
    source = PdfReader(BytesIO(bytes(packet["content"])))
    suffix = PdfWriter()
    for page in list(source.pages)[original["annex_start"] :]:
        suffix.add_page(page)
    suffix_bytes = BytesIO()
    suffix.write(suffix_bytes)
    inert_pages(writer, suffix_bytes.getvalue())
    output = BytesIO()
    writer.write(output)
    return sales.document(
        db,
        sale["id"],
        Document(
            request_id=uuid5(data.request_id, "revision-packet"),
            version=sale["version"],
            kind="contract",
            filename=f"expediente-M{sale['block']}-L{sale['lot']}-revision.pdf",
            mime_type="application/pdf",
            data_base64=base64.b64encode(output.getvalue()).decode(),
        ),
        actor,
    )


def revise(db, sale_id, data, actor):
    # Keep request advisory locks outside contact/sale row locks consistently with intake.
    services.require_sale_owner(db, sale_id, actor)
    fingerprint, previous = request(db, "advisor-contract-revision", sale_id, data, actor)
    if previous:
        owned_sale(db, sale_id, actor)
        return services.sale_view(db, sale_id)
    row, _, plan, changed, prior = revision_terms(db, sale_id, data, actor)
    if changed:
        current = sales.edit(
            db,
            sale_id,
            SaleEdit(
                version=row["version"],
                agreed_price=plan["agreed_price"],
                initial_amount=plan["initial_amount"],
                initial_due_date=plan["initial_due_date"],
                installments=plan["installments"],
            ),
            actor,
        )
    else:
        current = sales.view(db, sale_id, row)
    nested = contracts.ContractCreate(
        **{
            **data.model_dump(mode="json"),
            "version": current["version"],
            "request_id": uuid5(data.request_id, "revision-contract"),
        }
    )
    existing_ids = {doc["id"] for doc in current["documents"]}
    sale = contracts.create_contract(db, row["contact_id"], nested, actor)
    generated = next(doc for doc in sale["documents"] if doc["id"] not in existing_ids)
    sale = append_original_annexes(db, sale, prior, data, actor, generated["id"])
    save_input(db, sale, data, actor, prior)
    record(db, data, fingerprint, row["contact_id"], actor, sale_id)
    return services.sale_view(db, sale_id)
