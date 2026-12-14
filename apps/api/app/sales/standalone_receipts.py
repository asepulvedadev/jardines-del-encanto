"""Standalone private income receipts; converting one posts a single canonical initial payment."""

import base64
import hashlib
import json
import re
from io import BytesIO
from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import HTTPException
from psycopg.types.json import Jsonb
from pydantic import Field, field_validator, model_validator
from pypdf import PdfReader, PdfWriter

from ..crm.models import ContactInput
from .models import Date, Input, today

TEMPLATE = Path(__file__).with_name("assets") / "standalone-receipt.pdf"
COLUMNS = "id,number,actor_id,snapshot,linked_at,sale_id"
UNITS = ("", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve")
YOUNG = ("diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve")
TENS = ("", "", "veinte", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa")
HUNDREDS = ("", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos")


def words(n, terminal=False):
    if n >= 1_000_000:
        q, r = divmod(n, 1_000_000)
        return ("un millón" if q == 1 else words(q, True) + " millones") + (" " + words(r, terminal) if r else "")
    if n >= 1000:
        q, r = divmod(n, 1000)
        return ("mil" if q == 1 else words(q, True) + " mil") + (" " + words(r, terminal) if r else "")
    if n == 100:
        return "cien"
    if n >= 100:
        q, r = divmod(n, 100)
        return HUNDREDS[q] + (" " + words(r, terminal) if r else "")
    if n < 10:
        return "un" if n == 1 and terminal else UNITS[n]
    if n < 20:
        return YOUNG[n - 10]
    if n == 20:
        return "veinte"
    if n < 30:
        return {21: "veintiún" if terminal else "veintiuno", 22: "veintidós", 23: "veintitrés", 26: "veintiséis"}.get(n, "veinti" + UNITS[n - 20])
    q, r = divmod(n, 10)
    return TENS[q] + (" y " + words(r, terminal) if r else "")


def money_words(value):
    return (words(value, True) + (" peso" if value == 1 else " de pesos" if value % 1_000_000 == 0 else " pesos")).capitalize()


class ReceiptCreate(Input):
    request_id: UUID
    city: str = Field(min_length=2, max_length=45)
    paid_on: Date
    amount: int = Field(strict=True, ge=1, le=999_999_999_999)
    payer_name: str = Field(min_length=3, max_length=100)
    payer_document: str = Field(min_length=3, max_length=30)
    phone: str = Field(min_length=7, max_length=32)
    concept: str = Field(min_length=3, max_length=480)
    method: Literal["cash", "transfer", "check"]
    reference: str = Field(default="", max_length=38)
    bank: str = Field(default="", max_length=40)
    approved_by: str = Field(default="", max_length=43)
    accounted_by: str = Field(default="", max_length=43)

    @field_validator("city", "payer_name", "payer_document", "concept", "reference", "bank", "approved_by", "accounted_by", mode="before")
    @classmethod
    def clean(cls, value):
        if isinstance(value, str):
            if any(ord(c) < 32 or ord(c) == 127 for c in value):
                raise ValueError("invalid_receipt_text")
            value = " ".join(value.split())
            try:
                value.encode("cp1252")
            except UnicodeEncodeError as err:
                raise ValueError("invalid_receipt_text") from err
        return value

    @model_validator(mode="after")
    def check(self):
        self.phone = ContactInput.normalize_phone(self.phone)
        if not document_key(self.payer_document) or self.paid_on > today():
            raise ValueError("invalid_receipt_identity_or_date")
        if self.method != "cash" and not self.reference:
            raise ValueError("payment_reference_required")
        if self.method == "check" and not self.bank:
            raise ValueError("payment_bank_required")
        return self


def document_key(value):
    return re.sub(r"[^0-9A-Za-z]", "", value).upper()


def printable_number(number):
    return f"RI-{number:06d}"


def public(row):
    return {**row["snapshot"], "amount_words": money_words(row["snapshot"]["amount"]), "id": row["id"], "number": printable_number(row["number"]), "sale_id": row["sale_id"], "linked_at": row["linked_at"]}


def owned(db, identifier, actor, *, lock=False, pdf=False):
    row = db.execute(
        f"SELECT {COLUMNS}" + (",pdf" if pdf else "") +
        " FROM crm.standalone_receipts WHERE id=%s AND (%s OR actor_id=%s)" + (" FOR UPDATE" if lock else ""),
        (identifier, actor["role"] == "admin", actor["id"]),
    ).fetchone()
    if not row:
        raise HTTPException(404, "receipt_not_found")
    return row


def listing(db, actor):
    rows = db.execute(
        f"SELECT {COLUMNS} FROM crm.standalone_receipts WHERE (%s OR actor_id=%s) ORDER BY number DESC LIMIT 100",
        (actor["role"] == "admin", actor["id"]),
    ).fetchall()
    return [public(row) for row in rows]


def render(number, snapshot):
    from reportlab.lib.utils import simpleSplit
    from reportlab.pdfbase.pdfmetrics import stringWidth

    source = PdfReader(TEMPLATE, strict=True)
    w = PdfWriter(clone_from=source)
    lines = simpleSplit(snapshot["concept"], "Helvetica", 11, 485)
    if any(stringWidth(line, "Helvetica", 11) > 485 for line in lines) or len(lines) > 5:
        raise HTTPException(422, "receipt_concept_too_long")
    fields = {
        "numero": printable_number(number),
        "ciudad_fecha": f'{snapshot["city"]} · {snapshot["paid_on"]}',
        "valor": "$ " + f'{snapshot["amount"]:,}'.replace(",", ".") + " COP",
        "recibido_de": snapshot["payer_name"],
        "valor_letras": money_words(snapshot["amount"]),
        "referencia_cheque": snapshot["reference"] if snapshot["method"] == "check" else "",
        "nota": "Referencia: " + snapshot["reference"] if snapshot["method"] == "transfer" else "",
        "banco": snapshot["bank"],
        "elaborado": snapshot["prepared_by"][:45],
        "aprobado": snapshot["approved_by"],
        "contabilizado": snapshot["accounted_by"],
        "documento": snapshot["payer_document"],
    }
    field_max_width = {"numero":160,"ciudad_fecha":262,"valor":184,"recibido_de":515,"valor_letras":610,
                       "referencia_cheque":147,"nota":610,"banco":139,"elaborado":115,"aprobado":160,"contabilizado":120,"documento":100}
    values = {}
    for key, val in fields.items():
        width = stringWidth(val, "Helvetica", 12)
        font_size = min(12, 12 * field_max_width[key] / width) if width else 12
        values[key] = (val, "/Helv", font_size)
    for i, line in enumerate(lines, 1):
        values[f"concepto_{i}"] = (line, "/Helv", 11)
    if snapshot["method"] in ("transfer", "cash"):
        values["transferencia" if snapshot["method"] == "transfer" else "efectivo"] = "/Yes"
    w.update_page_form_field_values(w.pages[0], values, auto_regenerate=False, flatten=True)
    w.remove_annotations(subtypes="/Widget")
    w.root_object.pop("/AcroForm", None)
    result = BytesIO()
    w.write(result)
    return result.getvalue()


def issue(db, data, actor):
    snapshot = data.model_dump(mode="json", exclude={"request_id"})
    fingerprint = hashlib.sha256(json.dumps(snapshot, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", ("standalone-receipt:" + str(actor["id"]) + ":" + str(data.request_id),))
    prev = db.execute(f"SELECT {COLUMNS},fingerprint FROM crm.standalone_receipts WHERE actor_id=%s AND request_id=%s",
                      (actor["id"], data.request_id)).fetchone()
    if prev:
        if prev["fingerprint"] != fingerprint:
            raise HTTPException(409, "receipt_request_changed")
        return public(prev)
    snapshot["prepared_by"] = actor["username"]
    number = db.execute("SELECT nextval('crm.standalone_receipts_number_seq') AS number").fetchone()["number"]
    pdf = render(number, snapshot)
    row = db.execute(
        f"""INSERT INTO crm.standalone_receipts(number,actor_id,request_id,fingerprint,snapshot,pdf_sha256,pdf)
            OVERRIDING SYSTEM VALUE VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING {COLUMNS}""",
        (number, actor["id"], data.request_id, fingerprint, Jsonb(snapshot), hashlib.sha256(pdf).hexdigest(), pdf),
    ).fetchone()
    return public(row)


def prepare_link(db, data, actor):
    from .contract_intake import IntakeReceipt
    from .contracts import calculate_plan

    row = owned(db, data.initial_receipt_id, actor, lock=True, pdf=True)
    if row["linked_at"]:
        raise HTTPException(409, "receipt_already_linked")
    s = row["snapshot"]
    if (s["phone"] != ContactInput.normalize_phone(data.buyer.phone)
            or document_key(s["payer_document"]) != document_key(data.buyer.document_number)):
        raise HTTPException(409, "receipt_buyer_mismatch")
    if data.reservation_amount != s["amount"] or s["amount"] > calculate_plan(data)["initial_amount"]:
        raise HTTPException(422, "receipt_amount_mismatch")
    return IntakeReceipt(
        amount=s["amount"], paid_on=s["paid_on"], reference=printable_number(row["number"]),
        receipt={"filename": printable_number(row["number"]) + ".pdf", "mime_type": "application/pdf",
                 "data_base64": base64.b64encode(bytes(row["pdf"])).decode()},
        reviewed=True,
    )


def link(db, identifier, sale_id):
    row = db.execute("UPDATE crm.standalone_receipts SET linked_at=now(),sale_id=%s WHERE id=%s AND linked_at IS NULL RETURNING id", (sale_id, identifier)).fetchone()
    if not row:
        raise HTTPException(409, "receipt_already_linked")
