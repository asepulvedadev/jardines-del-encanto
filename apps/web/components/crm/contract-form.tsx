"use client";

import { useEffect, useRef, useState } from "react";
import { useSubmission } from "./sales-forms";
import { DocumentAssist } from "./document-assist";
import {
  colombiaToday,
  moneyLabel,
  monthlySchedule,
  dateLabel,
} from "./sales-model";
import { CONTRACT_INSTALLMENT_OPTIONS, isContractInstallmentCount, contractPlan } from "./contract-model";
import { dateAfterDays, validateContractDates } from "./contracts-wizard-model";
import type { ContractPlan } from "./contract-model";
import type { Sale, SalesRequest } from "./sales-types";
import "./contract-form.css";

type Buyer = {
  name: string;
  document_number: string;
  document_city: string;
  address: string;
  civil_status: string;
  phone: string;
};
type Lot = {
  id: string;
  block: string;
  lot: string;
  printed_area: number | null;
  assigned: boolean;
  own_sale_id: string | null;
};
type Options = {
  contact: { name: string; phone: string | null };
  lots: Lot[];
  skipped_references: number;
  buyer?: Buyer;
};
type Preview = {
  pdf_base64: string;
  plan: ContractPlan;
  template_version: string;
};
const emptyBuyer: Buyer = {
  name: "",
  document_number: "",
  document_city: "",
  address: "",
  civil_status: "",
  phone: "",
};
const failureText = (cause: unknown) =>
  cause instanceof Error
    ? cause.message
    : "No se pudo preparar el contrato. Conservamos tus datos.";

function BuyerFields({
  value,
  onChange,
  label,
  disabled = false,
}: {
  value: Buyer;
  onChange: (value: Buyer) => void;
  label: string;
  disabled?: boolean;
}) {
  const fields: [keyof Buyer, string, number][] = [
    ["name", "Nombre completo", 120],
    ["document_number", "Cédula de ciudadanía", 40],
    ["document_city", "Ciudad de expedición", 80],
    ["phone", "Celular", 32],
    ["address", "Dirección", 180],
    ["civil_status", "Estado civil", 60],
  ];
  return (
    <section aria-label={label}>
      <h3>{label}</h3>
      <div className="crm-contract-fields">
        {fields.map(([key, title, max]) => (
          <label key={key}>
            {title}
            <input
              required
              disabled={disabled}
              maxLength={max}
              minLength={
                key === "address"
                  ? 5
                  : key === "phone"
                    ? 7
                    : key === "name" || key === "document_number"
                      ? 3
                      : 2
              }
              type={key === "phone" ? "tel" : "text"}
              value={value[key]}
              onChange={(event) =>
                onChange({ ...value, [key]: event.target.value })
              }
            />
          </label>
        ))}
      </div>
    </section>
  );
}

export function ContractForm({
  contactId,
  routeRoot = `contacts/${contactId}`,
  buyerLocked = false,
  sales,
  request,
  onSaved,
  onCancel,
}: {
  contactId: string;
  routeRoot?: string;
  buyerLocked?: boolean;
  sales: Sale[];
  request: SalesRequest;
  onSaved: (sale: Sale) => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previewLock = useRef(false);
  const [options, setOptions] = useState<Options | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [lotId, setLotId] = useState("");
  const [blockFilter, setBlockFilter] = useState("");
  const [area, setArea] = useState("");
  const [price, setPrice] = useState("");
  const [discount, setDiscount] = useState("0");
  const [reservation, setReservation] = useState("500000");
  const [initialAmount, setInitialAmount] = useState<string | null>(null);
  const [count, setCount] = useState(24);
  const [contractDate, setContractDate] = useState(colombiaToday);
  const [initialDue, setInitialDue] = useState(
    () => monthlySchedule(2, 2, colombiaToday())[1].due_date,
  );
  const [firstDate, setFirstDate] = useState(
    () => monthlySchedule(3, 3, colombiaToday())[2].due_date,
  );
  let firstMinimum = "";
  try {
    if (initialDue) firstMinimum = dateAfterDays(initialDue, 1);
  } catch {
    /* Incomplete calendar input is validated before preview. */
  }

  const [buyer, setBuyer] = useState<Buyer>({ ...emptyBuyer });
  const [coBuyer, setCoBuyer] = useState<Buyer>({ ...emptyBuyer });
  const [hasCoBuyer, setHasCoBuyer] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [readingDocument, setReadingDocument] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [pdfUrl, setPdfUrl] = useState("");
  const [step, setStep] = useState<"details" | "preview">("details");
  const [reviewed, setReviewed] = useState(false);
  const operation = useSubmission(request, `contract:${routeRoot}`, onSaved);
  const busy = operation.busy || previewBusy || readingDocument;
  const selected = options?.lots.find((row) => row.id === lotId);
  const existing = sales.find((sale) => sale.id === selected?.own_sale_id);
  let plan: ContractPlan | null = null;
  try {
    plan = contractPlan(
      Number(price),
      Number(discount),
      count,
      firstDate,
      Number(reservation),
      initialAmount === null ? undefined : Number(initialAmount),
    );
  } catch {
    /* Incomplete input is not a computed quote. */
  }
  useEffect(() => {
    const returnTarget =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const modal = dialog.current;
    modal?.showModal();
    return () => {
      modal?.close();
      requestAnimationFrame(() => returnTarget?.focus());
    };
  }, []);
  useEffect(() => {
    let active = true;
    setLoadError("");
    request<Options>(`${routeRoot}/contract-options`)
      .then((data) => {
        if (!active) return;
        setOptions(data);
        const owned = data.lots.filter((lot) =>
          sales.some((sale) => sale.id === lot.own_sale_id),
        );
        if (owned.length === 1 && !lotId) {
          const lot = owned[0];
          const sale = sales.find((row) => row.id === lot.own_sale_id)!;
          setLotId(lot.id);
          setBlockFilter(lot.block);
          setArea(lot.printed_area ? String(lot.printed_area) : "");
          setPrice(String(sale.agreed_price));
          setDiscount("0");
          setInitialAmount(sale.initial_amount == null ? null : String(sale.initial_amount));
          setCount(isContractInstallmentCount(sale.installments.length) ? sale.installments.length : 24);
          if (sale.initial_due_date) setInitialDue(sale.initial_due_date);
          if (sale.installments[0]) setFirstDate(sale.installments[0].due_date);
        }
        setBuyer((value) => ({
          ...(data.buyer ?? value),
          name: value.name || data.buyer?.name || data.contact.name,
          phone: value.phone || data.buyer?.phone || data.contact.phone || "",
        }));
      })
      .catch((error) => {
        if (active) setLoadError(failureText(error));
      });
    return () => {
      active = false;
    };
  }, [routeRoot, request, attempt]);
  useEffect(() => {
    if (!preview) {
      setPdfUrl("");
      return;
    }
    const bytes = Uint8Array.from(atob(preview.pdf_base64), (c) =>
      c.charCodeAt(0),
    );
    const url = URL.createObjectURL(
      new Blob([bytes], { type: "application/pdf" }),
    );
    setPdfUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [preview]);
  function invalidate() {
    setPreview(null);
    setReviewed(false);
    setPreviewError("");
    operation.setError("");
  }
  function selectLot(id: string) {
    invalidate();
    setLotId(id);
    const lot = options?.lots.find((row) => row.id === id);
    setArea(lot?.printed_area ? String(lot.printed_area) : "");
    const old = sales.find((sale) => sale.id === lot?.own_sale_id);
    if (old) {
      setPrice(String(old.agreed_price));
      setDiscount("0");
      setInitialAmount(old.initial_amount == null ? null : String(old.initial_amount));
      setCount(isContractInstallmentCount(old.installments.length) ? old.installments.length : 24);
      if (old.initial_due_date) setInitialDue(old.initial_due_date);
      if (old.installments[0]) setFirstDate(old.installments[0].due_date);
    }
  }
  function payload() {
    validateContractDates(contractDate, initialDue, firstDate);
    return {
      lot_reference: lotId,
      area_m2: area,
      list_price: Number(price),
      discount: Number(discount),
      reservation_amount: Number(reservation),
      ...(initialAmount !== null ? { initial_amount: Number(initialAmount) } : {}),
      installment_count: count,
      contract_date: contractDate,
      initial_due_date: initialDue,
      first_installment_date: firstDate,
      buyer,
      co_buyer: hasCoBuyer ? coBuyer : null,
      sale_id: existing?.id ?? null,
      version: existing?.version ?? null,
    };
  }
  async function prepare() {
    if (previewLock.current) return;
    previewLock.current = true;
    setPreviewBusy(true);
    setPreviewError("");
    try {
      const result = await request<Preview>(
        `${routeRoot}/contracts/preview`,
        "POST",
        payload(),
      );
      setPreview(result);
      setReviewed(false);
      setStep("preview");
    } catch (error) {
      setPreviewError(failureText(error));
    } finally {
      previewLock.current = false;
      setPreviewBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="crm-contract-dialog"
      aria-labelledby="contract-dialog-title"
      onClose={(event) => {
        event.stopPropagation();
        // Ignore a cleanup close event queued before Strict Mode reopened the dialog.
        if (!event.currentTarget.open) onCancel();
      }}
      onCancel={(event) => {
        event.stopPropagation();
        if (busy) event.preventDefault();
      }}
    >
      <header className="crm-contract-header">
        <div>
          <p className="crm-subtle">Clientes · Documentos privados</p>
          <h2 id="contract-dialog-title">Crear contrato</h2>
        </div>
        <button
          type="button"
          className="crm-button crm-secondary"
          disabled={busy}
          onClick={() => dialog.current?.close()}
        >
          Cerrar
        </button>
      </header>
      <nav className="crm-contract-steps" aria-label="Preparación del contrato">
        <button
          type="button"
          aria-current={step === "details" ? "step" : undefined}
          disabled={busy}
          onClick={() => setStep("details")}
        >
          1. Datos y financiación
        </button>
        <button
          type="button"
          aria-current={step === "preview" ? "step" : undefined}
          disabled={!preview || busy}
          onClick={() => setStep("preview")}
        >
          2. Revisar contrato
        </button>
      </nav>
      {loadError && (
        <div role="alert" className="crm-sales-error">
          {loadError}
          <button
            type="button"
            className="crm-button crm-secondary"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Reintentar carga
          </button>
        </div>
      )}
      {!options && !loadError && (
        <p role="status">Cargando cliente y referencias del plano…</p>
      )}
      {options && step === "details" && (
        <form
          className="crm-contract-layout"
          aria-label="Datos del contrato"
          aria-busy={busy}
          onSubmit={(event) => {
            event.preventDefault();
            void prepare();
          }}
        >
          <fieldset disabled={busy} className="crm-contract-inputs">
            <section>
              <h3>Lote y condiciones</h3>
              <div className="crm-contract-fields">
                <label>
                  Manzana
                  <select
                    required
                    value={blockFilter}
                    onChange={(event) => {
                      setBlockFilter(event.target.value);
                      selectLot("");
                    }}
                  >
                    <option value="">Seleccionar manzana</option>
                    {[...new Set(options.lots.map((row) => row.block))]
                      .sort((a, b) =>
                        a.localeCompare(b, "es", { numeric: true }),
                      )
                      .map((block) => (
                        <option key={block}>{block}</option>
                      ))}
                  </select>
                </label>
                <label>
                  Lote
                  <select
                    required
                    disabled={!blockFilter}
                    value={lotId}
                    onChange={(event) => selectLot(event.target.value)}
                  >
                    <option value="">Seleccionar lote</option>
                    {options.lots
                      .filter((row) => row.block === blockFilter)
                      .map((row) => (
                        <option
                          key={row.id}
                          value={row.id}
                          disabled={row.assigned && !row.own_sale_id}
                        >
                          {row.lot}
                          {row.own_sale_id
                            ? " · De este cliente"
                            : row.assigned
                              ? " · Registrado"
                              : ""}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Área contractual (m²)
                  <input
                    required
                    inputMode="decimal"
                    pattern="[0-9]+(\.[0-9]{1,2})?"
                    value={area}
                    onChange={(event) => {
                      invalidate();
                      setArea(event.target.value);
                    }}
                  />
                </label>
                <label>
                  Fecha del contrato
                  <input
                    required
                    type="date"
                    value={contractDate}
                    onChange={(event) => {
                      invalidate();
                      setContractDate(event.target.value);
                    }}
                  />
                </label>
                <label>
                  Precio del lote (COP)
                  <input
                    required
                    type="number"
                    min={1}
                    max={1000000000000}
                    step={1}
                    value={price}
                    onChange={(event) => {
                      invalidate();
                      setPrice(event.target.value);
                    }}
                  />
                </label>
                <label>
                  Descuento (COP)
                  <input
                    required
                    type="number"
                    min={0}
                    max={1000000000000}
                    step={1}
                    value={discount}
                    onChange={(event) => {
                      invalidate();
                      setDiscount(event.target.value);
                    }}
                  />
                </label>
                <label>
                  Valor de la inicial (COP)
                  <input
                    required
                    type="number"
                    min="1"
                    step="1"
                    max={plan ? plan.agreed_price - count : undefined}
                    value={initialAmount ?? (plan ? String(plan.initial_amount) : "")}
                    onChange={(event) => {
                      invalidate();
                      setInitialAmount(event.target.value);
                    }}
                  />
                  <small>Se calcula al 30 % por defecto. Puedes cambiar el valor acordado.</small>
                </label>
                <label>
                  Plazo
                  <select
                    value={count}
                    onChange={(event) => {
                      invalidate();
                      setCount(Number(event.target.value));
                    }}
                  >
                    {CONTRACT_INSTALLMENT_OPTIONS.map((months) => (
                    <option key={months} value={months}>
                      {months} {months === 1 ? "cuota mensual" : "cuotas mensuales"}
                    </option>
                  ))}
                  </select>
                </label>
                <label>
                  Fecha límite de pago de la inicial
                  <input
                    required
                    type="date"
                    min={contractDate}
                    value={initialDue}
                    onChange={(event) => {
                      invalidate();
                      setInitialDue(event.target.value);
                    }}
                  />
                </label>
                <label>
                  Primera cuota mensual
                  <input
                    required
                    type="date"
                    min={firstMinimum || undefined}
                    value={firstDate}
                    onChange={(event) => {
                      invalidate();
                      setFirstDate(event.target.value);
                    }}
                  />
                </label>
              </div>
              <p className="crm-sales-help">
                Confirma el área con el contrato o soporte del lote. El plano es
                una referencia, no una certificación de disponibilidad.
              </p>
              {existing && (
                <p className="crm-sales-help">
                  Lote ya registrado a este cliente. El contrato debe coincidir
                  con su acuerdo vigente; no modifica pagos ni financiación
                  existentes. Al guardar se agrega una nueva versión; los
                  documentos anteriores se conservan.
                </p>
              )}
            </section>
            {!buyerLocked && (
              <DocumentAssist
                purpose="identity"
                request={request}
                onBusyChange={setReadingDocument}
                onApply={(fields) => {
                  invalidate();
                  setBuyer((value) => ({ ...value, ...fields }));
                }}
              />
            )}
            <BuyerFields
              label="Comprador"
              disabled={buyerLocked}
              value={buyer}
              onChange={(value) => {
                invalidate();
                setBuyer(value);
              }}
            />
            <label className="crm-contract-check">
              <input
                type="checkbox"
                checked={hasCoBuyer}
                onChange={(event) => {
                  invalidate();
                  setHasCoBuyer(event.target.checked);
                }}
              />
              Agregar segundo comprador
            </label>
            {hasCoBuyer && (
              <BuyerFields
                label="Segundo comprador"
                value={coBuyer}
                onChange={(value) => {
                  invalidate();
                  setCoBuyer(value);
                }}
              />
            )}
            <details>
              <summary>Documento base y datos del vendedor</summary>
              <p className="crm-sales-help">
                INMOBILIARIA BAQUERO S.A.S · NIT 901.934.090-1. Representante:
                ANDERSSON BAQUERO OROSCO. Se conservan las cláusulas del modelo
                aportado sobre derecho de cuota, entrega, penalidad,
                escrituración y gastos. Revisa estos datos y el contenido
                completo antes de guardar.
              </p>
            </details>
          </fieldset>
          <aside
            className="crm-contract-summary"
            aria-label="Cálculo automático"
          >
            <h3>Así queda el acuerdo</h3>
            <label>
              Separación acordada (COP)
              <input
                required
                type="number"
                min="1"
                step="1"
                value={reservation}
                disabled={busy}
                onChange={(event) => {
                  invalidate();
                  setReservation(event.target.value);
                }}
              />
            </label>
            {plan ? (
              <>
                <p className="crm-contract-price">
                  {moneyLabel(plan.agreed_price)}
                </p>
                <p className="crm-subtle">Precio final después del descuento</p>
                <dl>
                  {[
                    ["Precio de lista", plan.list_price],
                    ["Descuento", plan.discount],
                    ["Inicial acordada", plan.initial_amount],
                    ["Separación incluida", plan.reservation_amount],
                    ["Inicial restante", plan.remaining_initial],
                    ["Saldo financiado", plan.financed_amount],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{moneyLabel(Number(value))}</dd>
                    </div>
                  ))}
                </dl>
                <p>
                  <strong>{count} cuotas</strong> de{" "}
                  {moneyLabel(plan.installments[0].amount)}
                </p>
                {plan.installments.at(-1)?.amount !==
                  plan.installments[0].amount && (
                  <p className="crm-sales-help">
                    Última cuota: {moneyLabel(plan.installments.at(-1)!.amount)}
                    .
                  </p>
                )}
                <details>
                  <summary>Ver calendario de cuotas</summary>
                  <ol className="crm-contract-calendar">
                    {plan.installments.map((row, index) => (
                      <li key={row.due_date}>
                        <span>
                          {index + 1}. {dateLabel(row.due_date)}
                        </span>
                        <strong>{moneyLabel(row.amount)}</strong>
                      </li>
                    ))}
                  </ol>
                </details>
              </>
            ) : (
              <p className="crm-subtle">
                Ingresa precio, descuento y fecha de la primera cuota para
                calcular el acuerdo.
              </p>
            )}
            <p className="crm-sales-help">
              La separación no es un cobro adicional. Crear el contrato no
              registra dinero recibido ni una firma.
            </p>
            <button
              type="submit"
              className="crm-button"
              disabled={busy || !plan}
            >
              Revisar contrato
            </button>
            {previewBusy && (
              <p role="status">Preparando vista previa privada…</p>
            )}
            {previewError && (
              <p className="crm-sales-error" role="alert">
                {previewError}
              </p>
            )}
          </aside>
        </form>
      )}
      {step === "preview" && preview && (
        <section
          className="crm-contract-preview"
          aria-label="Vista previa del contrato"
        >
          <p>
            Revisa compradores, lote, valores y cláusulas antes de guardar. La
            firma no se confirma automáticamente.
          </p>
          {pdfUrl && (
            <>
              <a
                className="crm-button crm-secondary"
                href={pdfUrl}
                download="contrato-jardines.pdf"
              >
                Descargar contrato PDF
              </a>
              <iframe title="Vista previa PDF del contrato" src={pdfUrl} />
              <p className="crm-sales-help">
                Si tu navegador no muestra el PDF, descarga el contrato para
                revisarlo antes de guardar.
              </p>
            </>
          )}
          <label className="crm-contract-check">
            <input
              type="checkbox"
              disabled={busy}
              checked={reviewed}
              onChange={(event) => setReviewed(event.target.checked)}
            />
            He revisado los datos del vendedor, compradores, lote, financiación
            y cláusulas del documento.
          </label>
          <div className="crm-sales-actions">
            <button
              type="button"
              className="crm-button crm-secondary"
              disabled={busy}
              onClick={() => setStep("details")}
            >
              Volver a editar
            </button>
            <button
              type="button"
              className="crm-button"
              disabled={!reviewed || busy}
              onClick={() =>
                void operation.submit(`${routeRoot}/contracts`, "POST", () => ({
                  ...payload(),
                  reviewed: true,
                }))
              }
            >
              Guardar contrato
            </button>
          </div>
          {operation.busy && (
            <p role="status">Guardando contrato privado sin firma…</p>
          )}
          {operation.error && (
            <p role="alert" className="crm-sales-error">
              {operation.error}
            </p>
          )}
          <p className="crm-sales-help">
            El contrato quedará en Documentos del lote, sin firma confirmada.
            Los pagos se registran aparte con su soporte.
          </p>
        </section>
      )}
    </dialog>
  );
}
