"""Owner-approved Acacías facts, separate from channel policies and conversation history."""

from datetime import UTC, datetime

START = datetime(2026, 12, 13, 22, tzinfo=UTC)
END = datetime(2026, 12, 21, 5, tzinfo=UTC)
PRIVATE_INVITATION = (
    "El domingo 20 de diciembre tendremos un pasadía en Acacías, Meta. "
    "El cupo cuesta $80.000 COP con transporte de ida y vuelta o $40.000 COP sin transporte. "
    "¿Cuántas personas asisten con transporte y cuántas sin transporte? "
    "El horario y los puntos de encuentro están por confirmar."
)
FACTS = (
    "Próximo evento de Jardines del Encanto: pasadía del domingo 20 de diciembre de 2026 "
    "en Acacías, Meta. Tarifas por persona: $80.000 COP con transporte de ida y vuelta; "
    "$40.000 COP sin transporte. Se visitará el proyecto y los clientes podrán visitar "
    "su lote y consultar con el equipo cómo completar su cuota inicial. "
    "El horario, lugar exacto y punto de salida todavía no están confirmados. "
    "No anuncies sorteos, premios, actividades ni inclusiones que no estén confirmadas. "
    "El pasadía y los pagos del lote se registran por separado. "
    "En privado, pregunta cuántas personas van con transporte y cuántas sin transporte "
    "y calcula el total. Si faltan nombre o celular, pídelos solo por privado. "
    "En comentarios no pidas datos personales: invita a continuar por mensaje privado. "
    "No prometas cupos, boletas ni pagos confirmados. Los saldos de lotes se consultan en privado con un asesor. "
    "Esta información reemplaza las fechas y sedes de ferias anteriores para preguntas por el próximo evento."
)


def campaign_active(now: datetime | None = None) -> bool:
    return START <= (now or datetime.now(UTC)) < END


def event_knowledge(knowledge: str, now: datetime | None = None) -> str:
    if campaign_active(now):
        return (FACTS + "\n\n" + knowledge)[:4000]
    return knowledge
