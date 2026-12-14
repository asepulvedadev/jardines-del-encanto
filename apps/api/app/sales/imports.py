"""Owner-authorized maintenance import; deliberately has no HTTP or messaging entry point.

Call ``import_records(db, manifest, admin)`` inside a caller-owned transaction using
psycopg's dict_row factory. The entire batch is validated before any business write.
"""

import hashlib
import json
import re
from pathlib import PurePath
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import HTTPException
from psycopg.types.json import Jsonb
from pydantic import Field, StrictBool, ValidationError, field_validator, model_validator

from app.crm.models import ContactInput
from app.crm.services import activity

from .models import Date, Input, Money, SaleCreate
from .services import history

Count = Annotated[int, Field(strict=True, ge=0, le=1_000_000_000_000_000)]
Amount = Annotated[int, Field(strict=True, ge=0, le=1_000_000_000_000)]
Text = Annotated[str, Field(strict=True, min_length=1, max_length=2000)]


class ImportRecord(Input):
    source_row: Annotated[int, Field(strict=True, ge=1, le=1_048_576)]
    block: Annotated[str, Field(strict=True, min_length=1, max_length=64)]
    lot: Annotated[str, Field(strict=True, min_length=1, max_length=64)]
    owner_display_name: Annotated[str, Field(strict=True, min_length=1, max_length=120)]
    valid_phones: list[Annotated[str, Field(strict=True, pattern=r"^\+[1-9][0-9]{7,14}$")]] = Field(
        max_length=10
    )
    agreed_price: Money
    source_reported_balance: Amount
    confirmed_received_total: Amount
    derived_balance: Amount
    pending_deposit: Amount | None
    initial_due_date: Date | None
    source_contract_date: Date | None
    contract_prepared_confirmed_by_owner: StrictBool
    signed_contract_verified: StrictBool
    source_last_payment_date: Date | None
    source_installment_count: Annotated[int, Field(strict=True, ge=1, le=360)] | None
    source_installment_amount: Money | None
    issues: list[Text] = Field(max_length=100)
    source_cells: dict[str, Any]

    @field_validator("block", "lot")
    @classmethod
    def canonical_lot(cls, value):
        return SaleCreate.canonical_lot(value)

    @model_validator(mode="after")
    def reconcile(self):
        if self.signed_contract_verified:
            raise ValueError("signature_not_verified_by_import")
        if not self.owner_display_name.strip() or any(ord(c) < 32 for c in self.owner_display_name):
            raise ValueError("invalid_owner")
        if len(set(self.valid_phones)) != len(self.valid_phones):
            raise ValueError("duplicate_phone")
        if self.confirmed_received_total > self.agreed_price:
            raise ValueError("received_exceeds_price")
        if self.derived_balance != self.agreed_price - self.confirmed_received_total:
            raise ValueError("balance_mismatch")
        if self.source_reported_balance != self.derived_balance:
            raise ValueError("source_balance_mismatch")
        # The four owner-corrected deposits are NOT payments or signed contracts.
        if self.pending_deposit is not None and (
            self.pending_deposit != 500_000
            or self.confirmed_received_total != 0
            or not self.contract_prepared_confirmed_by_owner
        ):
            raise ValueError("invalid_pending_deposit")
        if self.contract_prepared_confirmed_by_owner != (self.pending_deposit is not None):
            raise ValueError("prepared_confirmation_mismatch")
        cells = self.source_cells
        required = {
            "Nº LOTE",
            "PROPIETARIO",
            "CELULAR",
            "PRECIO",
            "SALDO",
            "FECHA DE CONTRATO",
            "ULTIMO PAGO",
            "FECHA LIMITE",
            "ESTADO",
            "DIAS PARA PAGO",
            "ASESOR",
            "Nº CUOTAS",
            "VALOR CUOTA",
            "SEPARE",
            "INICIAL",
        }
        if set(cells) != required:
            raise ValueError("invalid_source_cells")
        paid = 0
        for key in ("SEPARE", "INICIAL"):
            value = cells[key]
            if isinstance(value, (bool, list, dict, float)):
                raise TypeError("invalid_source_money")
            if isinstance(value, int):
                if not 0 <= value <= 1_000_000_000_000:
                    raise ValueError("invalid_source_money")
                paid += value
        if paid - (self.pending_deposit or 0) != self.confirmed_received_total:
            raise ValueError("source_received_mismatch")
        expected = {
            "PRECIO": self.agreed_price,
            "SALDO": self.source_reported_balance,
            "FECHA LIMITE": self.initial_due_date.isoformat() if self.initial_due_date else None,
            "FECHA DE CONTRATO": self.source_contract_date.isoformat()
            if self.source_contract_date
            else None,
            "ULTIMO PAGO": self.source_last_payment_date.isoformat()
            if self.source_last_payment_date
            else None,
            "Nº CUOTAS": self.source_installment_count,
            "VALOR CUOTA": self.source_installment_amount,
        }
        if any(
            cells[key] != value or (isinstance(value, int) and type(cells[key]) is not int)
            for key, value in expected.items()
        ):
            raise ValueError("source_terms_mismatch")
        if (
            not isinstance(cells["PROPIETARIO"], str)
            or cells["PROPIETARIO"].strip() != self.owner_display_name
        ):
            raise ValueError("source_owner_mismatch")
        raw_lot = cells["Nº LOTE"]
        match = (
            re.fullmatch(r"(?:LT\s*)?([A-Z0-9]+)\s*-\s*([A-Z0-9]+)", raw_lot.strip(), re.IGNORECASE)
            if isinstance(raw_lot, str)
            else None
        )
        if not match or tuple(SaleCreate.canonical_lot(v) for v in match.groups()) != (
            self.block,
            self.lot,
        ):
            raise ValueError("source_lot_mismatch")
        raw_phone = cells["CELULAR"]
        if raw_phone is not None and not isinstance(raw_phone, (str, int)):
            raise TypeError("invalid_source_phone")
        phone_parts = str(raw_phone).split("-") if raw_phone is not None else []
        phones, invalid = [], False
        for part in phone_parts:
            part = part.strip()
            if not part:
                continue
            if re.fullmatch(r"(?:\+?57)?3[0-9]{9}", part):
                normalized = ContactInput.normalize_phone(part)
                if normalized not in phones:
                    phones.append(normalized)
            else:
                invalid = True
        missing = raw_phone is None or not str(raw_phone).strip()
        if (
            phones != self.valid_phones
            or ("missing_phone" in self.issues) != missing
            or ("invalid_phone_preserved_in_source" in self.issues) != invalid
        ):
            raise ValueError("source_phone_mismatch")
        return self


class Summary(Input):
    lots: Count
    distinct_owner_display_names: Count
    agreed_total: Count
    confirmed_received_total: Count
    derived_balance_total: Count
    pending_deposits_total: Count
    missing_phones: Count
    invalid_phones: Count


class Confirmations(Input):
    initial_due_date_column: Literal["FECHA LIMITE"]
    pending_not_received_deposits: list[Text] = Field(max_length=10000)
    contracts_prepared_does_not_prove_signature: StrictBool

    @field_validator("contracts_prepared_does_not_prove_signature")
    @classmethod
    def require_unsigned(cls, value):
        if not value:
            raise ValueError("signature_confirmation_required")
        return value


class Manifest(Input):
    status: Literal["prepared_not_imported"]
    source: Text
    source_sha256: Annotated[str, Field(strict=True, pattern=r"^[a-f0-9]{64}$")]
    worksheet: Annotated[str, Field(strict=True, min_length=1, max_length=31)]
    owner_confirmations: Confirmations
    summary: Summary
    records: list[ImportRecord] = Field(min_length=1, max_length=10000)

    @model_validator(mode="after")
    def reconcile(self):
        lots = {(r.block, r.lot) for r in self.records}
        if len(lots) != len(self.records) or len({r.source_row for r in self.records}) != len(
            self.records
        ):
            raise ValueError("duplicate_source_or_lot")
        expected = Summary(
            lots=len(self.records),
            distinct_owner_display_names=len({r.owner_display_name for r in self.records}),
            agreed_total=sum(r.agreed_price for r in self.records),
            confirmed_received_total=sum(r.confirmed_received_total for r in self.records),
            derived_balance_total=sum(r.derived_balance for r in self.records),
            pending_deposits_total=sum(r.pending_deposit or 0 for r in self.records),
            missing_phones=sum("missing_phone" in r.issues for r in self.records),
            invalid_phones=sum(
                "invalid_phone_preserved_in_source" in r.issues for r in self.records
            ),
        )
        if self.summary != expected:
            raise ValueError("summary_mismatch")
        pending = [f"{r.block}-{r.lot}" for r in self.records if r.pending_deposit is not None]
        confirmed = self.owner_confirmations.pending_not_received_deposits
        if sorted(pending) != sorted(confirmed):
            raise ValueError("pending_confirmation_mismatch")
        filename = PurePath(self.source).name
        if (
            len(filename) > 255
            or any(ord(c) < 32 for c in self.source + self.worksheet)
            or not filename.lower().endswith(".xlsx")
        ):
            raise ValueError("invalid_source_filename")
        return self


def validate_manifest(manifest):
    try:
        # Reject NaN, opaque Python objects and unbounded provenance before DB access.
        encoded = json.dumps(manifest, allow_nan=False, ensure_ascii=False)
        if len(encoded.encode()) > 20_000_000:
            raise ValueError("manifest_too_large")
        return Manifest.model_validate_json(encoded)
    except (ValidationError, ValueError, TypeError, OverflowError):
        raise HTTPException(400, "invalid_import_manifest") from None


def _digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()


def import_records(db, manifest, admin):
    """Import a validated batch atomically; caller commits or rolls back the transaction."""
    data = validate_manifest(manifest)
    try:
        admin_id = UUID(str(admin["id"]))
    except (KeyError, TypeError, ValueError, AttributeError):
        raise HTTPException(403, "import_admin_required") from None
    actor = db.execute(
        "SELECT id FROM crm.users WHERE id=%s AND role='admin' AND enabled", (admin_id,)
    ).fetchone()
    if not actor:
        raise HTTPException(403, "import_admin_required")
    # Unlike advisory-only serialization, this also blocks ordinary contact/sale inserts.
    db.execute("LOCK TABLE crm.contacts, crm.sales IN SHARE ROW EXCLUSIVE MODE")
    filename = PurePath(data.source).name
    plans = []
    for record in data.records:
        raw = record.model_dump(mode="json")
        key = _digest([filename, data.worksheet, record.source_row, record.block, record.lot])
        metadata = {
            **raw,
            "source_filename": filename,
            "source_worksheet": data.worksheet,
            "source_sha256": data.source_sha256,
        }
        metadata["content_digest"] = _digest(metadata)
        if db.execute(
            "SELECT 1 FROM crm.contract_retired_sources WHERE source_key_hash=%s",
            (hashlib.sha256(key.encode()).hexdigest(),),
        ).fetchone():
            raise HTTPException(410, "contract_deleted")
        previous = db.execute(
            "SELECT id,contact_id,block,lot,import_source_key,import_metadata FROM crm.sales "
            "WHERE import_source_key=%s OR (block=%s AND lot=%s) OR "
            "(import_metadata->>'source_filename'=%s AND import_metadata->>'source_worksheet'=%s "
            "AND import_metadata->>'source_row'=%s)",
            (key, record.block, record.lot, filename, data.worksheet, str(record.source_row)),
        ).fetchall()
        if previous and (
            len(previous) != 1
            or previous[0]["import_source_key"] != key
            or not previous[0]["import_metadata"]
            or previous[0]["import_metadata"].get("content_digest") != metadata["content_digest"]
        ):
            raise HTTPException(409, "import_source_conflict")
        plans.append((record, key, metadata, previous[0] if previous else None))
    result = {
        "records": [],
        "created_contacts": 0,
        "reused_contacts": 0,
        "created_sales": 0,
        "replays": 0,
        "phone_conflicts": [],
        "totals": data.summary.model_dump(),
    }
    identities = {}
    # Seed identities from replay rows, particularly the rows without a phone.
    for record, _, _, previous in plans:
        if previous:
            identities[(record.owner_display_name, tuple(record.valid_phones))] = previous[
                "contact_id"
            ]
    # Savepoint guarantees no partial batch if the caller catches an import error.
    with db.transaction():
        for record, key, metadata, previous in plans:
            identity = (record.owner_display_name, tuple(record.valid_phones))
            if previous:
                result["replays"] += 1
                result["records"].append(
                    {
                        "source_row": record.source_row,
                        "sale_id": previous["id"],
                        "contact_id": previous["contact_id"],
                        "replayed": True,
                    }
                )
                continue
            primary = record.valid_phones[0] if record.valid_phones else None
            contact_id = identities.get(identity)
            if contact_id is None and primary:
                existing = db.execute(
                    "SELECT id FROM crm.contacts WHERE phone=%s", (primary,)
                ).fetchone()
                if existing:
                    contact_id = existing["id"]
            if contact_id is None:
                contact_id = db.execute(
                    "INSERT INTO crm.contacts(name,phone,source) VALUES (%s,%s,'in_person') RETURNING id",
                    (record.owner_display_name, primary),
                ).fetchone()["id"]
                result["created_contacts"] += 1
            else:
                result["reused_contacts"] += 1
            identities[identity] = contact_id
            for phone in record.valid_phones[1:]:
                other = db.execute(
                    "SELECT id FROM crm.contacts WHERE phone=%s", (phone,)
                ).fetchone()
                if other and other["id"] != contact_id:
                    conflict = {
                        "source_row": record.source_row,
                        "phone": phone,
                        "contact_id": str(other["id"]),
                    }
                    metadata.setdefault("secondary_phone_conflicts", []).append(conflict)
                    result["phone_conflicts"].append(conflict)
            deal = db.execute(
                "INSERT INTO crm.deals(contact_id) VALUES (%s) ON CONFLICT(contact_id) DO NOTHING RETURNING id",
                (contact_id,),
            ).fetchone()
            if deal:
                activity(
                    db,
                    deal["id"],
                    actor["id"],
                    "created",
                    "Cliente registrado desde fuente autorizada. Negociación creada en Nuevo.",
                )
            sale_id = db.execute(
                "INSERT INTO crm.sales(contact_id,block,lot,agreed_price,initial_amount,initial_due_date,"
                "terms_pending,opening_paid,import_source_key,import_metadata) "
                "VALUES (%s,%s,%s,%s,NULL,%s,true,%s,%s,%s) RETURNING id",
                (
                    contact_id,
                    record.block,
                    record.lot,
                    record.agreed_price,
                    record.initial_due_date,
                    record.confirmed_received_total,
                    key,
                    Jsonb(metadata),
                ),
            ).fetchone()["id"]
            history(
                db,
                sale_id,
                actor,
                f"Fuente importada: {filename}, hoja {data.worksheet}, fila {record.source_row}; "
                f"lote {record.block}-{record.lot}. Recibido histórico: {record.confirmed_received_total} COP "
                "sin asignación verificada a la inicial. Condiciones y firma pendientes de verificación.",
            )
            result["created_sales"] += 1
            result["records"].append(
                {
                    "source_row": record.source_row,
                    "sale_id": sale_id,
                    "contact_id": contact_id,
                    "replayed": False,
                }
            )
    return result
