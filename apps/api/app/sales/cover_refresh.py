"""Owner-run additive cover copies. No HTTP route, financial edits or original rewrites."""

import base64
import hashlib
import json
import re
from io import BytesIO
from uuid import NAMESPACE_URL, UUID, uuid5

from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    BooleanObject,
    ContentStream,
    DictionaryObject,
    IndirectObject,
    NullObject,
    StreamObject,
    TextStringObject,
)

from . import contracts, services
from .models import Document

REVISION = "minimal-cover-reference-v2-20261130"


def page_fingerprint(page):
    """Compare page content/resources/annotations, ignoring only parent backreferences."""

    def canonical(value, ancestors):
        if isinstance(value, IndirectObject):
            value = value.get_object()
        identity = id(value)
        if identity in ancestors:
            return "cycle"
        if isinstance(value, DictionaryObject):
            ancestors = ancestors | {identity}
            fields = {
                str(k): canonical(v, ancestors)
                for k, v in value.items()
                if k not in ("/Parent", "/P", "/Length")
            }
            if isinstance(value, StreamObject):
                fields["stream_sha256"] = hashlib.sha256(value.get_data()).hexdigest()
            return fields
        if isinstance(value, (ArrayObject, list)):
            return [canonical(v, ancestors | {identity}) for v in value]
        if isinstance(value, bytes):
            return {"bytes": value.hex()}
        if isinstance(value, BooleanObject):
            return value.value
        if isinstance(value, NullObject):
            return None
        return str(value)

    return hashlib.sha256(json.dumps(canonical(page, set()), sort_keys=True).encode()).hexdigest()


def build_copy(content, data, lot):
    reader = PdfReader(BytesIO(content), strict=True)
    if reader.is_encrypted:
        raise ValueError("encrypted_pdf_requires_review")
    root = reader.trailer["/Root"]
    if reader.get_fields() or re.search(rb"/ByteRange\s*\[", content):
        raise ValueError("signed_or_form_pdf_requires_review")
    if any(key in root for key in ("/Perms", "/OpenAction", "/AA")):
        raise ValueError("unsupported_active_pdf")
    if not 2 <= len(reader.pages) <= 2000 or tuple(reader.pages[0].mediabox) != (0, 0, 612, 792):
        raise ValueError("unrecognized_contract_cover")
    normalize = lambda value: "".join(value.split()).casefold()
    text = normalize(reader.pages[0].extract_text())
    plan = contracts.calculate_plan(data)
    required = [
        "JARDINES DEL ENCANTO",
        "compraventa",
        "PRECIO FINAL",
        "PREPARADO PARA",
        f"Manzana {lot['block']} · Lote {lot['lot']}",
        f"Área contractual {data.area_m2} m²",
        data.buyer.name,
        contracts.long_date(data.contract_date),
        f"{data.installment_count} cuotas",
    ]
    required += [
        contracts.money(plan[key]).removesuffix(" COP")
        for key in ("agreed_price", "initial_amount", "financed_amount")
    ]
    required.append(
        f"Separación de {contracts.money(data.reservation_amount)} incluida en la inicial"
        if data.reservation_amount
        else "Sin abono inicial registrado"
    )
    if data.co_buyer:
        required.append(data.co_buyer.name)
    if not all(normalize(value) in text for value in required):
        raise ValueError("cover_snapshot_mismatch")
    for page in reader.pages:
        if "/AA" in page or any(
            a.get_object().get("/Subtype") == "/Widget" for a in page.get("/Annots", [])
        ):
            raise ValueError("unsupported_active_pdf")
    references = re.findall(r"Ref\.\s*([0-9a-f]{12})\b", reader.pages[0].extract_text())
    if len(references) != 1:
        raise ValueError("source_reference_requires_review")
    reference = references[0]
    for page in reader.pages[1:]:
        if any(r != reference for r in re.findall(r"Ref\.\s*([0-9a-f]{12})\b", page.extract_text())):
            raise ValueError("source_reference_mismatch")
    writer = PdfWriter()
    cover = writer.add_page(PdfReader(BytesIO(contracts.render_pdf(data, lot, plan))).pages[0])
    # Reviewed snapshots carry later sale/version metadata. Retain the original
    # printed reference rather than recalculating it from that later metadata.
    stream = ContentStream(cover.get_contents(), cover.pdf)
    replaced = 0
    for operands, operator in stream.operations:
        if operator == b"Tj" and len(operands) == 1 and re.fullmatch(
            r"Ref\. [0-9a-f]{12}", str(operands[0])
        ):
            operands[0] = TextStringObject(f"Ref. {reference}")
            replaced += 1
    if replaced != 1:
        raise ValueError("generated_reference_requires_review")
    cover.replace_contents(stream)
    if re.findall(r"Ref\.\s*([0-9a-f]{12})\b", cover.extract_text()) != [reference]:
        raise ValueError("cover_reference_changed")
    for page in reader.pages[1:]:
        writer.add_page(page)
    writer.add_metadata({"/Title": "Contrato · portada minimalista · Jardines del Encanto"})
    result = BytesIO()
    writer.write(result)
    output = result.getvalue()
    copied = PdfReader(BytesIO(output), strict=True)
    if len(copied.pages) != len(reader.pages) or [
        page_fingerprint(p) for p in copied.pages[1:]
    ] != [page_fingerprint(p) for p in reader.pages[1:]]:
        raise ValueError("contract_suffix_changed")
    return output


def prepare_one(db, source_id):
    source = db.execute(
        "SELECT id,sale_id,filename,mime_type,signed_on,content,created_at FROM crm.sale_documents WHERE id=%s AND kind='contract'",
        (source_id,),
    ).fetchone()
    if not source:
        raise ValueError("source_contract_missing")
    if source["signed_on"] is not None:
        raise ValueError("signed_contract_requires_review")
    if source["mime_type"] != "application/pdf" or not source["filename"].startswith(
        ("contrato-", "expediente-")
    ):
        raise ValueError("unrecognized_contract_source")
    content = bytes(source["content"])
    text = PdfReader(BytesIO(content), strict=True).pages[0].extract_text()
    if "PORTERÍA DEL PROYECTO" in text:
        return {"state": "already_minimal", "source_id": str(source["id"])}
    snapshots = db.execute(
        "SELECT contract_input FROM crm.contract_reviewed_inputs WHERE sale_id=%s AND created_at=%s",
        (source["sale_id"], source["created_at"]),
    ).fetchall()
    if len(snapshots) != 1:
        raise ValueError("source_snapshot_ambiguous")
    data = contracts.ContractInput.model_validate(snapshots[0]["contract_input"])
    output = build_copy(content, data, contracts.resolve_lot(data))
    return {
        "state": "prepared",
        "source_id": str(source["id"]),
        "sale_id": str(source["sale_id"]),
        "source_sha256": hashlib.sha256(content).hexdigest(),
        "output_sha256": hashlib.sha256(output).hexdigest(),
        "filename": ("expediente" if source["filename"].startswith("expediente-") else "contrato")
        + f"-portada-minimal-v2-{source['id']}.pdf",
        "content": output,
    }


def refresh_one(db, source_id, actor, *, expected_sha256=None):
    if not db.execute(
        "SELECT 1 FROM crm.users WHERE id=%s AND role='admin'", (actor["id"],)
    ).fetchone():
        raise ValueError("administrator_required")
    prepared = prepare_one(db, source_id)
    if prepared["state"] == "already_minimal":
        return prepared
    if expected_sha256 is not None and expected_sha256 != prepared["source_sha256"]:
        raise ValueError("source_contract_drift")
    sale_id = UUID(prepared["sale_id"])
    sale = services.sale_row(db, sale_id)
    data = Document(
        request_id=uuid5(NAMESPACE_URL, f"jardines/{REVISION}/{source_id}"),
        version=sale["version"],
        kind="contract",
        filename=prepared["filename"],
        mime_type="application/pdf",
        data_base64=base64.b64encode(prepared["content"]).decode(),
    )
    _, previous = services.replay(db, "document", sale_id, data)
    if previous is None:
        services.document(db, sale_id, data, actor)
        services.history(
            db,
            sale_id,
            actor,
            f"Portada minimalista autorizada por el propietario. Copia de impresión del documento {source_id}; original y referencia conservados. Versión de impresión definitiva; sustituye copias de portada previas. Sin modificar cláusulas, anexos, firma ni pagos.",
        )
    document = db.execute(
        "SELECT id,content FROM crm.sale_documents WHERE sale_id=%s AND filename=%s ORDER BY created_at,id DESC",
        (sale_id, data.filename),
    ).fetchall()
    if (
        len(document) != 1
        or hashlib.sha256(bytes(document[0]["content"])).hexdigest() != prepared["output_sha256"]
    ):
        raise ValueError("cover_copy_persistence_mismatch")
    original = db.execute(
        "SELECT content FROM crm.sale_documents WHERE id=%s", (source_id,)
    ).fetchone()
    if (
        not original
        or hashlib.sha256(bytes(original["content"])).hexdigest() != prepared["source_sha256"]
    ):
        raise ValueError("original_contract_changed")
    return {k: v for k, v in prepared.items() if k != "content"} | {
        "state": "created" if previous is None else "replayed",
        "document_id": str(document[0]["id"]),
    }
