"""Confirmed erasure of a single contract aggregate, without broad runtime DELETE grants."""

from typing import Literal
from uuid import UUID

import psycopg
from fastapi import HTTPException

from .models import Input, Version


class ContractDelete(Input):
    request_id: UUID
    version: Version
    confirmation: Literal["ELIMINAR"]


def require_live_request(db, request_id):
    if db.execute(
        "SELECT 1 FROM crm.contract_retired_requests WHERE request_id=%s", (request_id,)
    ).fetchone():
        raise HTTPException(410, "contract_deleted")


def delete_contract(db, sale_id, data, actor):
    try:
        return db.execute(
            "SELECT crm.delete_contract(%s,%s,%s,%s) AS result",
            (sale_id, actor["id"], data.version, data.request_id),
        ).fetchone()["result"]
    except psycopg.errors.RaiseException as error:
        detail = error.diag.message_primary
        status = {
            "sale_not_found": 404,
            "sale_version_conflict": 409,
            "idempotency_conflict": 409,
        }.get(detail)
        if status is None:
            raise
        raise HTTPException(status, detail) from None
    except psycopg.errors.ForeignKeyViolation:
        raise HTTPException(409, "contract_dependency_conflict") from None
