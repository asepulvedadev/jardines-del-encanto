"use client";

import { useEffect, useRef, useState } from "react";
import { ContractDeleteDialog } from "./contract-delete-dialog";
import { ContractForm } from "./contract-form";
import {
  SaleDocumentForm,
  SalePaymentForm,
  SaleTermsForm,
} from "./sales-forms";
import { dateLabel, moneyLabel } from "./sales-model";
import type { Sale, SalesData, SalesRequest } from "./sales-types";

const installmentLabels = {
  pending: "Pendiente",
  partial: "Abono parcial",
  paid: "Pagada",
  overdue: "Vencida",
};
const importIssueLabels: Record<string, string> = {
  missing_phone: "Celular pendiente de confirmar.",
  invalid_phone_preserved_in_source:
    "El celular del archivo está incompleto; se conserva como referencia.",
  missing_initial_due_date:
    "Fecha límite de la inicial pendiente de confirmar.",
  incomplete_installment_terms:
    "Cantidad o valor de cuotas pendiente de confirmar.",
  installment_start_date_not_provided:
    "Fecha de inicio del plan de cuotas pendiente de confirmar.",
  agreed_initial_total_not_explicit:
    "Valor total de la inicial pendiente de confirmar.",
};
const errorText = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "No se pudo cargar la cartera. Inténtalo de nuevo.";

type SharedProps = { request: SalesRequest; onChanged: () => Promise<void> };
function MoneySummary({ items }: { items: [string, number | null][] }) {
  return (
    <dl className="crm-sales-totals">
      {items.map(([label, amount]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{amount === null ? "Por confirmar" : moneyLabel(amount)}</dd>
        </div>
      ))}
    </dl>
  );
}

function SaleCard({
  sale,
  request,
  onChanged,
  onSaved,
  onDeleted,
}: SharedProps & { sale: Sale; onSaved: (sale: Sale) => void; onDeleted: () => void }) {
  const [form, setForm] = useState<
    "terms" | "complete" | "payment" | "document" | null
  >(null);
  const [expanded, setExpanded] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reminderBusy, setReminderBusy] = useState("");
  const [reminders, setReminders] = useState<Record<string, string>>({});
  const [reminderNotice, setReminderNotice] = useState("");
  const [reminderError, setReminderError] = useState("");
  const reminderLock = useRef(false);
  const signed = sale.documents.some(
    (document) => document.kind === "contract" && document.signed_on,
  );
  const lockedTerms =
    sale.payments.length > 0 || (sale.opening_paid ?? 0) > 0 || signed;
  const pendingTerms = Boolean(sale.terms_pending);
  const metadata = sale.import_metadata;
  const lotLabel = `Manzana ${sale.block} · Lote ${sale.lot}`;
  function saved(value: Sale) {
    setForm(null);
    onSaved(value);
  }
  async function remind(key: string, dueDate: string, concept: string) {
    if (reminderLock.current || reminders[key]) return;
    reminderLock.current = true;
    setReminderBusy(key);
    setReminderNotice("");
    setReminderError("");
    try {
      await request("tasks", "POST", {
        contact_id: sale.contact_id,
        title: `${lotLabel}: seguimiento ${concept} · vence ${dueDate}`,
        due_date: dueDate,
      });
      setReminders((current) => ({ ...current, [key]: "Recordatorio creado" }));
      setReminderNotice(
        "Recordatorio interno creado. No se envió ningún mensaje al cliente.",
      );
      try {
        await onChanged();
      } catch {
        setReminderError(
          "El recordatorio se creó, pero no se pudo actualizar la lista de tareas. Actualízala antes de crear otro.",
        );
      }
    } catch (error) {
      // Tasks have no idempotency contract: require reconciliation instead of offering a blind retry.
      setReminders((current) => ({ ...current, [key]: "Verificar en tareas" }));
      setReminderError(
        `${errorText(error)} Revisa la lista de tareas antes de crear otro recordatorio; no se confirmó el resultado.`,
      );
    } finally {
      reminderLock.current = false;
      setReminderBusy("");
    }
  }
  function reminderButton(key: string, dueDate: string, concept: string) {
    return (
      <button
        type="button"
        className="crm-button crm-secondary"
        disabled={Boolean(reminderBusy) || Boolean(reminders[key])}
        onClick={() => void remind(key, dueDate, concept)}
      >
        {reminderBusy === key
          ? "Creando…"
          : reminders[key] || "Crear recordatorio"}
      </button>
    );
  }
  return (
    <details
      className="crm-sales-lot"
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>
        <span>
          <strong>{lotLabel}</strong>
          <small>Saldo {moneyLabel(sale.balance)}</small>
        </span>
        <span
          className={`crm-sales-status ${sale.status === "purchased" ? "is-purchased" : "is-reserved"}`}
        >
          {sale.status === "purchased" ? "Comprado" : "Separado"}
        </span>
      </summary>
      <div className="crm-sales-lot-content">
        <button type="button" className="crm-button crm-secondary" onClick={() => setDeleting(true)}>Eliminar contrato</button>
        {deleting && <ContractDeleteDialog target={{ id: sale.id, version: sale.version, label: lotLabel }} request={request} owner="admin" onDeleted={onDeleted} onCancel={() => setDeleting(false)} />}

        <p className="crm-sales-help">
          {pendingTerms
            ? "Separación importada. Las condiciones financieras están pendientes de confirmación; un contrato firmado por sí solo no completa la compra."
            : sale.status === "purchased"
              ? sale.balance > 0
                ? "Contrato firmado e inicial pagada por completo. Las cuotas restantes siguen pendientes según el acuerdo."
                : "Contrato firmado e inicial pagada por completo. El acuerdo no tiene saldo pendiente."
              : "El lote permanece separado hasta tener un contrato firmado y la inicial pagada por completo."}
        </p>
        <MoneySummary
          items={[
            ["Precio acordado", sale.agreed_price],
            ["Total abonado", sale.paid_total],
            ["Saldo total", sale.balance],
            [
              "Saldo vencido",
              sale.overdue_incomplete ? null : sale.overdue_total,
            ],
          ]}
        />
        <section
          className="crm-sales-initial"
          aria-label={`Inicial de ${lotLabel}`}
        >
          <h4>
            {sale.initial_due_date
              ? `Inicial · vence ${dateLabel(sale.initial_due_date)}`
              : "Inicial · Fecha por confirmar"}
          </h4>
          <MoneySummary
            items={[
              ["Inicial acordada", sale.initial_amount],
              ["Inicial abonada", pendingTerms ? null : sale.initial_paid],
              ["Inicial pendiente", sale.initial_balance],
            ]}
          />
          {!pendingTerms &&
            sale.initial_balance !== null &&
            sale.initial_balance > 0 &&
            sale.initial_due_date &&
            reminderButton("initial", sale.initial_due_date, "de inicial")}
        </section>
        <div className="crm-sales-actions">
          {pendingTerms && (
            <button
              className="crm-button"
              type="button"
              disabled={form !== null}
              onClick={() => setForm("complete")}
            >
              Completar financiación
            </button>
          )}
          {!pendingTerms && sale.balance > 0 && (
            <button
              className="crm-button"
              type="button"
              disabled={form !== null}
              onClick={() => setForm("payment")}
            >
              Registrar abono
            </button>
          )}
          <button
            className="crm-button crm-secondary"
            type="button"
            disabled={form !== null}
            onClick={() => setForm("document")}
          >
            Adjuntar documento
          </button>
          {!pendingTerms && !lockedTerms && (
            <button
              className="crm-button crm-secondary"
              type="button"
              disabled={form !== null}
              onClick={() => setForm("terms")}
            >
              Editar acuerdo
            </button>
          )}
        </div>
        {!pendingTerms && lockedTerms && (
          <p className="crm-sales-help">
            El acuerdo no se puede editar después de registrar pagos o un
            contrato firmado.
          </p>
        )}
        {form === "complete" && pendingTerms && (
          <SaleTermsForm
            contactId={sale.contact_id}
            sale={sale}
            completion
            request={request}
            onSaved={saved}
            onCancel={() => setForm(null)}
          />
        )}
        {form === "terms" && !pendingTerms && !lockedTerms && (
          <SaleTermsForm
            contactId={sale.contact_id}
            sale={sale}
            request={request}
            onSaved={saved}
            onCancel={() => setForm(null)}
          />
        )}
        {form === "terms" && (pendingTerms || lockedTerms) && (
          <p role="status">
            El acuerdo cambió y ya no admite edición.{" "}
            <button
              type="button"
              className="crm-button crm-secondary"
              onClick={() => setForm(null)}
            >
              Cerrar edición
            </button>
          </p>
        )}
        {form === "payment" && !pendingTerms && (
          <SalePaymentForm
            sale={sale}
            request={request}
            onSaved={saved}
            onCancel={() => setForm(null)}
          />
        )}
        {form === "document" && (
          <SaleDocumentForm
            sale={sale}
            request={request}
            onSaved={saved}
            onCancel={() => setForm(null)}
          />
        )}
        <section>
          <h4>
            {pendingTerms ? "Plan de cuotas por confirmar" : "Plan de cuotas"}
          </h4>
          {pendingTerms ? (
            <p className="crm-sales-help">
              Los datos del archivo son una referencia; no constituyen un
              calendario de cobro confirmado.
            </p>
          ) : !sale.installments.length ? (
            <p className="crm-sales-help">Este acuerdo no tiene cuotas.</p>
          ) : (
            <ol className="crm-sales-list">
              {sale.installments.map((item, index) => (
                <li key={item.id}>
                  <div className="crm-sales-row-heading">
                    <strong>
                      Cuota {index + 1} · {dateLabel(item.due_date)}
                    </strong>
                    <span
                      className={`crm-sales-status ${item.status === "overdue" ? "is-overdue" : ""}`}
                    >
                      {installmentLabels[item.status]}
                    </span>
                  </div>
                  <p>
                    {moneyLabel(item.amount)} · Abonado{" "}
                    {moneyLabel(item.paid_amount)} · Saldo{" "}
                    <strong>{moneyLabel(item.balance)}</strong>
                  </p>
                  {item.balance > 0 &&
                    reminderButton(
                      item.id,
                      item.due_date,
                      `de cuota ${index + 1}`,
                    )}
                </li>
              ))}
            </ol>
          )}
          <p className="crm-sales-help">
            Los recordatorios son tareas internas; no envían mensajes
            automáticos.
          </p>
        </section>
        {reminderNotice && (
          <p className="crm-sales-notice" role="status">
            {reminderNotice}
          </p>
        )}
        {reminderError && (
          <p className="crm-sales-error" role="alert">
            {reminderError}
          </p>
        )}
        {metadata && (
          <section aria-label="Referencia del archivo">
            <h4>Referencia del archivo</h4>
            {metadata.owner_display_name && (
              <p>Titular según archivo: {metadata.owner_display_name}</p>
            )}
            {(metadata.source_installment_count != null ||
              metadata.source_installment_amount != null) && (
              <p>
                Referencia de cuotas:{" "}
                {metadata.source_installment_count != null
                  ? `${metadata.source_installment_count} cuotas`
                  : "Cantidad por confirmar"}
                {metadata.source_installment_amount != null
                  ? ` · ${moneyLabel(metadata.source_installment_amount)} por cuota`
                  : " · Valor por confirmar"}
                . No es un plan de cobro confirmado.
              </p>
            )}
            {metadata.source_contract_date && (
              <p>
                Fecha de contrato según archivo:{" "}
                {dateLabel(metadata.source_contract_date)}.
              </p>
            )}
            {metadata.contract_prepared_confirmed_by_owner && (
              <p>
                Contrato elaborado, confirmado por el propietario. Esto no
                confirma firma ni documento adjunto.
              </p>
            )}
            {metadata.source_last_payment_date && (
              <p>
                Último pago según Excel:{" "}
                {dateLabel(metadata.source_last_payment_date)}.
              </p>
            )}
            {metadata.issues?.length ? (
              <ul>
                {metadata.issues.map((issue, index) => (
                  <li key={index}>{importIssueLabels[issue] || issue}</li>
                ))}
              </ul>
            ) : null}
            {metadata.source_cells && (
              <details>
                <summary>Datos originales del archivo</summary>
                <dl>
                  {Object.entries(metadata.source_cells).map(
                    ([label, value]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>
                          {value === null || value === ""
                            ? "Por confirmar"
                            : String(value)}
                        </dd>
                      </div>
                    ),
                  )}
                </dl>
              </details>
            )}
          </section>
        )}
        {(sale.opening_paid ?? 0) > 0 && (
          <section aria-label="Abonos anteriores registrados">
            <h4>Abonos anteriores registrados</h4>
            <p>
              {moneyLabel(sale.opening_paid!)} ·{" "}
              {pendingTerms
                ? "Total acumulado recibido según el archivo, sin asignación confirmada a la inicial ni fechas individuales de transferencia."
                : "Total acumulado recibido según el archivo y asignado a la inicial al confirmar la financiación; sin fechas individuales de transferencia."}
            </p>
          </section>
        )}
        <section>
          <h4>
            {pendingTerms ? "Pagos con fecha registrada" : "Abonos recibidos"}
          </h4>
          {!sale.payments.length ? (
            <p className="crm-sales-help">
              {pendingTerms
                ? "Sin movimientos con fecha individual registrada."
                : "Aún no hay abonos registrados."}
            </p>
          ) : (
            <ul className="crm-sales-list">
              {sale.payments.map((payment) => {
                const number =
                  sale.installments.findIndex(
                    (item) => item.id === payment.installment_id,
                  ) + 1;
                return (
                  <li key={payment.id}>
                    <div className="crm-sales-row-heading">
                      <strong>{moneyLabel(payment.amount)}</strong>
                      <span>{dateLabel(payment.paid_on)}</span>
                    </div>
                    <p>
                      {payment.kind === "initial"
                        ? "Inicial"
                        : `Cuota ${number || "del acuerdo"}`}
                      {payment.reference ? ` · ${payment.reference}` : ""}
                    </p>
                    <div className="crm-payment-evidence">
                      {sale.documents.some(
                        (doc) => doc.payment_id === payment.id,
                      ) ? (
                        sale.documents
                          .filter((doc) => doc.payment_id === payment.id)
                          .map((doc) => (
                            <p key={doc.id}>
                              <a
                                href={`/api/crm/sales/${encodeURIComponent(sale.id)}/documents/${encodeURIComponent(doc.id)}/content`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Ver comprobante · {doc.filename}
                              </a>
                            </p>
                          ))
                      ) : (
                        <span>Sin comprobante adjunto</span>
                      )}
                      <p>
                        Registrado:{" "}
                        {new Intl.DateTimeFormat("es-CO", {
                          timeZone: "America/Bogota",
                          dateStyle: "short",
                          timeStyle: "short",
                        }).format(new Date(payment.created_at))}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section>
          <h4>Documentos privados</h4>
          {!sale.documents.length ? (
            <p className="crm-sales-help">
              Sin contratos ni comprobantes adjuntos.
            </p>
          ) : (
            <ul className="crm-sales-list">
              {[...sale.documents].reverse().map((document) => {
                const payment = sale.payments.find(
                  (item) => item.id === document.payment_id,
                );
                return (
                  <li key={document.id}>
                    <a
                      className="crm-sales-document"
                      href={`/api/crm/sales/${encodeURIComponent(sale.id)}/documents/${encodeURIComponent(document.id)}/content`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {document.filename}
                      <span className="crm-sr-only">
                        {" "}
                        (documento privado, abre una pestaña nueva)
                      </span>
                    </a>
                    <p>
                      {document.filename.includes("-portada-minimal-")
                        ? document.filename.includes("-portada-minimal-v2-")
                          ? "Portada minimalista · original conservado"
                          : "Copia anterior · no utilizar para firma"
                        : document.kind === "contract"
                        ? document.signed_on
                          ? `Contrato firmado · ${dateLabel(document.signed_on)}`
                          : `Contrato · versión ${sale.documents.filter((doc) => doc.kind === "contract").findIndex((doc) => doc.id === document.id) + 1} · firma no confirmada`
                        : `Comprobante${payment ? ` · ${moneyLabel(payment.amount)} · ${dateLabel(payment.paid_on)}` : ""}`}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <details className="crm-sales-history">
          <summary>Historial del lote ({sale.history.length})</summary>
          {sale.history.length ? (
            <ol className="crm-sales-list">
              {sale.history.map((event) => (
                <li key={event.id}>
                  <time dateTime={event.created_at}>
                    {dateLabel(event.created_at)}
                  </time>
                  {event.actor_username && (
                    <p className="crm-sales-help">
                      Registrado por {event.actor_username}
                    </p>
                  )}
                  <p>{event.body}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="crm-sales-help">Sin movimientos adicionales.</p>
          )}
        </details>
      </div>
    </details>
  );
}

export function SalesPanel({
  contactId,
  request,
  onChanged,
}: SharedProps & { contactId: string }) {
  const [data, setData] = useState<SalesData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  const [contractOpen, setContractOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    let active = true;
    const currentGeneration = ++generation.current;
    const current = () => active && generation.current === currentGeneration;
    setLoading(true);
    setError("");
    request<SalesData>(`contacts/${contactId}/sales`)
      .then((result) => {
        if (current()) setData(result);
      })
      .catch((failure) => {
        if (current()) setError(errorText(failure));
      })
      .finally(() => {
        if (current()) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [contactId, request, attempt]);
  function saved(sale: Sale) {
    generation.current += 1;
    setLoading(false);
    setData((current) => {
      if (!current) return current;
      const sales = current.sales.some((item) => item.id === sale.id)
        ? current.sales.map((item) => (item.id === sale.id ? sale : item))
        : [...current.sales, sale];
      const summary = sales.reduce(
        (totals, item) => ({
          agreed_total: totals.agreed_total + item.agreed_price,
          paid_total: totals.paid_total + item.paid_total,
          balance: totals.balance + item.balance,
          overdue_total: totals.overdue_total + item.overdue_total,
          overdue_incomplete:
            totals.overdue_incomplete || Boolean(item.overdue_incomplete),
        }),
        {
          agreed_total: 0,
          paid_total: 0,
          balance: 0,
          overdue_total: 0,
          overdue_incomplete: false,
        },
      );
      return { sales, summary };
    });
    setCreating(false);
    setContractOpen(false);
    setNotice("Información del lote guardada.");
    void onChanged().catch(() => {
      setNotice(
        "El lote se guardó, pero no se pudo actualizar el directorio. Actualiza Clientes; no vuelvas a registrar la operación.",
      );
    });
  }
  function deleted() {
    setData(null);
    setAttempt((value) => value + 1);
    setNotice("Contrato, pagos, documentos e historial eliminados. El lote quedó libre.");
    void onChanged().catch(() => setNotice("El contrato se eliminó. Actualiza Clientes para consultar el directorio."));
  }
  return (
    <section
      className="crm-sales"
      aria-label="Lotes y cartera del cliente"
      aria-busy={loading}
    >
      <div className="crm-sales-heading">
        <div>
          <h3>Lotes y cartera</h3>
          <p>Acuerdos, abonos y documentos privados.</p>
        </div>
        <button
          className="crm-button crm-secondary"
          type="button"
          disabled={loading}
          onClick={() => {
            setNotice("");
            setAttempt((value) => value + 1);
          }}
        >
          Actualizar cartera
        </button>
        {data && !creating && (
          <button
            type="button"
            className="crm-button"
            disabled={contractOpen}
            onClick={() => setContractOpen(true)}
          >
            Crear contrato
          </button>
        )}
        {data && !creating && (
          <button
            className="crm-button crm-secondary"
            type="button"
            onClick={() => {
              setNotice("");
              setCreating(true);
            }}
          >
            Registrar lote
          </button>
        )}
      </div>
      {loading && <p role="status">Cargando lotes y cartera…</p>}
      {error && (
        <div className="crm-sales-error" role="alert">
          <p>{error}</p>
          <button
            className="crm-button crm-secondary"
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            disabled={loading}
          >
            Reintentar
          </button>
        </div>
      )}
      {notice && (
        <p className="crm-sales-notice" role="status">
          {notice}
        </p>
      )}
      {data && (
        <>
          {contractOpen && (
            <ContractForm
              contactId={contactId}
              sales={data.sales}
              request={request}
              onSaved={saved}
              onCancel={() => setContractOpen(false)}
            />
          )}
          <MoneySummary
            items={[
              ["Total acordado", data.summary.agreed_total],
              ["Total abonado", data.summary.paid_total],
              ["Saldo pendiente", data.summary.balance],
              [
                "Saldo vencido",
                data.summary.overdue_incomplete
                  ? null
                  : data.summary.overdue_total,
              ],
            ]}
          />
          {creating && (
            <SaleTermsForm
              contactId={contactId}
              request={request}
              onSaved={saved}
              onCancel={() => setCreating(false)}
            />
          )}
          {!data.sales.length && (
            <div className="crm-sales-empty">
              <h4>Sin lotes registrados</h4>
              <p>
                Registra la manzana, el lote y las condiciones acordadas para
                comenzar el seguimiento.
              </p>
            </div>
          )}
          {data.sales.map((sale) => (
            <SaleCard
              key={sale.id}
              sale={sale}
              request={request}
              onChanged={onChanged}
              onSaved={saved}
              onDeleted={deleted}
            />
          ))}
        </>
      )}
    </section>
  );
}
