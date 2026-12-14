from contextlib import contextmanager
from typing import Annotated
from urllib.parse import quote
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from ..crm.database import connect
from ..crm.security import session
from . import contract_intake, contract_metrics, contracts, receipt_payments, services
from .deletion import ContractDelete, delete_contract
from .document_assist import Extraction, PaymentWithReceipt, extract_documents
from .models import CompleteTerms, CustomerEdit, Document, Payment, SaleCreate, SaleEdit

router = APIRouter(prefix="/crm")
Admin = Annotated[dict, Depends(session)]


@contextmanager
def transaction():
    try:
        with connect() as db:
            yield db
    except psycopg.errors.UniqueViolation as error:
        # Do not let the shared handler mislabel lot conflicts as duplicate phones.
        detail = {
            "sales_block_lot_key": "lot_already_assigned",
            "contacts_phone_key": "duplicate_phone",
        }.get(error.diag.constraint_name, "sale_conflict")
        raise HTTPException(409, detail) from None


@router.get("/contacts/{contact_id}/sales")
def list_sales(contact_id: UUID, admin: Admin):
    with transaction() as db:
        return services.contact_sales(db, contact_id)


@router.post("/contacts/{contact_id}/sales", status_code=201)
def create_sale(contact_id: UUID, data: SaleCreate, admin: Admin):
    with transaction() as db:
        return services.create(db, contact_id, data, admin)


@router.patch("/sales/{sale_id}")
def edit_sale(sale_id: UUID, data: SaleEdit, admin: Admin):
    with transaction() as db:
        return services.edit(db, sale_id, data, admin)


@router.post("/sales/{sale_id}/complete-terms")
def complete_sale_terms(sale_id: UUID, data: CompleteTerms, admin: Admin):
    with transaction() as db:
        return services.complete_terms(db, sale_id, data, admin)


@router.post("/sales/{sale_id}/payments", status_code=201)
def record_payment(sale_id: UUID, data: Payment, admin: Admin):
    with transaction() as db:
        return services.payment(db, sale_id, data, admin)


@router.post("/sales/{sale_id}/documents", status_code=201)
def upload_document(sale_id: UUID, data: Document, admin: Admin):
    with transaction() as db:
        return services.document(db, sale_id, data, admin)


@router.get("/sales/{sale_id}/documents/{document_id}/content")
def download_document(sale_id: UUID, document_id: UUID, admin: Admin):
    with transaction() as db:
        doc = db.execute(
            "SELECT filename, mime_type, content FROM crm.sale_documents WHERE sale_id=%s AND id=%s",
            (sale_id, document_id),
        ).fetchone()
        if not doc:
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


@router.get("/customers")
def list_customers(
    admin: Admin,
    q: str = Query("", max_length=100),
    offset: int = Query(0, ge=0, le=1000000),
    limit: int = Query(50, ge=1, le=100),
):
    with transaction() as db:
        return services.customer_directory(db, q.strip(), offset, limit)


@router.get("/contracts/summary")
def contracts_summary(request: Request, admin: Admin):
    if request.url.query:
        raise HTTPException(422, "invalid_input")
    with transaction() as db:
        db.execute("SET TRANSACTION READ ONLY")
        return contract_metrics.summary(db)


@router.get("/customers/summary")
def customers_summary(admin: Admin):
    with transaction() as db:
        return services.customer_summary(db)


@router.patch("/customers/{contact_id}")
def edit_customer(contact_id: UUID, data: CustomerEdit, admin: Admin):
    with transaction() as db:
        return services.edit_customer(db, contact_id, data, admin)


@router.get("/customers/candidates")
def find_customer_contact(admin: Admin, q: str = Query(..., min_length=2, max_length=100)):
    if len(q.strip()) < 2:
        raise HTTPException(422, "invalid_input")
    with transaction() as db:
        return services.customer_candidates(db, q.strip())


@router.get("/customers/{contact_id}/context")
def customer_context(contact_id: UUID, admin: Admin):
    with transaction() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        services.require_contact(db, contact_id)
        return {
            "contact_id": contact_id,
            "deal": db.execute(
                "SELECT * FROM crm.deals WHERE contact_id=%s", (contact_id,)
            ).fetchone(),
            "tasks": db.execute(
                "SELECT * FROM crm.tasks WHERE contact_id=%s ORDER BY due_date,id", (contact_id,)
            ).fetchall(),
        }


@router.get("/contacts/{contact_id}/contract-options")
def contract_options(contact_id: UUID, admin: Admin):
    with transaction() as db:
        return contracts.options(db, contact_id)


@router.post("/contacts/{contact_id}/contracts/preview")
def contract_preview(contact_id: UUID, data: contracts.ContractInput, admin: Admin):
    with transaction() as db:
        return contracts.preview(db, contact_id, data)


@router.post("/contacts/{contact_id}/contracts", status_code=201)
def create_contract(contact_id: UUID, data: contracts.ContractCreate, admin: Admin):
    with transaction() as db:
        return contracts.create_contract(db, contact_id, data, admin)


@router.post("/documents/extract")
def suggest_document_fields(data: Extraction, admin: Admin):
    return extract_documents(data)


@router.post("/sales/{sale_id}/payments/with-receipt", status_code=201)
def record_payment_with_receipt(sale_id: UUID, data: PaymentWithReceipt, admin: Admin):
    with transaction() as db:
        return receipt_payments.record(db, sale_id, data, admin)


@router.get("/contracts/options")
def standalone_contract_options(admin: Admin):
    with transaction() as db:
        return contract_intake.options(db)


@router.post("/contracts/preview")
def standalone_contract_preview(data: contract_intake.IntakeInput, admin: Admin):
    with transaction() as db:
        return contract_intake.preview(db, data)


@router.post("/contracts", status_code=201)
def standalone_contract_create(data: contract_intake.IntakeCreate, admin: Admin):
    with transaction() as db:
        return contract_intake.create(db, data, admin)


@router.delete("/sales/{sale_id}")
def remove_contract(sale_id: UUID, data: ContractDelete, admin: Admin):
    with transaction() as db:
        return delete_contract(db, sale_id, data, admin)
