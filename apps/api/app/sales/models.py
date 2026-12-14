import re
from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, field_validator, model_validator

from ..crm.models import ContactInput

Money = Annotated[int, Field(strict=True, ge=1, le=1_000_000_000_000)]
Version = Annotated[int, Field(strict=True, ge=1)]


def today():
    return datetime.now(ZoneInfo("America/Bogota")).date()


def iso_date(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("invalid_date")
    return date.fromisoformat(value)


Date = Annotated[date, BeforeValidator(iso_date)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Installment(Input):
    due_date: Date
    amount: Money


class Terms(Input):
    agreed_price: Money
    initial_amount: Money
    initial_due_date: Date
    installments: list[Installment] = Field(max_length=360)

    @model_validator(mode="after")
    def exact_total(self):
        if (
            self.initial_amount + sum(item.amount for item in self.installments)
            != self.agreed_price
        ):
            raise ValueError("terms_total_mismatch")
        return self


class LotIdentity(Input):
    block: str = Field(min_length=1, max_length=64)
    lot: str = Field(min_length=1, max_length=64)

    @field_validator("block", "lot")
    @classmethod
    def canonical_lot(cls, value):
        value = re.sub(r"\s+", "", value).upper()
        if not re.fullmatch(r"[A-Z0-9-]+", value):
            raise ValueError("invalid_lot_identifier")
        value = re.sub(r"[0-9]+", lambda match: str(int(match[0])), value)
        if len(value) > 32:
            raise ValueError("invalid_lot_identifier")
        return value


class SaleCreate(Terms, LotIdentity):
    request_id: UUID


class SaleEdit(Terms):
    version: Version


class CompleteTerms(Terms):
    version: Version
    request_id: UUID
    opening_initial_confirmed: Annotated[bool, Field(strict=True)]

    @field_validator("opening_initial_confirmed")
    @classmethod
    def confirm_allocation(cls, value):
        if not value:
            raise ValueError("opening_allocation_confirmation_required")
        return value


class CustomerEdit(Input):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    version: Version
    name: str = Field(min_length=1, max_length=120)
    phone: str | None = Field(max_length=32)
    notes: str = Field(max_length=2000)

    @field_validator("phone")
    @classmethod
    def normalize_optional_phone(cls, value):
        if not value:
            return None
        return ContactInput.normalize_phone(value)


class Payment(Input):
    request_id: UUID
    version: Version
    amount: Money
    paid_on: Date
    kind: Literal["initial", "installment"]
    installment_id: UUID | None = None
    reference: str = Field(default="", max_length=160)

    @model_validator(mode="after")
    def valid_payment(self):
        if self.paid_on > today():
            raise ValueError("future_payment")
        if (self.kind == "installment") != (self.installment_id is not None):
            raise ValueError("invalid_installment")
        if any(ord(char) < 32 for char in self.reference):
            raise ValueError("invalid_reference")
        return self


class Document(Input):
    request_id: UUID
    version: Version
    kind: Literal["contract", "receipt"]
    filename: str = Field(min_length=1, max_length=120)
    mime_type: Literal["application/pdf", "image/png", "image/jpeg"]
    data_base64: str = Field(min_length=1, max_length=6_990_508)
    payment_id: UUID | None = None
    signed_on: Date | None = None

    @model_validator(mode="after")
    def valid_document(self):
        if self.filename != self.filename.strip() or self.filename.startswith("."):
            raise ValueError("unsafe_filename")
        if not all(char.isalnum() or char in " ._-" for char in self.filename):
            raise ValueError("unsafe_filename")
        suffix = self.filename.rsplit(".", 1)[-1].lower()
        allowed = {"application/pdf": {"pdf"}, "image/png": {"png"}, "image/jpeg": {"jpg", "jpeg"}}
        if suffix not in allowed[self.mime_type]:
            raise ValueError("invalid_filename_extension")
        if self.kind == "receipt":
            if self.payment_id is None or self.signed_on is not None:
                raise ValueError("invalid_receipt")
        elif self.payment_id is not None:
            raise ValueError("invalid_contract")
        if self.signed_on is not None and self.signed_on > today():
            raise ValueError("future_signature")
        return self
