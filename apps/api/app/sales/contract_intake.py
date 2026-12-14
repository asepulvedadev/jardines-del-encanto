"""Atomic new-customer contract intake, reusing canonical capture and contract helpers."""

import base64
from typing import Annotated
from uuid import UUID, uuid5

from fastapi import HTTPException
from pydantic import Field, field_validator, model_validator

from ..crm.models import ContactInput
from ..crm.services import capture_contact
from . import contracts, receipt_payments, services, standalone_receipts
from .contract_packet import printable_packet
from .document_assist import PaymentWithReceipt, SourceFile
from .models import Date, Input, Money


class IntakeReceipt(Input):
    amount: Money
    paid_on: Date
    reference: str = Field(default="", max_length=160)
    receipt: SourceFile
    reviewed: Annotated[bool, Field(strict=True)]

    def payment(self, request_id, version):
        return PaymentWithReceipt(
            **self.model_dump(mode="json"),
            request_id=request_id,
            version=version,
            kind="initial",
            installment_id=None,
        )

    @model_validator(mode="after")
    def validate_payment(self):
        self.payment(UUID(int=0), 1)
        return self


class IntakeInput(contracts.ContractInput):
    @model_validator(mode="after")
    def new_contract_only(self):
        if self.sale_id is not None or self.version is not None:
            raise ValueError("new_contract_required")
        ContactInput(name=self.buyer.name, phone=self.buyer.phone, source="in_person")
        return self


class IntakeCreate(IntakeInput):
    request_id: UUID
    reviewed: Annotated[bool, Field(strict=True)]
    initial_payment: IntakeReceipt | None = None
    initial_receipt_id: UUID | None = Field(default=None, exclude_if=lambda value: value is None)
    identity_front: SourceFile | None = None
    identity_back: SourceFile | None = None

    @model_validator(mode="after")
    def bounded_initial(self):
        if self.initial_receipt_id and (self.initial_payment or self.reservation_amount == 0):
            raise ValueError("standalone_receipt_conflicts")
        if self.reservation_amount == 0 and self.initial_payment is not None:
            raise ValueError("payment_conflicts_with_no_initial")
        if (self.identity_front is None) != (self.identity_back is None):
            raise ValueError("both_identity_sides_required")
        if (
            self.initial_payment
            and self.initial_payment.amount > contracts.calculate_plan(self)["initial_amount"]
        ):
            raise ValueError("payment_exceeds_initial")
        return self

    @field_validator("reviewed")
    @classmethod
    def explicitly_reviewed(cls, value):
        if not value:
            raise ValueError("contract_review_required")
        return value


def options(db):
    assigned = {
        (row["block"], row["lot"])
        for row in db.execute("SELECT block,lot FROM crm.sales").fetchall()
    }
    catalog = contracts.lot_catalog()
    return {
        "template_version": contracts.TEMPLATE_VERSION,
        "skipped_references": catalog["skipped"],
        "lots": [
            {**lot, "assigned": (lot["block"], lot["lot"]) in assigned} for lot in catalog["lots"]
        ],
    }


def preview(db, data):
    # No placeholder customer, capture or transaction write is needed to render a draft.
    lot = contracts.resolve_lot(data)
    if db.execute(
        "SELECT 1 FROM crm.sales WHERE block=%s AND lot=%s", (lot["block"], lot["lot"])
    ).fetchone():
        raise HTTPException(409, "lot_already_assigned")
    plan = contracts.calculate_plan(data)
    return {
        "plan": plan,
        "lot": lot,
        "template_version": contracts.TEMPLATE_VERSION,
        "pdf_base64": base64.b64encode(contracts.render_pdf(data, lot, plan)).decode(),
    }


def create(db, data, admin, *, ownership=None):
    # Acquire the canonical request lock before contact capture; reject changed retries
    # without leaving a tentative contact behind or reversing the existing lock order.
    fingerprint, previous = services.replay(db, "contract-intake", UUID(int=0), data)
    if previous is not None:
        if ownership is not None:
            ownership(db, previous["contact_id"], False, replay=True)
        return previous
    receipt = (
        standalone_receipts.prepare_link(db, data, admin)
        if data.initial_receipt_id else data.initial_payment
    )
    contact, _deal, created = capture_contact(
        db,
        ContactInput(name=data.buyer.name, phone=data.buyer.phone, source="in_person"),
        include_created=True,
    )
    if ownership is not None:
        ownership(db, contact["id"], created, replay=False)
    nested = contracts.ContractCreate(
        **{
            **data.model_dump(
                mode="json", exclude={"initial_payment", "initial_receipt_id", "identity_front", "identity_back"}
            ),
            "request_id": uuid5(data.request_id, "contract"),
        }
    )
    sale = contracts.create_contract(db, contact["id"], nested, admin)
    if receipt:
        sale = receipt_payments.record(
            db,
            sale["id"],
            receipt.payment(
                uuid5(data.request_id, "initial-receipt"), sale["version"]
            ),
            admin,
            standalone_receipt_id=data.initial_receipt_id,
        )
    if data.identity_front:
        contract = db.execute(
            "SELECT content FROM crm.sale_documents WHERE sale_id=%s AND kind='contract' "
            "ORDER BY created_at,id LIMIT 1",
            (sale["id"],),
        ).fetchone()
        attachments = [
            ("Cédula · frente", data.identity_front),
            ("Cédula · reverso", data.identity_back),
        ]
        if receipt:
            attachments.append(("Comprobante del pago revisado", receipt.receipt))
        packet = printable_packet(bytes(contract["content"]), attachments)
        sale = services.document(
            db,
            sale["id"],
            contracts.Document(
                request_id=uuid5(data.request_id, "printable-packet"),
                version=sale["version"],
                kind="contract",
                filename=f"expediente-M{sale['block']}-L{sale['lot']}.pdf",
                mime_type="application/pdf",
                data_base64=base64.b64encode(packet).decode(),
            ),
            admin,
        )
        services.history(
            db,
            sale["id"],
            admin,
            "Expediente privado: contrato y soportes de identidad y pago aportados. Sin confirmar firma.",
        )
        sale = services.view(db, sale["id"])
    if data.initial_receipt_id:
        standalone_receipts.link(db, data.initial_receipt_id, sale["id"])
        services.history(db, sale["id"], admin, f"Recibo de ingreso {receipt.reference} vinculado a la inicial.")
        sale = services.view(db, sale["id"])
    services.record_request(db, data, fingerprint, sale["id"])
    return sale
