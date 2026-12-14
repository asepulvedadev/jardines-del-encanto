"use client";
import { useEffect, useRef, useState } from "react";
import type { SalesRequest } from "./sales-types";
import { useSubmission } from "./sales-forms";
import { advisorError } from "./advisor-crud-model";
import type { AdvisorDetail } from "./advisor-crud-model";

export function AdvisorCustomerCreate({
  request,
  owner,
  onSaved,
  onCancel,
  onBusyChange,
  onDirtyChange,
}: {
  request: SalesRequest;
  owner: string;
  onSaved: (detail: AdvisorDetail) => void;
  onCancel: () => void;
  onBusyChange: (value: boolean) => void;
  onDirtyChange: (value: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const operation = useSubmission(
    request,
    `${owner}:customer-create`,
    (saved) => onSaved(saved as unknown as AdvisorDetail),
  );
  const dirty = Boolean(name || phone || notes);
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
      window.confirm(
        "Hay datos del cliente sin guardar. ¿Quieres descartarlos?",
      )
    )
      onCancel();
  }
  return (
    <dialog
      ref={dialog}
      className="advisor-dialog"
      aria-labelledby="advisor-create-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        aria-label="Nuevo cliente"
        aria-busy={operation.busy}
        onSubmit={(event) => {
          event.preventDefault();
          void operation.submit("customers", "POST", () => {
            if (
              name.trim().length < 3 ||
              phone.trim().length < 7 ||
              notes.length > 2000
            )
              throw new Error(
                "Revisa el nombre, el celular y las notas (máximo 2000 caracteres).",
              );
            return {
              name: name.trim(),
              phone: phone.trim(),
              notes: notes.trim(),
            };
          });
        }}
      >
        <h2 id="advisor-create-title">Nuevo cliente</h2>
        <p>
          Registra el contacto en tu cuenta sin asignar un lote ni crear un
          contrato.
        </p>
        <fieldset disabled={operation.busy}>
          <label>
            Nombre completo
            <input
              required
              minLength={3}
              maxLength={120}
              autoComplete="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label>
            Celular
            <input
              type="tel"
              required
              minLength={7}
              maxLength={32}
              autoComplete="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          <label>
            Notas
            <textarea
              rows={4}
              maxLength={2000}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </label>
        </fieldset>
        {operation.error && (
          <p role="alert" className="crm-error">
            {advisorError(new Error(operation.error))}
          </p>
        )}
        <div className="advisor-actions">
          <button
            className="crm-button"
            type="submit"
            disabled={operation.busy}
          >
            Guardar cliente
          </button>
          <button
            className="crm-button crm-secondary"
            type="button"
            disabled={operation.busy}
            onClick={close}
          >
            Cerrar
          </button>
        </div>
        {operation.busy && <p role="status">Guardando cliente…</p>}
      </form>
    </dialog>
  );
}
