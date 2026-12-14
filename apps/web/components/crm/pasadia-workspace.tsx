"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { eventMoney, pasadia, pasadiaTotal, type PasadiaCoupon } from "../../lib/pasadia";
import { PasadiaCouponDetails, PasadiaPaymentBadge } from "../pasadia-coupon";

type Ticket = PasadiaCoupon & {
  id: number;
  name: string;
  phone: string;
  version: number;
  origin: "web" | "crm";
};

const endpoint = "/api/crm/pasadia";
const initial = { name: "", phone: "", withTransport: 0, withoutTransport: 1 };
const code = (id: number) => `ACA-${String(id).padStart(6, "0")}`;

export function PasadiaWorkspace({ backHref }: { backHref: "/crm" | "/contratos" }) {
  const [form, setForm] = useState(initial);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [csrf, setCsrf] = useState("");
  const [error, setError] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const [saving, setSaving] = useState(false);
  const [changingPayment, setChangingPayment] = useState(false);
  const paymentLock = useRef(false);
  const [loading, setLoading] = useState(true);
  const key = useRef("");
  const quantity = form.withTransport + form.withoutTransport;
  const total = pasadiaTotal(form.withTransport, form.withoutTransport);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal, cache: "no-store" });
        if (response.status === 401) { setSignedOut(true); return; }
        if (!response.ok) throw new Error();
        const data = await response.json();
        setCsrf(data.csrf_token);
        setTickets(data.registrations);
      } catch {
        if (!controller.signal.aborted) setError("No pudimos cargar el módulo. Recarga la página para intentarlo de nuevo.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!csrf || saving || quantity < 1 || quantity > pasadia.maxAttendees) return;
    if (!key.current) key.current = crypto.randomUUID();
    setSaving(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({
          name: form.name, phone: form.phone,
          with_transport: form.withTransport, without_transport: form.withoutTransport,
          request_id: key.current,
        }),
      });
      if (response.status === 409) {
        setError("Ya hay una inscripción con ese celular. Revisa el listado o consulta al administrador.");
        return;
      }
      if (response.status === 422) {
        setError("Revisa el celular colombiano y la cantidad de asistentes.");
        return;
      }
      if (!response.ok) throw new Error();
      const saved: Ticket = await response.json();
      setTickets(previous => [saved, ...previous.filter(item => item.id !== saved.id)]);
      setTicket(saved);
      setForm(initial);
      key.current = "";
    } catch {
      setError("No pudimos confirmar el guardado. Puedes volver a intentar con los mismos datos.");
    } finally { setSaving(false); }
  }

  async function changePayment(item: Ticket) {
    if (!csrf || paymentLock.current) return;
    const paid = !item.paid;
    if (!window.confirm(paid ? "¿Confirmas que recibiste el pago completo de este cupón?" : "¿Volver a marcar este cupón como por pagar? El cambio quedará en el historial.")) return;
    paymentLock.current = true;
    setChangingPayment(true);
    setError("");
    try {
      const response = await fetch(`${endpoint}/${item.id}/payment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ paid, version: item.version }),
        signal: AbortSignal.timeout(12000),
      });
      if (response.status === 409) return setError("Este cupón cambió. Recarga la página antes de registrar el pago otra vez.");
      if (response.status === 401) { setSignedOut(true); return; }
      if (!response.ok) throw new Error();
      const updated: Ticket = await response.json();
      setTickets(previous => previous.map(entry => entry.id === updated.id ? updated : entry));
      setTicket(previous => previous?.id === updated.id ? updated : previous);
    } catch {
      setError("No pudimos confirmar el cambio. Recarga la página para verificar el estado actual.");
    } finally {
      paymentLock.current = false;
      setChangingPayment(false);
    }
  }

  function edit(value: Partial<typeof initial>) {
    key.current = "";
    setForm(previous => ({ ...previous, ...value }));
  }

  return (
    <main className="pasadia-workspace">
      <header className="pasadia-no-print">
        <a href={backHref}>← Volver al espacio comercial</a>
        <p className="pasadia-kicker">JARDINES DEL ENCANTO · EVENTOS</p>
        <h1>Registro al pasadía</h1>
        <p>{pasadia.dateLabel} · {pasadia.place}</p>
        <p>Horario y puntos de encuentro por confirmar.</p>
      </header>
      {loading && <p role="status">Cargando inscripciones…</p>}
      {signedOut && <a href="/login">Iniciar sesión para registrar asistentes</a>}
      {error && <p role="alert" className="pasadia-no-print">{error}</p>}
      {csrf && <div className="pasadia-workspace-grid pasadia-no-print">
        <form onSubmit={save} className="pasadia-panel">
          <h2>Nueva inscripción</h2>
          <label>Nombre de quien se inscribe
            <input required disabled={saving} minLength={2} maxLength={120} autoComplete="name" value={form.name} onChange={e => edit({ name: e.target.value })} />
          </label>
          <label>Celular
            <input required disabled={saving} type="tel" minLength={10} maxLength={24} autoComplete="tel" value={form.phone} onChange={e => edit({ phone: e.target.value })} />
          </label>
          <fieldset disabled={saving}>
            <legend>¿Cuántas personas asisten?</legend>
            <label>Con transporte · {eventMoney(pasadia.withTransport)} COP
              <input required type="number" min={0} max={pasadia.maxAttendees} value={form.withTransport} onChange={e => edit({ withTransport: Number(e.target.value) })} />
            </label>
            <label>Sin transporte · {eventMoney(pasadia.withoutTransport)} COP
              <input required type="number" min={0} max={pasadia.maxAttendees} value={form.withoutTransport} onChange={e => edit({ withoutTransport: Number(e.target.value) })} />
            </label>
          </fieldset>
          <p className="pasadia-total" aria-live="polite">{quantity} asistentes <strong>{eventMoney(total)} COP</strong></p>
          <button type="submit" disabled={saving || quantity < 1 || quantity > pasadia.maxAttendees}>
            {saving ? "Registrando…" : "Registrar y generar cupón"}
          </button>
        </form>
        <section className="pasadia-panel" aria-labelledby="pasadia-registered">
          <h2 id="pasadia-registered">Inscripciones guardadas</h2>
          {tickets.length === 0 ? <p>Aún no hay inscripciones visibles.</p> :
            <ul className="pasadia-attendees">{tickets.map(item => <li key={item.id}>
              <span><strong>{item.name}</strong><br />{item.with_transport + item.without_transport} asistentes · {eventMoney(item.total)} COP<br /><PasadiaPaymentBadge paid={item.paid} /> · {item.origin === "web" ? "Formulario web" : "CRM"}</span>
              <button type="button" onClick={() => setTicket(item)} aria-label={`Ver cupón de ${item.name}`}>{code(item.id)}</button>
            </li>)}</ul>}
        </section>
      </div>}
      {ticket && <section className="pasadia-panel pasadia-ticket" aria-labelledby="pasadia-ticket-title">
        <p className="pasadia-kicker">JARDINES DEL ENCANTO</p>
        <h2 id="pasadia-ticket-title">Cupón de inscripción</h2>
        <p><strong>{code(ticket.id)}</strong> · {ticket.name}</p>
        <p>Celular: +{ticket.phone}</p>
        <p>Código público: <strong className="pasadia-coupon-code">{ticket.code}</strong></p>
        <PasadiaCouponDetails coupon={ticket} />
        <div className="pasadia-actions pasadia-no-print">
          <button type="button" disabled={changingPayment || signedOut} onClick={() => void changePayment(ticket)}>
            {changingPayment ? "Guardando…" : ticket.paid ? "Volver a por pagar" : "Marcar como pagado"}
          </button>
          <a href={`/pasadia#${ticket.code}`} target="_blank" rel="noopener noreferrer">Abrir cupón para compartir</a>
          <button type="button" onClick={() => window.print()}>Imprimir o guardar como PDF</button>
        </div>
      </section>}
    </main>
  );
}
