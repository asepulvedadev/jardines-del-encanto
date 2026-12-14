import type { ReactNode } from "react";
import { whatsappLink } from "../lib/project";
import { activeFair } from "../lib/fair-event";

export { activeFair };

export function EventContactLink({
  children = "Quiero asistir · WhatsApp",
  className = "button button-lime",
}: {
  children?: ReactNode;
  className?: string;
}) {
  return (
    <a
      data-fair-event-contact={activeFair.campaignId}
      href={whatsappLink(activeFair.message)}
      className={className}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <span className="button-arrow" aria-hidden="true">
        ↗
      </span>
      <span className="sr-only"> (abre WhatsApp en otra pestaña)</span>
    </a>
  );
}

export function FairEvent() {
  return (
    <section
      id="encuentro-suba"
      className="fair-event"
      aria-labelledby="fair-event-title"
    >
      <div className="container event-invitation">
        <div className="event-copy">
          <p className="eyebrow">GRAN FERIA INMOBILIARIA · SUBA</p>
          <h2 id="fair-event-title">
            <span>Domingo {activeFair.day}</span>
            <br />
            de diciembre.
          </h2>
          <h3 className="event-main-venue">{activeFair.venue}</h3>
          <p>{activeFair.address}<br />{activeFair.hours} · Hora de Colombia</p>
          <p className="event-description">
            Una invitación para Bogotá, Soacha y sus alrededores. Ven a conocer
            Jardines del Encanto, conversa con nuestro equipo y resuelve tus
            dudas sobre tu próximo lote en Acacías, Meta.
          </p>
          <p>{activeFair.amenities}.</p>
          <EventContactLink />
          <p className="event-detail-note">
            Escríbenos para coordinar tu asistencia. El registro no reserva un lote.
          </p>
        </div>
        <div className="event-date-card">
          <p className="event-date-label">LA CITA ES ESTE DOMINGO</p>
          <time dateTime={activeFair.date} aria-label={activeFair.dateLabel}>
            <span className="event-weekday">Domingo</span>
            <strong>{activeFair.day}</strong>
            <span className="event-month">diciembre · 2026</span>
          </time>
          <p className="event-venue">{activeFair.venue}</p>
          <p className="event-place-note">
            El encuentro es en Suba, Bogotá.
            <br />
            Los lotes están en Acacías, Meta.
          </p>
        </div>
        <div className="event-topics" aria-label="Conversemos sobre tu proyecto">
          <p>
            <span>01</span> Conoce el proyecto y su ubicación
          </p>
          <p>
            <span>02</span> Pregunta por lotes y financiación
          </p>
          <p>
            <span>03</span> Coordina tu próxima visita
          </p>
        </div>
      </div>
    </section>
  );
}

export function FairEventQuestions() {
  return (
    <>
      <details>
        <summary>
          ¿Dónde y cuándo es la feria en Suba?
          <span aria-hidden="true">+</span>
        </summary>
        <p>
          Estaremos el {activeFair.dateLabel.toLowerCase()} en el{" "}
          {activeFair.venue}.
          {" "}{activeFair.address}. Horario: {activeFair.hours}, hora de Colombia.
          El evento es en Suba, Bogotá; los lotes del proyecto están en Acacías, Meta.
          Invitamos a las personas de Bogotá, Soacha y sus alrededores.
        </p>
      </details>
      <details>
        <summary>
          ¿Cómo puedo coordinar mi asistencia?
          <span aria-hidden="true">+</span>
        </summary>
        <p>
          Usa los botones de WhatsApp del evento para hablar con nuestro equipo
          y coordinar tu visita. Abrir el chat no
          confirma tu asistencia ni reserva un lote.
        </p>
      </details>
    </>
  );
}
