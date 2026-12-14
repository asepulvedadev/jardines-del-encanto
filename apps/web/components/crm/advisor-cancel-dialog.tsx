"use client";
import { useEffect, useRef, useState } from "react";
import type { SalesRequest } from "./sales-types";
import { useSubmission } from "./sales-forms";
import {
  advisorError,
  cancellationPayload,
  staleAdvisorFailure,
} from "./advisor-crud-model";

export function AdvisorCancelDialog({
  request,
  owner,
  target,
  onSaved,
  onCancel,
  onReload,
  onBusyChange,
  onDirtyChange,
}: {
  request: SalesRequest;
  owner: string;
  target: {
    kind: "customer" | "sale";
    id: string;
    version: number;
    label: string;
  };
  onSaved: () => void;
  onCancel: () => void;
  onReload: () => void;
  onBusyChange: (value: boolean) => void;
  onDirtyChange: (value: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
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
    `${owner}:${target.kind}:${target.id}:cancel`,
    onSaved,
  );
  const dirty = Boolean(reason || confirmed);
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
    onBusyChange(operation.busy);
    return () => onBusyChange(false);
  }, [operation.busy, onBusyChange]);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  function close() {
    if (operation.busy) return;
    if (
      !dirty ||
      window.confirm("Hay un motivo sin guardar. ¿Quieres descartarlo?")
    )
      onCancel();
  }
  const valid =
    confirmed && reason.trim().length >= 5 && reason.trim().length <= 500;
  return (
    <dialog
      ref={dialog}
      className="advisor-dialog"
      aria-labelledby="advisor-cancel-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        aria-label="Anular en CRM"
        aria-busy={operation.busy}
        onSubmit={(event) => {
          event.preventDefault();
          if (stale || operation.busy) return;
          void operation.submit(
            `${target.kind === "customer" ? "customers" : "sales"}/${target.id}/cancel`,
            "POST",
            () => cancellationPayload(target.version, reason, confirmed),
          );
        }}
      >
        <h2 id="advisor-cancel-title">
          Anular {target.kind === "customer" ? "cliente" : "contrato"} en CRM
        </h2>
        <p>
          <strong>{target.label}</strong>
        </p>
        <p className="advisor-warning">
          Esta acción solo archiva el registro en CRM. No devuelve dinero, no
          libera el lote y no modifica la validez jurídica de firmas. Se
          conservan pagos, saldos, cuotas, PDF e historial.
        </p>
        <p>
          {target.kind === "customer"
            ? "El cliente ya no podrá editarse ni recibir contratos desde esta cuenta. Sus ventas conservarán el historial y los documentos."
            : "El contrato dejará de permitir revisiones; sus documentos seguirán disponibles para consulta y descarga."}
        </p>
        <fieldset disabled={operation.busy || stale}>
          <label>
            Motivo de anulación
            <textarea
              required
              minLength={5}
              maxLength={500}
              rows={4}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <label className="advisor-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            Confirmo la anulación operativa, sin devolución de dinero ni
            liberación del lote.
          </label>
        </fieldset>
        {operation.error && (
          <p role="alert" className="crm-error">
            {operation.error}
          </p>
        )}
        {stale && (
          <p>
            Conservamos el motivo en esta pantalla. Copia lo necesario antes de
            recargar; la operación no se volverá a enviar con una versión
            anterior.
          </p>
        )}
        <div className="advisor-actions">
          <button
            className="crm-button advisor-danger"
            type="submit"
            disabled={operation.busy || stale || !valid}
          >
            Confirmar anulación en CRM
          </button>
          {stale && (
            <button
              className="crm-button crm-secondary"
              type="button"
              disabled={operation.busy}
              onClick={() => {
                if (
                  window.confirm(
                    "¿Descartar el motivo y recargar la versión actual?",
                  )
                )
                  onReload();
              }}
            >
              Recargar versión actual
            </button>
          )}
          <button
            className="crm-button crm-secondary"
            type="button"
            disabled={operation.busy}
            onClick={close}
          >
            Volver sin anular
          </button>
        </div>
        {operation.busy && <p role="status">Confirmando anulación…</p>}
      </form>
    </dialog>
  );
}
