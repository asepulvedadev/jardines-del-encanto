"""One reviewed payment plus its evidence, committed together through canonical ledger helpers."""

import hashlib
from uuid import uuid5

from fastapi import HTTPException

from . import services
from .document_assist import MAX_BYTES
from .models import Document, Payment


def record(db, sale_id, data, admin, *, standalone_receipt_id=None):
    fingerprint, previous = services.replay(db, "payment-with-receipt", sale_id, data)
    if previous is not None:
        return previous
    row = services.sale_row(db, sale_id, lock=True)
    services.require_version(row, data.version)
    # Validate the complete document before any financial write. Document validates filename too.
    document = Document(
        request_id=uuid5(data.request_id, "receipt"),
        version=data.version,
        kind="receipt",
        filename=data.receipt.filename,
        mime_type=data.receipt.mime_type,
        data_base64=data.receipt.data_base64,
        payment_id=uuid5(data.request_id, "placeholder"),
    )
    content = services.decode_document(document)
    issued = db.execute(
        "SELECT id,linked_at FROM crm.standalone_receipts WHERE pdf_sha256=%s",
        (hashlib.sha256(content).hexdigest(),),
    ).fetchone()
    if issued and (issued["id"] != standalone_receipt_id or issued["linked_at"]):
        raise HTTPException(409, "use_standalone_receipt_link")
    if standalone_receipt_id and not issued:
        raise HTTPException(409, "standalone_receipt_pdf_mismatch")
    if len(content) > MAX_BYTES:
        raise HTTPException(422, "invalid_document_size")
    if db.execute(
        "SELECT 1 FROM crm.sale_documents WHERE sale_id=%s AND kind='receipt' AND content=%s LIMIT 1",
        (sale_id, content),
    ).fetchone():
        raise HTTPException(409, "receipt_already_recorded")
    before = {item["id"] for item in services.view(db, sale_id, row)["payments"]}
    payment = Payment(**data.model_dump(mode="json", exclude={"receipt", "reviewed"}))
    payment.request_id = uuid5(data.request_id, "payment")
    paid = services.payment(db, sale_id, payment, admin)
    added = [item for item in paid["payments"] if item["id"] not in before]
    if len(added) != 1:
        raise HTTPException(409, "payment_receipt_conflict")
    document.payment_id = added[0]["id"]
    document.version = paid["version"]
    result = services.document(db, sale_id, document, admin)
    services.history(
        db,
        sale_id,
        admin,
        f"Abono y comprobante revisados y vinculados. Huella del archivo: {hashlib.sha256(content).hexdigest()[:16]}.",
    )
    services.record_request(db, data, fingerprint, sale_id)
    return services.view(db, result["id"])
