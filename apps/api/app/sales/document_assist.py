"""Private, read-only document suggestions with explicit identity-only Hermes opt-in; never identity/payment verification."""

import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import unicodedata
from datetime import date
from pathlib import Path
from threading import BoundedSemaphore
from typing import Annotated, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import Field, field_validator, model_validator

from .models import Document, Input, Payment

MAX_BYTES = 2 * 1024 * 1024
_slots = BoundedSemaphore(1)


class SourceFile(Input):
    filename: str = Field(min_length=1, max_length=120)
    mime_type: Literal["application/pdf", "image/jpeg", "image/png"]
    data_base64: str = Field(min_length=4, max_length=2796204)

    @model_validator(mode="after")
    def safe_file(self):
        Document(request_id=UUID(int=0), version=1, kind="contract", **self.model_dump())
        return self


class Extraction(Input):
    purpose: Literal["identity", "receipt"]
    reader: Literal["local", "hermes"] = "local"
    files: list[SourceFile] = Field(min_length=1, max_length=2)

    @model_validator(mode="after")
    def bounded_receipt(self):
        if self.reader == "hermes" and self.purpose != "identity":
            raise ValueError("hermes_identity_only")
        if self.purpose == "receipt" and len(self.files) != 1:
            raise ValueError("one_receipt_required")
        return self


class PaymentWithReceipt(Payment):
    receipt: SourceFile
    reviewed: Annotated[bool, Field(strict=True)]

    @field_validator("reviewed")
    @classmethod
    def explicitly_reviewed(cls, value):
        if not value:
            raise ValueError("receipt_review_required")
        return value


def normalized(value):
    value = "".join(
        c for c in unicodedata.normalize("NFD", value.upper()) if unicodedata.category(c) != "Mn"
    )
    return re.sub(r"[ \t]+", " ", value).strip()


def parse_fields(text, purpose):
    """Only explicitly labelled, unique values are proposed. Conflicts remain manual."""
    raw_lines = [
        re.sub(r"[ \t]+", " ", unicodedata.normalize("NFC", line).upper()).strip()[:200]
        for line in text[:50000].splitlines()
        if line.strip()
    ]
    lines = [normalized(line) for line in raw_lines]
    fields, warnings = {}, []

    def unique(key, values):
        values = {v for v in values if v}
        if len(values) == 1:
            fields[key] = values.pop()
        elif len(values) > 1:
            warnings.append("Hay valores diferentes para el mismo dato; complétalo manualmente.")

    def labelled(label):
        values = []
        for i, line in enumerate(lines):
            match = re.fullmatch(r"(?:" + label + r")\s*[:\-]?\s*(.*)", line)
            if match:
                value = raw_lines[i][match.start(1) :].strip()
                if not value and i + 1 < len(lines):
                    value = raw_lines[i + 1]
                values.append(value)
        return values

    if purpose == "identity":
        labels = {
            "NOMBRES",
            "APELLIDOS",
            "NUMERO",
            "NUIP",
            "REPUBLICA DE COLOMBIA",
            "CEDULA DE CIUDADANIA",
            "FECHA DE NACIMIENTO",
            "LUGAR DE NACIMIENTO",
            "FECHA Y LUGAR DE EXPEDICION",
        }
        alpha = lambda value: (
            normalized(value) not in labels
            and bool(re.fullmatch(r"[A-ZÑÁÉÍÓÚÜ][A-ZÑÁÉÍÓÚÜ '\-]{2,119}", value))
        )
        full = [v for v in labelled("NOMBRE COMPLETO") if alpha(v)]
        names = [v for v in labelled("NOMBRES") if alpha(v)]
        surnames = [v for v in labelled("APELLIDOS") if alpha(v)]
        below = {}
        for key, label in [("names", "NOMBRES"), ("surnames", "APELLIDOS")]:
            positions = [i for i, line in enumerate(lines) if line == label]
            if len(positions) == 1 and positions[0] > 0 and alpha(raw_lines[positions[0] - 1]):
                below[key] = raw_lines[positions[0] - 1]
        if set(below) == {"names", "surnames"}:
            names, surnames = [below["names"]], [below["surnames"]]
        if len(set(names)) == len(set(surnames)) == 1:
            full.append(names[0] + " " + surnames[0])
        unique("name", full)
        numbers = []
        for line in lines:
            match = re.fullmatch(
                r"(?:NUMERO|NUIP|CEDULA(?: DE CIUDADANIA)?|C\.?C\.?)\s*[:\-]?\s*([0-9][0-9. ]{4,20})",
                line,
            )
            if match:
                value = re.sub(r"\D", "", match[1])
                if 5 <= len(value) <= 12:
                    numbers.append(value)
        unique("document_number", numbers)
        unique(
            "document_city",
            [
                v
                for v in labelled("LUGAR DE EXPEDICION|CIUDAD DE EXPEDICION")
                if alpha(v) and len(v) <= 80
            ],
        )
    else:
        amounts = []
        for value in labelled(
            r"VALOR(?: TRANSFERIDO| DE LA TRANSFERENCIA| PAGADO)?|MONTO(?: TRANSFERIDO)?|TOTAL(?: PAGADO)?"
        ):
            value = re.sub(r"^(?:COP|\$)\s*", "", value).replace(" ", "")
            value = re.sub(r",00$", "", value)
            if re.fullmatch(r"[1-9]\d{0,11}|[1-9]\d{0,2}(?:\.\d{3})+", value):
                amount = int(value.replace(".", ""))
                if 0 < amount <= 1_000_000_000_000:
                    amounts.append(str(amount))
        unique("amount", amounts)
        dates = []
        for value in labelled(r"FECHA(?: DEL PAGO| DE TRANSFERENCIA| DE LA TRANSFERENCIA)?"):
            match = re.match(r"^(\d{4})-(\d{2})-(\d{2})(?:\s|$)", value)
            other = re.match(r"^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s|$)", value)
            try:
                if match:
                    dates.append(date(*map(int, match.groups())).isoformat())
                elif other:
                    day, month, year = map(int, other.groups())
                    dates.append(date(year, month, day).isoformat())
            except ValueError:
                pass
        unique("paid_on", dates)
        unique(
            "reference",
            [
                v
                for v in labelled("REFERENCIA|NUMERO DE TRANSACCION|COMPROBANTE")
                if re.fullmatch(r"[A-Z0-9][A-Z0-9\-]{3,79}", v)
            ],
        )
    return {"fields": fields, "warnings": list(dict.fromkeys(warnings))}


def hermes_suggestions(result):
    """Never expose model prose or accept inferred extra identity/payment fields."""
    if not isinstance(result, dict) or set(result) != {"fields", "warnings"}:
        raise ValueError("invalid_hermes_result")
    fields = result["fields"]
    if not isinstance(fields, dict) or set(fields) - {"name", "document_number", "document_city"}:
        raise ValueError("invalid_hermes_fields")
    for key, value in fields.items():
        if not isinstance(value, str) or not value.strip():
            raise ValueError("invalid_hermes_field")
        if key == "document_number":
            valid = re.fullmatch(r"[0-9]{5,12}", value)
        else:
            valid = (
                len(value) <= (120 if key == "name" else 80)
                and re.fullmatch(
                    r"[A-Za-zÑñÁÉÍÓÚÜáéíóúü][A-Za-zÑñÁÉÍÓÚÜáéíóúü '\-().]{1,119}", value
                )
                and not re.search(r"https?\b|www\b", value, re.IGNORECASE)
            )
        if not valid:
            raise ValueError("invalid_hermes_field")
    return {
        "fields": fields,
        "warnings": ["No se pudieron leer todos los datos. Completa los faltantes manualmente."]
        if len(fields) < 3
        else [],
        "requires_review": True,
        "processing": "hermes",
        "stored": False,
    }


def read_with_hermes(result):
    from ..hermes import bridge

    try:
        if not isinstance(result, dict) or set(result) != {"images"}:
            raise ValueError("invalid_prepared_images")
        images = result["images"]
        if not isinstance(images, list) or not 1 <= len(images) <= 2:
            raise ValueError("invalid_prepared_images")
        for image in images:
            if (
                not isinstance(image, dict)
                or set(image) != {"mime_type", "data_base64"}
                or image["mime_type"] != "image/jpeg"
            ):
                raise ValueError("invalid_prepared_image")
            SourceFile(filename="cedula.jpg", **image)
        return hermes_suggestions(
            bridge.request(
                "/documents/extract",
                {"purpose": "identity", "images": images},
                timeout=30,
            )
        )
    except (HTTPException, ValueError, TypeError, KeyError):
        raise HTTPException(503, "document_hermes_unavailable") from None


def extract_documents(data):
    if not _slots.acquire(blocking=False):
        raise HTTPException(503, "document_reader_busy")
    try:
        env = {
            "PATH": "/usr/bin:/bin",
            "LANG": "C.UTF-8",
            "OMP_THREAD_LIMIT": "1",
            "PYTHONDONTWRITEBYTECODE": "1",
        }
        # The parent owns the private temporary root, so killed/timed-out workers
        # cannot leave identity scans behind in the API container's tmpfs.
        with tempfile.TemporaryDirectory(prefix="jardines-reader-") as temporary:
            env["TMPDIR"] = temporary
            with subprocess.Popen(
                [sys.executable, "-m", "app.sales.document_worker"],
                cwd=Path(__file__).resolve().parents[2],
                env=env,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            ) as child:
                try:
                    output, _ = child.communicate(
                        data.model_dump_json().encode(),
                        timeout=12 if data.reader == "hermes" else 40,
                    )
                except subprocess.TimeoutExpired:
                    try:
                        os.killpg(child.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    child.communicate()
                    raise HTTPException(503, "document_reader_timeout") from None
        if len(output) > (6 * 1024 * 1024 if data.reader == "hermes" else 32768):
            raise HTTPException(422, "document_unreadable")
        try:
            result = json.loads(output)
        except (ValueError, TypeError):
            raise HTTPException(422, "document_unreadable") from None
        if not isinstance(result, dict):
            raise HTTPException(422, "document_unreadable")
        if result.get("error"):
            raise HTTPException(
                503 if result["error"] == "document_reader_unavailable" else 422, result["error"]
            )
        if child.returncode == 0 and data.reader == "hermes":
            return read_with_hermes(result)
        if child.returncode != 0 or not isinstance(result.get("fields"), dict):
            raise HTTPException(422, "document_unreadable")
        return {**result, "requires_review": True, "processing": "local", "stored": False}
    except OSError:
        raise HTTPException(503, "document_reader_unavailable") from None
    finally:
        _slots.release()
