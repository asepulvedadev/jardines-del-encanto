"""Bounded, inert print copies; originals remain separate private attachments."""

import base64
import binascii
import warnings
from io import BytesIO
from xml.sax.saxutils import escape

from fastapi import HTTPException
from PIL import Image as Raster
from pypdf import PdfReader, PdfWriter
from pypdf.errors import PyPdfError
from pypdf.generic import ArrayObject, DictionaryObject, IndirectObject, NameObject, StreamObject

MAX_FILE = 2 * 1024 * 1024
MAX_PACKET = 24 * 1024 * 1024
LABELS = {
    "id_front": "Cédula · frente",
    "id_back": "Cédula · reverso",
    "payment_receipt": "Comprobante aportado · pago sin verificar",
}
DANGEROUS = {
    "/Annots",
    "/AA",
    "/A",
    "/OpenAction",
    "/AcroForm",
    "/JS",
    "/JavaScript",
    "/EmbeddedFiles",
    "/EmbeddedFile",
    "/RichMedia",
    "/Launch",
    "/Collection",
    "/AF",
    "/XFA",
    "/PresSteps",
    "/Metadata",
}


def reader(content):
    value = PdfReader(BytesIO(content), strict=True)
    if value.is_encrypted or not 1 <= len(value.pages) <= 20:
        raise ValueError("unsupported_pdf")
    seen = set()
    nodes = 0

    def inspect(obj, depth=0):
        nonlocal nodes
        if depth > 60 or nodes > 100000:
            raise ValueError("pdf_too_complex")
        if isinstance(obj, IndirectObject):
            key = (obj.idnum, obj.generation)
            if key in seen:
                return
            seen.add(key)
            obj = obj.get_object()
        nodes += 1
        if isinstance(obj, DictionaryObject):
            # Printed imports must not invoke PostScript or resolve external files.
            if obj.get("/Subtype") == "/PS" or obj.get("/Type") == "/Filespec":
                raise ValueError("unsupported_pdf_resource")
            if isinstance(obj, StreamObject) and any(
                key in obj for key in ("/F", "/FFilter", "/FDecodeParms")
            ):
                raise ValueError("external_pdf_stream")
            if any(key in obj for key in ("/Ref", "/OPI")):
                raise ValueError("external_pdf_reference")
            for key in obj:
                if key not in ("/Parent", "/Annots", "/AA", "/A", "/Metadata"):
                    inspect(obj.raw_get(key), depth + 1)
        elif isinstance(obj, ArrayObject):
            for item in obj:
                inspect(item, depth + 1)

    for page in value.pages:
        inspect(page)
        if (
            not 0 < float(page.mediabox.width) <= 14400
            or not 0 < float(page.mediabox.height) <= 14400
        ):
            raise ValueError("unsupported_pdf_dimensions")
    return value


def raster(content):
    with warnings.catch_warnings():
        warnings.simplefilter("error", Raster.DecompressionBombWarning)
        with Raster.open(BytesIO(content)) as img:
            if img.format not in ("JPEG", "PNG") or img.width * img.height > 12_000_000:
                raise ValueError("invalid_image")
            img.verify()
        with Raster.open(BytesIO(content)) as img:
            img.load()
            # Metadata is deliberately not copied into the printable packet.
            return img.convert("RGB")


def decode(data):
    try:
        content = base64.b64decode(data.content_base64, validate=True)
        if not 0 < len(content) <= MAX_FILE:
            raise ValueError("invalid_size")
        if data.mime_type == "application/pdf":
            if not content.startswith(b"%PDF-") or not content.rstrip().endswith(b"%%EOF"):
                raise ValueError("invalid_pdf")
            reader(content)
        else:
            expected = b"\x89PNG\r\n\x1a\n" if data.mime_type == "image/png" else b"\xff\xd8\xff"
            if not content.startswith(expected):
                raise ValueError("invalid_mime")
            raster(content)
        return content
    except (
        binascii.Error,
        ValueError,
        KeyError,
        TypeError,
        RecursionError,
        OverflowError,
        OSError,
        SyntaxError,
        PyPdfError,
        Raster.DecompressionBombError,
        Raster.DecompressionBombWarning,
    ) as error:
        if isinstance(error, HTTPException):
            raise
        raise HTTPException(422, "invalid_document") from None


def inert_pages(writer, content):
    source = reader(content)
    seen = set()
    count = 0

    def clean(obj, depth=0):
        nonlocal count
        if depth > 60 or count > 100000:
            raise ValueError("pdf_too_complex")
        if isinstance(obj, IndirectObject):
            key = (id(obj.pdf), obj.idnum, obj.generation)
            if key in seen:
                return
            seen.add(key)
            obj = obj.get_object()
        count += 1
        if isinstance(obj, DictionaryObject):
            for key in list(obj.keys()):
                if key in DANGEROUS:
                    del obj[key]
                elif key != "/Parent":
                    clean(obj.raw_get(key), depth + 1)
        elif isinstance(obj, ArrayObject):
            for item in obj:
                clean(item, depth + 1)

    for page in source.pages:
        clean(page)
        writer.add_page(page, excluded_keys=["/Annots", "/AA", "/Metadata"])


def packet(dossier, documents, contract=None):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    from ..sales.contracts import ASSETS, _render_lock

    # ReportLab's font registry is process-global; share the contract render lock.
    with _render_lock:
        for name, file in [
            ("JardinesManrope", "Manrope-Regular.ttf"),
            ("JardinesManropeBold", "Manrope-Bold.ttf"),
        ]:
            if name not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont(name, str(ASSETS / file)))
        normal = ParagraphStyle(
            "dossier",
            fontName="JardinesManrope",
            fontSize=11,
            leading=17,
            textColor=colors.HexColor("#062619"),
        )
        title = ParagraphStyle(
            "title",
            parent=normal,
            fontName="JardinesManropeBold",
            fontSize=26,
            leading=32,
            spaceAfter=18,
        )
        body = BytesIO()
        story = [
            Image(str(ASSETS / "contract-logo.png"), width=150, height=120, kind="proportional"),
            Spacer(1, 18),
            Paragraph("Expediente del cliente", title),
            Paragraph(escape(dossier["name"]), normal),
            Spacer(1, 18),
        ]
        fields = {
            "name": "Nombre completo",
            "document_number": "Documento",
            "document_city": "Expedición",
            "phone": "Celular",
            "address": "Dirección",
            "civil_status": "Estado civil",
        }
        rows = [
            [
                Paragraph(label, normal),
                Paragraph(escape(dossier["buyer"].get(key) or "Pendiente"), normal),
            ]
            for key, label in fields.items()
        ]
        table = Table(rows, colWidths=[145, 335], hAlign="LEFT")
        table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#eef3e8")),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 12),
                    ("TOPPADDING", (0, 0), (-1, -1), 10),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
                ]
            )
        )
        story += [
            table,
            Spacer(1, 20),
            Paragraph(
                "Datos revisados por el equipo"
                if dossier["reviewed"]
                else "Pendiente de revisión del equipo",
                normal,
            ),
            Paragraph(
                "Uso privado · Los soportes aportados no confirman pagos ni firman un contrato.",
                normal,
            ),
        ]
        if dossier["notes"]:
            story += [
                Spacer(1, 14),
                Paragraph("Notas internas", normal),
                Paragraph(escape(dossier["notes"]), normal),
            ]
        story += [
            Spacer(1, 18),
            Paragraph(
                "Anexos: " + (", ".join(LABELS[d["kind"]] for d in documents) or "Sin documentos"),
                normal,
            ),
        ]
        SimpleDocTemplate(
            body, pagesize=letter, leftMargin=54, rightMargin=54, topMargin=40, bottomMargin=48
        ).build(story)
        writer = PdfWriter()
        inert_pages(writer, body.getvalue())
        for doc in documents:
            content = bytes(doc["content"])
            if doc["mime_type"] == "application/pdf":
                # Introduce each imported PDF with a clear, unverified-evidence label.
                label = BytesIO()
                SimpleDocTemplate(label, pagesize=letter).build(
                    [
                        Paragraph(LABELS[doc["kind"]], title),
                        Paragraph(
                            "Copia para impresión. Consulte el original privado para verificar firmas.",
                            normal,
                        ),
                    ]
                )
                inert_pages(writer, label.getvalue())
                inert_pages(writer, content)
            else:
                img = raster(content)
                encoded = BytesIO()
                img.save(encoded, "JPEG", quality=90)
                out = BytesIO()
                picture = Image(
                    BytesIO(encoded.getvalue()), width=480, height=580, kind="proportional"
                )
                SimpleDocTemplate(out, pagesize=letter, leftMargin=54, rightMargin=54).build(
                    [Paragraph(LABELS[doc["kind"]], normal), Spacer(1, 20), picture]
                )
                inert_pages(writer, out.getvalue())
        if contract:
            inert_pages(writer, bytes(contract["content"]))
        writer.add_metadata({"/Title": "Expediente privado · Jardines del Encanto"})
        writer.root_object.pop(NameObject("/AcroForm"), None)
        output = BytesIO()
        writer.write(output)
        result = output.getvalue()
        if len(result) > MAX_PACKET:
            raise HTTPException(422, "dossier_packet_too_large")
        return result
