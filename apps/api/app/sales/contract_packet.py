"""Private unsigned contract with inert, bounded identity/payment print annexes."""

from io import BytesIO
from types import SimpleNamespace

from fastapi import HTTPException
from pypdf import PdfWriter
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer

from ..dossiers.files import decode, inert_pages, raster
from .contracts import _render_lock


def printable_packet(contract, attachments):
    # Pure file helpers only: no dormant dossier routes, schema or public links.
    validated = [
        (
            label,
            source,
            decode(SimpleNamespace(content_base64=source.data_base64, mime_type=source.mime_type)),
        )
        for label, source in attachments
    ]
    with _render_lock:
        writer = PdfWriter()
        inert_pages(writer, contract)
        style = ParagraphStyle("annex", fontName="JardinesManropeBold", fontSize=16, leading=22)
        for label, source, content in validated:
            out = BytesIO()
            story = [Paragraph(label, style), Spacer(1, 18)]
            if source.mime_type != "application/pdf":
                image = raster(content)
                image.thumbnail((1800, 2200))
                encoded = BytesIO()
                image.save(encoded, "JPEG", quality=88)
                story.append(
                    Image(BytesIO(encoded.getvalue()), width=500, height=610, kind="proportional")
                )
            SimpleDocTemplate(
                out, pagesize=letter, leftMargin=50, rightMargin=50, topMargin=45, bottomMargin=45
            ).build(story)
            inert_pages(writer, out.getvalue())
            if source.mime_type == "application/pdf":
                inert_pages(writer, content)
        writer.add_metadata({"/Title": "Contrato y anexos privados · Jardines del Encanto"})
        output = BytesIO()
        writer.write(output)
        content = output.getvalue()
        if len(content) > 5 * 1024 * 1024:
            raise HTTPException(422, "contract_packet_too_large")
        return content
