"""Shared Acacías registration and staff-recorded payment status; no payment processing."""

import re
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Path, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator
from starlette.concurrency import run_in_threadpool

from ..social.pasadia_knowledge import campaign_active
from . import security
from .database import connect
from .landing import read_public_json, throttle

EVENT = "acacias-2026-12-20"
WITH_TRANSPORT = 80_000
WITHOUT_TRANSPORT = 40_000
router = APIRouter()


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
        if not re.fullmatch(r"[+0-9 .()-]+", value):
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
COLUMNS = "id,name,phone,with_transport,without_transport,total,created_at,code,paid,version,origin"
COUPON_FIELDS = ("code", "with_transport", "without_transport", "total", "paid")


class WebRegistration(Registration):
    consent: StrictBool
    website: str = Field(default="", max_length=0)

    @field_validator("consent")
    @classmethod
    def consent_required(cls, value):
        if not value:
            raise ValueError("consent_required")
        return value


class CouponLookup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: UUID


class PaymentChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    paid: StrictBool
    version: int = Field(strict=True, ge=1, le=2_147_483_646)


def public_coupon(row):
    return {key: row[key] for key in COUPON_FIELDS}


@router.get("/crm/pasadia")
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


@router.post("/crm/pasadia", status_code=201)
def create_registration(data: Registration, actor: Actor):
    return register(data, actor["id"])


def register(data, actor_id):
    origin = "web" if actor_id is None else "crm"
    total = calculate_total(data.with_transport, data.without_transport)
    fields = (data.name, data.phone, data.with_transport, data.without_transport, total)
    with connect() as db:
        row = db.execute(
            f"""INSERT INTO crm.pasadia_registrations
                    (event_key,actor_id,request_id,name,phone,with_transport,without_transport,total,
                     origin,public_consent_at)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s, CASE WHEN %s='web' THEN now() END)
                ON CONFLICT DO NOTHING RETURNING {COLUMNS}""",
            (EVENT, actor_id, data.request_id, *fields, origin, origin),
        ).fetchone()
        if row is not None:
            return row
        previous = db.execute(
            f"""SELECT {COLUMNS} FROM crm.pasadia_registrations
                WHERE event_key=%s AND actor_id IS NOT DISTINCT FROM %s AND request_id=%s""",
            (EVENT, actor_id, data.request_id),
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



def register_web(data):
    if not campaign_active():
        raise HTTPException(409, "pasadia_registration_closed")
    throttle(data.phone, "pasadia-register:")
    return public_coupon(register(data, None))


@router.post("/public/pasadia/register", status_code=201)
async def create_web_registration(request: Request):
    data = await read_public_json(request, WebRegistration)
    return await run_in_threadpool(register_web, data)


def lookup_coupon(code):
    throttle(str(code), "pasadia-status:")
    with connect() as db:
        row = db.execute(
            f"SELECT {','.join(COUPON_FIELDS)} FROM crm.pasadia_registrations WHERE event_key=%s AND code=%s",
            (EVENT, code),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "pasadia_coupon_not_found")
    return row


@router.post("/public/pasadia/status")
async def coupon_status(request: Request):
    data = await read_public_json(request, CouponLookup)
    return await run_in_threadpool(lookup_coupon, data.code)


@router.patch("/crm/pasadia/{registration_id}/payment")
def change_payment(registration_id: Annotated[int, Path(ge=1, le=9_007_199_254_740_991)],
                   data: PaymentChange, actor: Actor):
    owner = visible_owner(actor)
    where = "event_key=%s AND id=%s"
    params = (EVENT, registration_id)
    if owner is not None:
        where += " AND actor_id=%s"
        params += (owner,)
    with connect() as db:
        current = db.execute(
            f"SELECT {COLUMNS} FROM crm.pasadia_registrations WHERE {where} FOR UPDATE", params
        ).fetchone()
        if current is None:
            raise HTTPException(404, "pasadia_registration_not_found")
        if current["version"] != data.version:
            raise HTTPException(409, "pasadia_payment_changed")
        if current["paid"] is data.paid:
            return current
        row = db.execute(
            f"""UPDATE crm.pasadia_registrations SET paid=%s, version=version+1
                WHERE {where} RETURNING {COLUMNS}""",
            (data.paid, *params),
        ).fetchone()
        db.execute(
            """INSERT INTO crm.pasadia_payment_events(registration_id,actor_id,paid,version)
               VALUES (%s,%s,%s,%s)""",
            (registration_id, actor["id"], row["paid"], row["version"]),
        )
        return row
