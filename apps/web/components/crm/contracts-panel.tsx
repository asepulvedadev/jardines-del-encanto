"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { DocumentAssist } from "./document-assist";
import { Icon } from "./icon";
import { CONTRACT_INSTALLMENT_OPTIONS, contractPlan } from "./contract-model";
import type { ContractPlan } from "./contract-model";
import {
  colombiaToday,
  moneyLabel,
  monthlySchedule,
  parseMoney,
  validatePayment,
  dateLabel,
} from "./sales-model";
import { sourceDocument } from "./document-assist-model";
import { useSubmission } from "./sales-forms";
import type { Sale, SalesRequest } from "./sales-types";
import {
  emptyContractBuyer,
  wizardPayload,
  manualLotIdentity,
  dateAfterDays,
  initialDeadline,
  validateContractDates,
  initialPaymentSummary,
} from "./contracts-wizard-model";
import type { ContractBuyer } from "./contracts-wizard-model";
import type { ContractInitialReceipt } from "./income-receipt-model";
import { receiptPdfHref } from "./income-receipt-model";
import "./contracts-panel.css";

type Lot = {
  id: string;
  block: string;
  lot: string;
  printed_area: number | null;
  assigned: boolean;
};
type Catalog = { lots: Lot[]; skipped_references: number };
type Preview = { pdf_base64: string; plan: ContractPlan };
const steps = [
  "Cédula",
  "Datos del comprador",
  "Lote y financiación",
  "Revisar y crear",
];
const buyerFields: [keyof ContractBuyer, string, number][] = [
  ["name", "Nombre completo", 120],
  ["document_number", "Cédula de ciudadanía", 40],
  ["document_city", "Ciudad de expedición", 80],
  ["phone", "Celular", 32],
  ["address", "Dirección", 180],
  ["civil_status", "Estado civil", 60],
];
const errorText = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "No pudimos completar la operación. Conservamos tus datos.";

function Financing({
  plan,
  payment,
}: {
  plan: ContractPlan | null;
  payment: ReturnType<typeof initialPaymentSummary> | null;
}) {
  return (
    <aside
      className="crm-contract-calculation"
      aria-label="Resumen de financiación"
    >
      <span className="crm-eyebrow">TU ACUERDO</span>
      <h3>Sin cobros adicionales.</h3>
      {plan ? (
        <>
          <p className="crm-contract-final-price">
            {moneyLabel(plan.agreed_price)}
          </p>
          <span>Precio final del lote</span>
          <dl>
            <div>
              <dt>Inicial total acordada</dt>
              <dd>{moneyLabel(plan.initial_amount)}</dd>
            </div>
            <div className="crm-contract-included">
              <dt>
                {plan.reservation_amount === 0
                  ? "Sin abono inicial"
                  : "Anticipo incluido en la inicial"}
              </dt>
              <dd>{moneyLabel(plan.reservation_amount)}</dd>
            </div>
            <div>
              <dt>
                {payment
                  ? "Pendiente de inicial tras este pago"
                  : plan.reservation_amount === 0
                    ? "Inicial pendiente"
                    : "Saldo pactado tras separación"}
              </dt>
              <dd>
                {moneyLabel(payment ? payment.balance : plan.remaining_initial)}
              </dd>
            </div>
            <div>
              <dt>Por financiar</dt>
              <dd>{moneyLabel(plan.financed_amount)}</dd>
            </div>
          </dl>
          <p className="crm-contract-installment">
            <strong>{plan.installments.length} cuotas</strong> desde{" "}
            {moneyLabel(plan.installments[0].amount)}
          </p>
          <small>
            La última cuota ajusta el redondeo. Anticipo + saldo de inicial +
            cuotas = precio final.
          </small>
        </>
      ) : (
        <p>Al elegir el precio y el plazo verás el cálculo completo aquí.</p>
      )}
      {payment && (
        <div className="crm-contract-pending-payment" aria-live="polite">
          <strong>{payment.label}</strong>
          <p>Pago por registrar: {moneyLabel(payment.amount)}</p>
          <p>
            Pendiente de inicial: <strong>{moneyLabel(payment.balance)}</strong>
          </p>
          <small>
            Este pago ya incluye la separación: no se descontará otra vez del saldo financiado.
          </small>
        </div>
      )}
      <p className="crm-contract-rule">
        <Icon name="check" /> El anticipo acordado se descuenta de la inicial.
        No se suma al precio.
      </p>
      <small>
        La inicial acordada se completa en la fecha de pago acordada.
        Las cuotas corresponden solo al saldo financiado y se registran después
        de completar la inicial.
      </small>
    </aside>
  );
}

export function ContractsPanel({
  request,
  onCreated,
  onCustomers,
  onDirtyChange,
  onBusyChange,
  documentHref = (saleId, documentId) =>
    `/api/crm/sales/${encodeURIComponent(saleId)}/documents/${encodeURIComponent(documentId)}/content`,
  submissionOwner = "standalone-contract",
  initialBuyer,
  initialReceipt,
}: {
  request: SalesRequest;
  onCreated: () => Promise<void>;
  onCustomers: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  documentHref?: (saleId: string, documentId: string) => string;
  submissionOwner?: string;
  initialBuyer?: Pick<ContractBuyer, "name" | "phone">;
  initialReceipt?: ContractInitialReceipt;
}) {
  const receiptBuyer = initialReceipt
    ? {
        name: initialReceipt.payer_name,
        document_number: initialReceipt.payer_document,
        phone: initialReceipt.phone,
      }
    : undefined;
  const [step, setStep] = useState(initialReceipt ? 1 : 0);
  const [entryMode, setEntryMode] = useState<"identity" | "manual">(
    initialReceipt ? "manual" : "identity",
  );
  const manual = entryMode === "manual";
  const visibleSteps = steps
    .map((label, index) => ({ label, index }))
    .filter(({ index }) => !manual || index > 0);
  const [buyer, setBuyer] = useState<ContractBuyer>(() => ({
    ...emptyContractBuyer,
    ...initialBuyer,
    ...receiptBuyer,
  }));
  const [identityFront, setIdentityFront] = useState<File | null>(null);
  const [identityBack, setIdentityBack] = useState<File | null>(null);
  const [frontReady, setFrontReady] = useState(false);
  const [backReady, setBackReady] = useState(false);
  const [frontBusy, setFrontBusy] = useState(false);
  const [backBusy, setBackBusy] = useState(false);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [receiptAmount, setReceiptAmount] = useState("");
  const [receiptDate, setReceiptDate] = useState(colombiaToday);
  const [receiptReference, setReceiptReference] = useState("");
  const [receiptReviewed, setReceiptReviewed] = useState(false);
  const identityReady = frontReady && backReady;
  const reading = frontBusy || backBusy || receiptBusy;
  const [touched, setTouched] = useState(false);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [block, setBlock] = useState("");
  const [lot, setLot] = useState("");
  const [area, setArea] = useState("");
  const [price, setPrice] = useState("");
  const [discount, setDiscount] = useState("0");
  const [reservation, setReservation] = useState("500000");
  const [initialAmount, setInitialAmount] = useState<string | null>(null);
  const [noInitial, setNoInitial] = useState(false);
  const effectiveReservation = initialReceipt
    ? String(initialReceipt.amount)
    : noInitial
      ? "0"
      : receipt && receiptAmount
        ? receiptAmount
        : reservation;
  const [count, setCount] = useState(24);
  const [contractDate, setContractDate] = useState(colombiaToday);
  const [initialDue, setInitialDue] = useState(
    () => initialDeadline(colombiaToday()),
  );
  let firstMinimum = "";
  try {
    if (initialDue) firstMinimum = dateAfterDays(initialDue, 1);
  } catch {
    /* Dates outside the supported range cannot produce a quote. */
  }
  const [firstDate, setFirstDate] = useState(
    () => monthlySchedule(2, 2, initialDeadline(colombiaToday()))[1].due_date,
  );
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pdfUrl, setPdfUrl] = useState("");
  const [previewBusy, setPreviewBusy] = useState(false);
  const [error, setError] = useState("");
  let dateIssue = "";
  try {
    validateContractDates(contractDate, initialDue, firstDate);
  } catch (cause) {
    dateIssue = errorText(cause);
  }
  const [reviewed, setReviewed] = useState(false);
  const [saved, setSaved] = useState<Sale | null>(null);
  const [refreshNotice, setRefreshNotice] = useState("");
  const previewLock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const operation = useSubmission(request, submissionOwner, (sale) => {
    setSaved(sale);
    setTouched(false);
    setStep(4);
    void onCreated().catch(() =>
      setRefreshNotice(
        "El contrato quedó guardado. Actualiza Clientes si su ficha aún no aparece; no vuelvas a crear el contrato.",
      ),
    );
  });
  const busy = reading || previewBusy || operation.busy;
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  const selectedLot = catalog?.lots.find((row) => row.id === lot);
  let manualLot: { block: string; lot: string } | null = null;
  if (manual) {
    try {
      manualLot = manualLotIdentity(block, lot);
    } catch {
      /* Manual identifiers remain incomplete until explicitly validated. */
    }
  }
  let plan: ContractPlan | null = null;
  try {
    plan = contractPlan(
      Number(price),
      Number(discount),
      count,
      firstDate,
      Number(effectiveReservation),
      initialAmount === null ? undefined : Number(initialAmount),
    );
  } catch {
    /* Incomplete fields are not an agreed quote. */
  }
  let paymentSummary: ReturnType<typeof initialPaymentSummary> | null = null;
  if (!noInitial && plan && (initialReceipt || (receipt && receiptAmount))) {
    try {
      paymentSummary = initialPaymentSummary(
        plan.initial_amount,
        initialReceipt?.amount ?? Number(receiptAmount),
        plan.reservation_amount,
      );
    } catch {
      /* Validate before preview/save. */
    }
  }
  const blocks = [...new Set(catalog?.lots.map((row) => row.block) ?? [])].sort(
    (a, b) => a.localeCompare(b, "es", { numeric: true }),
  );
  useEffect(() => {
    let active = true;
    setCatalogError("");
    request<Catalog>("contracts/options")
      .then((data) => {
        if (active) setCatalog(data);
      })
      .catch((cause) => {
        if (active) setCatalogError(errorText(cause));
      });
    return () => {
      active = false;
    };
  }, [request, attempt]);
  useEffect(() => {
    onDirtyChange(touched && !saved);
    return () => onDirtyChange(false);
  }, [touched, saved, onDirtyChange]);
  useEffect(() => {
    if (!touched || saved) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [touched, saved]);
  useEffect(() => {
    heading.current?.focus();
  }, [step]);
  useEffect(() => {
    if (!preview) {
      setPdfUrl("");
      return;
    }
    const bytes = Uint8Array.from(atob(preview.pdf_base64), (char) =>
      char.charCodeAt(0),
    );
    const url = URL.createObjectURL(
      new Blob([bytes], { type: "application/pdf" }),
    );
    setPdfUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [preview]);
  const lotConflict = /lot_already_assigned|manzana y lote ya están registrados/i.test(error || operation.error);

  function changed() {
    setTouched(true);
    setPreview(null);
    setReviewed(false);
    setReceiptReviewed(false);
    setError("");
    operation.setError("");
  }
  function receiptError() {
    if (initialReceipt) {
      if (!plan || !paymentSummary)
        return "El valor de la inicial no puede ser menor al recibo de ingreso.";
      return "";
    }
    if (noInitial || !receipt) return "";
    if (!plan) return "Revisa el precio y la financiación.";
    const invalid = validatePayment(
      Number(receiptAmount),
      receiptDate,
      plan.initial_amount,
    );
    if (invalid) return invalid;
    if (!receiptReviewed)
      return "Confirma que verificaste el dinero recibido y el comprobante.";
    return "";
  }
  function details() {
    return wizardPayload({
      buyer,
      lot,
      manualLot: manual ? { block, lot } : undefined,
      area,
      price,
      discount,
      reservation: effectiveReservation,
      initialAmount: initialAmount ?? undefined,
      count,
      contractDate,
      initialDue,
      firstDate,
    });
  }
  async function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || previewLock.current) return;
    setError("");
    operation.setError("");
    if (step === 0) {
      if (identityReady) setStep(1);
      return;
    }
    if (step === 1) {
      setStep(2);
      return;
    }
    if (step === 2) {
      if (!plan || (manual ? !manualLot : !selectedLot || selectedLot.assigned)) {
        setError("Revisa el lote, el precio y el plazo antes de continuar.");
        return;
      }
      const invalid = receiptError();
      if (invalid) {
        setError(invalid);
        return;
      }
      previewLock.current = true;
      setPreviewBusy(true);
      setReviewed(false);
      try {
        const result = await request<Preview>(
          "contracts/preview",
          "POST",
          details(),
        );
        setPreview(result);
        setStep(3);
      } catch (cause) {
        setError(errorText(cause));
      } finally {
        previewLock.current = false;
        setPreviewBusy(false);
      }
      return;
    }
    if (!preview || !reviewed) {
      setError(
        "Revisa el PDF y confirma los datos antes de crear el cliente y el contrato.",
      );
      return;
    }
    const invalid = receiptError();
    if (invalid) {
      setError(invalid);
      return;
    }
    if (!manual && (!identityFront || !identityBack)) {
      setError("Adjunta el frente y el reverso de la cédula antes de guardar.");
      return;
    }
    await operation.submit("contracts", "POST", async () => ({
      ...details(),
      reviewed: true,
      ...(initialReceipt ? { initial_receipt_id: initialReceipt.id } : {}),
      ...(!manual && identityFront && identityBack
        ? {
            identity_front: await sourceDocument(identityFront),
            identity_back: await sourceDocument(identityBack),
          }
        : {}),
      ...(!initialReceipt && !noInitial && receipt
        ? {
            initial_payment: {
              amount: parseMoney(receiptAmount),
              paid_on: receiptDate,
              reference: receiptReference.trim(),
              receipt: await sourceDocument(receipt),
              reviewed: receiptReviewed,
            },
          }
        : {}),
    }));
  }
  if (saved) {
    const document = saved.documents.find(
      (row) =>
        row.kind === "contract" && !row.filename.startsWith("expediente-"),
    );
    const packet = [...saved.documents].reverse().find((row) =>
      row.filename.startsWith("expediente-"),
    );
    return (
      <section className="crm-contract-created" role="status">
        <span className="crm-contract-success-icon">
          <Icon name="check" size={28} />
        </span>
        <h2 ref={heading} tabIndex={-1}>
          Cliente y contrato listos.
        </h2>
        <p>{buyer.name}</p>
        <strong>
          Manzana {saved.block} · Lote {saved.lot}
        </strong>
        <p>
          El cliente aparece en Clientes, con su lote separado y el contrato
          privado sin firma.{" "}
          {saved.payments.length
            ? `Se registró ${moneyLabel(saved.initial_paid ?? 0)} de inicial con su comprobante privado.`
            : "No se registró ningún pago."}
        </p>
        {refreshNotice && <p className="crm-sales-error">{refreshNotice}</p>}
        <div className="crm-contract-wizard-actions">
          {packet && (
            <a
              className="crm-button"
              target="_blank"
              rel="noreferrer"
              href={documentHref(saved.id, packet.id)}
            >
              <Icon name="download" /> Descargar expediente completo PDF
            </a>
          )}
          {document && (
            <a
              className="crm-button"
              target="_blank"
              rel="noreferrer"
              href={documentHref(saved.id, document.id)}
            >
              <Icon name="download" /> Descargar contrato PDF
            </a>
          )}
          <button
            type="button"
            className="crm-button crm-secondary"
            onClick={onCustomers}
          >
            Ver Clientes
          </button>
          {initialReceipt ? (
            <a className="crm-button crm-secondary" href="/contratos">
              Crear otro contrato
            </a>
          ) : (
          <button
            type="button"
            className="crm-button crm-secondary"
            onClick={() => {
              setSaved(null);
              setBuyer({ ...emptyContractBuyer });
              setIdentityFront(null);
              setIdentityBack(null);
              setReservation("500000");
              setFrontReady(false);
              setBackReady(false);
              setReceipt(null);
              setReceiptAmount("");
              setReceiptReviewed(false);
              setReceiptReference("");
              setReceiptDate(colombiaToday());
              setLot("");
              setBlock("");
              setArea("");
              setPrice("");
              setDiscount("0");
              setPreview(null);
              setReviewed(false);
              setRefreshNotice("");
              setAttempt((value) => value + 1);
              setStep(manual ? 1 : 0);
            }}
          >
            Crear otro contrato
          </button>
          )}
        </div>
      </section>
    );
  }
  return (
    <section
      className="crm-contract-wizard"
      aria-label="Crear cliente y contrato por pasos"
      aria-busy={busy}
    >
      {initialReceipt && (
        <p className="crm-contract-payment-review">
          <strong>Recibo de ingreso N.º {initialReceipt.number}</strong>
          {" · "}{moneyLabel(initialReceipt.amount)} · {dateLabel(initialReceipt.paid_on)}.{" "}
          <a href={receiptPdfHref(initialReceipt.id)} download>Descargar PDF</a>
        </p>
      )}
      {step < 2 && (
        <div
          className="crm-contract-entry-modes"
          role="group"
          aria-label="Cómo crear el contrato"
        >
          <button
            type="button"
            className="crm-button crm-secondary"
            aria-pressed={!manual}
            disabled={busy}
            onClick={() => {
              if (!manual) return;
              changed();
              setBlock("");
              setLot("");
              setArea("");
              setEntryMode("identity");
              setStep(0);
            }}
          >
            Crear con cédula
          </button>
          <button
            type="button"
            className="crm-button crm-secondary"
            aria-pressed={manual}
            disabled={busy}
            onClick={() => {
              if (manual) return;
              changed();
              setBlock("");
              setLot("");
              setArea("");
              setEntryMode("manual");
              setStep(1);
            }}
          >
            Crear manual
          </button>
        </div>
      )}
      <ol
        className={`crm-contract-progress ${manual ? "is-manual" : ""}`}
        aria-label="Pasos del contrato"
      >
        {visibleSteps.map(({ label, index }, position) => (
          <li
            key={label}
            aria-current={step === index ? "step" : undefined}
            className={
              index < step ? "is-complete" : step === index ? "is-current" : ""
            }
          >
            <span>
              {index < step ? <Icon name="check" size={16} /> : position + 1}
            </span>
            <strong>{label}</strong>
          </li>
        ))}
      </ol>
      <div
        className={`crm-contract-workflow-layout ${step < 2 ? "is-identity" : ""}`}
      >
        <form
          onSubmit={(event) => void next(event)}
          onInvalidCapture={(event) => {
            operation.setError("");
            setError(
              (step === 2 && dateIssue) ||
              (event.target as HTMLInputElement).validationMessage ||
              "Revisa el campo señalado antes de continuar.",
            );
          }}
          className="crm-contract-step-form"
        >
          <div className="crm-contract-step-heading">
            <span className="crm-eyebrow">
              PASO {manual ? step : step + 1} DE {visibleSteps.length}
            </span>
            <h2 ref={heading} tabIndex={-1}>
              {steps[step]}
            </h2>
          </div>
          <fieldset disabled={step !== 0 || busy} hidden={step !== 0}>
            <p>
              Sube un archivo o toma una foto del frente y otra del reverso,
              cada una en su espacio.
            </p>
            <div className="crm-contract-identity-sides">
              <DocumentAssist
                purpose="identity"
                reader="hermes"
                label="Frente de la cédula"
                uploadLabel="Subir frente"
                cameraLabel="Tomar foto del frente"
                singleFile
                request={request}
                onBusyChange={setFrontBusy}
                onSelected={(file) => {
                  setIdentityFront(file);
                  setFrontReady(Boolean(file));
                  changed();
                }}
                onApply={(fields) => {
                  changed();
                  setBuyer((current) => ({ ...current, ...fields, ...receiptBuyer }));
                }}
              />
              <DocumentAssist
                purpose="identity"
                reader="hermes"
                label="Reverso de la cédula"
                uploadLabel="Subir reverso"
                cameraLabel="Tomar foto del reverso"
                singleFile
                request={request}
                onBusyChange={setBackBusy}
                onSelected={(file) => {
                  setIdentityBack(file);
                  setBackReady(Boolean(file));
                  changed();
                }}
                onApply={(fields) => {
                  changed();
                  setBuyer((current) => ({ ...current, ...fields, ...receiptBuyer }));
                }}
              />
            </div>
            <p className="crm-sales-help">
              Pulsa «Usar datos seleccionados» para aplicarlos. Si algo no se
              lee, podrás completarlo en el siguiente paso. Hermes propone los
              datos; tú los revisas antes de continuar. Al crear el contrato,
              ambas caras se guardarán en su expediente privado.
            </p>
          </fieldset>
          <fieldset disabled={step !== 1 || busy} hidden={step !== 1}>
            <p>
              {manual
                ? "Diligencia los datos del comprador. No necesitas subir fotos ni usar la lectura automática."
                : "Confirma lo leído de la cédula y completa los datos que faltan."}
            </p>
            <div className="crm-contract-input-grid">
              {buyerFields.map(([key, label, max]) => (
                <label key={key}>
                  {label}
                  <input
                    required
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
                    value={buyer[key]}
                    readOnly={Boolean(receiptBuyer && (key === "name" || key === "document_number" || key === "phone"))}
                    onChange={(event) => {
                      changed();
                      setBuyer((current) => ({
                        ...current,
                        [key]: event.target.value,
                      }));
                    }}
                  />
                </label>
              ))}
            </div>
            {initialReceipt && (
              <p className="crm-sales-help">El nombre, el documento y el celular corresponden al recibo emitido.</p>
            )}
            <p className="crm-sales-help">
              Si el celular ya existe como lead sin cliente asignado, se usará
              la misma ficha sin cambiar su origen. No puedes modificar clientes
              de otro asesor.
            </p>
          </fieldset>
          <fieldset disabled={step !== 2 || busy} hidden={step !== 2}>
            {!manual &&
              (catalogError ? (
                <div role="alert">
                  <p className="crm-sales-error">{catalogError}</p>
                  <button
                    type="button"
                    className="crm-button crm-secondary"
                    onClick={() => setAttempt((value) => value + 1)}
                  >
                    Volver a cargar lotes
                  </button>
                </div>
              ) : (
                !catalog && <p role="status">Cargando referencias de lotes…</p>
              ))}
            <div className="crm-contract-input-grid">
              <label>
                Manzana
                {manual ? (
                  <input
                    required
                    maxLength={64}
                    value={block}
                    onChange={(event) => {
                      changed();
                      setBlock(event.target.value);
                    }}
                  />
                ) : (
                  <select
                    required
                    value={block}
                    onChange={(event) => {
                      changed();
                      setBlock(event.target.value);
                      setLot("");
                      setArea("");
                    }}
                  >
                    <option value="">Seleccionar manzana</option>
                    {blocks.map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                )}
              </label>
              <label>
                Lote
                {manual ? (
                  <input
                    required
                    maxLength={64}
                    value={lot}
                    onChange={(event) => {
                      changed();
                      setLot(event.target.value);
                    }}
                  />
                ) : (
                  <select
                    required
                    value={lot}
                    disabled={!block}
                    onChange={(event) => {
                      changed();
                      setLot(event.target.value);
                      const row = catalog?.lots.find(
                        (item) => item.id === event.target.value,
                      );
                      setArea(row?.printed_area ? String(row.printed_area) : "");
                    }}
                  >
                    <option value="">Seleccionar lote</option>
                    {catalog?.lots
                      .filter((row) => row.block === block)
                      .map((row) => (
                        <option
                          key={row.id}
                          value={row.id}
                          disabled={row.assigned}
                        >
                          {row.lot}
                          {row.assigned ? " · Ya asignado" : ""}
                        </option>
                      ))}
                  </select>
                )}
              </label>
              <label>
                Área contractual (m²)
                <input
                  required
                  inputMode="decimal"
                  pattern="[0-9]{1,6}(\.[0-9]{1,2})?"
                  value={area}
                  onChange={(event) => {
                    changed();
                    setArea(event.target.value);
                  }}
                />
              </label>
              <label>
                Precio del lote (COP)
                <input
                  required
                  type="number"
                  min="1"
                  max="1000000000000"
                  step="1"
                  value={price}
                  onChange={(event) => {
                    changed();
                    setPrice(event.target.value);
                  }}
                />
              </label>
              <label>
                Descuento (COP)
                <input
                  required
                  type="number"
                  min="0"
                  max="1000000000000"
                  step="1"
                  value={discount}
                  onChange={(event) => {
                    changed();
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
                    changed();
                    setInitialAmount(event.target.value);
                  }}
                />
                <small>Se calcula al 30 % por defecto. Puedes cambiar el valor acordado.</small>
              </label>
              {!initialReceipt && <label>
                Abono inicial
                <select
                  value={noInitial ? "none" : "agreed"}
                  onChange={(event) => {
                    changed();
                    setNoInitial(event.target.value === "none");
                    setReceipt(null);
                    setReceiptAmount("");
                    setReceiptDate(colombiaToday());
                    setReceiptReference("");
                  }}
                >
                  <option value="agreed">Con separación acordada</option>
                  <option value="none">Sin abono inicial</option>
                </select>
              </label>}
              {!noInitial && (
                <label>
                  Separación acordada (COP)
                  <input
                    required
                    type="number"
                    min="1"
                    step="1"
                    max={plan?.initial_amount ?? 1000000000000}
                    value={effectiveReservation}
                    readOnly={Boolean(initialReceipt || (receipt && receiptAmount))}
                    onChange={(event) => {
                      changed();
                      setReservation(event.target.value);
                    }}
                  />
                  <small>
                    {initialReceipt
                      ? "Se usa el valor del recibo de ingreso vinculado."
                      : "Puede ser $200.000, $300.000 u otro valor. Si adjuntas un pago, se usa ese valor."}
                  </small>
                </label>
              )}
              <label>
                Plazo
                <select
                  value={count}
                  onChange={(event) => {
                    changed();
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
                Fecha del contrato
                <input
                  required
                  type="date"
                  value={contractDate}
                  onInput={(event) => {
                    changed();
                    setContractDate(event.currentTarget.value);
                  }}
                  onChange={(event) => {
                    changed();
                    setContractDate(event.target.value);
                  }}
                />
              </label>
              <label>
                Fecha límite de pago de la inicial
                <input
                  required
                  type="date"
                  min={contractDate || undefined}
                  aria-invalid={Boolean(dateIssue && initialDue < contractDate)}
                  value={initialDue}
                  onInput={(event) => {
                    changed();
                    setInitialDue(event.currentTarget.value);
                  }}
                  aria-describedby="crm-initial-deadline-rule crm-contract-date-feedback"
                  onChange={(event) => {
                    changed();
                    setInitialDue(event.target.value);
                  }}
                />
              </label>
              <label>
                Primera cuota mensual
                <input
                  required
                  type="date"
                  min={firstMinimum}
                  aria-invalid={Boolean(dateIssue && firstDate <= initialDue)}
                  aria-describedby="crm-contract-date-feedback"
                  value={firstDate}
                  onInput={(event) => {
                    changed();
                    setFirstDate(event.currentTarget.value);
                  }}
                  onChange={(event) => {
                    changed();
                    setFirstDate(event.target.value);
                  }}
                />
              </label>
            </div>
            <p id="crm-contract-date-feedback" role={dateIssue ? "alert" : undefined} className="crm-sales-error">
              {dateIssue}
            </p>
            <p id="crm-initial-deadline-rule" className="crm-sales-help">
              Puedes escribir las fechas o elegirlas en el calendario. La fecha
              de pago de la inicial no puede ser anterior al contrato y las cuotas
              deben empezar después. Las fechas elegidas no se cambian automáticamente.{" "}
              {noInitial
                ? "Sin abono inicial, la inicial acordada queda pendiente en su totalidad."
                : "El anticipo acordado está incluido en la inicial acordada, no es un cobro adicional."}
            </p>
            {initialReceipt ? (
              <p className="crm-sales-help">
                Se usará el recibo de ingreso ya emitido. No necesitas subir otro comprobante.
              </p>
            ) : noInitial ? (
              <p className="crm-sales-help" role="status">
                Sin abono inicial: no se requiere comprobante ni se registra un
                pago. La inicial acordada sigue pendiente y vence el{" "}
                {initialDue ? dateLabel(initialDue) : "la fecha por definir"}.
              </p>
            ) : (
              <section
                className="crm-contract-receipt"
                aria-label="Comprobante de pago inicial"
              >
                <h3>Comprobante de pago (opcional)</h3>
                <p>
                  Sube la separación, un abono a la inicial o la inicial completa.
                  Si aún no hay pago, continúa sin adjuntarlo.
                </p>
                <DocumentAssist
                  purpose="receipt"
                  request={request}
                  onBusyChange={setReceiptBusy}
                  onSelected={(file) => {
                    changed();
                    setReceipt(file);
                    setReceiptAmount("");
                    setReceiptDate(colombiaToday());
                    setReceiptReference("");
                  }}
                  onApply={(fields) => {
                    changed();
                    if (fields.amount) setReceiptAmount(fields.amount);
                    if (fields.paid_on) setReceiptDate(fields.paid_on);
                    if (fields.reference) setReceiptReference(fields.reference);
                  }}
                />
                {receipt && (
                  <>
                    <div className="crm-contract-input-grid">
                      <label>
                        Valor del comprobante (COP)
                        <input
                          required
                          inputMode="numeric"
                          pattern="[0-9]+"
                          value={receiptAmount}
                          onChange={(event) => {
                            changed();
                            setReceiptAmount(event.target.value);
                          }}
                        />
                      </label>
                      <label>
                        Fecha del pago
                        <input
                          required
                          type="date"
                          max={colombiaToday()}
                          value={receiptDate}
                          onChange={(event) => {
                            changed();
                            setReceiptDate(event.target.value);
                          }}
                        />
                      </label>
                    </div>
                    <label>
                      Referencia del comprobante (opcional)
                      <input
                        maxLength={160}
                        value={receiptReference}
                        onChange={(event) => {
                          changed();
                          setReceiptReference(event.target.value);
                        }}
                      />
                    </label>
                    {paymentSummary && (
                      <p role="status">
                        <strong>{paymentSummary.label}</strong> · Pendiente de
                        inicial: {moneyLabel(paymentSummary.balance)}.
                      </p>
                    )}
                    <label className="crm-contract-review">
                      <input
                        type="checkbox"
                        checked={receiptReviewed}
                        onChange={(event) =>
                          setReceiptReviewed(event.target.checked)
                        }
                      />
                      <span>
                        Verifiqué que el dinero fue recibido y que el valor, la
                        fecha y el comprobante son correctos. La lectura
                        automática no verifica el banco.
                      </span>
                    </label>
                  </>
                )}
              </section>
            )}
            <p className="crm-sales-help">
              {manual
                ? "Escribe la manzana, el lote y el área contractual verificados. Estos datos no certifican disponibilidad; se revisan al guardar."
                : "Confirma el área y el precio acordado. El plano es una referencia, no una certificación de disponibilidad."}
            </p>
          </fieldset>
          {step === 3 && (
            <section aria-label="Revisión del contrato">
              <p>
                <strong>{buyer.name}</strong> · Cédula {buyer.document_number}
              </p>
              <p>
                Manzana {manual ? manualLot?.block : selectedLot?.block} · Lote {manual ? manualLot?.lot : selectedLot?.lot}
              </p>
              {noInitial && plan && (
                <p className="crm-contract-payment-review" role="status">
                  Sin abono inicial. Inicial pendiente: {moneyLabel(plan.initial_amount)},
                  con vencimiento el {initialDue ? dateLabel(initialDue) : "la fecha por definir"}. Se guardará el
                  contrato sin registrar pagos ni exigir comprobante.
                </p>
              )}
              {!noInitial && (initialReceipt || receipt) && paymentSummary && (
                <p className="crm-contract-payment-review">
                  Se registrará {moneyLabel(paymentSummary.amount)} como{" "}
                  {paymentSummary.label.toLowerCase()}, del{" "}
                  {dateLabel(initialReceipt?.paid_on ?? receiptDate)}, junto con su comprobante. Quedarán{" "}
                  {moneyLabel(paymentSummary.balance)} por completar de la
                  inicial; el saldo financiado no cambia.
                </p>
              )}
              <div className="crm-contract-pdf-toolbar">
                {pdfUrl && (
                  <a href={pdfUrl} target="_blank" rel="noreferrer">
                    Abrir vista previa del PDF <Icon name="arrow" size={16} />
                  </a>
                )}
              </div>
              {pdfUrl && (
                <iframe
                  title="Vista previa del contrato"
                  src={pdfUrl}
                  className="crm-contract-wizard-pdf"
                  referrerPolicy="no-referrer"
                />
              )}
              <label className="crm-contract-review">
                <input
                  required
                  type="checkbox"
                  checked={reviewed}
                  disabled={busy}
                  onChange={(event) => setReviewed(event.target.checked)}
                />
                <span>
                  Revisé la identidad, el lote, el precio y la financiación del
                  PDF.
                </span>
              </label>
              <p className="crm-sales-help">
                Al confirmar se guardan el cliente, el lote separado y el
                contrato sin firma en el expediente privado
                {manual
                  ? ", sin fotos de la cédula"
                  : ", con las dos caras de la cédula"}
                {initialReceipt || receipt ? ", el abono revisado y su comprobante" : ""} en una
                sola operación.{" "}
                {initialReceipt
                  ? "Solo se registra el pago del recibo vinculado."
                  : receipt
                    ? "Solo se registra el pago que confirmaste."
                  : "No se acredita ningún pago."}{" "}
                No se envían mensajes.
              </p>
            </section>
          )}
          {(error || operation.error) && (
            <p role="alert" className="crm-sales-error">
              {error || operation.error}{" "}
              {lotConflict
                ? "Consulta el contrato existente en Clientes o revisa la manzana y el lote. No cambies las fechas para intentar duplicarlo."
                : "Conservamos tus datos. Revisa el aviso antes de continuar."}
            </p>
          )}
          {lotConflict && (
            <button type="button" className="crm-button crm-secondary" onClick={onCustomers} disabled={busy}>
              Consultar contratos existentes
            </button>
          )}
          <div className="crm-contract-wizard-actions">
            {step > (manual ? 1 : 0) && (
              <button
                type="button"
                className="crm-button crm-secondary"
                disabled={busy}
                onClick={() => {
                  setReviewed(false);
                  setStep((current) => current - 1);
                  setError("");
                }}
              >
                Anterior
              </button>
            )}
            <button
              type="submit"
              className="crm-button"
              disabled={
                busy ||
                (step === 0 && !identityReady) ||
                (step === 2 && (!catalog || Boolean(catalogError))) ||
                (step === 3 && (!reviewed || !preview))
              }
            >
              {reading
                ? "Leyendo documento…"
                : previewBusy
                  ? "Preparando PDF…"
                  : operation.busy
                    ? "Creando cliente y contrato…"
                    : step === 0
                      ? "Revisar datos del comprador"
                      : step === 1
                        ? "Elegir lote y financiación"
                        : step === 2
                          ? "Ver y revisar contrato"
                          : "Crear cliente y contrato"}
              <Icon name="chevron" size={16} />
            </button>
          </div>
        </form>
        {step >= 2 && (
          <Financing plan={preview?.plan ?? plan} payment={paymentSummary} />
        )}
      </div>
    </section>
  );
}
