"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { ContractInitialReceipt } from "./income-receipt-model";
import { ContractsPanel } from "./contracts-panel";
import { errorMessage, phoneLabel } from "./types";
import type { Contact } from "./types";
import type { CustomerProfile, Sale, SalesRequest } from "./sales-types";
import { moneyLabel } from "./sales-model";
import "./contract-advisor-workspace.css";
import { AdvisorContractEditor } from "./advisor-contract-editor";
import { ContractDeleteDialog } from "./contract-delete-dialog";
import { AdvisorCancelDialog } from "./advisor-cancel-dialog";
import { AdvisorCustomerCreate } from "./advisor-customer-create";
import { advisorError } from "./advisor-crud-model";
import type {
  AdvisorCustomer as Customer,
  AdvisorDetail as Detail,
  AdvisorSale,
  ManagementStatus,
} from "./advisor-crud-model";
type Directory = {
  customers: Customer[];
  total: number;
  offset: number;
  limit: number;
};
const pageSize = 20;
const uuid =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
// Defense in depth: injected wizard requests have no global CRM fallback.
export function contractAdvisorPath(path: string, method = "GET") {
  let allowed = method === "GET" && path === "contracts/options";
  allowed ||=
    method === "POST" &&
    [
      "contracts",
      "contracts/preview",
      "documents/extract",
      "logout",
      "customers",
    ].includes(path);
  allowed ||=
    ["GET", "PATCH"].includes(method) &&
    new RegExp(`^customers/${uuid}$`).test(path);
  allowed ||=
    method === "GET" &&
    new RegExp(`^sales/${uuid}/documents/${uuid}/content$`).test(path);
  allowed ||=
    method === "POST" &&
    new RegExp(
      `^(?:customers/${uuid}/cancel|sales/${uuid}/(?:cancel|contract(?:/preview)?))$`,
    ).test(path);
  allowed ||= method === "DELETE" && new RegExp(`^sales/${uuid}$`).test(path);
  if (method === "GET" && /^customers(?:\?[^#]*)?$/.test(path)) {
    const query = new URLSearchParams(path.split("?")[1] ?? "");
    const keys = [...query.keys()];
    allowed =
      keys.every((key) => ["q", "offset", "limit", "status"].includes(key)) &&
      new Set(keys).size === keys.length &&
      (!query.has("status") ||
        ["active", "cancelled", "all"].includes(query.get("status")!));
  }
  if (!allowed)
    throw new Error("Esta operación no está disponible en Contratos.");
  return `/api/crm/advisor-contracts/${path}`;
}
const documentHref = (saleId: string, documentId: string) =>
  contractAdvisorPath(`sales/${saleId}/documents/${documentId}/content`);
const failureText = (failure: unknown) =>
  failure instanceof Error &&
  !(failure instanceof TypeError) &&
  failure.name !== "TimeoutError"
    ? failure.message
    : "No pudimos conectar. Tus cambios no se han confirmado. Intenta de nuevo sin cambiar los datos.";
const timestamp = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Fecha no disponible"
    : new Intl.DateTimeFormat("es-CO", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "America/Bogota",
      }).format(date);
};
export function ContractAdvisorWorkspace({
  user,
  csrf,
  initialReceipt,
  receiptError,
}: {
  user: {
    username: string;
    role: "admin" | "contracts_advisor";
  };
  csrf: string;
  initialReceipt?: ContractInitialReceipt;
  receiptError?: string;
}) {
  const [tab, setTab] = useState<"new" | "customers">("new");
  const [activeReceipt, setActiveReceipt] = useState(initialReceipt);
  const receiptConsumed = useRef(false);
  const [receiptIssue, setReceiptIssue] = useState(receiptError);
  const [wizardDirty, setWizardDirty] = useState(false);
  const [wizardBusy, setWizardBusy] = useState(false);
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [status, setStatus] = useState<ManagementStatus | "all">("active");
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [revision, setRevision] = useState<AdvisorSale | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{
    kind: "customer" | "sale";
    id: string;
    version: number;
    label: string;
  } | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalDirty, setModalDirty] = useState(false);
  const [initialBuyer, setInitialBuyer] = useState<
    { name: string; phone: string } | undefined
  >();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [listBusy, setListBusy] = useState(false);
  const [listError, setListError] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ name: "", phone: "", notes: "" });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const [downloading, setDownloading] = useState("");
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const [sessionExpired, setSessionExpired] = useState(false);
  const listGeneration = useRef(0);
  const detailGeneration = useRef(0);
  const actionLock = useRef(false);
  const allowNavigation = useRef(false);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const customerLabel =
    user.role === "admin" ? "Clientes de asesores" : "Mis clientes";
  const editDirty =
    editing &&
    detail !== null &&
    (draft.name !== (detail.profile?.display_name ?? detail.contact.name) ||
      draft.phone !== detail.contact.phone ||
      draft.notes !== (detail.profile?.notes ?? ""));
  const dirty = wizardDirty || editDirty || modalDirty;
  const busy =
    wizardBusy ||
    saving ||
    detailBusy ||
    Boolean(downloading) ||
    logoutBusy ||
    modalBusy;
  const request: SalesRequest = useCallback(
    async <T,>(path: string, method = "GET", payload?: unknown): Promise<T> => {
      const response = await fetch(contractAdvisorPath(path, method), {
        method,
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          ...(method !== "GET" ? { "X-CSRF-Token": csrf } : {}),
        },
        ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
        signal: AbortSignal.timeout(90000),
      }).catch((failure) => {
        throw new Error(failureText(failure));
      });
      const body = await response.json().catch(() => null);
      if (response.status === 401) setSessionExpired(true);
      if (!response.ok) {
        const code =
          typeof body?.detail === "string" ? body.detail : "request_failed";
        const failure = new Error(errorMessage(code)) as Error & {
          code: string;
        };
        failure.code = code;
        failure.message = ({
          receipt_not_found: "No encontramos el recibo seleccionado.",
          receipt_already_linked: "El recibo ya está vinculado. Revisa los contratos existentes antes de continuar.",
          receipt_buyer_mismatch: "El documento y el celular del comprador deben coincidir con el recibo.",
          receipt_amount_mismatch: "El valor de separación debe coincidir con el recibo.",
        } as Record<string, string>)[code] ?? advisorError(failure);
        throw failure;
      }
      return body as T;
    },
    [csrf],
  );
  const loadCustomers = useCallback(async () => {
    const generation = ++listGeneration.current;
    setListBusy(true);
    setListError("");
    try {
      const data = await request<Directory>(
        `customers?${new URLSearchParams({ q: search, offset: String(offset), limit: String(pageSize), status })}`,
      );
      if (generation === listGeneration.current) setDirectory(data);
    } catch (failure) {
      if (generation === listGeneration.current)
        setListError(failureText(failure));
      throw failure;
    } finally {
      if (generation === listGeneration.current) setListBusy(false);
    }
  }, [request, search, offset, status]);
  useEffect(() => {
    void loadCustomers().catch(() => {});
    return () => {
      listGeneration.current++;
    };
  }, [loadCustomers]);
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (allowNavigation.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);
  useEffect(() => {
    detailHeading.current?.focus();
  }, [detail?.contact.id]);
  useEffect(
    () => () => {
      detailGeneration.current++;
    },
    [],
  );
  function canLeave() {
    if (busy || actionLock.current) return false;
    return (
      !dirty ||
      window.confirm(
        "Hay cambios sin guardar. ¿Quieres descartarlos y continuar?",
      )
    );
  }
  function changeTab(next: "new" | "customers") {
    if (next === tab || !canLeave()) return;
    setEditing(false);
    setDetail(null);
    setDetailError("");
    setWizardDirty(false);
    setInitialBuyer(undefined);
    if (receiptConsumed.current) setActiveReceipt(undefined);
    setTab(next);
  }
  async function openCustomer(id: string, confirmed = false) {
    if (!confirmed && !canLeave()) return;
    const generation = ++detailGeneration.current;
    setDetailBusy(true);
    setDetailError("");
    setNotice("");
    try {
      const data = await request<Detail>(`customers/${id}`);
      if (generation !== detailGeneration.current) return;
      setDetail(data);
      setEditing(false);
      setConflict(false);
    } catch (failure) {
      if (generation === detailGeneration.current)
        setDetailError(failureText(failure));
    } finally {
      if (generation === detailGeneration.current) setDetailBusy(false);
    }
  }
  function editCustomer() {
    if (!detail || busy || detail.management_status === "cancelled") return;
    setDraft({
      name: detail.profile?.display_name ?? detail.contact.name,
      phone: detail.contact.phone,
      notes: detail.profile?.notes ?? "",
    });
    setEditing(true);
    setConflict(false);
    setDetailError("");
    setNotice("");
  }
  async function saveCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !detail ||
      busy ||
      actionLock.current ||
      conflict ||
      detail.management_status === "cancelled"
    )
      return;
    actionLock.current = true;
    setSaving(true);
    setDetailError("");
    setNotice("");
    try {
      const result = await request<{
        contact: Contact;
        profile: CustomerProfile | null;
      }>(`customers/${detail.contact.id}`, "PATCH", {
        name: draft.name.trim(),
        phone: draft.phone.trim(),
        notes: draft.notes.trim(),
        version: detail.contact.version,
      });
      setDetail({ ...detail, ...result });
      setEditing(false);
      setNotice(
        "Datos del cliente guardados. No modifica los PDF de contratos anteriores.",
      );
      void loadCustomers().catch(() => {});
      // Re-read canonical history; a refresh failure must never be reported as an unsuccessful save.
      const updated = await request<Detail>(
        `customers/${detail.contact.id}`,
      ).catch(() => null);
      if (updated) setDetail(updated);
    } catch (failure) {
      setConflict(
        (
          failure as {
            code?: string;
          }
        ).code === "contact_version_conflict",
      );
      setDetailError(failureText(failure));
    } finally {
      setSaving(false);
      actionLock.current = false;
    }
  }
  function closeModal() {
    setCreatingCustomer(false);
    setRevision(null);
    setCancelTarget(null);
    setModalBusy(false);
    setModalDirty(false);
  }
  async function refreshAfterMutation(message: string) {
    const customerId = detail?.contact.id;
    closeModal();
    setNotice(message);
    void loadCustomers().catch(() => {});
    if (customerId) {
      const generation = ++detailGeneration.current;
      setDetailBusy(true);
      try {
        const updated = await request<Detail>(`customers/${customerId}`);
        if (generation === detailGeneration.current) setDetail(updated);
      } catch {
        if (generation === detailGeneration.current) {
          setDetail(null);
          setDetailError(
            "La operación quedó confirmada, pero no pudimos actualizar la ficha. Recarga antes de realizar otra operación.",
          );
        }
      } finally {
        if (generation === detailGeneration.current) setDetailBusy(false);
      }
    }
  }
  function reloadModal() {
    const customerId = detail?.contact.id;
    closeModal();
    if (customerId) void openCustomer(customerId, true);
  }
  async function download(sale: Sale, document: Sale["documents"][number]) {
    if (busy || actionLock.current) return;
    actionLock.current = true;
    setDownloading(document.id);
    setDetailError("");
    try {
      const response = await fetch(documentHref(sale.id, document.id), {
        cache: "no-store",
        credentials: "same-origin",
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(errorMessage(body?.detail));
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = document.filename;
      window.document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      setDetailError(failureText(failure));
    } finally {
      setDownloading("");
      actionLock.current = false;
    }
  }
  async function logout() {
    if (!canLeave()) return;
    actionLock.current = true;
    setLogoutBusy(true);
    setSessionError("");
    try {
      await request("logout", "POST", {});
      allowNavigation.current = true;
      window.location.replace("/login");
    } catch (failure) {
      setSessionError(failureText(failure));
    } finally {
      setLogoutBusy(false);
      actionLock.current = false;
    }
  }
  return (
    <div className="advisor-shell">
      <a className="advisor-skip" href="#advisor-content">
        Ir al contenido
      </a>
      <aside className="advisor-sidebar" aria-label="Navegación de contratos">
        <div className="crm-brand">
          Jardines<span>del Encanto.</span>
        </div>
        <nav aria-label="Módulos">
          <span className="advisor-nav-current" aria-current="page">
            Contratos
          </span>
          <a href="/crm/pasadia">Pasadía Acacías</a>

        </nav>
        <div className="advisor-account">
          <strong>{user.username}</strong>
          <span>
            {user.role === "admin"
              ? "Auditoría de asesores"
              : "Asesor de contratos"}
          </span>
          <button
            type="button"
            onClick={() => void logout()}
            disabled={busy}
            className="crm-button crm-secondary"
          >
            {logoutBusy ? "Cerrando sesión…" : "Cerrar sesión"}
          </button>
        </div>
      </aside>
      <main id="advisor-content" className="advisor-main">
        <header className="advisor-header">
          <div>
            <span className="crm-eyebrow">GESTIÓN COMERCIAL</span>
            <h1>Contratos</h1>
            <p>
              Crea un contrato y consulta los clientes registrados desde tu
              cuenta.
            </p>
          </div>
          <div className="advisor-actions">
          <a
            className="crm-button crm-secondary"
            href="/recibos"
            onClick={(event) => {
              if (!canLeave()) event.preventDefault();
              else allowNavigation.current = true;
            }}
          >
            Recibos de ingreso
          </a>
          {user.role === "admin" && (
            <a
              className="crm-button crm-secondary"
              href="/crm"
              onClick={(event) => {
                if (!canLeave()) event.preventDefault();
                else allowNavigation.current = true;
              }}
            >
              Volver al CRM
            </a>
          )}
          </div>
        </header>
        {sessionError && (
          <p className="crm-error" role="alert">
            {sessionError}
          </p>
        )}
        {sessionExpired && (
          <p className="crm-error" role="alert">
            Tu sesión finalizó. Conservamos el borrador en esta pantalla.{" "}
            <a
              href="/login"
              onClick={(event) => {
                if (!canLeave()) event.preventDefault();
                else allowNavigation.current = true;
              }}
            >
              Volver a ingresar
            </a>
          </p>
        )}
        <div
          className="advisor-tabs"
          role="group"
          aria-label="Sección de contratos"
        >
          <button
            type="button"
            aria-pressed={tab === "new"}
            disabled={busy}
            onClick={() => changeTab("new")}
          >
            Nuevo contrato
          </button>
          <button
            type="button"
            aria-pressed={tab === "customers"}
            disabled={busy}
            onClick={() => changeTab("customers")}
          >
            {customerLabel}
          </button>
        </div>
        {tab === "new" && receiptIssue ? (
          <section className="advisor-customers" aria-label="Recibo de ingreso">
            <p role="alert" className="crm-error">{receiptIssue}</p>
            <a className="crm-button crm-secondary" href="/recibos">Volver a Recibos</a>{" "}
            <a className="crm-button" href="/contratos">Crear contrato sin vincular un recibo</a>
          </section>
        ) : tab === "new" ? (
          <ContractsPanel
            request={request}
            initialBuyer={initialBuyer}
            initialReceipt={activeReceipt}
            submissionOwner={`advisor-contract:${user.username}${activeReceipt ? `:${activeReceipt.id}` : ""}`}
            documentHref={documentHref}
            onCreated={() => {
              if (activeReceipt) receiptConsumed.current = true;
              return loadCustomers();
            }}
            onCustomers={() => changeTab("customers")}
            onDirtyChange={setWizardDirty}
            onBusyChange={setWizardBusy}
          />
        ) : (
          <section className="advisor-customers" aria-label={customerLabel}>
            <div className="advisor-section-header">
              <div>
                <h2>{customerLabel}</h2>
                <p>
                  {user.role === "admin"
                    ? "Registros creados por asesores, con responsable e historial."
                    : "Solo aparecen los clientes agregados por tu cuenta."}
                </p>
              </div>
              <button
                type="button"
                className="crm-button"
                disabled={busy}
                onClick={() => {
                  if (canLeave()) {
                    setEditing(false);
                    setCreatingCustomer(true);
                  }
                }}
              >
                Nuevo cliente
              </button>
            </div>
            <form
              className="advisor-search"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                if (!canLeave()) return;
                setDetail(null);
                setEditing(false);
                setOffset(0);
                setSearch(query.trim());
              }}
            >
              <label htmlFor="advisor-search">
                Buscar por nombre o celular
                <input
                  id="advisor-search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  maxLength={120}
                  type="search"
                />
              </label>
              <label>
                Estado en CRM
                <select
                  value={status}
                  disabled={busy || listBusy}
                  onChange={(event) => {
                    if (!canLeave()) return;
                    setDetail(null);
                    setEditing(false);
                    setOffset(0);
                    setStatus(event.target.value as ManagementStatus | "all");
                  }}
                >
                  <option value="active">Activos</option>
                  <option value="cancelled">Anulados</option>
                  <option value="all">Todos</option>
                </select>
              </label>
              <button
                type="submit"
                className="crm-button"
                disabled={listBusy || busy}
              >
                Buscar
              </button>
              <button
                type="button"
                className="crm-button crm-secondary"
                disabled={listBusy || busy}
                onClick={() => void loadCustomers().catch(() => {})}
              >
                Actualizar
              </button>
            </form>
            {listBusy && <p role="status">Cargando clientes…</p>}
            {listError && (
              <p className="crm-error" role="alert">
                {listError}
              </p>
            )}
            {!listBusy && !listError && directory?.customers.length === 0 && (
              <div className="advisor-empty">
                <h3>
                  {search
                    ? "No encontramos coincidencias."
                    : "Todavía no hay clientes registrados."}
                </h3>
                <p>
                  {search
                    ? "Prueba otro nombre o número de celular."
                    : "Registra un nuevo cliente o crea un contrato para verlo aquí."}
                </p>
              </div>
            )}
            {directory && !listError && (
              <>
                <ul className="advisor-customer-list" aria-busy={listBusy}>
                  {directory.customers.map((customer) => (
                    <li key={customer.contact.id}>
                      <button
                        type="button"
                        disabled={busy || listBusy}
                        aria-current={
                          detail?.contact.id === customer.contact.id
                            ? "true"
                            : undefined
                        }
                        onClick={() => void openCustomer(customer.contact.id)}
                      >
                        <span>
                          <strong>
                            {customer.profile?.display_name ||
                              customer.contact.name}
                          </strong>
                          <span>{phoneLabel(customer.contact.phone)}</span>
                          {customer.management_status === "cancelled" && (
                            <span className="advisor-status">
                              Anulado en CRM
                            </span>
                          )}
                        </span>
                        <span className="advisor-lot-summary">
                          {customer.lots
                            .map((lot) => `Mz. ${lot.block} · Lt. ${lot.lot}`)
                            .join(" / ") || "Sin lote registrado"}
                          <small>
                            Registrado por {customer.created_by} ·{" "}
                            {timestamp(customer.owned_since)}
                          </small>
                        </span>
                        <span aria-hidden="true">→</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="advisor-pagination">
                  <span>
                    {directory.total
                      ? `${directory.offset + 1}–${Math.min(directory.offset + directory.customers.length, directory.total)} de ${directory.total} clientes`
                      : "0 clientes"}
                  </span>
                  <div>
                    <button
                      type="button"
                      className="crm-button crm-secondary"
                      disabled={busy || listBusy || offset === 0}
                      onClick={() => {
                        if (canLeave()) {
                          setDetail(null);
                          setEditing(false);
                          setOffset(Math.max(0, offset - pageSize));
                        }
                      }}
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      className="crm-button crm-secondary"
                      disabled={
                        busy || listBusy || offset + pageSize >= directory.total
                      }
                      onClick={() => {
                        if (canLeave()) {
                          setDetail(null);
                          setEditing(false);
                          setOffset(offset + pageSize);
                        }
                      }}
                    >
                      Siguiente
                    </button>
                  </div>
                </div>
              </>
            )}
            {detailBusy && (
              <p role="status">Consultando la ficha del cliente…</p>
            )}
            {detailError && (
              <p className="crm-error" role="alert">
                {detailError}
              </p>
            )}
            {notice && (
              <p className="advisor-success" role="status">
                {notice}
              </p>
            )}
            {detail && (
              <section
                className="advisor-detail"
                aria-label="Ficha del cliente"
              >
                <div className="advisor-section-header">
                  <div>
                    <h2 ref={detailHeading} tabIndex={-1}>
                      {detail.profile?.display_name ?? detail.contact.name}
                    </h2>
                    <p>{phoneLabel(detail.contact.phone)}</p>
                  </div>
                  <button
                    type="button"
                    className="crm-button crm-secondary"
                    disabled={busy}
                    onClick={() => {
                      if (canLeave()) {
                        setDetail(null);
                        setEditing(false);
                        setDetailError("");
                        setNotice("");
                      }
                    }}
                  >
                    Cerrar ficha
                  </button>
                </div>
                <p className="advisor-provenance">
                  Registrado por <strong>{detail.created_by}</strong> ·{" "}
                  {timestamp(detail.owned_since)} · Hora de Colombia
                </p>
                {detail.management_status === "cancelled" && (
                  <p className="advisor-warning">
                    <strong>Anulado en CRM.</strong>{" "}
                    {detail.cancellation?.reason}
                    {detail.cancellation && (
                      <>
                        {" "}
                        · {detail.cancellation.actor_username} ·{" "}
                        {timestamp(detail.cancellation.created_at)}
                      </>
                    )}
                    <br />
                    Solo consulta: no devuelve dinero, no libera lotes ni
                    modifica firmas. Los documentos, pagos y saldos se
                    conservan.
                  </p>
                )}
                {editing ? (
                  <form
                    className="advisor-edit"
                    onSubmit={saveCustomer}
                    aria-label="Editar cliente"
                    aria-busy={saving}
                  >
                    <fieldset disabled={saving}>
                      <label htmlFor="advisor-name">
                        Nombre completo
                        <input
                          id="advisor-name"
                          value={draft.name}
                          onChange={(event) =>
                            setDraft({ ...draft, name: event.target.value })
                          }
                          required
                          maxLength={120}
                        />
                      </label>
                      <label htmlFor="advisor-phone">
                        Celular
                        <input
                          id="advisor-phone"
                          type="tel"
                          value={draft.phone}
                          onChange={(event) =>
                            setDraft({ ...draft, phone: event.target.value })
                          }
                          maxLength={32}
                        />
                      </label>
                      <label htmlFor="advisor-notes">
                        Notas
                        <textarea
                          id="advisor-notes"
                          value={draft.notes}
                          onChange={(event) =>
                            setDraft({ ...draft, notes: event.target.value })
                          }
                          maxLength={2000}
                          rows={4}
                        />
                      </label>
                    </fieldset>
                    <p>
                      No modifica los PDF de contratos anteriores. Los cambios
                      quedan asociados a tu usuario.
                    </p>
                    {conflict && (
                      <p className="crm-error">
                        Conservamos lo que escribiste. Copia tus cambios antes
                        de recargar la versión actual del cliente.
                      </p>
                    )}
                    <div className="advisor-actions">
                      <button
                        type="submit"
                        className="crm-button"
                        disabled={busy || conflict || !editDirty}
                      >
                        {saving ? "Guardando…" : "Guardar cambios"}
                      </button>
                      {conflict && (
                        <button
                          type="button"
                          className="crm-button crm-secondary"
                          disabled={busy}
                          onClick={() => {
                            if (canLeave())
                              void openCustomer(detail.contact.id, true);
                          }}
                        >
                          Recargar versión
                        </button>
                      )}
                      <button
                        type="button"
                        className="crm-button crm-secondary"
                        disabled={busy}
                        onClick={() => {
                          if (canLeave()) {
                            setEditing(false);
                            setDetailError("");
                          }
                        }}
                      >
                        Cancelar
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="advisor-profile">
                    <p>{detail.profile?.notes || "Sin notas registradas."}</p>
                    <button
                      type="button"
                      className="crm-button crm-secondary"
                      disabled={
                        busy || detail.management_status === "cancelled"
                      }
                      onClick={editCustomer}
                    >
                      Editar datos del cliente
                    </button>
                  </div>
                )}
                <div className="advisor-actions">
                  <button
                    type="button"
                    className="crm-button"
                    disabled={busy || detail.management_status === "cancelled"}
                    onClick={() => {
                      if (
                        !canLeave() ||
                        detail.management_status === "cancelled"
                      )
                        return;
                      setActiveReceipt(undefined);
                      setReceiptIssue(undefined);
                      setInitialBuyer({
                        name:
                          detail.profile?.display_name ?? detail.contact.name,
                        phone: detail.contact.phone ?? "",
                      });
                      setEditing(false);
                      setWizardDirty(false);
                      setTab("new");
                    }}
                  >
                    Crear contrato para este cliente
                  </button>
                  <button
                    type="button"
                    className="crm-button crm-secondary advisor-danger"
                    disabled={busy || detail.management_status === "cancelled"}
                    onClick={() => {
                      if (!canLeave()) return;
                      setEditing(false);
                      setCancelTarget({
                        kind: "customer",
                        id: detail.contact.id,
                        version: detail.contact.version,
                        label:
                          detail.profile?.display_name ?? detail.contact.name,
                      });
                    }}
                  >
                    Anular cliente en CRM
                  </button>
                </div>
                {detail.history && (
                  <details className="advisor-history">
                    <summary>
                      Historial del cliente ({detail.history.length})
                    </summary>
                    <ol>
                      {detail.history.map((item) => (
                        <li key={item.id}>
                          <p>{item.body}</p>
                          <span>
                            {item.actor_username || "Usuario no registrado"} ·{" "}
                            {timestamp(item.created_at)}
                          </span>
                        </li>
                      ))}
                    </ol>
                    {!detail.history.length && (
                      <p>Sin movimientos registrados.</p>
                    )}
                  </details>
                )}
                <h3>Lotes y documentos</h3>
                {!detail.sales.length && (
                  <p>No hay ventas disponibles para este cliente.</p>
                )}
                {detail.sales.map((sale) => (
                  <article className="advisor-sale" key={sale.id}>
                    <div className="advisor-section-header">
                      <h4>
                        Manzana {sale.block} · Lote {sale.lot}
                      </h4>
                      <span className="advisor-status">
                        {sale.management_status === "cancelled"
                          ? "Anulado en CRM"
                          : sale.status === "purchased"
                            ? "Comprado"
                            : "Separado"}
                      </span>
                    </div>
                    {sale.cancellation && (
                      <p className="advisor-warning">
                        Anulado en CRM: {sale.cancellation.reason} ·{" "}
                        {sale.cancellation.actor_username} ·{" "}
                        {timestamp(sale.cancellation.created_at)}. No implica
                        devolución de dinero ni liberación del lote.
                      </p>
                    )}
                    <div className="advisor-actions">
                      <button
                        type="button"
                        className="crm-button crm-secondary"
                        disabled={
                          busy ||
                          detail.management_status === "cancelled" ||
                          sale.management_status === "cancelled"
                        }
                        onClick={() => {
                          if (canLeave()) {
                            setEditing(false);
                            setRevision(sale);
                          }
                        }}
                      >
                        Revisar contrato
                      </button>
                      <button
                        type="button"
                        className="crm-button crm-secondary advisor-danger"
                        disabled={busy}
                        onClick={() => {
                          if (canLeave()) {
                            setEditing(false);
                            setCancelTarget({
                              kind: "sale",
                              id: sale.id,
                              version: sale.version,
                              label: `Manzana ${sale.block} · Lote ${sale.lot}`,
                            });
                          }
                        }}
                      >
                        Eliminar contrato
                      </button>
                    </div>
                    <dl className="advisor-balances">
                      <div>
                        <dt>Precio acordado</dt>
                        <dd>{moneyLabel(sale.agreed_price)}</dd>
                      </div>
                      <div>
                        <dt>Pagado</dt>
                        <dd>{moneyLabel(sale.paid_total)}</dd>
                      </div>
                      <div>
                        <dt>Saldo</dt>
                        <dd>{moneyLabel(sale.balance)}</dd>
                      </div>
                    </dl>
                    <p className="advisor-readonly">
                      Pagos y saldos de consulta; no se modifican desde esta
                      pantalla. La revisión contractual conserva los documentos
                      anteriores.
                    </p>
                    <ul className="advisor-documents">
                      {[...sale.documents].reverse().map((document) => (
                        <li key={document.id}>
                          <div>
                            <strong>
                              {document.kind === "contract"
                                ? /packet|paquete|anexo|expediente/i.test(
                                    document.filename,
                                  )
                                  ? "Paquete contractual con anexos"
                                  : document.signed_on
                                    ? "Contrato firmado registrado"
                                    : "Contrato sin firma"
                                : "Comprobante"}
                            </strong>
                            <span>{document.filename}</span>
                            {document.filename.includes("-portada-minimal-") && (
                              <small>
                                {document.filename.includes("-portada-minimal-v2-")
                                  ? "Portada minimalista · original conservado"
                                  : "Copia anterior · no utilizar para firma"}
                              </small>
                            )}
                            <small>{timestamp(document.created_at)}</small>
                          </div>
                          <button
                            type="button"
                            className="crm-button crm-secondary"
                            disabled={busy}
                            onClick={() => void download(sale, document)}
                          >
                            {downloading === document.id
                              ? "Descargando…"
                              : "Descargar"}
                          </button>
                        </li>
                      ))}
                    </ul>
                    {!sale.documents.length && (
                      <p>Sin documentos disponibles.</p>
                    )}
                    <details className="advisor-history">
                      <summary>
                        Historial de este lote ({sale.history.length})
                      </summary>
                      <ol>
                        {sale.history.map((item) => (
                          <li key={item.id}>
                            <p>{item.body}</p>
                            <span>
                              {item.actor_username || "Usuario no registrado"} ·{" "}
                              {timestamp(item.created_at)}
                            </span>
                          </li>
                        ))}
                      </ol>
                      {!sale.history.length && (
                        <p>Sin movimientos registrados.</p>
                      )}
                    </details>
                  </article>
                ))}
              </section>
            )}
          </section>
        )}
      </main>
      {creatingCustomer && (
        <AdvisorCustomerCreate
          request={request}
          owner={`advisor:${user.username}`}
          onBusyChange={setModalBusy}
          onDirtyChange={setModalDirty}
          onCancel={closeModal}
          onSaved={(created) => {
            closeModal();
            setDetail(created);
            setEditing(false);
            setNotice(
              "Cliente registrado en tu cuenta, sin asignación de lote.",
            );
            void loadCustomers().catch(() => {});
          }}
        />
      )}
      {revision && detail && (
        <AdvisorContractEditor
          sale={revision}
          customer={{
            name: detail.profile?.display_name ?? detail.contact.name,
            phone: detail.contact.phone ?? "",
          }}
          request={request}
          owner={`advisor:${user.username}`}
          onBusyChange={setModalBusy}
          onDirtyChange={setModalDirty}
          onCancel={closeModal}
          onReload={reloadModal}
          onSaved={() =>
            void refreshAfterMutation(
              "Nueva versión sin firma guardada. Los documentos anteriores se conservaron.",
            )
          }
        />
      )}
      {cancelTarget?.kind === "sale" && (
        <ContractDeleteDialog target={cancelTarget} request={request} owner={`advisor:${user.username}`} onBusyChange={setModalBusy} onDirtyChange={setModalDirty} onCancel={closeModal} onReload={reloadModal} onDeleted={() => void refreshAfterMutation("Contrato, documentos, pagos e historial eliminados. El lote quedó libre.")} />
      )}
      {cancelTarget?.kind === "customer" && (
        <AdvisorCancelDialog
          target={cancelTarget}
          request={request}
          owner={`advisor:${user.username}`}
          onBusyChange={setModalBusy}
          onDirtyChange={setModalDirty}
          onCancel={closeModal}
          onReload={reloadModal}
          onSaved={() =>
            void refreshAfterMutation(
              "Anulación en CRM confirmada. Se conservaron pagos, saldos, lote y documentos.",
            )
          }
        />
      )}
    </div>
  );
}
