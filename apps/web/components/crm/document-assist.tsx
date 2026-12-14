"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { SalesRequest } from "./sales-types";
import {
  fieldLabels,
  readerFileError,
  readerMessages,
  sourceDocument,
} from "./document-assist-model";
import type { SuggestedFields } from "./document-assist-model";
import "./document-assist.css";

type Result = {
  fields: SuggestedFields;
  warnings: string[];
  requires_review: true;
  processing: "local" | "hermes";
};
export function DocumentAssist({
  purpose,
  reader = "local",
  request,
  onApply,
  onSelected,
  onBusyChange,
  label,
  singleFile = false,
  uploadLabel,
  cameraLabel = "Tomar foto de la cédula",
}: {
  purpose: "identity" | "receipt";
  reader?: "local" | "hermes";
  request: SalesRequest;
  onApply: (fields: SuggestedFields) => void;
  onSelected?: (file: File | null) => void;
  onBusyChange?: (busy: boolean) => void;
  label?: string;
  singleFile?: boolean;
  uploadLabel?: string;
  cameraLabel?: string;
}) {
  const useHermes = purpose === "identity" && reader === "hermes";
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [applied, setApplied] = useState(false);
  const sequence = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const titleId = useId();
  useEffect(
    () => () => {
      sequence.current++;
    },
    [],
  );
  async function read(next: File[]) {
    const generation = ++sequence.current;
    setFiles(next);
    setResult(null);
    setApplied(false);
    setError("");
    const invalid = readerFileError(next, purpose);
    if (singleFile && next.length > 1) {
      onSelected?.(null);
      setError("Selecciona un solo archivo para esta cara de la cédula.");
      return;
    }
    onSelected?.(invalid ? null : (next[0] ?? null));
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    onBusyChange?.(true);
    try {
      const data = await request<Result>("documents/extract", "POST", {
        purpose,
        ...(useHermes ? { reader: "hermes" } : {}),
        files: await Promise.all(next.map(sourceDocument)),
      });
      if (generation !== sequence.current) return;
      if (
        useHermes &&
        (data.processing !== "hermes" || data.requires_review !== true)
      ) {
        throw new Error("document_hermes_unavailable");
      }
      setResult(data);
      setSelected(
        Object.fromEntries(
          Object.keys(data.fields)
            .filter((key) =>
              (purpose === "identity"
                ? ["name", "document_number", "document_city"]
                : ["amount", "paid_on", "reference"]
              ).includes(key),
            )
            .map((key) => [key, true]),
        ),
      );
    } catch (cause) {
      if (generation !== sequence.current) return;
      const message = cause instanceof Error ? cause.message : "";
      setError(
        readerMessages[message] ??
          (Object.values(readerMessages).includes(message)
            ? message
            : "No se pudo completar la lectura local. Puedes continuar manualmente."),
      );
    } finally {
      if (generation === sequence.current) {
        setBusy(false);
        onBusyChange?.(false);
      }
    }
  }
  const fields = Object.entries(result?.fields ?? {}).filter(([key]) =>
    (purpose === "identity"
      ? ["name", "document_number", "document_city"]
      : ["amount", "paid_on", "reference"]
    ).includes(key),
  );
  return (
    <section
      className="crm-document-assist"
      aria-labelledby={titleId}
      aria-busy={busy}
    >
      <div className="crm-document-assist-heading">
        <div>
          <h4 id={titleId}>
            {label ??
              (purpose === "identity"
                ? "Completar desde la cédula"
                : "Cargar comprobante")}
          </h4>
          <span className="crm-document-local">
            {useHermes
              ? "Lectura con Hermes · revisión requerida"
              : "Lectura local · privada"}
          </span>
        </div>
        {files.length > 0 && !busy && (
          <button
            type="button"
            className="crm-document-link"
            onClick={() => {
              sequence.current++;
              setFiles([]);
              setResult(null);
              setError("");
              setApplied(false);
              onSelected?.(null);
              if (input.current) input.current.value = "";
              if (camera.current) camera.current.value = "";
            }}
          >
            Quitar archivo{files.length > 1 ? "s" : ""}
          </button>
        )}
      </div>
      <label className="crm-document-upload">
        <svg
          aria-hidden="true"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <path d="M12 16V3m-4 4 4-4 4 4M4 15v5h16v-5" />
        </svg>
        <span>
          {busy
            ? useHermes
              ? "Hermes está leyendo la cédula…"
              : "Leyendo documento…"
            : (uploadLabel ??
              (purpose === "identity"
                ? "Subir cédula · frente y reverso"
                : "Subir comprobante de pago"))}
          <small>PDF, PNG o JPEG · 2 MiB por archivo</small>
        </span>
        <input
          ref={input}
          type="file"
          accept="application/pdf,image/png,image/jpeg"
          multiple={purpose === "identity" && !singleFile}
          disabled={busy}
          onChange={(e) => {
            void read(Array.from(e.target.files ?? []));
          }}
        />
      </label>
      {purpose === "identity" && (
        <label className="crm-document-upload crm-document-camera">
          <svg
            aria-hidden="true"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <path d="M3 6h4l2-3h6l2 3h4v15H3z" />
            <circle cx="12" cy="13" r="4" />
          </svg>
          <span>
            {cameraLabel}
            <small>Usar cámara del celular · PNG o JPEG · máximo 2 MiB</small>
          </span>
          <input
            ref={camera}
            type="file"
            accept="image/png,image/jpeg"
            capture="environment"
            disabled={busy}
            onChange={(event) => {
              const photos = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (photos.length) void read(photos);
            }}
          />
        </label>
      )}
      {files.length > 0 && (
        <p className="crm-document-filenames">
          {files.map((file) => file.name).join(" · ")}
        </p>
      )}
      <div aria-live="polite">
        {busy && (
          <p role="status">
            {useHermes
              ? "Hermes está extrayendo los datos visibles. "
              : "Detectando datos. "}
            Todavía no se ha guardado ni modificado nada.
          </p>
        )}
        {error && (
          <p className="crm-sales-error" role="alert">
            {error}{" "}
            {files.length > 0 && (
              <button
                type="button"
                className="crm-document-link"
                onClick={() => {
                  void read(files);
                }}
              >
                Reintentar lectura
              </button>
            )}
          </p>
        )}
        {result && !applied && (
          <>
            {fields.length > 0 && (
              <>
                <p className="crm-document-review-title">
                  Revisa los datos sugeridos
                </p>
                <ul className="crm-document-suggestions">
                  {fields.map(([key, value]) => (
                    <li key={key}>
                      <label>
                        <input
                          type="checkbox"
                          checked={selected[key] ?? false}
                          onChange={(e) =>
                            setSelected((v) => ({
                              ...v,
                              [key]: e.target.checked,
                            }))
                          }
                        />
                        <span>
                          <small>{fieldLabels[key]}</small>
                          <strong>{value}</strong>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="crm-button crm-secondary"
                  disabled={!Object.values(selected).some(Boolean)}
                  onClick={() => {
                    onApply(
                      Object.fromEntries(
                        fields.filter(([key]) => selected[key]),
                      ),
                    );
                    setApplied(true);
                  }}
                >
                  Usar datos seleccionados
                </button>
              </>
            )}
            {result.warnings.map((warning, index) => (
              <p key={index} className="crm-sales-help">
                {warning}
              </p>
            ))}
          </>
        )}
        {applied && (
          <p role="status">
            Datos aplicados al formulario. Revísalos antes de guardar.
          </p>
        )}
      </div>
      <p className="crm-document-privacy">
        {useHermes
          ? "OpenAI procesa las imágenes a través de Hermes. Revisa los datos antes de aplicarlos; las fotos no se guardan en el chat."
          : purpose === "identity"
            ? "La cédula se lee temporalmente; no se adjunta ni se envía a servicios externos."
            : "El comprobante se vinculará al abono únicamente cuando lo confirmes. La lectura no acredita un pago."}
      </p>
    </section>
  );
}
