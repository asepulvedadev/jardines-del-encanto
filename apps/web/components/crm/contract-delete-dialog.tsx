"use client";

import { useEffect, useRef, useState } from "react";
import { useSubmission } from "./sales-forms";
import type { SalesRequest } from "./sales-types";
import "./contract-delete-dialog.css";

export function ContractDeleteDialog({ target, request, owner, onDeleted, onCancel, onReload, onBusyChange, onDirtyChange }: {
  target: { id: string; version: number; label: string };
  request: SalesRequest;
  owner: string;
  onDeleted: () => void;
  onCancel: () => void;
  onReload?: () => void;
  onBusyChange?: (busy: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState("");
  const [stale, setStale] = useState(false);
  const guarded: SalesRequest = async (path, method, payload) => {
    try { return await request(path, method, payload); }
    catch (failure) {
      const code = (failure as { code?: string })?.code ?? (failure instanceof Error ? failure.message : "");
      if (code === "sale_version_conflict") {
        setStale(true);
        throw new Error("El contrato cambió. Actualiza sus datos antes de eliminarlo.");
      }
      if (code === "contract_dependency_conflict") throw new Error("Otro contrato hace referencia a estos documentos. No se eliminó ningún dato.");
      throw new Error("No se confirmó la eliminación. Actualiza para verificar; si reintentas, se conservará la misma operación.");
    }
  };
  const operation = useSubmission(guarded, `${owner}:contract-delete:${target.id}:${target.version}`, onDeleted);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const modal = dialog.current;
    modal?.showModal();
    return () => { modal?.close(); previous?.focus(); };
  }, []);
  useEffect(() => { onBusyChange?.(operation.busy); return () => onBusyChange?.(false); }, [operation.busy, onBusyChange]);
  useEffect(() => { onDirtyChange?.(Boolean(confirmation)); return () => onDirtyChange?.(false); }, [confirmation, onDirtyChange]);
  const valid = confirmation === "ELIMINAR" && !operation.busy && !stale;
  return <dialog ref={dialog} className="crm-contract-delete" aria-labelledby="contract-delete-title" onCancel={(event) => { event.preventDefault(); if (!operation.busy) onCancel(); }}>
    <form aria-label="Eliminar contrato definitivamente" aria-busy={operation.busy} onSubmit={(event) => {
      event.preventDefault();
      if (!valid) return;
      void operation.submit(`sales/${target.id}`, "DELETE", () => ({ version: target.version, confirmation }));
    }}>
      <h2 id="contract-delete-title">Eliminar contrato</h2>
      <p><strong>{target.label}</strong></p>
      <p className="crm-contract-delete-warning">Se eliminarán definitivamente este contrato, sus PDF, documentos adjuntos, comprobantes, pagos, cuotas e historial. El lote quedará libre para volver a venderlo.</p>
      <p>No se eliminará al cliente ni sus otros contratos. Esta acción no se puede deshacer ni devuelve dinero al cliente.</p>
      <label>Escribe ELIMINAR para confirmar
        <input autoFocus autoComplete="off" value={confirmation} disabled={operation.busy || stale} onChange={(event) => setConfirmation(event.target.value)} />
      </label>
      {operation.error && <p role="alert" className="crm-error">{operation.error}</p>}
      <div className="crm-contract-delete-actions">
        <button type="button" className="crm-button crm-secondary" disabled={operation.busy} onClick={onCancel}>Cancelar</button>
        {onReload && (stale || operation.error) && <button type="button" className="crm-button crm-secondary" disabled={operation.busy} onClick={onReload}>Actualizar datos</button>}
        <button type="submit" className="crm-button crm-contract-delete-confirm" disabled={!valid}>{operation.busy ? "Eliminando…" : "Eliminar definitivamente"}</button>
      </div>
    </form>
  </dialog>;
}
