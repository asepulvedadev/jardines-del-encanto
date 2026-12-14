"""Strict inputs for the adviser-only operational management namespace."""

from typing import Annotated
from uuid import UUID

from pydantic import Field, field_validator, model_validator

from ..crm.models import ContactInput
from ..sales.contracts import ContractCreate, ContractInput
from ..sales.models import Input, Money, Version


class CustomerCreate(Input):
    request_id: UUID
    name: str = Field(min_length=1, max_length=120)
    phone: str = Field(min_length=7, max_length=32)
    notes: str = Field(default="", max_length=2000)

    @field_validator("phone")
    @classmethod
    def normalize_phone(cls, value):
        return ContactInput.normalize_phone(value)

    @field_validator("name", "notes", mode="before")
    @classmethod
    def clean(cls, value):
        if not isinstance(value, str):
            raise ValueError("invalid_customer_text")  # noqa: TRY004 - Pydantic catches ValueError.
        value = value.strip()
        if any(ord(c) < 32 and c not in "\n\r\t" for c in value):
            raise ValueError("invalid_customer_text")
        return value


class Cancellation(Input):
    request_id: UUID
    version: Version
    reason: Annotated[str, Field(min_length=5, max_length=500)]

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value):
        value = value.strip()
        if len(value) < 5 or any(ord(c) < 32 for c in value):
            raise ValueError("invalid_cancellation_reason")
        return value


class RevisionInput(ContractInput):
    # Historical contracts may have no trusted reservation value; require manual review.
    reservation_amount: Money

    @model_validator(mode="after")
    def revision_only(self):
        if self.sale_id is None or self.version is None:
            raise ValueError("sale_version_required")
        return self


class RevisionCreate(RevisionInput, ContractCreate):
    pass
