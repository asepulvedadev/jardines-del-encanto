"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { phoneLabel, type Contact } from "./types";
import type { CustomerDirectoryEntry, CustomerProfile, CustomerSummaryData, SalesRequest } from "./sales-types";
import { collectionRatio, customerLedgerContact, customerName, customerProfilePayload, moneyLabel } from "./sales-model";

type Directory = { customers: CustomerDirectoryEntry[]; total: number };
type ProfileResult = { contact: Contact; profile: CustomerProfile };

export function CustomerSummary({ summary }: { summary: CustomerSummaryData }) {
  const ratio = collectionRatio(summary);
  const percent = ratio === null ? null : new Intl.NumberFormat("es-CO", { style: "percent", maximumFractionDigits: 1 }).format(ratio);
  return <section className="crm-panel crm-customer-summary" aria-labelledby="customer-summary-title">
    <div className="crm-sales-row-heading"><h3 id="customer-summary-title">Resumen de clientes</h3><span className="crm-subtle">Todos los clientes · Sin filtros</span></div>
    <dl className="crm-sales-totals crm-customer-counts">{([
      ["Clientes", summary.customers], ["Lotes", summary.lots], ["Separados", summary.reserved], ["Comprados", summary.purchased],
    ] as [string, number][]).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <dl className="crm-sales-totals">{([
      ["Valor acordado", summary.agreed_total], ["Recibido registrado", summary.paid_total], ["Saldo pendiente", summary.balance], ["Saldo vencido", summary.overdue_incomplete ? null : summary.overdue_total],
    ] as [string, number | null][]).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value === null ? "Por confirmar" : moneyLabel(value)}</dd></div>)}</dl>
    {ratio === null ? <p className="crm-subtle">Sin valor acordado para calcular el recaudo.</p> : <div className="crm-customer-collection"><label htmlFor="customer-collection-progress">Recaudo registrado · {percent} del valor acordado</label><progress id="customer-collection-progress" max={1} value={ratio}>{percent}</progress></div>}
    <p className="crm-subtle">{summary.missing_phone} clientes sin celular confirmado · {summary.pending_terms} lotes con financiación pendiente de completar.</p>
    {summary.overdue_incomplete && <p className="crm-subtle">El saldo vencido no se puede determinar por completo hasta confirmar las fechas y condiciones pendientes.</p>}
  </section>;
}

function CustomerProfileEditor({ customer, request, onSaved, onCancel }: {
  customer: CustomerDirectoryEntry; request: SalesRequest; onSaved: (value: ProfileResult) => void; onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const [name, setName] = useState(customerName(customer));
  const [phone, setPhone] = useState(customer.contact.phone ?? "");
  const [notes, setNotes] = useState(customer.profile?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    let saved: ProfileResult | undefined;
    try {
      saved = await request<ProfileResult>(`customers/${customer.contact.id}`, "PATCH", customerProfilePayload(customer.contact, name, phone, notes));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo guardar el cliente. Conservamos los datos ingresados."); }
    finally { lock.current = false; setBusy(false); }
    if (saved) { dialog.current?.close(); onSaved(saved); }
  }
  return <dialog ref={dialog} className="crm-customer-dialog" aria-labelledby="customer-profile-title" onClose={onCancel} onCancel={(event) => { if (busy) event.preventDefault(); }}>
    <form className="crm-sales-form" aria-busy={busy} onSubmit={(event) => void save(event)}>
      <h2 id="customer-profile-title">Editar información del cliente</h2>
      <fieldset disabled={busy}>
        <label>Nombre completo<input required maxLength={120} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>Celular (opcional)<input type="tel" maxLength={32} autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} aria-describedby="customer-phone-help" /></label>
        <p id="customer-phone-help" className="crm-sales-help">Déjalo vacío si aún no está confirmado. No se enviarán mensajes al guardar.</p>
        <label>Información adicional<textarea rows={4} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
      </fieldset>
      {error && <p className="crm-sales-error" role="alert">{error}</p>}
      <div className="crm-sales-actions"><button type="submit" className="crm-button" disabled={busy}>Guardar información</button><button type="button" className="crm-button crm-secondary" disabled={busy} onClick={() => dialog.current?.close()}>Cancelar</button></div>
      {busy && <p role="status">Guardando información del cliente…</p>}
    </form>
  </dialog>;
}

export function ClientsPanel({ request, onOpen, onCreate, onChanged, revision }: {
  request: SalesRequest;
  onOpen: (contact: Contact) => void;
  onCreate: () => void;
  onChanged: (contact?: Contact) => Promise<void>;
  revision: unknown;
}) {
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Directory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [register, setRegister] = useState(false);
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<Contact[]>([]);
  const [searching, setSearching] = useState(false);
  const [lookupError, setLookupError] = useState("");

  const [summary, setSummary] = useState<CustomerSummaryData | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState("");
  const [editing, setEditing] = useState<CustomerDirectoryEntry | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    setSummaryLoading(true);
    setSummaryError("");
    request<CustomerSummaryData>("customers/summary")
      .then((value) => { if (active) setSummary(value); })
      .catch((cause) => { if (active) setSummaryError(cause instanceof Error ? cause.message : "No se pudo cargar el resumen de clientes."); })
      .finally(() => { if (active) setSummaryLoading(false); });
    return () => { active = false; };
  }, [request, reload, revision]);
  function savedProfile(value: ProfileResult) {
    setEditing(null);
    setNotice("Información del cliente guardada.");
    setReload((current) => current + 1);
    void onChanged(value.contact).catch(() => {
      setNotice("La información se guardó, pero no se pudo actualizar el espacio de trabajo. Actualiza la vista; no vuelvas a guardar la misma operación.");
    });
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ q: query, offset: String(offset), limit: "50" });
    request<Directory>(`customers?${params}`)
      .then((value) => { if (active) setData(value); })
      .catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request, query, offset, reload, revision]);

  useEffect(() => {
    let active = true;
    setCandidates([]);
    setLookupError("");
    if (!register || search.trim().length < 2) { setSearching(false); return; }
    setSearching(true);
    const timer = setTimeout(() => {
      request<{ contacts: Contact[] }>(`customers/candidates?q=${encodeURIComponent(search.trim())}`)
        .then((value) => { if (active) setCandidates(value.contacts); })
        .catch((cause) => { if (active) setLookupError(cause.message); })
        .finally(() => { if (active) setSearching(false); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [request, register, search]);

  return <section className="crm-sales crm-customers" aria-label="Clientes con lotes y cartera">
    <div className="crm-sales-heading">
      <div><h2>Lotes separados o comprados</h2><p>Contratos, abonos, cuotas y saldo por cliente.</p></div>
      <div className="crm-sales-row-heading">
        <button className="crm-button crm-secondary" onClick={() => setReload((n) => n + 1)} disabled={loading}>Actualizar</button>
        <button className="crm-button" onClick={() => setRegister(!register)} aria-expanded={register}>Registrar cliente</button>
      </div>
    </div>
    {summaryLoading ? <p role="status">Cargando resumen de clientes…</p> : summaryError ? <div className="crm-sales-error" role="alert"><p>{summaryError}</p><button className="crm-button crm-secondary" onClick={() => setReload((value) => value + 1)}>Reintentar resumen</button></div> : summary && <CustomerSummary summary={summary} />}
    {notice && <p className="crm-sales-notice" role="status">{notice}</p>}
    {register && <section className="crm-panel crm-customer-register" aria-label="Registrar cliente con lote">
      <h3>Vincular un contacto a su lote</h3>
      <label>Buscar lead o cliente por nombre o celular
        <input type="search" value={search} maxLength={100} onChange={(e) => setSearch(e.target.value)} />
      </label>
      {searching && <p role="status">Buscando contactos…</p>}
      {lookupError && <p role="alert" className="crm-error">{lookupError}</p>}
      {!searching && search.trim().length >= 2 && !lookupError && !candidates.length && <p>No encontramos contactos.</p>}
      {candidates.map((contact) => <button key={contact.id} className="crm-customer-result" onClick={() => onOpen(contact)}>
        <span>{contact.name}<small>{phoneLabel(contact.phone)}</small></span><span>Asignar lote →</span>
      </button>)}
      <button className="crm-button crm-secondary" onClick={onCreate}>Crear contacto y asignar lote</button>
    </section>}
    <label className="crm-customer-search">Buscar en clientes con lotes
      <input type="search" value={query} maxLength={100} onChange={(e) => { setQuery(e.target.value); setOffset(0); }} />
    </label>
    {loading ? <p role="status">Cargando clientes y saldos…</p> : error ? <p className="crm-error" role="alert">{error}</p> : data && <>
      <p className="crm-subtle">{data.total} {data.total === 1 ? "cliente" : "clientes"} con lotes · No incluye leads sin separación.</p>
      {!data.customers.length ? <div className="crm-panel"><h3>{query ? "Sin coincidencias" : "Aún no hay clientes con lotes registrados"}</h3>
        <p>Usa «Registrar cliente» para elegir un contacto y registrar su separación. Los leads existentes no se convierten en compras automáticamente.</p></div> :
        <div className="crm-customer-grid">{data.customers.map((customer) => { const {contact, lots, summary} = customer; const displayName = customerName(customer); return <article className="crm-panel" key={contact.id}>
          <div className="crm-sales-row-heading"><h3>{displayName}</h3><button className="crm-button crm-secondary" onClick={() => onOpen(customerLedgerContact(customer))}>Abrir cartera</button></div>
          {displayName.toLocaleLowerCase("es-CO") !== contact.name.toLocaleLowerCase("es-CO") ? <p className="crm-subtle">Contacto en CRM: {contact.name}</p> : null}
          <p>{phoneLabel(contact.phone)}</p>
          {customer.profile?.notes && <p className="crm-customer-notes">{customer.profile.notes}</p>}
          <button className="crm-button crm-secondary" onClick={() => { setNotice(""); setEditing(customer); }}>Editar información</button>
          <ul className="crm-customer-lots">{lots.map((lot) => <li key={`${lot.block}-${lot.lot}`}>
            Manzana {lot.block} · Lote {lot.lot} <strong>{lot.status === "purchased" ? "Comprado" : "Separado"}</strong>
          </li>)}</ul>
          <dl className="crm-sales-totals">{([
            ["Valor acordado", summary.agreed_total], ["Abonado", summary.paid_total],
            ["Saldo pendiente", summary.balance], ["Saldo vencido", summary.overdue_incomplete ? null : summary.overdue_total],
          ] as [string, number | null][]).map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{amount === null ? "Por confirmar" : moneyLabel(amount)}</dd></div>)}</dl>
        </article>; })}</div>}
      <nav className="crm-sales-row-heading" aria-label="Paginación de clientes">
        <button className="crm-button crm-secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Anterior</button>
        <span>{data.total ? `${offset + 1}–${Math.min(offset + 50, data.total)} de ${data.total}` : "0 clientes"}</span>
        <button className="crm-button crm-secondary" disabled={offset + 50 >= data.total} onClick={() => setOffset(offset + 50)}>Siguiente</button>
      </nav>
    </>}
    {editing && <CustomerProfileEditor key={editing.contact.id} customer={editing} request={request} onSaved={savedProfile} onCancel={() => setEditing(null)} />}
  </section>;
}
