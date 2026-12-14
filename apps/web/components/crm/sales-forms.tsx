"use client";

import { useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  calendarDate,
  colombiaToday,
  completionTermsPayload,
  dateLabel,
  documentError,
  moneyLabel,
  monthlySchedule,
  mutationIntent,
  parseMoney,
  retryIdentity,
  validatePayment,
  validateTerms,
} from "./sales-model";
import type { Sale, SalesRequest } from "./sales-types";
import { DocumentAssist } from "./document-assist";
import { fileBase64, sourceDocument } from "./document-assist-model";

type FormProps = {
  request: SalesRequest;
  onSaved: (sale: Sale) => void;
  onCancel: () => void;
};
const message = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "No se pudo guardar. Conservamos tus datos para reintentar.";

// A stable operation ID survives an uncertain response and drawer remounts in this tab.
export function useSubmission(
  request: SalesRequest,
  owner: string,
  onSaved: (sale: Sale) => void,
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const pending = useRef<{ fingerprint: string; id: string } | null>(null);
  async function submit(
    path: string,
    method: string,
    build: () => Promise<Record<string, unknown>> | Record<string, unknown>,
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const payload = await build();
      if (method === "POST" || method === "DELETE") {
        const fingerprint = Array.from(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(mutationIntent(payload)),
            ),
          ),
        )
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("");
        const key = `crm-sale-operation:v1:${owner}`;
        if (!pending.current) {
          try {
            pending.current = JSON.parse(sessionStorage.getItem(key) ?? "null");
          } catch {
            /* Storage is optional; the in-memory retry key remains available. */
          }
        }
        pending.current = retryIdentity(pending.current, fingerprint, () =>
          crypto.randomUUID(),
        );
        try {
          sessionStorage.setItem(key, JSON.stringify(pending.current));
        } catch {
          /* Restricted browsers still retain the in-memory retry key. */
        }
        payload.request_id = pending.current.id;
      }
      const saved = await request<Sale>(path, method, payload);
      pending.current = null;
      try {
        sessionStorage.removeItem(`crm-sale-operation:v1:${owner}`);
      } catch {
        /* No sensitive file or form data is stored here. */
      }
      onSaved(saved);
    } catch (failure) {
      setError(message(failure));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, setError, submit };
}

function FormFrame({
  title,
  busy,
  error,
  children,
  onSubmit,
  onCancel,
  label,
  busyLabel = "Guardando…",
}: {
  title: string;
  busy: boolean;
  error: string;
  children: ReactNode;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
  label: string;
  busyLabel?: string;
}) {
  return (
    <form
      className="crm-sales-form"
      onSubmit={onSubmit}
      aria-label={title}
      aria-busy={busy}
    >
      <h4>{title}</h4>
      <fieldset disabled={busy}>{children}</fieldset>
      {error && (
        <p className="crm-sales-error" role="alert">
          {error} Si la conexión falló, reintenta sin cambiar los datos para
          evitar duplicados.
        </p>
      )}
      <div className="crm-sales-actions">
        <button type="submit" className="crm-button" disabled={busy}>
          {busy ? busyLabel : label}
        </button>
        <button
          type="button"
          className="crm-button crm-secondary"
          onClick={onCancel}
          disabled={busy}
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

export function SaleTermsForm({
  contactId,
  sale,
  completion = false,
  request,
  onSaved,
  onCancel,
}: FormProps & { contactId: string; sale?: Sale; completion?: boolean }) {
  const [block, setBlock] = useState("");
  const [lot, setLot] = useState("");
  const [price, setPrice] = useState(sale ? String(sale.agreed_price) : "");
  const [initial, setInitial] = useState(
    sale?.initial_amount != null ? String(sale.initial_amount) : "",
  );
  const [due, setDue] = useState(sale?.initial_due_date ?? "");
  const [rows, setRows] = useState(
    sale?.installments.map((item) => ({
      due_date: item.due_date,
      amount: String(item.amount),
    })) ?? [],
  );
  const [openingConfirmed, setOpeningConfirmed] = useState(false);
  const [count, setCount] = useState("");
  const [firstDate, setFirstDate] = useState("");
  const operation = useSubmission(
    request,
    completion && sale
      ? `complete-terms:${sale.id}`
      : sale
        ? `terms:${sale.id}`
        : `create:${contactId}`,
    onSaved,
  );
  function generate() {
    try {
      setRows(
        monthlySchedule(
          parseMoney(price) - parseMoney(initial),
          Number(count),
          firstDate,
        ).map((item) => ({ ...item, amount: String(item.amount) })),
      );
      operation.setError("");
    } catch (error) {
      operation.setError(message(error));
    }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void operation.submit(
      completion && sale
        ? `sales/${sale.id}/complete-terms`
        : sale
          ? `sales/${sale.id}`
          : `contacts/${contactId}/sales`,
      completion ? "POST" : sale ? "PATCH" : "POST",
      () => {
        const installments = rows.map((row) => ({
          due_date: row.due_date,
          amount: parseMoney(row.amount),
        }));
        const payload = {
          agreed_price: parseMoney(price),
          initial_amount: parseMoney(initial),
          initial_due_date: due,
          installments,
        };
        if (completion && sale)
          return completionTermsPayload(sale, payload, openingConfirmed);
        const invalid = validateTerms(
          payload.agreed_price,
          payload.initial_amount,
          due,
          installments,
        );
        if (invalid) throw new Error(invalid);
        if (!sale && (!block.trim() || !lot.trim()))
          throw new Error("Indica la manzana y el número del lote.");
        return sale
          ? { ...payload, version: sale.version }
          : { ...payload, block: block.trim(), lot: lot.trim() };
      },
    );
  }
  return (
    <FormFrame
      title={
        completion
          ? "Completar financiación"
          : sale
            ? "Editar acuerdo"
            : "Registrar lote separado"
      }
      {...operation}
      onSubmit={save}
      onCancel={onCancel}
      label={completion ? "Confirmar financiación" : "Guardar acuerdo"}
    >
      {completion && sale && (
        <section aria-label="Condiciones originales del archivo">
          <p>
            Precio acordado del lote: {moneyLabel(sale.agreed_price)}. Completa
            únicamente las condiciones confirmadas con el cliente.
          </p>
          {sale.import_metadata && (
            <p>
              Referencia del archivo:{" "}
              {sale.import_metadata.source_installment_count != null
                ? `${sale.import_metadata.source_installment_count} cuotas`
                : "Cantidad de cuotas por confirmar"}
              {sale.import_metadata.source_installment_amount != null
                ? ` · ${moneyLabel(sale.import_metadata.source_installment_amount)} por cuota`
                : " · Valor de cuota por confirmar"}
              . Esta referencia no crea fechas ni cuotas automáticamente.
            </p>
          )}
        </section>
      )}
      {!sale && (
        <div className="crm-sales-fields">
          <label>
            Manzana
            <input
              required
              maxLength={32}
              value={block}
              onChange={(event) => setBlock(event.target.value)}
            />
          </label>
          <label>
            Número de lote
            <input
              required
              maxLength={32}
              value={lot}
              onChange={(event) => setLot(event.target.value)}
            />
          </label>
        </div>
      )}
      <div className="crm-sales-fields">
        <label>
          Precio acordado (COP)
          <input
            required
            inputMode="numeric"
            pattern="[0-9]+"
            value={price}
            readOnly={completion}
            onChange={(event) => setPrice(event.target.value)}
          />
        </label>
        <label>
          Inicial acordada (COP)
          <input
            required
            inputMode="numeric"
            pattern="[0-9]+"
            value={initial}
            onChange={(event) => setInitial(event.target.value)}
          />
        </label>
        <label>
          Vencimiento de la inicial
          <input
            required
            type="date"
            value={due}
            onChange={(event) => setDue(event.target.value)}
          />
        </label>
      </div>
      <p className="crm-sales-help">
        Valores en pesos enteros, sin puntos ni comas. La inicial más las cuotas
        debe sumar el precio acordado. No se calculan intereses ni cargos.
      </p>
      {completion && sale && (
        <label className="crm-sales-check">
          <input
            type="checkbox"
            name="opening_initial_confirmed"
            required
            checked={openingConfirmed}
            onChange={(event) => setOpeningConfirmed(event.target.checked)}
          />
          Confirmo que los {moneyLabel(sale.opening_paid ?? 0)} recibidos
          anteriormente corresponden a la inicial.
        </label>
      )}
      {completion && (
        <p className="crm-sales-help">
          Esta confirmación no registra nuevos pagos ni documentos. Conserva el
          total recibido anteriormente.
        </p>
      )}
      <details className="crm-sales-generator">
        <summary>Distribuir el saldo en cuotas mensuales (opcional)</summary>
        <p>
          Reemplaza las cuotas de este formulario. Puedes ajustar cada valor y
          fecha antes de guardar.
        </p>
        <div className="crm-sales-fields">
          <label>
            Número de cuotas
            <input
              type="number"
              min="1"
              max="360"
              value={count}
              onChange={(event) => setCount(event.target.value)}
            />
          </label>
          <label>
            Primera fecha de pago
            <input
              type="date"
              value={firstDate}
              onChange={(event) => setFirstDate(event.target.value)}
            />
          </label>
        </div>
        <button
          className="crm-button crm-secondary"
          type="button"
          onClick={generate}
        >
          Distribuir saldo
        </button>
      </details>
      <h5>Plan de cuotas</h5>
      {!rows.length && (
        <p className="crm-sales-help">
          Sin cuotas. Si el precio supera la inicial, agrega el saldo al plan.
        </p>
      )}
      {rows.map((row, index) => (
        <div className="crm-sales-installment-edit" key={index}>
          <label>
            Cuota {index + 1} · fecha
            <input
              required
              type="date"
              value={row.due_date}
              onChange={(event) =>
                setRows(
                  rows.map((item, i) =>
                    i === index
                      ? { ...item, due_date: event.target.value }
                      : item,
                  ),
                )
              }
            />
          </label>
          <label>
            Valor (COP)
            <input
              required
              inputMode="numeric"
              pattern="[0-9]+"
              value={row.amount}
              onChange={(event) =>
                setRows(
                  rows.map((item, i) =>
                    i === index
                      ? { ...item, amount: event.target.value }
                      : item,
                  ),
                )
              }
            />
          </label>
          <button
            type="button"
            className="crm-button crm-secondary"
            aria-label={`Quitar cuota ${index + 1}`}
            onClick={() => setRows(rows.filter((_, i) => i !== index))}
          >
            Quitar
          </button>
        </div>
      ))}
      <button
        type="button"
        className="crm-button crm-secondary"
        onClick={() => setRows([...rows, { due_date: "", amount: "" }])}
        disabled={rows.length >= 360}
      >
        Agregar cuota
      </button>
    </FormFrame>
  );
}

export function SalePaymentForm({
  sale,
  request,
  onSaved,
  onCancel,
}: FormProps & { sale: Sale }) {
  const [target, setTarget] = useState(
    (sale.initial_balance ?? 0) > 0
      ? "initial"
      : (sale.installments.find((item) => item.balance > 0)?.id ?? ""),
  );
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(colombiaToday());
  const [reference, setReference] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [reading, setReading] = useState(false);
  const operation = useSubmission(request, `payment:${sale.id}`, onSaved);
  const balance =
    target === "initial"
      ? (sale.initial_balance ?? 0)
      : (sale.installments.find((item) => item.id === target)?.balance ?? 0);
  return (
    <FormFrame
      title="Registrar abono recibido"
      {...operation}
      busy={operation.busy || reading}
      busyLabel={reading ? "Leyendo comprobante…" : "Guardando…"}
      onCancel={onCancel}
      label={receipt ? "Confirmar abono y comprobante" : "Registrar abono"}
      onSubmit={(event) => {
        event.preventDefault();
        void operation.submit(
          `sales/${sale.id}/payments${receipt ? "/with-receipt" : ""}`,
          "POST",
          async () => {
            if (receipt && !reviewed)
              throw new Error(
                "Confirma que verificaste el abono recibido y su comprobante.",
              );
            const value = parseMoney(amount);
            const invalid = validatePayment(value, paidOn, balance);
            if (invalid) throw new Error(invalid);
            return {
              version: sale.version,
              amount: value,
              paid_on: paidOn,
              kind: target === "initial" ? "initial" : "installment",
              ...(target === "initial" ? {} : { installment_id: target }),
              reference: reference.trim(),
              ...(receipt
                ? { receipt: await sourceDocument(receipt), reviewed: true }
                : {}),
            };
          },
        );
      }}
    >
      <DocumentAssist
        purpose="receipt"
        request={request}
        onBusyChange={setReading}
        onSelected={(file) => {
          setReceipt(file);
          setReviewed(false);
        }}
        onApply={(fields) => {
          if (fields.amount) setAmount(fields.amount);
          if (fields.paid_on) setPaidOn(fields.paid_on);
          if (fields.reference) setReference(fields.reference);
          setReviewed(false);
        }}
      />
      <label>
        Aplicar a
        <select
          value={target}
          onChange={(event) => {
            setTarget(event.target.value);
            setReviewed(false);
          }}
          required
        >
          <option value="" disabled>
            Selecciona un concepto
          </option>
          {(sale.initial_balance ?? 0) > 0 && (
            <option value="initial">
              Inicial · saldo {moneyLabel(sale.initial_balance ?? 0)}
            </option>
          )}
          {sale.installments.map(
            (item, index) =>
              item.balance > 0 && (
                <option key={item.id} value={item.id} disabled={(sale.initial_balance ?? 0) > 0}>
                  Cuota {index + 1} · {dateLabel(item.due_date)} ·{" "}
                  {moneyLabel(item.balance)}
                </option>
              ),
          )}
        </select>
      </label>
      {(sale.initial_balance ?? 0) > 0 && (
        <p className="crm-sales-help">Primero completa la inicial acordada. Después podrás registrar las cuotas de financiación.</p>
      )}
      <div className="crm-sales-fields">
        <label>
          Valor recibido (COP)
          <input
            required
            inputMode="numeric"
            pattern="[0-9]+"
            value={amount}
            onChange={(event) => {
              setAmount(event.target.value);
              setReviewed(false);
            }}
          />
        </label>
        <label>
          Fecha del pago
          <input
            required
            type="date"
            max={colombiaToday()}
            value={paidOn}
            onChange={(event) => {
              setPaidOn(event.target.value);
              setReviewed(false);
            }}
          />
        </label>
      </div>
      <label>
        Referencia del pago (opcional)
        <input
          maxLength={160}
          value={reference}
          onChange={(event) => {
            setReference(event.target.value);
            setReviewed(false);
          }}
        />
      </label>
      {receipt && (
        <label className="crm-sales-check">
          <input
            type="checkbox"
            required
            checked={reviewed}
            onChange={(event) => setReviewed(event.target.checked)}
          />
          Verifiqué el abono recibido en la cuenta y su comprobante.
        </label>
      )}
      <p className="crm-sales-help">
        Saldo del concepto: {moneyLabel(balance)}. Registra únicamente dinero
        recibido. Si agregas un comprobante, el abono y el archivo se guardan
        juntos.
      </p>
    </FormFrame>
  );
}

export function SaleDocumentForm({
  sale,
  request,
  onSaved,
  onCancel,
}: FormProps & { sale: Sale }) {
  const [kind, setKind] = useState<"contract" | "receipt">("contract");
  const [file, setFile] = useState<File | null>(null);
  const [paymentId, setPaymentId] = useState("");
  const [signed, setSigned] = useState(false);
  const [signedOn, setSignedOn] = useState("");
  const operation = useSubmission(request, `document:${sale.id}`, onSaved);
  return (
    <FormFrame
      title="Adjuntar documento privado"
      {...operation}
      onCancel={onCancel}
      label="Guardar documento"
      onSubmit={(event) => {
        event.preventDefault();
        void operation.submit(
          `sales/${sale.id}/documents`,
          "POST",
          async () => {
            if (!file) throw new Error("Selecciona un archivo.");
            const invalid = documentError(file);
            if (invalid) throw new Error(invalid);
            if (file.name.length > 120)
              throw new Error(
                "El nombre del archivo debe tener máximo 120 caracteres. Renómbralo antes de adjuntarlo.",
              );
            if (
              kind === "receipt" &&
              !sale.payments.some((payment) => payment.id === paymentId)
            )
              throw new Error("Vincula el comprobante a un abono registrado.");
            if (
              kind === "contract" &&
              signed &&
              (!calendarDate(signedOn) || signedOn > colombiaToday())
            )
              throw new Error("Indica una fecha de firma válida, no futura.");
            return {
              version: sale.version,
              kind,
              filename: file.name,
              mime_type: file.type,
              data_base64: await fileBase64(file),
              ...(kind === "receipt"
                ? { payment_id: paymentId }
                : signed
                  ? { signed_on: signedOn }
                  : {}),
            };
          },
        );
      }}
    >
      <label>
        Tipo de documento
        <select
          value={kind}
          onChange={(event) =>
            setKind(event.target.value as "contract" | "receipt")
          }
        >
          <option value="contract">Contrato</option>
          <option value="receipt" disabled={!sale.payments.length}>
            Comprobante de pago
          </option>
        </select>
      </label>
      {kind === "receipt" && (
        <label>
          Abono asociado
          <select
            required
            value={paymentId}
            onChange={(event) => setPaymentId(event.target.value)}
          >
            <option value="">Selecciona un abono</option>
            {sale.payments.map((payment) => (
              <option key={payment.id} value={payment.id}>
                {dateLabel(payment.paid_on)} · {moneyLabel(payment.amount)} ·{" "}
                {payment.kind === "initial" ? "Inicial" : "Cuota"}
                {payment.reference ? ` · ${payment.reference}` : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Archivo PDF, PNG o JPEG · máximo 5 MiB
        <input
          required
          type="file"
          accept="application/pdf,image/png,image/jpeg"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </label>
      {kind === "contract" && (
        <>
          <label className="crm-sales-check">
            <input
              type="checkbox"
              checked={signed}
              onChange={(event) => setSigned(event.target.checked)}
            />
            Confirmo que revisé este contrato y está firmado.
          </label>
          {signed && (
            <label>
              Fecha de firma
              <input
                required
                type="date"
                max={colombiaToday()}
                value={signedOn}
                onChange={(event) => setSignedOn(event.target.value)}
              />
            </label>
          )}
        </>
      )}
      <p className="crm-sales-help">
        Acceso privado desde el CRM. Adjuntar un contrato sin confirmar su firma
        no cambia el lote a comprado.
      </p>
    </FormFrame>
  );
}
