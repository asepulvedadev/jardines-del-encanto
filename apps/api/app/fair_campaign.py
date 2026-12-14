"""Owner-confirmed active fair; historical campaigns and published profiles remain intact."""

from datetime import UTC, datetime

from .social.pasadia_knowledge import campaign_active, event_knowledge

CAMPAIGN_ID = "suba_2026_12_13"
STARTS_AT = datetime.fromisoformat("2026-12-13T08:00:00-05:00")
ENDS_AT = datetime.fromisoformat("2026-12-13T17:00:00-05:00")
FACTS = (
    "FERIA VIGENTE: Gran Feria Inmobiliaria Jardines del Encanto, domingo 13 de diciembre "
    "de 2026, de 8:00 a. m. a 5:00 p. m. (hora de Colombia). "
    "Lugar: Salón de eventos en Suba, Bogotá. "
    "Dirección: Cra. 51 #129-18, piso 4, Bogotá. Parqueadero gratuito y ascensores. "
    "Los lotes del proyecto están en Acacías, Meta; Suba es el lugar de la feria. "
    "Esta fecha y sede sustituyen las invitaciones de Soacha y Kennedy, que son históricas. "
    "No anuncies Soacha, Kennedy ni una fecha anterior como la próxima feria. "
    "Asesor comercial: Johan, +57 300 8348478; enlace directo https://wa.me/573008348478. "
    "Si no tienes un dato confirmado o piden atención humana, deriva a ese asesor sin inventar respuestas. "
    "Página del proyecto: https://jardinesdelencanto.site/. "
    "Los clientes con lote o contrato son clientes, no leads nuevos de captación."
)
GREETING = (
    "Hola, soy Sara, asistente comercial del proyecto Jardines del Encanto, ubicado en "
    "Acacías, Meta. Es un gusto saludarte. A continuación te enviaré nuestra página web y "
    "el enlace a nuestro grupo de WhatsApp para que conozcas más del proyecto y de nuestra "
    "Gran Feria Inmobiliaria del domingo trece de diciembre de dos mil veintiséis, "
    "de ocho de la mañana a cinco de la tarde, en un salón de eventos en Suba, "
    "carrera cincuenta y uno, número ciento veintinueve dieciocho, piso cuatro, Bogotá. "
    "Contamos con parqueadero gratuito y ascensores."
)


def runtime_knowledge(knowledge):
    """Current owner facts win over old dates in persisted notes; never rewrite those notes."""
    now = datetime.now(UTC)
    reference = (
        "Contacto comercial de Jardines del Encanto: Johan, +57 300 8348478. "
        "Si no tienes un dato confirmado, deriva al asesor sin inventar. Las ferias anteriores ya finalizaron."
    )
    if campaign_active(now):
        return event_knowledge(reference + "\n\n" + knowledge, now)
    if now > ENDS_AT:
        return (reference + "\n\nInformación histórica o del proyecto: " + knowledge)[:4000]
    return (FACTS + "\n\nInformación adicional del proyecto: " + knowledge)[:4000]
