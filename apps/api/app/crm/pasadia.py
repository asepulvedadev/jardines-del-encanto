"""Private registrations for the Acacías day trip; no lot or payment writes."""

import re
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from . import security
from .database import connect

EVENT = "acacias-2026-12-20"
WITH_TRANSPORT = 80_000
WITHOUT_TRANSPORT = 40_000
router = APIRouter(prefix="/crm/pasadia")


def calculate_total(with_transport: int, without_transport: int) -> int:
    counts = (with_transport, without_transport)
    if any(type(n) is not int or n < 0 for n in counts) or not 1 <= sum(counts) <= 50:
        raise ValueError("invalid_attendee_count")
    return with_transport * WITH_TRANSPORT + without_transport * WITHOUT_TRANSPORT


class Registration(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=2, max_length=120)
    phone: str = Field(min_length=10, max_length=24)
    with_transport: int = Field(strict=True, ge=0, le=50)
    without_transport: int = Field(strict=True, ge=0, le=50)
    request_id: UUID

    @field_validator("name", "phone", mode="before")
    @classmethod
    def strip(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("phone")
    @classmethod
    def canonical_phone(cls, value):
        if not re.fullmatch(r"[+\d .()-]+", value):
            raise ValueError("invalid_phone")
        digits = re.sub(r"\D", "", value)
        if re.fullmatch(r"3\d{9}", digits):
            digits = "57" + digits
        if not re.fullmatch(r"573\d{9}", digits):
            raise ValueError("invalid_phone")
        return digits

    @model_validator(mode="after")
    def valid_counts(self):
        calculate_total(self.with_transport, self.without_transport)
        return self


def visible_owner(actor):
    if actor["role"] == "admin":
        return None
    if actor["role"] == "contracts_advisor":
        return actor["id"]
    raise HTTPException(403, "pasadia_access_denied")


def event_session(request: Request):
    # Reuse the narrow contracts guard, not the global admin workspace.
    actor = security.contracts_session(request)
    visible_owner(actor)
    return actor


Actor = Annotated[dict, Depends(event_session)]
COLUMNS = """id,name,phone,with_transport,without_transport,total,created_at"""


@router.get("")
def list_registrations(actor: Actor):
    owner = visible_owner(actor)
    with connect() as db:
        where = " WHERE event_key=%s"
        params = (EVENT,)
        if owner is not None:
            where += " AND actor_id=%s"
            params += (owner,)
        rows = db.execute(
            f"SELECT {COLUMNS} FROM crm.pasadia_registrations{where} ORDER BY id DESC", params
        ).fetchall()
    return {"registrations": rows, "csrf_token": actor["csrf_token"]}


@router.post("", status_code=201)
def create_registration(data: Registration, actor: Actor):
    total = calculate_total(data.with_transport, data.without_transport)
    fields = (data.name, data.phone, data.with_transport, data.without_transport, total)
    with connect() as db:
        row = db.execute(
            f"""INSERT INTO crm.pasadia_registrations
                    (event_key,actor_id,request_id,name,phone,with_transport,without_transport,total)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT DO NOTHING RETURNING {COLUMNS}""",
            (EVENT, actor["id"], data.request_id, *fields),
        ).fetchone()
        if row is not None:
            return row
        previous = db.execute(
            f"""SELECT {COLUMNS} FROM crm.pasadia_registrations
                WHERE event_key=%s AND actor_id=%s AND request_id=%s""",
            (EVENT, actor["id"], data.request_id),
        ).fetchone()
        if (
            previous
            and tuple(
                previous[k]
                for k in ("name", "phone", "with_transport", "without_transport", "total")
            )
            == fields
        ):
            return previous
        raise HTTPException(409, "pasadia_duplicate_registration")
