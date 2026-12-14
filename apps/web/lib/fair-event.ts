/** Owner-confirmed date/time; venue and amenities supplied by the owner. */
export const activeFair = {
  campaignId: "suba_2026_12_13",
  date: "2026-12-13",
  startsAt: "2026-12-13T08:00:00-05:00",
  endsAt: "2026-12-13T17:00:00-05:00",
  day: "13",
  month: "diciembre",
  dateLabel: "Domingo 13 de diciembre de 2026",
  hours: "8:00 a. m. a 5:00 p. m.",
  venue: "Salón de eventos — Suba",
  address: "Cra. 51 #129-18, piso 4, Bogotá",
  amenities: "Parqueadero gratuito y ascensores",
  message: "Hola, quiero información para asistir a la Gran Feria Inmobiliaria Jardines del Encanto el domingo 13 de diciembre de 2026, de 8:00 a. m. a 5:00 p. m., en el Salón de eventos — Suba, Cra. 51 #129-18, piso 4, Bogotá.",
} as const;

export function fairEventGraph() {
  return {
    "@type": "Event",
    "@id": "https://jardinesdelencanto.site/#fair-suba-20261213",
    name: "Gran Feria Inmobiliaria Jardines del Encanto — Suba",
    startDate: activeFair.startsAt,
    endDate: activeFair.endsAt,
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    url: "https://jardinesdelencanto.site/#encuentro-suba",
    location: {
      "@type": "Place",
      name: activeFair.venue,
      address: { "@type": "PostalAddress", streetAddress: "Cra. 51 #129-18, piso 4", addressLocality: "Bogotá", addressCountry: "CO" },
    },
    organizer: { "@type": "Organization", name: "Jardines del Encanto", url: "https://jardinesdelencanto.site/" },
    description: "Conoce el proyecto de lotes en Acacías, Meta, y conversa con el equipo comercial. La feria se realiza en Suba, Bogotá; los lotes están en Acacías.",
  };
}
