from contextlib import contextmanager
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, Response

from ..crm import security
from ..crm.database import connect
from ..sales import contract_intake, standalone_receipts
from ..sales.deletion import ContractDelete, delete_contract
from ..sales.document_assist import Extraction, extract_documents
from ..sales.models import CustomerEdit
from . import crud, services
from .models import Cancellation, CustomerCreate, RevisionCreate, RevisionInput

router = APIRouter(prefix="/crm/advisor-contracts")
Staff = Annotated[dict, Depends(security.contracts_session)]


@contextmanager
def transaction():
    try:
        with connect() as db:
            yield db
    except psycopg.errors.UniqueViolation as error:
        detail = (
            "customer_not_available"
            if error.diag.constraint_name == "contacts_phone_key"
            else (
                "lot_already_assigned"
                if error.diag.constraint_name == "sales_block_lot_key"
                else "sale_conflict"
            )
        )
        raise HTTPException(409, detail) from None


@router.get("/session")
def current_session(actor: Staff):
    return {
        "user": {"username": actor["username"], "role": actor["role"]},
        "csrf_token": actor["csrf_token"],
    }


@router.post("/logout")
def logout(actor: Staff, response: Response):
    with connect() as db:
        db.execute("DELETE FROM crm.sessions WHERE token_hash=%s", (actor["token_hash"],))
    response.delete_cookie(
        security.cookie_name(),
        path="/",
        secure=security.secure_cookies(),
        httponly=True,
        samesite="lax",
    )
    return {"status": "ok"}


@router.get("/contracts/options")
def options(actor: Staff):
    with transaction() as db:
        return contract_intake.options(db)


@router.post("/contracts/preview")
def preview(data: contract_intake.IntakeInput, actor: Staff):
    with transaction() as db:
        return contract_intake.preview(db, data)


@router.post("/contracts", status_code=201)
def create(data: contract_intake.IntakeCreate, actor: Staff):
    with transaction() as db:
        return crud.create_intake(db, data, actor)


@router.get("/receipts")
def receipts(actor: Staff):
    with transaction() as db:
        return {"receipts": standalone_receipts.listing(db, actor)}


@router.post("/receipts", status_code=201)
def issue_receipt(data: standalone_receipts.ReceiptCreate, actor: Staff):
    with transaction() as db:
        return standalone_receipts.issue(db, data, actor)


@router.get("/receipts/{receipt_id}")
def receipt_detail(receipt_id: UUID, actor: Staff):
    with transaction() as db:
        return standalone_receipts.public(standalone_receipts.owned(db, receipt_id, actor))


@router.get("/receipts/{receipt_id}/pdf")
def receipt_pdf(receipt_id: UUID, actor: Staff):
    with transaction() as db:
        record = standalone_receipts.owned(db, receipt_id, actor, pdf=True)
        filename = standalone_receipts.printable_number(record["number"]) + ".pdf"
        return Response(
            bytes(record["pdf"]),
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{filename}"',
                     "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff"},
        )


@router.post("/documents/extract")
def extract(data: Extraction, actor: Staff):
    return extract_documents(data)


@router.get("/customers")
def listing(
    actor: Staff,
    q: str = Query("", max_length=100),
    offset: int = Query(0, ge=0, le=1000000),
    limit: int = Query(50, ge=1, le=100),
    status: Literal["active", "cancelled", "all"] = "active",
):
    with transaction() as db:
        return services.listing(db, actor, q.strip(), offset, limit, status)


@router.post("/customers", status_code=201)
def create_customer(data: CustomerCreate, actor: Staff):
    with transaction() as db:
        return crud.create_customer(db, data, actor)


@router.post("/customers/{contact_id}/cancel")
def cancel_customer(contact_id: UUID, data: Cancellation, actor: Staff):
    with transaction() as db:
        return crud.cancel_customer(db, contact_id, data, actor)


@router.post("/sales/{sale_id}/cancel")
def cancel_sale(sale_id: UUID, data: Cancellation, actor: Staff):
    with transaction() as db:
        return crud.cancel_sale(db, sale_id, data, actor)


@router.post("/sales/{sale_id}/contract/preview")
def preview_revision(sale_id: UUID, data: RevisionInput, actor: Staff):
    with transaction() as db:
        return crud.preview(db, sale_id, data, actor)


@router.post("/sales/{sale_id}/contract")
def save_revision(sale_id: UUID, data: RevisionCreate, actor: Staff):
    with transaction() as db:
        return crud.revise(db, sale_id, data, actor)


@router.get("/customers/{contact_id}")
def detail(contact_id: UUID, actor: Staff):
    with transaction() as db:
        return services.detail(db, contact_id, actor)


@router.patch("/customers/{contact_id}")
def edit(contact_id: UUID, data: CustomerEdit, actor: Staff):
    with transaction() as db:
        return crud.edit_customer(db, contact_id, data, actor)


@router.get("/sales/{sale_id}/documents/{document_id}/content")
def download(sale_id: UUID, document_id: UUID, actor: Staff):
    with transaction() as db:
        owned = db.execute(
            "SELECT s.contact_id FROM crm.sales s JOIN crm.contract_customer_owners o "
            "ON o.contact_id=s.contact_id WHERE s.id=%s AND (%s OR o.owner_id=%s)",
            (sale_id, actor["role"] == "admin", actor["id"]),
        ).fetchone()
        if owned is None:
            raise HTTPException(404, "document_not_found")
        doc = db.execute(
            "SELECT filename,mime_type,content FROM crm.sale_documents WHERE sale_id=%s AND id=%s",
            (sale_id, document_id),
        ).fetchone()
        if doc is None:
            raise HTTPException(404, "document_not_found")
    return Response(
        content=bytes(doc["content"]),
        media_type=doc["mime_type"],
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(doc['filename'], safe='')}",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox; default-src 'none'; frame-ancestors 'none'",
            "Cache-Control": "no-store, private",
        },
    )


@router.delete("/sales/{sale_id}")
def remove_contract(sale_id: UUID, data: ContractDelete, actor: Staff):
    with transaction() as db:
        return delete_contract(db, sale_id, data, actor)
