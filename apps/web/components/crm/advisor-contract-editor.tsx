"use client";
import { useEffect, useRef, useState } from "react";
import { useSubmission } from "./sales-forms";
import type { SalesRequest } from "./sales-types";
import { moneyLabel } from "./sales-model";
import { CONTRACT_INSTALLMENT_OPTIONS, contractPlan } from "./contract-model";
import type { ContractPlan } from "./contract-model";
import { dateAfterDays, validateContractDates } from "./contracts-wizard-model";
import type { ContractBuyer } from "./contracts-wizard-model";
import {
  advisorError,
  revisionDraft,
  revisionPayload,
  staleAdvisorFailure,
} from "./advisor-crud-model";
import type { AdvisorSale, RevisionDraft } from "./advisor-crud-model";

const buyerFields: [keyof ContractBuyer, string, number, number][] = [
  ["name", "Nombre completo", 3, 120],
  ["document_number", "Cédula de ciudadanía", 3, 40],
  ["document_city", "Ciudad de expedición", 2, 80],
  ["phone", "Celular", 7, 32],
  ["address", "Dirección", 5, 180],
  ["civil_status", "Estado civil", 2, 60],
];

export function AdvisorContractEditor({
  sale,
  customer,
  request,
  owner,
  onSaved,
  onCancel,
  onReload,
  onBusyChange,
  onDirtyChange,
}: {
  sale: AdvisorSale;
  customer: { name: string; phone: string };
  request: SalesRequest;
  owner: string;
  onSaved: (sale: AdvisorSale) => void;
  onCancel: () => void;
  onReload: () => void;
  onBusyChange: (value: boolean) => void;
  onDirtyChange: (value: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previewLock = useRef(false);
  const [draft, setDraft] = useState(() => revisionDraft(sale, customer));
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState<{
    pdf_base64: string;
    plan: ContractPlan;
  } | null>(null);
  const [pdfUrl, setPdfUrl] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const guardedRequest: SalesRequest = async (path, method, payload) => {
    try {
      return await request(path, method, payload);
    } catch (failure) {
      if (staleAdvisorFailure(failure)) setStale(true);
      throw new Error(advisorError(failure));
    }
  };
  const operation = useSubmission(
    guardedRequest,
    `${owner}:revision:${sale.id}`,
    (saved) => onSaved(saved as AdvisorSale),
  );
  const busy = previewBusy || operation.busy;
  const archived = sale.management_status === "cancelled";
  const financeLocked = !sale.terms_editable;
  let dateIssue = "";
  try {
    validateContractDates(draft.contractDate, draft.initialDue, draft.firstDate);
  } catch (cause) {
    dateIssue = cause instanceof Error ? cause.message : "Revisa las fechas del contrato.";
  }
  let firstMinimum = "";
  try {
    if (draft.initialDue) firstMinimum = dateAfterDays(draft.initialDue, 1);
  } catch {
    /* Incomplete calendar input is validated before preview. */
  }

  useEffect(() => {
    const target =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const modal = dialog.current;
    modal?.showModal();
    return () => {
      modal?.close();
      target?.focus();
    };
  }, []);
  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (!preview) {
      setPdfUrl("");
      return;
    }
    let url = "";
    try {
      const bytes = Uint8Array.from(atob(preview.pdf_base64), (c) =>
        c.charCodeAt(0),
      );
      url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      setPdfUrl(url);
    } catch {
      setError(
        "No pudimos abrir el PDF. Genera nuevamente la vista previa antes de guardar.",
      );
      setPreview(null);
      setReviewed(false);
    }
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [preview]);
  function update(next: Partial<RevisionDraft>) {
    if (busy || previewLock.current) return;
    setDraft((value) => ({ ...value, ...next }));
    setDirty(true);
    setPreview(null);
    setReviewed(false);
    setError("");
    operation.setError("");
  }
  function close() {
    if (busy || previewLock.current) return;
    if (
      !dirty ||
      window.confirm(
        "Hay cambios del contrato sin guardar. ¿Quieres descartarlos?",
      )
    )
      onCancel();
  }
  async function generate() {
    if (busy || previewLock.current || stale || archived) return;
    previewLock.current = true;
    setPreviewBusy(true);
    setError("");
    operation.setError("");
    setPreview(null);
    setReviewed(false);
    try {
      const payload = revisionPayload(sale, draft);
      setPreview(
        await guardedRequest(
          `sales/${sale.id}/contract/preview`,
          "POST",
          payload,
        ),
      );
    } catch (failure) {
      setError(advisorError(failure));
    } finally {
      previewLock.current = false;
      setPreviewBusy(false);
    }
  }
  let plan: ContractPlan | null = null;
  try {
    plan = contractPlan(
      Number(draft.price),
      Number(draft.discount),
      draft.count,
      draft.firstDate,
      Number(draft.reservation),
      draft.initialAmount === undefined ? undefined : Number(draft.initialAmount),
    );
  } catch {
    /* A partial legacy form is not a contractual quote. */
  }
  function buyerEditor(key: "buyer" | "coBuyer", title: string) {
    return (
      <fieldset className="advisor-field-grid" disabled={busy || archived}>
        <legend>{title}</legend>
        {buyerFields.map(([field, label, min, max]) => (
          <label key={field}>
            {label}
            <input
              required
              minLength={min}
              maxLength={max}
              type={field === "phone" ? "tel" : "text"}
              value={draft[key][field]}
              onChange={(event) =>
                update({
                  [key]: { ...draft[key], [field]: event.target.value },
                })
              }
            />
          </label>
        ))}
      </fieldset>
    );
  }
  return (
    <dialog
      ref={dialog}
      className="advisor-dialog advisor-revision-dialog"
      aria-labelledby="advisor-revision-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        aria-label="Revisar contrato existente"
        aria-busy={busy}
        onInvalidCapture={(event) => {
          operation.setError("");
          setError(dateIssue || (event.target as HTMLInputElement).validationMessage || "Revisa el campo señalado.");
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || previewLock.current || stale || archived) return;
          if (!preview) {
            void generate();
            return;
          }
          if (!reviewed || !pdfUrl) {
            setError("Abre el PDF y confirma su revisión antes de guardar.");
            return;
          }
          void operation.submit(`sales/${sale.id}/contract`, "POST", () => ({
            ...revisionPayload(sale, draft),
            reviewed: true,
          }));
        }}
      >
        <header className="advisor-section-header">
          <div>
            <h2 id="advisor-revision-title">Revisar contrato</h2>
            <p>
              Manzana {sale.block} · Lote {sale.lot} · Versión {sale.version}
            </p>
          </div>
          <button
            type="button"
            className="crm-button crm-secondary"
            disabled={busy}
            onClick={close}
          >
            Cerrar
          </button>
        </header>
        <p>
          Se creará un nuevo PDF sin firma. Los documentos, anexos y
          comprobantes anteriores se conservan; esta revisión no firma ni anula
          jurídicamente contratos anteriores.
        </p>
        {!sale.contract_input && (
          <p className="advisor-warning">
            Este contrato no tiene todos los datos estructurados. Completa
            manualmente los campos vacíos con fuentes verificadas. No hemos
            supuesto cédula, área ni fecha. La separación solo se precarga si
            existe un valor revisado previamente. El precio precargado
            corresponde al valor acordado registrado, sin reconstruir descuentos
            históricos.
          </p>
        )}
        {archived && (
          <p className="advisor-warning">
            Contrato anulado en CRM. Solo permite consulta y descarga.
          </p>
        )}
        {buyerEditor("buyer", "Comprador principal · verifica todos los datos")}
        <label className="advisor-check">
          <input
            type="checkbox"
            disabled={busy || archived}
            checked={draft.hasCoBuyer}
            onChange={(event) => update({ hasCoBuyer: event.target.checked })}
          />
          Incluir segundo comprador
        </label>
        {draft.hasCoBuyer && buyerEditor("coBuyer", "Segundo comprador")}
        <fieldset className="advisor-field-grid" disabled={busy || archived}>
          <legend>Lote y condiciones</legend>
          <p className="advisor-fixed-lot">
            Lote fijo: Manzana {sale.block} · Lote {sale.lot}. No se puede
            reasignar en esta revisión.
          </p>
          <label>
            Área contractual verificada (m²)
            <input
              required
              inputMode="decimal"
              pattern="[0-9]{1,6}(\.[0-9]{1,2})?"
              value={draft.area}
              onChange={(event) => update({ area: event.target.value })}
            />
          </label>
          <label>
            Precio de lista (COP)
            <input
              required
              type="number"
              min={1}
              max={1000000000000}
              step={1}
              disabled={financeLocked}
              value={draft.price}
              onChange={(event) => update({ price: event.target.value })}
            />
          </label>
          <label>
            Descuento (COP)
            <input
              required
              type="number"
              min={0}
              step={1}
              disabled={financeLocked}
              value={draft.discount}
              onChange={(event) => update({ discount: event.target.value })}
            />
          </label>
          <label>
            Valor de la inicial (COP)
            <input
              required
              type="number"
              min={1}
              step={1}
              max={plan ? plan.agreed_price - draft.count : undefined}
              disabled={financeLocked}
              value={draft.initialAmount ?? (plan ? String(plan.initial_amount) : "")}
              onChange={(event) => update({ initialAmount: event.target.value })}
            />
          </label>
          <label>
            Separación acordada (COP)
            <input
              required
              type="number"
              min={1}
              step={1}
              max={plan?.initial_amount}
              disabled={
                financeLocked &&
                (sale.contract_input?.reservation_amount ??
                  sale.known_reservation_amount) != null
              }
              value={draft.reservation}
              onChange={(event) => update({ reservation: event.target.value })}
            />
          </label>
          <label>
            Plazo
            <select
              required
              disabled={financeLocked}
              value={draft.count || ""}
              onChange={(event) =>
                update({ count: Number(event.target.value) })
              }
            >
              <option value="">Selecciona el plazo verificado</option>
              {CONTRACT_INSTALLMENT_OPTIONS.map((months) => (
                    <option key={months} value={months}>
                      {months} {months === 1 ? "cuota mensual" : "cuotas mensuales"}
                    </option>
                  ))}
            </select>
          </label>
          <label>
            Fecha del contrato
            <input
              required
              type="date"
              max={financeLocked ? draft.initialDue || undefined : undefined}
              aria-invalid={Boolean(dateIssue)}
              aria-describedby="advisor-contract-date-feedback"
              value={draft.contractDate}
              onInput={(event) => update({ contractDate: event.currentTarget.value })}
              onChange={(event) => update({ contractDate: event.target.value })}
            />
          </label>
          <label>
            Fecha límite de pago de la inicial
            <input
              type="date"
              required
              disabled={financeLocked}
              min={draft.contractDate || undefined}
              value={draft.initialDue}
              onInput={(event) => update({ initialDue: event.currentTarget.value })}
              onChange={(event) => update({ initialDue: event.target.value })}
            />
          </label>
          <label>
            Primera cuota
            <input
              required
              type="date"
              disabled={financeLocked}
              min={firstMinimum || undefined}
              value={draft.firstDate}
              onInput={(event) => update({ firstDate: event.currentTarget.value })}
              onChange={(event) => update({ firstDate: event.target.value })}
            />
          </label>
        </fieldset>
        <p id="advisor-contract-date-feedback" role={dateIssue ? "alert" : undefined} className="crm-error">
          {dateIssue}
        </p>
        {financeLocked && (
          <p className="advisor-warning">
            La fecha del contrato no puede superar el vencimiento de la inicial registrado ({draft.initialDue}).{" "}
            Condiciones financieras protegidas. Los importes, vencimientos y
            cuotas deben coincidir exactamente con la venta registrada. Solo
            puedes corregir información contractual compatible; si faltan
            condiciones históricas, solicita revisión en administración.
          </p>
        )}
        {plan && (
          <section
            className="advisor-revision-plan"
            aria-label="Cálculo de la revisión"
          >
            <dl className="advisor-balances">
              <div>
                <dt>Precio acordado</dt>
                <dd>{moneyLabel(plan.agreed_price)}</dd>
              </div>
              <div>
                <dt>Inicial acordada</dt>
                <dd>{moneyLabel(plan.initial_amount)}</dd>
              </div>
              <div>
                <dt>Saldo financiado</dt>
                <dd>{moneyLabel(plan.financed_amount)}</dd>
              </div>
            </dl>
            <p>
              Separación {moneyLabel(plan.reservation_amount)} incluida en la
              inicial. Saldo pactado tras separación:{" "}
              {moneyLabel(plan.remaining_initial)}. No representa un pago
              registrado ni modifica el dinero recibido.
            </p>
            <details>
              <summary>
                {plan.installments.length} cuotas · ver fechas y valores
              </summary>
              <ol>
                {plan.installments.map((item) => (
                  <li key={item.due_date}>
                    {item.due_date} · {moneyLabel(item.amount)}
                  </li>
                ))}
              </ol>
            </details>
          </section>
        )}
        {preview && pdfUrl && (
          <section
            className="advisor-pdf-review"
            aria-label="Vista previa del nuevo PDF"
          >
            <h3>Vista previa sin firma</h3>
            <p>
              Revisa los datos y las condiciones antes de crear la nueva
              versión.
            </p>
            <a
              className="crm-button crm-secondary"
              href={pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Abrir PDF de revisión
            </a>
            <iframe
              title="Vista previa del contrato revisado sin firma"
              src={pdfUrl}
            />
            <label className="advisor-check">
              <input
                type="checkbox"
                checked={reviewed}
                disabled={busy || stale}
                onChange={(event) => setReviewed(event.target.checked)}
              />
              Revisé el PDF, los compradores y las condiciones. Confirmo crear
              una nueva versión sin firma.
            </label>
          </section>
        )}
        {(error || operation.error) && (
          <p role="alert" className="crm-error">
            {error || operation.error}
          </p>
        )}
        {stale && (
          <p className="advisor-warning">
            Conservamos lo que escribiste. Copia los datos que necesites antes
            de recargar; no se guardará una versión desactualizada.
          </p>
        )}
        <div className="advisor-actions">
          <button
            type="submit"
            className="crm-button"
            disabled={
              busy ||
              stale ||
              archived ||
              (Boolean(preview) && (!reviewed || !pdfUrl))
            }
          >
            {preview ? "Crear nueva versión sin firma" : "Generar vista previa"}
          </button>
          {preview && (
            <button
              type="button"
              className="crm-button crm-secondary"
              disabled={busy || stale}
              onClick={() => void generate()}
            >
              Actualizar vista previa
            </button>
          )}
          {stale && (
            <button
              type="button"
              className="crm-button crm-secondary"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    "¿Descartar el borrador y recargar la versión actual?",
                  )
                )
                  onReload();
              }}
            >
              Recargar versión actual
            </button>
          )}
          <button
            type="button"
            className="crm-button crm-secondary"
            disabled={busy}
            onClick={close}
          >
            Volver sin guardar
          </button>
        </div>
        {busy && (
          <p role="status">
            {previewBusy
              ? "Preparando vista previa…"
              : "Creando nueva versión…"}
          </p>
        )}
      </form>
    </dialog>
  );
}
