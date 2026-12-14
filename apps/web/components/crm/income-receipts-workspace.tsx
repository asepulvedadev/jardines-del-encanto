"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { colombiaToday, dateLabel, moneyLabel } from "./sales-model";
import {
  incomeReceiptsApi,
  receiptIsLinked,
  receiptMethods,
  receiptPdfHref,
} from "./income-receipt-model";
import type { IncomeReceipt, ReceiptMethod } from "./income-receipt-model";
import "./contract-advisor-workspace.css";
import "./income-receipts-workspace.css";

type Draft = {
  city: string;
  paid_on: string;
  amount: string;
  payer_name: string;
  payer_document: string;
  phone: string;
  concept: string;
  method: ReceiptMethod;
  reference: string;
  bank: string;
  approved_by: string;
  accounted_by: string;
};

const newDraft = (): Draft => ({
  city: "",
  paid_on: colombiaToday(),
  amount: "",
  payer_name: "",
  payer_document: "",
  phone: "",
  concept: "",
  method: "cash",
  reference: "",
  bank: "",
  approved_by: "",
  accounted_by: "",
});

const statusLabel = (receipt: IncomeReceipt) =>
  receiptIsLinked(receipt) ? "Vinculado a contrato" : "Disponible para vincular";

const unknownSave =
  "No pudimos confirmar si se emitió el recibo. Vuelve a intentar con los mismos datos para evitar duplicarlo.";

class ReceiptFailure extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

async function receiptRequest<T>(path: string, options?: RequestInit) {
  const response = await fetch(path, {
    credentials: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
    ...options,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw new ReceiptFailure(response.status, body?.detail ?? "request_failed");
  if (!body) throw new ReceiptFailure(502, "invalid_upstream_response");
  return body as T;
}

function failureMessage(cause: unknown, fallback: string) {
  if (!(cause instanceof ReceiptFailure)) return fallback;
  if (cause.status === 401) return "Tu sesión finalizó. Vuelve a iniciar sesión.";
  if (cause.status === 403) return "No tienes permiso para realizar esta operación.";
  if (cause.status === 404) return "El recibo no está disponible.";
  if (cause.code === "receipt_concept_too_long")
    return "Reduce el texto del concepto para que quepa en el PDF.";
  if (cause.code === "receipt_request_changed")
    return "Esta solicitud corresponde a otros datos. Revisa la lista antes de volver a emitir el recibo.";
  if (cause.status === 422)
    return "Revisa los datos: celular, fecha, valor y datos del medio de pago.";
  return fallback;
}

type ItemState<T> =
  | { state: "loading" }
  | { state: "ready"; data: T }
  | { state: "error"; message: string };

export function IncomeReceiptsWorkspace({
  user,
  csrf,
}: {
  user: { username: string; role: "admin" | "contracts_advisor" };
  csrf: string;
}) {
  const [draft, setDraft] = useState(newDraft);
  const [list, setList] = useState<ItemState<IncomeReceipt[]>>({ state: "loading" });
  const [detail, setDetail] = useState<ItemState<IncomeReceipt> | null>(null);
  const [notice, setNotice] = useState("");
  const [saveError, setSaveError] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [listAttempt, setListAttempt] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const saveLock = useRef(false);
  const downloadLock = useRef(false);
  const pending = useRef<{ requestId: string; body: string } | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void receiptRequest<{ receipts: IncomeReceipt[] }>(incomeReceiptsApi, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    }).then(
      (result) => {
        if (!controller.signal.aborted)
          setList({ state: "ready", data: result.receipts });
      },
      (failure: unknown) => {
        if (!controller.signal.aborted)
          setList({
            state: "error",
            message: failureMessage(failure, "No pudimos cargar los recibos."),
          });
      },
    );
    return () => controller.abort();
  }, [listAttempt]);

  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  useEffect(() => () => detailRequest.current?.abort(), []);

  const detailState = detail?.state;
  const detailId = detail?.state === "ready" ? detail.data.id : undefined;
  useEffect(() => {
    if (detailState && detailState !== "loading") detailHeading.current?.focus();
  }, [detailState, detailId]);

  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDirty(true);
    setNotice("");
    setSaveError("");
    setDraft((current) => ({
      ...current,
      ...(key === "method" && current.method !== value ? { reference: "", bank: "" } : {}),
      [key]: value,
    }));
  }

  function retryList() {
    setList({ state: "loading" });
    setListAttempt((current) => current + 1);
  }

  async function openReceipt(id: string) {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setDetail({ state: "loading" });
    setDownloadError("");
    try {
      const data = await receiptRequest<IncomeReceipt>(
        `${incomeReceiptsApi}/${encodeURIComponent(id)}`,
        { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]) },
      );
      if (!controller.signal.aborted) setDetail({ state: "ready", data });
    } catch (failure) {
      if (!controller.signal.aborted)
        setDetail({
          state: "error",
          message: failureMessage(failure, "No pudimos abrir el recibo."),
        });
    }
  }

  async function createReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveLock.current) return;
    saveLock.current = true;
    setBusy(true);
    setSaveError("");
    setNotice("");
    try {
      const payload = {
        city: draft.city.trim(),
        paid_on: draft.paid_on,
        amount: Number(draft.amount),
        payer_name: draft.payer_name.trim(),
        payer_document: draft.payer_document.trim(),
        phone: draft.phone.trim(),
        concept: draft.concept.trim().replace(/\s+/g, " "),
        method: draft.method,
        reference: draft.method === "cash" ? "" : draft.reference.trim(),
        bank: draft.method === "check" ? draft.bank.trim() : "",
        approved_by: draft.approved_by.trim(),
        accounted_by: draft.accounted_by.trim(),
      };
      const body = JSON.stringify(payload);
      if (!pending.current || pending.current.body !== body) {
        pending.current = { requestId: crypto.randomUUID(), body };
      }
      const receipt = await receiptRequest<IncomeReceipt>(incomeReceiptsApi, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ ...payload, request_id: pending.current.requestId }),
      });
      pending.current = null;
      detailRequest.current?.abort();
      setUncertain(false);
      setDirty(false);
      setDraft(newDraft());
      setNotice(`Se emitió el recibo N.º ${receipt.number}.`);
      setDownloadError("");
      setDetail({ state: "ready", data: receipt });
      retryList();
    } catch (failure) {
      const unknown = !(failure instanceof ReceiptFailure) ||
        failure.status >= 500 || [408, 429].includes(failure.status);
      if (unknown) setUncertain(true);
      setSaveError(unknown ? unknownSave : failureMessage(failure, "No se pudo emitir el recibo."));
    } finally {
      saveLock.current = false;
      setBusy(false);
    }
  }

  async function downloadReceipt(receipt: IncomeReceipt) {
    if (downloadLock.current) return;
    downloadLock.current = true;
    setDownloading(true);
    setDownloadError("");
    try {
      const response = await fetch(receiptPdfHref(receipt.id), {
        cache: "no-store",
        credentials: "same-origin",
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("application/pdf"))
        throw new ReceiptFailure(response.status, "receipt_pdf_unavailable");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `recibo-${receipt.number}.pdf`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      setDownloadError(failureMessage(failure, "No pudimos descargar el PDF. Intenta de nuevo."));
    } finally {
      downloadLock.current = false;
      setDownloading(false);
    }
  }

  const shown = detail?.state === "ready" ? detail.data : null;
  const locked = busy || uncertain;

  return (
    <div className="advisor-shell income-receipts">
      <a className="advisor-skip" href="#receipt-content">Ir al contenido</a>
      <aside className="advisor-sidebar" aria-label="Navegación comercial">
        <div className="crm-brand">Jardines<span>del Encanto.</span></div>
        <nav aria-label="Módulos">
          <a className="crm-button crm-secondary" href="/contratos">Contratos</a>
          <span className="advisor-nav-current" aria-current="page">Recibos de ingreso</span>
          {user.role === "admin" && <a className="crm-button crm-secondary" href="/crm">Volver al CRM</a>}
        </nav>
        <div className="advisor-account"><strong>{user.username}</strong></div>
      </aside>
      <main id="receipt-content" className="advisor-main">
        <header className="advisor-header">
          <div>
            <h1>Recibos de ingreso</h1>
            <p>Emite un recibo sin crear un contrato. Puedes vincularlo más adelante.</p>
          </div>
        </header>
        <div className="income-receipts-layout">
          <section className="advisor-customers income-receipts-form-panel" aria-labelledby="receipt-form">
            <h2 id="receipt-form">Nuevo recibo</h2>
            <p className="income-receipts-help">El número, el valor en letras y el nombre de quien lo elabora se asignan al emitir.</p>
            <form onSubmit={(event) => void createReceipt(event)} aria-busy={busy}>
              <fieldset disabled={locked} className="income-receipts-fields">
                <label>Ciudad<input required minLength={2} maxLength={45} value={draft.city} onChange={(event) => change("city", event.target.value)} /></label>
                <label>Fecha del pago<input required type="date" max={colombiaToday()} value={draft.paid_on} onChange={(event) => change("paid_on", event.target.value)} /></label>
                <label className="income-receipts-wide">Valor (COP)<input required type="number" min="1" max="999999999999" step="1" inputMode="numeric" value={draft.amount} onChange={(event) => change("amount", event.target.value)} /></label>
                <label className="income-receipts-wide">Recibí de<input required minLength={3} maxLength={100} value={draft.payer_name} onChange={(event) => change("payer_name", event.target.value)} /></label>
                <label>C.C. / NIT<input required minLength={3} maxLength={30} value={draft.payer_document} onChange={(event) => change("payer_document", event.target.value)} /></label>
                <label>Celular<input required type="tel" minLength={7} maxLength={32} value={draft.phone} onChange={(event) => change("phone", event.target.value)} /></label>
                <label className="income-receipts-wide">Por concepto de<textarea required minLength={3} rows={3} maxLength={480} value={draft.concept} onChange={(event) => change("concept", event.target.value)} /></label>
                <label className="income-receipts-wide">
                  Medio de pago
                  <select value={draft.method} onChange={(event) => change("method", event.target.value as ReceiptMethod)}>
                    {Object.entries(receiptMethods).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                  </select>
                </label>
                {draft.method !== "cash" && (
                  <label className={draft.method === "transfer" ? "income-receipts-wide" : undefined}>
                    {draft.method === "check" ? "Número de cheque" : "Referencia de transferencia"}
                    <input required maxLength={38} value={draft.reference} onChange={(event) => change("reference", event.target.value)} />
                  </label>
                )}
                {draft.method === "check" && <label>Banco<input required maxLength={40} value={draft.bank} onChange={(event) => change("bank", event.target.value)} /></label>}
                <label>Aprobado por <small>(opcional)</small><input maxLength={43} value={draft.approved_by} onChange={(event) => change("approved_by", event.target.value)} /></label>
                <label>Contabilizado por <small>(opcional)</small><input maxLength={43} value={draft.accounted_by} onChange={(event) => change("accounted_by", event.target.value)} /></label>
              </fieldset>
              {saveError && <p role="alert" className="income-receipts-error">{saveError}</p>}
              <div className="income-receipts-actions">
                <button type="submit" disabled={busy} className="crm-button">{uncertain ? "Reintentar emisión" : "Emitir recibo"}</button>
              </div>
              {busy && <p role="status">Confirmando la emisión…</p>}
            </form>
          </section>
          <div className="income-receipts-results">
            {notice && <p className="income-receipts-notice" role="status">{notice}</p>}
            {detail && (
              <section className="advisor-customers" aria-labelledby="receipt-detail">
                <h2 id="receipt-detail" ref={detailHeading} tabIndex={-1}>
                  {shown ? `Recibo N.º ${shown.number}` : "Detalle del recibo"}
                </h2>
                {detail.state === "loading" && <p role="status">Cargando recibo…</p>}
                {detail.state === "error" && <p role="alert" className="income-receipts-error">{detail.message}</p>}
                {shown && (
                  <>
                    <p className="income-receipts-status">{statusLabel(shown)}</p>
                    <dl className="income-receipts-details">
                      <div><dt>Valor (COP)</dt><dd>{moneyLabel(shown.amount)}</dd></div>
                      <div><dt>Ciudad y fecha</dt><dd>{shown.city} · {dateLabel(shown.paid_on)}</dd></div>
                      <div><dt>Recibí de</dt><dd>{shown.payer_name}</dd></div>
                      <div><dt>C.C. / NIT</dt><dd>{shown.payer_document}</dd></div>
                      <div><dt>Celular</dt><dd>{shown.phone}</dd></div>
                      <div><dt>Medio de pago</dt><dd>{receiptMethods[shown.method]}</dd></div>
                      {shown.reference && <div><dt>{shown.method === "check" ? "Número de cheque" : "Referencia"}</dt><dd>{shown.reference}</dd></div>}
                      {shown.bank && <div><dt>Banco</dt><dd>{shown.bank}</dd></div>}
                      <div className="income-receipts-wide"><dt>Por concepto de</dt><dd>{shown.concept}</dd></div>
                      <div className="income-receipts-wide"><dt>Valor en letras</dt><dd>{shown.amount_words || "Consulta el PDF"}</dd></div>
                      <div><dt>Elaborado por</dt><dd>{shown.prepared_by}</dd></div>
                      <div><dt>Aprobado por</dt><dd>{shown.approved_by || "Sin registrar"}</dd></div>
                      <div><dt>Contabilizado por</dt><dd>{shown.accounted_by || "Sin registrar"}</dd></div>
                    </dl>
                    <p className="income-receipts-help">El PDF deja el espacio de firma en blanco para diligenciarlo al imprimir.</p>
                    <div className="income-receipts-actions">
                      <button className="crm-button crm-secondary" type="button" disabled={downloading} onClick={() => void downloadReceipt(shown)}>Descargar PDF</button>
                      {!receiptIsLinked(shown) && (
                        <a className="crm-button" href={`/contratos?recibo=${encodeURIComponent(shown.id)}`}>Crear contrato con este recibo</a>
                      )}
                    </div>
                    {downloading && <p role="status">Preparando el PDF…</p>}
                    {downloadError && <p role="alert" className="income-receipts-error">{downloadError}</p>}
                  </>
                )}
              </section>
            )}
            <section className="advisor-customers" aria-labelledby="receipt-list">
              <h2 id="receipt-list">Recibos emitidos</h2>
              {list.state === "loading" && <p role="status">Cargando recibos…</p>}
              {list.state === "error" && (
                <>
                  <p role="alert" className="income-receipts-error">{list.message}</p>
                  <button type="button" className="crm-button crm-secondary" onClick={retryList}>Volver a intentar</button>
                </>
              )}
              {list.state === "ready" && (list.data.length === 0 ? (
                <p className="income-receipts-help">Aún no hay recibos emitidos. Usa el formulario para registrar el primero.</p>
              ) : (
                <ul className="income-receipts-list">
                  {list.data.map((receipt) => (
                    <li key={receipt.id}>
                      <button
                        className="income-receipts-row"
                        type="button"
                        onClick={() => void openReceipt(receipt.id)}
                        aria-label={`Ver recibo N.º ${receipt.number} de ${receipt.payer_name}`}
                      >
                        <strong>N.º {receipt.number} · {receipt.payer_name}</strong>
                        <span>{dateLabel(receipt.paid_on)} · {moneyLabel(receipt.amount)}</span>
                        <small>{statusLabel(receipt)}</small>
                      </button>
                    </li>
                  ))}
                </ul>
              ))}
            </section>
          </div>

        </div>
      </main>
    </div>
  );
}
