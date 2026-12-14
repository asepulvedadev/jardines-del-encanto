"""Transactional sales ledger; purchase status and balances are derived, never set by clients."""

import base64
import binascii
import hashlib
import json
from io import BytesIO

from fastapi import HTTPException
from psycopg.types.json import Jsonb
from pypdf import PdfReader
from pypdf.errors import PyPdfError

from .models import today

DOCUMENT_COLUMNS = "id, kind, filename, mime_type, size, payment_id, signed_on, created_at"


def require_contact(db, contact_id):
    if not db.execute("SELECT id FROM crm.contacts WHERE id=%s", (contact_id,)).fetchone():
        raise HTTPException(404, "contact_not_found")


def sale_row(db, sale_id, *, lock=False):
    row = db.execute(
        "SELECT id, contact_id, block, lot, agreed_price, initial_amount, initial_due_date, "
        "version, terms_pending, opening_paid, import_source_key, import_metadata "
        "FROM crm.sales WHERE id=%s" + (" FOR UPDATE" if lock else ""),
        (sale_id,),
    ).fetchone()
    if not row:
        raise HTTPException(404, "sale_not_found")
    return row


def view(db, sale_id, row=None):
    sale = dict(row or sale_row(db, sale_id))
    installments = db.execute(
        "SELECT id, due_date, amount FROM crm.sale_installments WHERE sale_id=%s ORDER BY position",
        (sale_id,),
    ).fetchall()
    payments = db.execute(
        "SELECT id, amount, paid_on, kind, installment_id, reference, created_at "
        "FROM crm.sale_payments WHERE sale_id=%s ORDER BY created_at, id",
        (sale_id,),
    ).fetchall()
    documents = db.execute(
        f"SELECT {DOCUMENT_COLUMNS} FROM crm.sale_documents WHERE sale_id=%s ORDER BY created_at, id",
        (sale_id,),
    ).fetchall()
    history = db.execute(
        "SELECT h.id, h.body, h.created_at, u.username AS actor_username "
        "FROM crm.sale_history h LEFT JOIN crm.users u ON u.id=h.actor_id "
        "WHERE h.sale_id=%s ORDER BY h.created_at, h.id",
        (sale_id,),
    ).fetchall()
    return financials(sale, installments, payments, documents, history)


def financials(sale, installments, payments, documents, history=None):
    initial_paid = sum(payment["amount"] for payment in payments if payment["kind"] == "initial")
    opening_paid = sale.get("opening_paid", 0)
    # Historical source totals are unallocated until an administrator confirms their destination.
    if (sale.get("import_metadata") or {}).get("opening_initial_confirmed") is True:
        initial_paid += opening_paid
    paid_total = opening_paid + sum(payment["amount"] for payment in payments)
    initial_balance = (
        None if sale["initial_amount"] is None else sale["initial_amount"] - initial_paid
    )
    current_date = today()
    overdue = (
        initial_balance
        if initial_balance is not None
        and sale["initial_due_date"] is not None
        and sale["initial_due_date"] < current_date
        else 0
    )
    if sale.get("terms_pending"):
        sale["overdue_incomplete"] = True
    by_installment = {}
    for payment in payments:
        if payment["installment_id"] is not None:
            key = payment["installment_id"]
            by_installment[key] = by_installment.get(key, 0) + payment["amount"]
    for item in installments:
        paid = by_installment.get(item["id"], 0)
        balance = item["amount"] - paid
        past_due = balance > 0 and item["due_date"] < current_date
        if past_due:
            overdue += balance
        item.update(
            paid_amount=paid,
            balance=balance,
            status="paid"
            if balance == 0
            else "overdue"
            if past_due
            else "partial"
            if paid
            else "pending",
        )
    purchased = (
        not sale.get("terms_pending")
        and initial_balance == 0
        and any(doc["kind"] == "contract" and doc["signed_on"] is not None for doc in documents)
    )
    sale.update(
        status="purchased" if purchased else "reserved",
        initial_paid=initial_paid,
        initial_balance=initial_balance,
        paid_total=paid_total,
        balance=sale["agreed_price"] - paid_total,
        overdue_total=overdue,
        installments=installments,
        payments=payments,
        documents=documents,
        history=history or [],
    )
    return sale


def contact_sales(db, contact_id):
    # A coherent snapshot across child tables prevents transient mixed balances on reads.
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
    require_contact(db, contact_id)
    ids = db.execute(
        "SELECT id FROM crm.sales WHERE contact_id=%s ORDER BY created_at, id", (contact_id,)
    ).fetchall()
    sales = [view(db, row["id"]) for row in ids]
    return {
        "sales": sales,
        "summary": {
            "agreed_total": sum(sale["agreed_price"] for sale in sales),
            "paid_total": sum(sale["paid_total"] for sale in sales),
            "balance": sum(sale["balance"] for sale in sales),
            "overdue_total": sum(sale["overdue_total"] for sale in sales),
            **({"overdue_incomplete": True} if any(s.get("terms_pending") for s in sales) else {}),
        },
    }


def request_fingerprint(operation, target, data):
    # Version is concurrency metadata, not business identity: refreshes must not duplicate retries.
    identity = data.model_dump(mode="json", exclude={"version"})
    if operation in ("contract-intake", "contract-create"):
        # Preserve already persisted retry keys across optional contract extensions.
        if identity.get("reservation_amount") == 500000:
            identity.pop("reservation_amount")
        for key in ("identity_front", "identity_back"):
            if identity.get(key) is None:
                identity.pop(key, None)
    payload = json.dumps(
        [operation, str(target), identity],
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(payload.encode()).hexdigest()


def replay(db, operation, target, data):
    # Serialize identical request IDs before row locks, including first-sale creation.
    # Hash collisions only serialize unrelated requests; they do not change their identity.
    key = int.from_bytes(hashlib.sha256(data.request_id.bytes).digest()[:8], signed=True)
    db.execute("SELECT pg_advisory_xact_lock(%s)", (key,))
    fingerprint = request_fingerprint(operation, target, data)
    previous = db.execute(
        "SELECT fingerprint, sale_id FROM crm.sale_requests WHERE request_id=%s", (data.request_id,)
    ).fetchone()
    from ..sales.deletion import require_live_request

    require_live_request(db, data.request_id)
    if previous:
        if previous["fingerprint"] != fingerprint:
            raise HTTPException(409, "idempotency_conflict")
        row = sale_row(db, previous["sale_id"], lock=True)
        return fingerprint, view(db, previous["sale_id"], row)
    return fingerprint, None


def record_request(db, data, fingerprint, sale_id):
    db.execute(
        "INSERT INTO crm.sale_requests(request_id, fingerprint, sale_id) VALUES (%s,%s,%s)",
        (data.request_id, fingerprint, sale_id),
    )


def history(db, sale_id, admin, body):
    db.execute(
        "INSERT INTO crm.sale_history(sale_id, actor_id, body) VALUES (%s,%s,%s)",
        (sale_id, admin["id"], body),
    )


def replace_installments(db, sale_id, installments):
    # Only permitted before payments or a signed contract; FK constraints provide defense in depth.
    db.execute("DELETE FROM crm.sale_installments WHERE sale_id=%s", (sale_id,))
    for position, item in enumerate(installments):
        db.execute(
            "INSERT INTO crm.sale_installments(sale_id, position, due_date, amount) VALUES (%s,%s,%s,%s)",
            (sale_id, position, item.due_date, item.amount),
        )


def create(db, contact_id, data, admin):
    fingerprint, previous = replay(db, "create", contact_id, data)
    if previous is not None:
        return previous
    require_contact(db, contact_id)
    sale_id = db.execute(
        "INSERT INTO crm.sales(contact_id, block, lot, agreed_price, initial_amount, initial_due_date) "
        "VALUES (%s,%s,%s,%s,%s,%s) RETURNING id",
        (
            contact_id,
            data.block,
            data.lot,
            data.agreed_price,
            data.initial_amount,
            data.initial_due_date,
        ),
    ).fetchone()["id"]
    replace_installments(db, sale_id, data.installments)
    history(db, sale_id, admin, "Reserva registrada; condiciones de pago definidas.")
    record_request(db, data, fingerprint, sale_id)
    return view(db, sale_id)


def require_version(row, version):
    if row["version"] != version:
        raise HTTPException(409, "sale_version_conflict")


def advance(db, sale_id, admin, body):
    db.execute("UPDATE crm.sales SET version=version+1 WHERE id=%s", (sale_id,))
    history(db, sale_id, admin, body)
    return view(db, sale_id)


def edit(db, sale_id, data, admin):
    row = sale_row(db, sale_id, lock=True)
    if row["terms_pending"]:
        raise HTTPException(409, "sale_terms_pending")
    require_version(row, data.version)
    if (
        row["opening_paid"] > 0
        or db.execute(
            "SELECT 1 FROM crm.sale_payments WHERE sale_id=%s LIMIT 1", (sale_id,)
        ).fetchone()
        or db.execute(
            "SELECT 1 FROM crm.sale_documents WHERE sale_id=%s AND signed_on IS NOT NULL LIMIT 1",
            (sale_id,),
        ).fetchone()
    ):
        raise HTTPException(409, "sale_terms_locked")
    db.execute(
        "UPDATE crm.sales SET agreed_price=%s, initial_amount=%s, initial_due_date=%s WHERE id=%s",
        (data.agreed_price, data.initial_amount, data.initial_due_date, sale_id),
    )
    replace_installments(db, sale_id, data.installments)
    return advance(db, sale_id, admin, "Condiciones de pago actualizadas antes de firma o abonos.")


def payment(db, sale_id, data, admin):
    fingerprint, previous = replay(db, "payment", sale_id, data)
    if previous is not None:
        return previous
    row = sale_row(db, sale_id, lock=True)
    if row["terms_pending"]:
        raise HTTPException(409, "sale_terms_pending")
    require_version(row, data.version)
    sale = view(db, sale_id, row)
    if data.kind == "initial":
        remaining = sale["initial_balance"]
    else:
        installment = next(
            (item for item in sale["installments"] if item["id"] == data.installment_id), None
        )
        if installment is None:
            raise HTTPException(422, "invalid_installment")
        if sale["initial_balance"] > 0:
            raise HTTPException(409, "initial_payment_required")
        remaining = installment["balance"]
    if data.amount > remaining or data.amount > sale["balance"]:
        raise HTTPException(422, "payment_exceeds_balance")
    db.execute(
        "INSERT INTO crm.sale_payments(sale_id, amount, paid_on, kind, installment_id, reference) "
        "VALUES (%s,%s,%s,%s,%s,%s)",
        (sale_id, data.amount, data.paid_on, data.kind, data.installment_id, data.reference),
    )
    label = "cuota inicial" if data.kind == "initial" else "cuota del plan"
    result = advance(db, sale_id, admin, f"Abono de {data.amount} COP registrado para {label}.")
    record_request(db, data, fingerprint, sale_id)
    return result


def decode_document(data):
    try:
        content = base64.b64decode(data.data_base64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, "invalid_document") from None
    if not 0 < len(content) <= 5 * 1024 * 1024:
        raise HTTPException(422, "invalid_document_size")
    valid = {
        "application/pdf": content.startswith((b"%PDF-1.", b"%PDF-2."))
        and content.rstrip().endswith(b"%%EOF"),
        "image/png": content.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
        and content.endswith(b"\x00\x00\x00\x00IEND\xaeB`\x82"),
        "image/jpeg": content.startswith(b"\xff\xd8\xff") and content.endswith(b"\xff\xd9"),
    }
    if not valid[data.mime_type]:
        raise HTTPException(422, "invalid_document_signature")
    if data.mime_type == "application/pdf":
        try:
            reader = PdfReader(BytesIO(content), strict=True)
            if reader.is_encrypted or reader.trailer["/Root"].get("/Type") != "/Catalog":
                raise ValueError("unsupported_pdf")
            # Reading the page tree verifies structure without decompressing page streams.
            if not 1 <= len(reader.pages) <= 2000:
                raise ValueError("invalid_pdf_pages")
        except (PyPdfError, ValueError, KeyError, TypeError, RecursionError, OverflowError):
            raise HTTPException(422, "invalid_document") from None
    return content


def document(db, sale_id, data, admin):
    fingerprint, previous = replay(db, "document", sale_id, data)
    if previous is not None:
        return previous
    row = sale_row(db, sale_id, lock=True)
    require_version(row, data.version)
    if (
        data.payment_id is not None
        and not db.execute(
            "SELECT 1 FROM crm.sale_payments WHERE sale_id=%s AND id=%s", (sale_id, data.payment_id)
        ).fetchone()
    ):
        raise HTTPException(422, "invalid_receipt_payment")
    content = decode_document(data)
    db.execute(
        "INSERT INTO crm.sale_documents(sale_id, kind, filename, mime_type, size, content, payment_id, signed_on) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
        (
            sale_id,
            data.kind,
            data.filename,
            data.mime_type,
            len(content),
            content,
            data.payment_id,
            data.signed_on,
        ),
    )
    label = (
        "Contrato firmado confirmado"
        if data.signed_on
        else "Contrato sin firma confirmada"
        if data.kind == "contract"
        else "Recibo de pago"
    )
    result = advance(db, sale_id, admin, f"{label}: documento privado adjuntado.")
    record_request(db, data, fingerprint, sale_id)
    return result


def bulk_ledgers(db, sales):
    """Read ledger children in three bounded queries, never including document content."""
    sale_ids = [sale["id"] for sale in sales]
    if not sale_ids:
        return []
    children = {}
    for table, columns in (
        ("sale_installments", "id,sale_id,due_date,amount"),
        ("sale_payments", "sale_id,amount,kind,installment_id"),
        ("sale_documents", "sale_id,kind,signed_on"),
    ):
        groups = {}
        for row in db.execute(
            "SELECT " + columns + " FROM crm." + table + " WHERE sale_id=ANY(%s)", (sale_ids,)
        ).fetchall():
            groups.setdefault(row["sale_id"], []).append(row)
        children[table] = groups
    return [
        financials(
            dict(sale),
            *[
                children[table].get(sale["id"], [])
                for table in ("sale_installments", "sale_payments", "sale_documents")
            ],
        )
        for sale in sales
    ]


def customer_summary(db):
    # All counters and balances describe the same global snapshot, not a filtered page.
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
    counts = db.execute(
        "SELECT count(*) AS customers, count(*) FILTER (WHERE phone IS NULL) AS missing_phone "
        "FROM crm.contacts c WHERE EXISTS (SELECT 1 FROM crm.sales s WHERE s.contact_id=c.id)"
    ).fetchone()
    result = {
        **counts,
        "lots": 0,
        "reserved": 0,
        "purchased": 0,
        "agreed_total": 0,
        "paid_total": 0,
        "balance": 0,
        "overdue_total": 0,
        "overdue_incomplete": False,
        "pending_terms": 0,
    }
    last_id = None
    while True:
        sales = db.execute(
            "SELECT * FROM crm.sales "
            + ("WHERE id>%s " if last_id is not None else "")
            + "ORDER BY id LIMIT 500",
            (last_id,) if last_id is not None else (),
        ).fetchall()
        if not sales:
            break
        for sale in bulk_ledgers(db, sales):
            result["lots"] += 1
            result[sale["status"]] += 1
            result["agreed_total"] += sale["agreed_price"]
            for field in ("paid_total", "balance", "overdue_total"):
                result[field] += sale[field]
            result["pending_terms"] += int(sale["terms_pending"])
        last_id = sales[-1]["id"]
    result["overdue_incomplete"] = result["pending_terms"] > 0
    return result


def customer_directory(db, q="", offset=0, limit=50):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
    where = (
        "EXISTS (SELECT 1 FROM crm.sales s WHERE s.contact_id=c.id) "
        "AND (strpos(lower(c.name),lower(%s))>0 OR strpos(c.phone,%s)>0 "
        "OR strpos(lower(p.display_name),lower(%s))>0 "
        "OR EXISTS (SELECT 1 FROM crm.sales owned WHERE owned.contact_id=c.id "
        "AND strpos(lower(owned.import_metadata->>'owner_display_name'),lower(%s))>0))"
    )
    contact_from = (
        " FROM crm.contacts c LEFT JOIN crm.customer_profiles p ON p.contact_id=c.id WHERE "
    )
    total = db.execute("SELECT count(*) AS total" + contact_from + where, (q, q, q, q)).fetchone()[
        "total"
    ]
    contacts = db.execute(
        "SELECT c.id,c.name,c.phone,c.source,c.version,c.created_at, "
        "CASE WHEN p.contact_id IS NULL THEN NULL ELSE "
        "json_build_object('display_name',p.display_name,'notes',p.notes) END AS profile"
        + contact_from
        + where
        + " ORDER BY coalesce(p.display_name,c.name),c.id LIMIT %s OFFSET %s",
        (q, q, q, q, limit, offset),
    ).fetchall()
    result = []
    if contacts:
        ids = [c["id"] for c in contacts]
        sales = db.execute(
            "SELECT * FROM crm.sales WHERE contact_id=ANY(%s) ORDER BY created_at,id", (ids,)
        ).fetchall()
        by_contact = {}
        for ledger in bulk_ledgers(db, sales):
            by_contact.setdefault(ledger["contact_id"], []).append(ledger)
        for contact in contacts:
            ledgers = by_contact[contact["id"]]
            profile = contact.pop("profile")
            result.append(
                {
                    "contact": {**contact, "phone": contact["phone"] or ""},
                    "profile": profile,
                    "owner_names": sorted(
                        {
                            r["import_metadata"]["owner_display_name"]
                            for r in ledgers
                            if (r.get("import_metadata") or {}).get("owner_display_name")
                        }
                    ),
                    "lots": [{k: r[k] for k in ("block", "lot", "status")} for r in ledgers],
                    "summary": {
                        "agreed_total": sum(r["agreed_price"] for r in ledgers),
                        **(
                            {"overdue_incomplete": True}
                            if any(r.get("terms_pending") for r in ledgers)
                            else {}
                        ),
                        **{
                            k: sum(r[k] for r in ledgers)
                            for k in ("paid_total", "balance", "overdue_total")
                        },
                    },
                }
            )
    return {"customers": result, "total": total, "offset": offset, "limit": limit}


def edit_customer(db, contact_id, data, admin, *, require_sale=True):
    contact = db.execute(
        "SELECT c.id,c.name,c.phone,c.source,c.version,c.created_at FROM crm.contacts c "
        "WHERE c.id=%s "
        + (
            "AND EXISTS (SELECT 1 FROM crm.sales s WHERE s.contact_id=c.id) "
            if require_sale
            else ""
        )
        + "FOR UPDATE",
        (contact_id,),
    ).fetchone()
    if contact is None:
        raise HTTPException(404, "customer_not_found")
    if contact["version"] != data.version:
        raise HTTPException(409, "contact_version_conflict")
    # A unique-phone conflict aborts the whole transaction, including profile and history.
    contact = db.execute(
        "UPDATE crm.contacts SET phone=%s,version=version+1 WHERE id=%s "
        "RETURNING id,name,phone,source,version,created_at",
        (data.phone, contact_id),
    ).fetchone()
    db.execute(
        "INSERT INTO crm.customer_profiles(contact_id,display_name,notes) VALUES (%s,%s,%s) "
        "ON CONFLICT (contact_id) DO UPDATE SET display_name=EXCLUDED.display_name, "
        "notes=EXCLUDED.notes,updated_at=now()",
        (contact_id, data.name, data.notes),
    )
    for sale in db.execute(
        "SELECT id FROM crm.sales WHERE contact_id=%s ORDER BY id", (contact_id,)
    ).fetchall():
        history(
            db,
            sale["id"],
            admin,
            "Información del cliente actualizada; datos de origen conservados.",
        )
    return {
        "contact": {**contact, "name": data.name, "phone": contact["phone"] or ""},
        "profile": {"display_name": data.name, "notes": data.notes},
    }


def complete_terms(db, sale_id, data, admin):
    fingerprint, previous = replay(db, "complete_terms", sale_id, data)
    if previous is not None:
        return previous
    row = sale_row(db, sale_id, lock=True)
    require_version(row, data.version)
    if not row["terms_pending"]:
        raise HTTPException(409, "sale_terms_already_complete")
    if row["agreed_price"] != data.agreed_price:
        raise HTTPException(422, "sale_price_mismatch")
    if data.initial_amount < row["opening_paid"]:
        raise HTTPException(422, "opening_exceeds_initial")
    metadata = {**(row["import_metadata"] or {}), "opening_initial_confirmed": True}
    db.execute(
        "UPDATE crm.sales SET initial_amount=%s, initial_due_date=%s, terms_pending=false, "
        "import_metadata=%s WHERE id=%s",
        (data.initial_amount, data.initial_due_date, Jsonb(metadata), sale_id),
    )
    replace_installments(db, sale_id, data.installments)
    result = advance(
        db,
        sale_id,
        admin,
        "Condiciones de pago completadas; saldo histórico confirmado para la cuota inicial.",
    )
    record_request(db, data, fingerprint, sale_id)
    return result


def customer_candidates(db, q):
    return {
        "contacts": db.execute(
            "SELECT id,name,coalesce(phone,'') AS phone,source,version,created_at FROM crm.contacts "
            "WHERE strpos(lower(name),lower(%s))>0 OR strpos(phone,%s)>0 "
            "ORDER BY name,id LIMIT 20",
            (q, q),
        ).fetchall()
    }
