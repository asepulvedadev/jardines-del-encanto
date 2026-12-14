"""Owner-template contract drafts; exact COP arithmetic and no payment/signature side effects."""

import base64
import calendar
import hashlib
import json
from datetime import date
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from threading import RLock
from typing import Annotated
from uuid import UUID, uuid5
from xml.sax.saxutils import escape

from fastapi import HTTPException
from pydantic import Field, field_validator, model_validator

from . import services
from .models import Date, Document, Input, LotIdentity, Money, SaleCreate, Version

ASSETS = Path(__file__).parent / "assets"
_render_lock = RLock()

TEMPLATE_VERSION = "jardines-owner-contract-20261128-v5"


class Buyer(Input):
    name: str = Field(min_length=3, max_length=120)
    document_number: str = Field(min_length=3, max_length=40)
    document_city: str = Field(min_length=2, max_length=80)
    address: str = Field(min_length=5, max_length=180)
    civil_status: str = Field(min_length=2, max_length=60)
    phone: str = Field(min_length=7, max_length=32)

    @field_validator("*")
    @classmethod
    def clean_text(cls, value):
        if any(ord(c) < 32 for c in value):
            raise ValueError("invalid_contract_text")
        value = value.strip()
        if not value:
            raise ValueError("invalid_contract_text")
        return value


class ContractInput(Input):
    lot_reference: str | None = Field(default=None, pattern=r"^source-lot-[0-9]{1,4}$")
    manual_lot: LotIdentity | None = Field(default=None, exclude_if=lambda value: value is None)
    area_m2: str = Field(pattern=r"^[0-9]{1,6}(?:\.[0-9]{1,2})?$")
    list_price: Money
    initial_amount: Money | None = Field(default=None, exclude_if=lambda value: value is None)
    reservation_amount: Annotated[int, Field(strict=True, ge=0, le=1_000_000_000_000)] = 500000
    discount: Annotated[int, Field(strict=True, ge=0, le=1_000_000_000_000)] = 0
    installment_count: Annotated[int, Field(strict=True, ge=1, le=24)]
    contract_date: Date
    initial_due_date: Date
    first_installment_date: Date
    buyer: Buyer
    co_buyer: Buyer | None = None
    sale_id: UUID | None = None
    version: Version | None = None

    @model_validator(mode="after")
    def valid_terms(self):
        if (self.lot_reference is None) == (self.manual_lot is None):
            raise ValueError("contract_lot_identity_required")
        if self.discount >= self.list_price or float(self.area_m2) <= 0:
            raise ValueError("invalid_contract_amount")
        agreed = self.list_price - self.discount
        initial = (
            self.initial_amount if self.initial_amount is not None else (agreed * 30 + 50) // 100
        )
        if initial >= agreed or agreed - initial < self.installment_count:
            raise ValueError("invalid_contract_initial")
        if initial < self.reservation_amount:
            raise ValueError("initial_below_reservation")
        if not self.contract_date <= self.initial_due_date < self.first_installment_date:
            raise ValueError("invalid_contract_dates")
        if (self.sale_id is None) != (self.version is None):
            raise ValueError("sale_version_required")
        if (
            self.first_installment_date.year * 12
            + self.first_installment_date.month
            - 1
            + self.installment_count
            - 1
        ) // 12 > 9999:
            raise ValueError("contract_date_out_of_range")
        if self.co_buyer and self.co_buyer.document_number == self.buyer.document_number:
            raise ValueError("duplicate_contract_buyer")
        return self


class ContractCreate(ContractInput):
    request_id: UUID
    reviewed: Annotated[bool, Field(strict=True)]

    @field_validator("reviewed")
    @classmethod
    def must_review(cls, value):
        if not value:
            raise ValueError("contract_review_required")
        return value


def calculate_plan(data: ContractInput):
    agreed = data.list_price - data.discount
    initial = data.initial_amount if data.initial_amount is not None else (agreed * 30 + 50) // 100
    financed = agreed - initial
    base = financed // data.installment_count
    installments = []
    for index in range(data.installment_count):
        month = data.first_installment_date.month - 1 + index
        year = data.first_installment_date.year + month // 12
        if year > 9999:
            raise ValueError("contract_date_out_of_range")
        month = month % 12 + 1
        due = date(
            year, month, min(data.first_installment_date.day, calendar.monthrange(year, month)[1])
        )
        installments.append(
            {
                "due_date": due.isoformat(),
                "amount": base
                if index < data.installment_count - 1
                else financed - base * (data.installment_count - 1),
            }
        )
    return {
        "list_price": data.list_price,
        "discount": data.discount,
        "agreed_price": agreed,
        "initial_amount": initial,
        "reservation_amount": data.reservation_amount,
        "remaining_initial": initial - data.reservation_amount,
        "financed_amount": financed,
        "initial_due_date": data.initial_due_date.isoformat(),
        "installments": installments,
    }


@lru_cache(maxsize=1)
def lot_catalog():
    return json.loads((ASSETS / "contract-lots.json").read_text())


def options(db, contact_id):
    contact = db.execute(
        "SELECT name, phone FROM crm.contacts WHERE id=%s", (contact_id,)
    ).fetchone()
    if not contact:
        raise HTTPException(404, "contact_not_found")
    assignments = {
        (r["block"], r["lot"]): r
        for r in db.execute("SELECT id, contact_id, block, lot FROM crm.sales").fetchall()
    }
    return {
        "contact": dict(contact),
        "template_version": TEMPLATE_VERSION,
        "skipped_references": lot_catalog()["skipped"],
        "lots": [
            {
                **r,
                "assigned": (r["block"], r["lot"]) in assignments,
                "own_sale_id": str(assignments[(r["block"], r["lot"])]["id"])
                if (r["block"], r["lot"]) in assignments
                and assignments[(r["block"], r["lot"])]["contact_id"] == contact_id
                else None,
            }
            for r in lot_catalog()["lots"]
        ],
    }


def resolve_lot(data: ContractInput):
    """Resolve the explicit identity without implying catalog verification for manual lots."""
    if data.manual_lot is not None:
        return data.manual_lot.model_dump()
    lot = next((r for r in lot_catalog()["lots"] if r["id"] == data.lot_reference), None)
    if not lot:
        raise HTTPException(422, "contract_lot_not_verified")
    return lot


def resolve(db, contact_id, data, *, lock=False):
    services.require_contact(db, contact_id)
    lot = resolve_lot(data)
    plan = calculate_plan(data)
    if data.sale_id:
        row = services.sale_row(db, data.sale_id, lock=lock)
        if row["contact_id"] != contact_id:
            raise HTTPException(404, "sale_not_found")
        services.require_version(row, data.version)
        if (row["block"], row["lot"]) != (lot["block"], lot["lot"]):
            raise HTTPException(409, "contract_terms_mismatch")
        current = services.view(db, data.sale_id, row)
        actual_rows = [
            {"due_date": r["due_date"].isoformat(), "amount": r["amount"]}
            for r in current["installments"]
        ]
        if (
            row["terms_pending"]
            or row["initial_amount"] != plan["initial_amount"]
            or row["agreed_price"] != plan["agreed_price"]
            or row["initial_due_date"].isoformat() != plan["initial_due_date"]
            or actual_rows != plan["installments"]
        ):
            raise HTTPException(409, "contract_terms_mismatch")
    elif db.execute(
        "SELECT 1 FROM crm.sales WHERE block=%s AND lot=%s", (lot["block"], lot["lot"])
    ).fetchone():
        raise HTTPException(409, "lot_already_assigned")
    return lot, plan


def money(value):
    return "$" + f"{value:,}".replace(",", ".") + " COP"


MONTHS = (
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
)


def long_date(value):
    if isinstance(value, str):
        value = date.fromisoformat(value)
    return f"{value.day} de {MONTHS[value.month - 1]} de {value.year}"


def render_pdf(data, lot, plan, *, draft=True):
    with _render_lock:
        return _render_pdf(data, lot, plan, draft=draft)


def _render_pdf(data, lot, plan, *, draft=True):
    # Imports are local so unrelated ledger reads do not initialize the PDF renderer.
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import (
        HRFlowable,
        KeepTogether,
        PageBreak,
        Paragraph,
        SimpleDocTemplate,
        Spacer,
        Table,
        TableStyle,
    )

    if "JardinesManrope" not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont("JardinesManrope", str(ASSETS / "Manrope-Regular.ttf")))
        pdfmetrics.registerFont(TTFont("JardinesManropeBold", str(ASSETS / "Manrope-Bold.ttf")))
    forest = colors.HexColor("#062619")
    leaf = colors.HexColor("#507010")
    border = colors.HexColor("#D9E1D5")
    body = ParagraphStyle(
        "Body", fontName="JardinesManrope", fontSize=10, leading=15, textColor=forest, spaceAfter=9
    )
    title = ParagraphStyle(
        "Title", fontName="JardinesManropeBold", parent=body, fontSize=21, leading=26, spaceAfter=12
    )
    heading = ParagraphStyle(
        "Heading",
        fontName="JardinesManropeBold",
        parent=body,
        fontSize=11,
        leading=16,
        spaceBefore=13,
        spaceAfter=6,
        keepWithNext=True,
    )
    small = ParagraphStyle(
        "Small", parent=body, fontSize=9, leading=12, textColor=colors.HexColor("#526056")
    )
    table_head = ParagraphStyle(
        "TableHead", parent=small, fontName="JardinesManropeBold", textColor=colors.white
    )
    table_money = ParagraphStyle(
        "TableMoney", parent=small, fontName="JardinesManropeBold", textColor=forest, alignment=2
    )

    def p(text, style=body):
        return Paragraph(escape(text), style)

    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=letter,
        leftMargin=48,
        rightMargin=48,
        topMargin=122,
        bottomMargin=65,
        title="Contrato de compraventa Jardines del Encanto",
        author="Jardines del Encanto",
        invariant=1,
    )
    checksum = hashlib.sha256(
        json.dumps(
            data.model_dump(mode="json", exclude={"request_id", "reviewed"}), sort_keys=True
        ).encode()
    ).hexdigest()[:12]

    def cover(canvas, document):
        canvas.saveState()
        # White paper and fine rules replace the full-bleed photo and dark panel.
        canvas.setFillColor(forest)
        canvas.drawImage(
            str(ASSETS / "contract-logo.png"), 48, 696, width=54, height=64.125, mask="auto"
        )
        canvas.setFont("JardinesManropeBold", 11)
        canvas.drawString(124, 741, "JARDINES DEL ENCANTO")
        canvas.setFillColor(colors.HexColor("#526056"))
        canvas.setFont("JardinesManrope", 9)
        canvas.drawString(124, 722, "Acacías, Meta · Documento contractual")
        canvas.setFont("JardinesManropeBold", 7.5)
        canvas.drawRightString(564, 754, "DOCUMENTO PARA FIRMA")
        canvas.setStrokeColor(border)
        canvas.setLineWidth(0.6)
        canvas.line(48, 677, 564, 677)

        canvas.setFillColor(forest)
        canvas.setFont("JardinesManropeBold", 26)
        canvas.drawString(48, 638, "Contrato de compraventa")
        canvas.setFillColor(colors.HexColor("#526056"))
        canvas.setFont("JardinesManrope", 9)
        canvas.drawString(48, 616, "DE TERRENO RURAL · ACACÍAS, META")

        # Keep the original gate photograph at its native aspect ratio, within margins.
        canvas.drawImage(str(ASSETS / "contract-cover.jpg"), 338, 438, width=226, height=127.125)
        canvas.setFont("JardinesManrope", 7)
        canvas.drawString(338, 425, "PORTERÍA DEL PROYECTO")
        lot_label = f"Manzana {lot['block']} · Lote {lot['lot']}"
        lot_size = 18
        while True:
            lot_style = ParagraphStyle(
                "CoverLot",
                parent=body,
                fontName="JardinesManropeBold",
                fontSize=lot_size,
                leading=lot_size * 1.3,
                spaceAfter=0,
            )
            lot_line = p(lot_label, lot_style)
            _, lot_height = lot_line.wrap(266, 56)
            if lot_height <= 56 or lot_size <= 13:
                break
            lot_size -= 0.5
        lot_line.drawOn(canvas, 48, 566 - lot_height)
        canvas.setFillColor(colors.HexColor("#526056"))
        canvas.setFont("JardinesManrope", 10)
        canvas.drawString(48, 494, f"Área contractual {data.area_m2} m²")
        canvas.setFont("JardinesManrope", 8)
        canvas.drawString(48, 474, "PRECIO FINAL")

        def amount(value, x, y, width, size):
            label = money(value).removesuffix(" COP")
            while pdfmetrics.stringWidth(label, "JardinesManropeBold", size) > width:
                size -= 0.5
            canvas.setFillColor(forest)
            canvas.setFont("JardinesManropeBold", size)
            canvas.drawString(x, y, label)

        amount(plan["agreed_price"], 48, 445, 266, 26)
        canvas.setFillColor(colors.HexColor("#526056"))
        canvas.setFont("JardinesManrope", 7.5)
        canvas.drawString(48, 428, "PESOS COLOMBIANOS")
        canvas.setStrokeColor(border)
        canvas.line(48, 399, 564, 399)
        canvas.setFont("JardinesManrope", 9)
        canvas.drawString(
            48, 374, "Inicial · 30 %" if data.initial_amount is None else "Inicial acordada"
        )
        canvas.drawString(
            310, 374, "Financiado · 70 %" if data.initial_amount is None else "Saldo financiado"
        )
        amount(plan["initial_amount"], 48, 349, 238, 19)
        amount(plan["financed_amount"], 310, 349, 254, 19)
        canvas.setFillColor(colors.HexColor("#526056"))
        canvas.setFont("JardinesManrope", 9)
        canvas.drawString(
            48,
            305,
            f"Separación de {money(plan['reservation_amount'])} incluida en la inicial"
            if plan["reservation_amount"]
            else (
                "Sin abono inicial registrado · Inicial del 30 % pendiente"
                if data.initial_amount is None
                else "Sin abono inicial registrado · Inicial acordada pendiente"
            ),
        )
        canvas.drawString(
            48, 286, f"Saldo en {data.installment_count} cuotas mensuales · ver calendario anexo"
        )
        canvas.setStrokeColor(border)
        canvas.line(48, 264, 564, 264)
        canvas.setFillColor(forest)
        canvas.setFont("JardinesManropeBold", 8)
        canvas.drawString(48, 243, "PREPARADO PARA")
        buyer_names = " / ".join(b.name for b in [data.buyer, data.co_buyer] if b is not None)
        size = 12.5
        while True:
            buyer_style = ParagraphStyle(
                "CoverBuyer",
                parent=body,
                fontSize=size,
                leading=size * 1.35,
                textColor=forest,
                spaceAfter=0,
            )
            buyer_line = p(buyer_names, buyer_style)
            _, height = buyer_line.wrap(516, 62)
            if height <= 62 or size <= 11:
                break
            size -= 0.5
        buyer_line.drawOn(canvas, 48, 226 - height)
        canvas.setFillColor(colors.HexColor("#526056"))
        canvas.setFont("JardinesManrope", 8)
        canvas.drawString(48, 124, "FECHA DEL CONTRATO")
        canvas.setFillColor(forest)
        canvas.setFont("JardinesManrope", 10)
        canvas.drawString(48, 105, long_date(data.contract_date))
        canvas.setStrokeColor(border)
        canvas.line(48, 64, 564, 64)
        canvas.setFillColor(colors.HexColor("#526056"))
        canvas.setFont("JardinesManrope", 8)
        canvas.drawString(48, 43, "Jardines del Encanto · Acacías, Meta")
        canvas.drawRightString(564, 43, f"Página {document.page}")
        canvas.setFont("JardinesManrope", 6.5)
        canvas.drawString(48, 27, f"Ref. {checksum}")
        canvas.restoreState()

    def footer(canvas, document):
        canvas.saveState()
        # Letterhead is vector artwork; the owner's original logo stays unchanged.
        canvas.setFillColor(colors.HexColor("#EEF3E8"))
        corner = canvas.beginPath()
        corner.moveTo(0, 792)
        corner.lineTo(194, 792)
        corner.curveTo(108, 766, 85, 715, 0, 703)
        corner.close()
        canvas.drawPath(corner, fill=1, stroke=0)
        corner = canvas.beginPath()
        corner.moveTo(612, 24)
        corner.lineTo(440, 24)
        corner.curveTo(520, 42, 550, 70, 612, 84)
        corner.close()
        canvas.drawPath(corner, fill=1, stroke=0)
        canvas.setStrokeColor(border)
        canvas.setLineWidth(0.7)
        canvas.rect(24, 44, 564, 726, fill=0, stroke=1)
        canvas.setStrokeColor(leaf)
        canvas.setLineWidth(1.3)
        canvas.line(24, 770, 154, 770)
        canvas.line(588, 44, 458, 44)
        canvas.setFillColor(forest)
        canvas.setFont("JardinesManropeBold", 11)
        canvas.drawString(48, 747, "JARDINES DEL ENCANTO")
        canvas.setFont("JardinesManrope", 8.5)
        canvas.setFillColor(colors.HexColor("#526056"))
        canvas.drawString(48, 730, "Acacías, Meta · Documento contractual")
        canvas.drawImage(
            str(ASSETS / "contract-logo.png"), 507, 698, width=55, height=65.3, mask="auto"
        )
        canvas.setFillColor(forest)
        canvas.setFont("JardinesManropeBold", 7.5)
        canvas.drawString(48, 704, "DOCUMENTO PARA FIRMA")
        canvas.setStrokeColor(border)
        canvas.setLineWidth(0.5)
        canvas.line(48, 688, 564, 688)
        canvas.setFillColor(colors.HexColor("#526056"))
        canvas.setFont("JardinesManrope", 7)
        canvas.drawString(48, 36, f"Ref. {checksum}")
        canvas.setFillColor(forest)
        canvas.rect(0, 0, 612, 24, fill=1, stroke=0)
        canvas.setFillColor(colors.white)
        canvas.setFont("JardinesManrope", 8)
        canvas.drawString(48, 9, "Jardines del Encanto · Acacías, Meta")
        canvas.drawRightString(564, 9, f"Página {document.page}")
        canvas.restoreState()

    story = [
        Spacer(1, 1),
        PageBreak(),
        p("Contrato de compraventa de terreno rural", title),
        p(
            f"Manzana {lot['block']} · Lote {lot['lot']} · Área contractual {data.area_m2} m²",
            heading,
        ),
        p(f"Acacías, Meta · {long_date(data.contract_date)}", small),
    ]
    buyers = [data.buyer] + ([data.co_buyer] if data.co_buyer else [])
    buyer_text = " y ".join(
        f"{b.name}, identificado(a) con cédula de ciudadanía número {b.document_number} de {b.document_city}, actuando en nombre propio"
        for b in buyers
    )
    story += [
        p("Partes", heading),
        p(
            "Entre los suscritos a saber: INMOBILIARIA BAQUERO S.A.S, con NIT 901.934.090-1, cuyo representante legal es ANDERSSON BAQUERO OROSCO, identificado con cédula de ciudadanía número 1.122.135.826 de Acacías (Meta), quien para los efectos del presente contrato se denomina PROMITENTE VENDEDOR; y "
            + buyer_text
            + ", quien(es) en adelante se denomina(n) PROMITENTE(S) COMPRADOR(ES), se celebra el presente contrato que se rige por las siguientes cláusulas:"
        ),
        p("Primera  Objeto", heading),
        p(
            f"El PROMITENTE VENDEDOR se obliga a vender al PROMITENTE COMPRADOR un derecho de cuota del lote No. {lot['block']}-{lot['lot']}, equivalente a un área de {data.area_m2} m², que hace parte de un proceso de subdivisión con matrícula inmobiliaria No. 232-74303 de la Oficina de Registro de Instrumentos Públicos de Acacías, Meta, cédula catastral No. 00-02-0007-0105-000 (mayor área) y radicado de subdivisión en planeación No. 50006-0-25-0160, que conforman el proyecto JARDINES DEL ENCANTO, ubicado en la vereda Betania, jurisdicción de Acacías, Meta. El comprador se compromete a comprar los respectivos derechos de propiedad, dominio, posesión y mejoras que actualmente tiene y ejerce sobre el inmueble."
        ),
        p("Segunda  Tradición", heading),
        p(
            "El inmueble que por este contrato se promete vender y comprar lo adquirió el PROMITENTE VENDEDOR mediante contrato de compraventa."
        ),
        p("Tercera  Otras obligaciones", heading),
        p(
            "El PROMITENTE VENDEDOR se obliga a transferir el dominio objeto del presente contrato libre de venta a tercero, hipotecas, demandas civiles, embargos y en general de todo gravamen o limitación del dominio; saldrá al saneamiento en los casos de la ley y se encuentra al día libre de impuestos."
        ),
        p("Cuarta  Precio y forma de pago", heading),
        p(
            f"El precio del derecho de cuota es {money(plan['agreed_price'])}. El precio de lista es {money(plan['list_price'])} y el descuento acordado es {money(plan['discount'])}. La forma de pago es la siguiente:"
        ),
    ]
    summary = [
        ["Concepto", "Valor"],
        ["Precio final", money(plan["agreed_price"])],
        [
            "Inicial del 30 %" if data.initial_amount is None else "Inicial acordada",
            money(plan["initial_amount"]),
        ],
        [
            "Separación incluida en la inicial"
            if plan["reservation_amount"]
            else "Abono inicial registrado",
            money(plan["reservation_amount"]),
        ],
        [
            "Inicial restante después de separación"
            if plan["reservation_amount"]
            else "Inicial pendiente",
            money(plan["remaining_initial"]),
        ],
        [
            "Saldo financiado del 70 %" if data.initial_amount is None else "Saldo financiado",
            money(plan["financed_amount"]),
        ],
    ]

    def table(rows, widths, compact=False):
        t = Table(
            [
                [
                    p(c, table_head if i == 0 else table_money if j == len(row) - 1 else small)
                    for j, c in enumerate(row)
                ]
                for i, row in enumerate(rows)
            ],
            colWidths=widths,
            repeatRows=1,
            hAlign="LEFT",
        )
        t.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), forest),
                    (
                        "ROWBACKGROUNDS",
                        (0, 1),
                        (-1, -1),
                        [colors.white, colors.HexColor("#F6F7F1")],
                    ),
                    ("LINEBELOW", (0, 0), (-1, 0), 0.5, forest),
                    ("LINEBELOW", (0, 1), (-1, -1), 0.4, border),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 10),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                    ("TOPPADDING", (0, 0), (-1, -1), 2 if compact else 8),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 2 if compact else 8),
                ]
            )
        )
        return t

    story += [
        KeepTogether(
            [
                table(summary, [332, 184]),
                Spacer(1, 10),
                p(
                    (
                        f"Se pacta una separación de {money(plan['reservation_amount'])} para el {long_date(data.contract_date)}, incluida en la {'inicial del 30 %' if data.initial_amount is None else 'inicial acordada'}. El saldo de inicial de {money(plan['remaining_initial'])} para el {long_date(data.initial_due_date)}. "
                        if plan["reservation_amount"]
                        else f"Sin abono inicial registrado. La {'inicial del 30 %' if data.initial_amount is None else 'inicial acordada'} de {money(plan['initial_amount'])} vence el {long_date(data.initial_due_date)}. "
                    )
                    + f"El saldo financiado de {money(plan['financed_amount'])} se pagará en {data.installment_count} cuotas mensuales, de acuerdo con el calendario anexo."
                ),
            ]
        )
    ]
    clauses = [
        (
            "Quinta  Penal",
            "En caso de incumplimiento de alguna de las partes, los promitentes establecen una multa penal del 20 % del valor total. Se dará por terminado el contrato al presentar mora en tres o más cuotas aquí estipuladas.",
        ),
        (
            "Sexta  Prórroga",
            "Solo se podrá prorrogar el término para el incumplimiento de las obligaciones cuando las partes lo acuerden por escrito, mediante cláusula agregada al presente instrumento y firmada por ambas partes por lo menos con dos días hábiles de anticipación al término inicial señalado para el otorgamiento de escrituras públicas al porcentaje.",
        ),
        (
            "Séptima  Protocolización del predio",
            "Se realizarán las escrituras públicas al porcentaje del predio vendido cuando se encuentre cancelado en su totalidad el valor antes mencionado y se dará por terminado el cumplimiento de este contrato, en la notaría del círculo de Acacías, Meta, cuando el predio esté pagado en su totalidad y a paz y salvo de impuesto predial.",
        ),
        (
            "Octava  Entrega",
            "La entrega real y material se realiza a la firma del presente documento. El vendedor hace entrega al comprador del bien adquirido y el comprador lo recibe a su entera satisfacción con las especificaciones de la cláusula primera, como cuerpo cierto.",
        ),
        (
            "Novena  Información de pagos",
            "En caso de no poder cubrir una cuota en el día estipulado, se deberá informar con días de anterioridad al número de contacto de la oficina.",
        ),
        (
            "Décima  Gastos",
            "Los gastos que ocasione la firma del contrato y los gastos notariales serán por mitad y el registro por parte del comprador.",
        ),
    ]
    for label, text in clauses:
        story.extend([p(label, heading), p(text)])
    story += [
        p(
            f"Los contratantes, leído y aprobado el documento, dan su asentimiento a lo estipulado y firman en Acacías, Meta, el {long_date(data.contract_date)}."
        ),
        p(
            "Los recibos de transferencias a la cuenta de ahorros No. 89000012405 de Bancolombia deben guardarse y enviarse mensualmente al número de la oficina 3209181158, con el número del lote y nombre del propietario."
        ),
        Spacer(1, 18),
    ]
    signatures = [
        p("El promitente vendedor", heading),
        Spacer(1, 24),
        HRFlowable(width="100%", thickness=0.7, color=border, spaceAfter=10),
        p("INMOBILIARIA BAQUERO S.A.S · NIT 901.934.090-1"),
        p("Representante ANDERSSON BAQUERO OROSCO", small),
        p("Teléfono 313 251 7596 · Dirección CR 18 5 105 LC 10 11VA ACOM", small),
    ]
    signature_blocks = [signatures]
    for b in buyers:
        signature_blocks.append(
            [
                p("Promitente comprador", heading),
                Spacer(1, 24),
                HRFlowable(width="100%", thickness=0.7, color=border, spaceAfter=10),
                p(b.name),
                p(f"C.C. {b.document_number} de {b.document_city}", small),
                p(f"Teléfono {b.phone} · Estado civil {b.civil_status}", small),
                p(f"Dirección {b.address}", small),
            ]
        )
    signature_width = (516 - 24 * (len(signature_blocks) - 1)) / len(signature_blocks)
    signature_cells = []
    signature_widths = []
    for index, block in enumerate(signature_blocks):
        if index:
            signature_cells.append("")
            signature_widths.append(24)
        signature_cells.append(block)
        signature_widths.append(signature_width)
    signatures_table = Table(
        [signature_cells],
        colWidths=signature_widths,
        style=TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 12),
            ]
        ),
    )
    story.append(KeepTogether([signatures_table]))
    story += [
        PageBreak(),
        p("Calendario de pagos", title),
        p(f"Manzana {lot['block']} · Lote {lot['lot']}", heading),
        p(
            "La separación se incluye en la inicial; ninguna fila representa un pago recibido."
            if plan["reservation_amount"]
            else (
                "Inicial del 30 % pendiente en su totalidad. Ninguna fila representa un pago recibido."
                if data.initial_amount is None
                else "Inicial acordada pendiente en su totalidad. Ninguna fila representa un pago recibido."
            ),
            small,
        ),
    ]
    schedule = [["Concepto", "Vencimiento", "Valor"]]
    if plan["reservation_amount"]:
        schedule.append(
            ["Separación", long_date(data.contract_date), money(plan["reservation_amount"])]
        )
    schedule.append(
        [
            "Saldo de inicial" if plan["reservation_amount"] else "Inicial pendiente",
            long_date(data.initial_due_date),
            money(plan["remaining_initial"]),
        ]
    )
    schedule += [
        [f"Cuota {i + 1} de {data.installment_count}", long_date(r["due_date"]), money(r["amount"])]
        for i, r in enumerate(plan["installments"])
    ]
    schedule += [["Total acordado", "", money(plan["agreed_price"])]]
    story += [
        table(schedule, [145, 205, 166], compact=True),
        Spacer(1, 10),
        p(
            "Los importes son pesos colombianos enteros. La última cuota ajusta el redondeo para que separación, saldo de inicial y financiación sumen exactamente el precio final."
            if plan["reservation_amount"]
            else "Los importes son pesos colombianos enteros. La última cuota ajusta el redondeo para que la inicial pendiente y la financiación sumen exactamente el precio final.",
            small,
        ),
    ]
    doc.build(story, onFirstPage=cover, onLaterPages=footer)
    return buffer.getvalue()


def preview(db, contact_id, data):
    lot, plan = resolve(db, contact_id, data)
    return {
        "plan": plan,
        "lot": lot,
        "template_version": TEMPLATE_VERSION,
        "pdf_base64": base64.b64encode(render_pdf(data, lot, plan)).decode(),
    }


def create_contract(db, contact_id, data, admin):
    fingerprint, previous = services.replay(db, "contract-create", contact_id, data)
    if previous is not None:
        return previous
    lot, plan = resolve(db, contact_id, data, lock=True)
    content = render_pdf(data, lot, plan, draft=False)
    if data.sale_id:
        sale = services.view(db, data.sale_id)
    else:
        terms = SaleCreate(
            request_id=uuid5(data.request_id, "sale"),
            block=lot["block"],
            lot=lot["lot"],
            agreed_price=plan["agreed_price"],
            initial_amount=plan["initial_amount"],
            initial_due_date=plan["initial_due_date"],
            installments=plan["installments"],
        )
        sale = services.create(db, contact_id, terms, admin)
    document = Document(
        request_id=uuid5(data.request_id, "document"),
        version=sale["version"],
        kind="contract",
        filename=f"contrato-M{lot['block']}-L{lot['lot']}-sin-firma.pdf",
        mime_type="application/pdf",
        data_base64=base64.b64encode(content).decode(),
        signed_on=None,
    )
    services.document(db, sale["id"], document, admin)
    services.history(
        db,
        sale["id"],
        admin,
        (
            f"Contrato generado desde {TEMPLATE_VERSION}; separación pactada de {money(plan['reservation_amount'])} incluida en {'inicial del 30 %' if data.initial_amount is None else 'inicial acordada'}. Sin registrar pagos ni firma."
            if plan["reservation_amount"]
            else f"Contrato generado desde {TEMPLATE_VERSION}; sin abono inicial, {'inicial del 30 %' if data.initial_amount is None else 'inicial acordada'} pendiente. Sin registrar pagos ni firma."
        ),
    )
    services.record_request(db, data, fingerprint, sale["id"])
    return services.view(db, sale["id"])
