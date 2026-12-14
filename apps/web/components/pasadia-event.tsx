import { pasadia, eventMoney } from "../lib/pasadia";
import { whatsappLink } from "../lib/project";
import { PasadiaRegistrationLink } from "./lead-capture";

const requestMessage =
  "Hola. Quiero solicitar cupos para el pasadía de Jardines del Encanto en Acacías el 20 de diciembre. ¿Me ayudan a registrar los asistentes con y sin transporte?";

export function PasadiaContact() {
  return (
    <a className="button button-primary" href={whatsappLink(requestMessage)}
      data-pasadia-contact target="_blank" rel="noopener noreferrer">
      Solicitar cupos por WhatsApp <span aria-hidden="true">↗</span>
      <span className="sr-only"> (abre WhatsApp en otra pestaña)</span>
    </a>
  );
}

export function PasadiaEvent() {
  return (
    <section id="pasadia-acacias" className="pasadia-event" aria-labelledby="pasadia-title">
      <div className="container pasadia-event-layout">
        <div>
          <p className="eyebrow">PASADÍA · ACACÍAS, META</p>
          <h2 id="pasadia-title">Visita tu lote este 20 de diciembre</h2>
          <p>
            Recorre Jardines del Encanto y visita tu lote con el equipo comercial.
            Si te falta completar la cuota inicial, puedes hablar con un asesor
            para hacerlo durante la visita.
          </p>
          <div className="pasadia-actions">
            <PasadiaRegistrationLink />
            <PasadiaContact />
          </div>
          <p className="pasadia-logistics">
            Te confirmaremos el horario, el punto de encuentro y la logística
            del transporte cuando estén definidos.
          </p>
        </div>
        <div className="pasadia-event-prices">
          <time dateTime={pasadia.date}>{pasadia.dateLabel}</time>
          <dl>
            <div><dt>Con transporte de ida y vuelta</dt><dd>{eventMoney(pasadia.withTransport)} <small>COP / persona</small></dd></div>
            <div><dt>Sin transporte</dt><dd>{eventMoney(pasadia.withoutTransport)} <small>COP / persona</small></dd></div>
          </dl>
        </div>
      </div>
    </section>
  );
}
