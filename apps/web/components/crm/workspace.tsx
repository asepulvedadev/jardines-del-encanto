"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icon";
import { AnalyticsPanel } from "./analytics-panel";
import { ContractMetricsPanel } from "./contract-metrics-panel";
import { LeadPeriods } from "./lead-periods";
import { FairCampaigns } from "./fair-campaigns";
import { LeadOrigins } from "./lead-origins";
import { VoiceWorkspace } from "./voice-workspace";
import { WorkflowPanel } from "./workflow-panel";
import { InboxPanel } from "./inbox-panel";
import { leadCohortFilter } from "./broadcast-model";
import { BroadcastPanel } from "./broadcast-panel";
import { CampaignPanel } from "./campaign-panel";
import { SaraPanel } from "./sara-panel";
import { SettingsModal } from "./settings-modal";
import { ClientsPanel } from "./clients-panel";
import { ContractsPanel } from "./contracts-panel";
import { SalesPanel } from "./sales-panel";
import "./sales.css";
import "./income-receipts-nav.css";
import { Empty, StageSelect, TaskRow } from "./workspace-parts";
import {
  errorMessage,
  initials,
  labels,
  leadOriginLabels,
  phoneLabel,
  shortDate,
  sourceLabel,
  sources,
  stages,
  today,
  type Activity,
  type Contact,
  type LeadPeriod,
  type FairCampaign,
  type Deal,
  type Source,
  type Stage,
  type Task,
  type View,
  type WorkspaceData,
} from "./types";

const navigation = [
  ["overview", "home"],
  ["sara", "message"],
  ["pipeline", "board"],
  ["contacts", "people"],
  ["customers", "task"],
  ["contracts", "document"],
  ["tasks", "task"],
  ["voice", "microphone"],
  ["workflows", "connections"],
  ["campaigns", "list"],
  ["inbox", "message"],
  ["broadcasts", "message"],
] as const;

export function Workspace({
  initialData,
  user,
  csrf,
}: {
  initialData: WorkspaceData;
  user: { username: string; role: string };
  csrf: string;
}) {
  const router = useRouter();
  const [data, setData] = useState(initialData);
  const [view, setView] = useState<View>("overview");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workflowDirty, setWorkflowDirty] = useState(false);
  const [inboxDirty, setInboxDirty] = useState(false);
  const [campaignDirty, setCampaignDirty] = useState(false);
  const [contractsDirty, setContractsDirty] = useState(false);
  const [contractsBusy, setContractsBusy] = useState(false);
  const [settingsTab, setSettingsTab] = useState<
    "social" | "connections" | "customizations"
  >("social");
  const [socialCallback, setSocialCallback] = useState(false);
  const [query, setQuery] = useState("");
  const [broadcastFilter, setBroadcastFilter] = useState("");
  const [leadPeriod, setLeadPeriod] = useState<LeadPeriod>("all");
  const [fairCampaign, setFairCampaign] = useState<FairCampaign>("all");
  const [list, setList] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [customerContext, setCustomerContext] = useState<{ contact_id: string; deal: Deal | null; tasks: Task[] } | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [selection, setSelection] = useState<string | null>(null);
  const [clientTab, setClientTab] = useState<"activity" | "sales">("activity");
  const [salesOpened, setSalesOpened] = useState(false);
  const [contactEditor, setContactEditor] = useState<Contact | "new" | null>(
    null,
  );
  const [taskContact, setTaskContact] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<Activity[]>([]);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [dragStage, setDragStage] = useState<Stage | null>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const contactDialog = useRef<HTMLDialogElement>(null);
  const taskDialog = useRef<HTMLDialogElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const selected = view === "customers" && selectedContact?.id === selection ? selectedContact : data.contacts.find((contact) => contact.id === selection) ?? (selectedContact?.id === selection ? selectedContact : undefined);
  const selectedDeal = customerContext?.contact_id === selection ? customerContext.deal : data.deals.find((deal) => deal.contact_id === selection);
  const drawerTasks = view === "customers" ? (customerContext?.contact_id === selection ? customerContext.tasks : []) : data.tasks;
  const contactsById = useMemo(
    () => new Map(data.contacts.map((contact) => [contact.id, contact])),
    [data.contacts],
  );
  const matches = useCallback(
    (contact: Contact) => {
      const value = query.toLocaleLowerCase("es").trim();
      return (
        !value ||
        `${contact.name} ${contact.phone} ${contact.template_lead ? "Template · WhatsApp" : sourceLabel(contact.source)}`
          .toLocaleLowerCase("es")
          .includes(value)
      );
    },
    [query],
  );
  const filteredContacts = data.contacts.filter(matches);
  const visibleDeals = data.deals.filter((deal) => {
    const contact = contactsById.get(deal.contact_id);
    return contact && matches(contact);
  });
  const day = today();

  const request = useCallback(
    async <T,>(path: string, method = "GET", payload?: unknown): Promise<T> => {
      const response = await fetch(`/api/crm/${path}`, {
        method,
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: method === "GET" ? undefined : JSON.stringify(payload ?? {}),
      });
      const result = await response.json();
      if (response.status === 401) {
        router.replace("/login");
        router.refresh();
      }
      if (!response.ok) throw new Error(errorMessage(result.detail));
      return result as T;
    },
    [csrf, router],
  );

  useEffect(() => {
    if (!selection || view !== "customers") return;
    let active = true;
    setContextLoading(true);
    request<{ contact_id: string; deal: Deal | null; tasks: Task[] }>(`customers/${selection}/context`)
      .then((value) => { if (active) setCustomerContext(value); })
      .catch((cause) => { if (active) setError(cause.message); })
      .finally(() => { if (active) setContextLoading(false); });
    return () => { active = false; };
  }, [selection, view, data, request]);

  const refresh = useCallback(async () => {
    setData(
      await request<WorkspaceData>(
        broadcastFilter || leadPeriod !== "all" || fairCampaign !== "all" ? "broadcasts/filter" : "workspace",
        broadcastFilter || leadPeriod !== "all" || fairCampaign !== "all" ? "POST" : "GET",
        broadcastFilter || leadPeriod !== "all" || fairCampaign !== "all" ? { ...(broadcastFilter ? leadCohortFilter(broadcastFilter) : {}), period: leadPeriod, fair: fairCampaign } : undefined,
      ),
    );
  }, [request, broadcastFilter, leadPeriod, fairCampaign]);
  const refreshCustomer = useCallback(async (contact?: Contact) => {
    if (contact) setSelectedContact((current) => current?.id === contact.id ? contact : current);
    await refresh();
  }, [refresh]);
  async function filterBroadcast(value: string) {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      setData(
        await request<WorkspaceData>(
          value || leadPeriod !== "all" || fairCampaign !== "all" ? "broadcasts/filter" : "workspace",
          value || leadPeriod !== "all" || fairCampaign !== "all" ? "POST" : "GET",
          value || leadPeriod !== "all" || fairCampaign !== "all" ? { ...(value ? leadCohortFilter(value) : {}), period: leadPeriod, fair: fairCampaign } : undefined,
        ),
      );
      setBroadcastFilter(value);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo filtrar.");
      return false;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function filterPeriod(value: LeadPeriod) {
    if (busy.current || value === leadPeriod) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const next = await request<WorkspaceData>("broadcasts/filter", "POST", {
        ...(broadcastFilter ? leadCohortFilter(broadcastFilter) : {}), period: value, fair: fairCampaign,
      });
      setData(next);
      setLeadPeriod(value);
      setQuery("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo cambiar el período. Conservamos la selección anterior.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function filterFair(value: FairCampaign) {
    if (busy.current || value === fairCampaign) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const next = await request<WorkspaceData>("broadcasts/filter", "POST", {
        ...(broadcastFilter ? leadCohortFilter(broadcastFilter) : {}), period: leadPeriod, fair: value,
      });
      setData(next);
      setFairCampaign(value);
      setQuery("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo cambiar la campaña. Conservamos la selección anterior.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function mutate(
    action: () => Promise<unknown>,
    success: string,
    after?: () => void,
  ) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
      setNotice(success);
      after?.();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "No pudimos guardar. Intenta de nuevo.",
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("social_intent") || params.has("zernio_callback")) {
      setSocialCallback(true);
      setSettingsOpen(true);
    }
  }, []);

  useEffect(() => {
    if (!selectedDeal) return;
    let active = true;
    setTimelineLoading(true);
    request<Activity[]>(`deals/${selectedDeal.id}/activities`)
      .then((records) => {
        if (active) setTimeline(records);
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      })
      .finally(() => {
        if (active) setTimelineLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedDeal, data.activities, request]);

  function openContact(contact: Contact) {
    setSelection(contact.id);
    setSelectedContact(contact);
    setCustomerContext(null);
    setClientTab(view === "customers" ? "sales" : "activity");
    setSalesOpened(view === "customers");
    setError("");
    setTimeline([]);
    drawer.current?.showModal();
  }
  function editContact(contact: Contact | "new") {
    if (busy.current) return;
    setContactEditor(contact);
    setError("");
    contactDialog.current?.showModal();
  }
  function openTask(contactId = "") {
    if (busy.current) return;
    setTaskContact(contactId);
    setError("");
    taskDialog.current?.showModal();
  }
  function moveDeal(deal: Deal, stage: Stage) {
    if (deal.stage === stage) return;
    void mutate(
      () =>
        request(`deals/${deal.id}`, "PATCH", { stage, version: deal.version }),
      "Etapa actualizada.",
    );
  }
  function toggleTask(task: Task) {
    void mutate(
      () =>
        request(`tasks/${task.id}`, "PATCH", {
          completed: !task.completed,
          version: task.version,
        }),
      task.completed ? "Seguimiento reabierto." : "Seguimiento completado.",
    );
  }
  async function saveContact(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = {
      name: form.get("name"),
      phone: form.get("phone"),
      source: form.get("source"),
    };
    const edit =
      contactEditor && contactEditor !== "new" ? contactEditor : null;
    let savedContact: Contact | undefined;
    await mutate(
      async () => {
        savedContact = await request<Contact>(
          edit ? `contacts/${edit.id}` : "contacts",
          edit ? "PATCH" : "POST",
          edit ? { ...payload, version: edit.version } : payload,
        );
      },
      edit ? "Contacto actualizado." : "Contacto guardado. Registra su lote para incluirlo en Clientes.",
      () => {
        contactDialog.current?.close();
        if (view === "customers" && savedContact) openContact(savedContact);
      },
    );
  }
  async function saveTask(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await mutate(
      () =>
        request("tasks", "POST", {
          contact_id: form.get("contact_id"),
          title: form.get("title"),
          due_date: form.get("due_date"),
        }),
      "Seguimiento programado.",
      () => taskDialog.current?.close(),
    );
  }
  async function saveNote(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    if (!selectedDeal) { setError("No se pudo cargar el seguimiento del contacto. Cierra la ficha y vuelve a abrirla."); return; }
    await mutate(
      () =>
        request(`deals/${selectedDeal.id}/notes`, "POST", {
          body: form.get("body"),
        }),
      "Nota guardada.",
      () => formElement.reset(),
    );
  }
  async function changeView(next: View) {
    if (busy.current || (view === "contracts" && contractsBusy)) return;
    if (view === "contracts" && next !== view && contractsDirty &&
        !window.confirm("Hay un contrato sin guardar. ¿Descartarlo y salir?")) return;
    if (
      view === "inbox" &&
      next !== view &&
      inboxDirty &&
      !window.confirm(
        "Hay respuestas sin enviar. ¿Descartarlas y salir del inbox?",
      )
    )
      return;
    if (
      view === "campaigns" &&
      next !== view &&
      campaignDirty &&
      !window.confirm(
        "Hay cambios sin guardar en la plantilla. ¿Descartarlos y salir?",
      )
    )
      return;
    if (
      view === "workflows" &&
      next !== view &&
      workflowDirty &&
      !window.confirm(
        "Hay cambios sin guardar en la secuencia. ¿Descartarlos y salir?",
      )
    )
      return;
    if (broadcastFilter && next !== "pipeline" && next !== "contacts") {
      try {
        if (!(await filterBroadcast(""))) return;
      } catch {
        return;
      }
    }
    setView(next);
    setQuery("");
    setError("");
    setMobileMenu(false);
    requestAnimationFrame(() => heading.current?.focus());
  }
  async function logout() {
    if (view === "contracts" && contractsBusy) return;
    if (view === "contracts" && contractsDirty &&
        !window.confirm("Hay un contrato sin guardar. ¿Descartarlo y cerrar sesión?")) return;
    if (
      view === "inbox" &&
      inboxDirty &&
      !window.confirm(
        "Hay respuestas sin enviar. ¿Descartarlas y cerrar sesión?",
      )
    )
      return;
    if (
      view === "campaigns" &&
      campaignDirty &&
      !window.confirm(
        "Hay cambios sin guardar en la plantilla. ¿Descartarlos y cerrar sesión?",
      )
    )
      return;
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await request("auth/logout", "POST");
      router.replace("/login");
      router.refresh();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "No pudimos cerrar la sesión.",
      );
    } finally {
      setPending(false);
      busy.current = false;
    }
  }
  const pendingTasks = data.tasks.filter((task) => !task.completed);
  return (
    <div className="crm-shell">
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        csrf={csrf}
        onWorkspaceChanged={refresh}
        initialSocial={socialCallback}
        initialTab={settingsTab}
        onOpenSara={() => {
          setSettingsOpen(false);
          changeView("sara");
        }}
      />
      <a href="#crm-content" className="skip-link">
        Saltar al contenido
      </a>
      <aside
        className={`crm-sidebar ${mobileMenu ? "is-open" : ""}`}
        aria-label="Menú del CRM"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setMobileMenu(false);
            menuTrigger.current?.focus();
          }
        }}
      >
        <a href="/crm" className="crm-brand">
          Jardines<span>del Encanto.</span>
        </a>
        <span className="crm-sidebar-label">ESPACIO COMERCIAL</span>
        <nav aria-label="Secciones del CRM">
          {navigation.map(([key, icon]) => (
            <button
              key={key}
              className={view === key ? "is-active" : ""}
              aria-current={view === key ? "page" : undefined}
              disabled={view === "contracts" && contractsBusy}
              onClick={() => changeView(key)}
            >
              <Icon name={icon} />
              <span>{labels[key]}</span>
              {key === "tasks" && data.counts.pending > 0 && (
                <span className="crm-nav-count">{data.counts.pending}</span>
              )}
            </button>
          ))}
          {user.role === "admin" && (
            <a
              className="crm-receipts-nav"
              href="/recibos"
              onClick={(event) => {
                if (
                  busy.current ||
                  (view === "contracts" && contractsBusy) ||
                  ((view === "contracts" && contractsDirty) ||
                    (view === "inbox" && inboxDirty) ||
                    (view === "campaigns" && campaignDirty) ||
                    (view === "workflows" && workflowDirty)) &&
                    !window.confirm("Hay cambios sin guardar. ¿Descartarlos y abrir Recibos?")
                ) event.preventDefault();
              }}
            >
              <Icon name="document" />
              <span>Recibos de ingreso</span>
            </a>
          )}
        </nav>
        <a href="/crm/pasadia" className="crm-settings-link">
          <Icon name="calendar" />
          <span>Pasadía Acacías</span>
        </a>
        <div className="crm-sidebar-bottom">
          <button
            className="crm-settings-link"
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            onClick={() => {
              setMobileMenu(false);
              setSocialCallback(false);
              setSettingsTab("social");
              setSettingsOpen(true);
            }}
          >
            <Icon name="settings" />
            <span>Configuraciones</span>
          </button>
          <div className="crm-profile">
            <span className="crm-avatar">{initials(user.username)}</span>
            <div>
              <strong>{user.username}</strong>
              <span>Administrador</span>
            </div>
            <button
              onClick={logout}
              disabled={pending}
              aria-label="Cerrar sesión"
              title="Cerrar sesión"
            >
              <Icon name="logout" />
            </button>
          </div>
        </div>
      </aside>
      <div className="crm-main">
        <header className="crm-topbar">
          <button
            ref={menuTrigger}
            className="crm-mobile-toggle"
            aria-label={mobileMenu ? "Cerrar menú" : "Abrir menú"}
            aria-expanded={mobileMenu}
            onClick={() => setMobileMenu(!mobileMenu)}
          >
            <Icon name={mobileMenu ? "close" : "menu"} />
          </button>
          <div>
            <span>Jardines del Encanto</span>
            <Icon name="chevron" size={13} />
            <strong>{labels[view]}</strong>
          </div>
          <span className="crm-private-label">Espacio privado</span>
        </header>
        <main
          id="crm-content"
          className={`crm-content ${view === "sara" ? "crm-content-sara" : ""} ${view === "campaigns" ? "crm-content-campaigns" : ""} ${view === "inbox" ? "crm-content-inbox" : ""}`}
        >
          {view === "sara" ? (
            <h1 className="sr-only" ref={heading} tabIndex={-1}>
              Sara IA
            </h1>
          ) : view === "broadcasts" ? null : (
            <>
              <div className="crm-page-heading">
                <div>
                  <p className="crm-eyebrow">GESTIÓN COMERCIAL</p>
                  <h1 ref={heading} tabIndex={-1}>
                    {view === "overview" ? "Tu día, en orden." : labels[view]}
                  </h1>
                  <p>
                    {view === "overview"
                      ? "Las conversaciones y próximos pasos de tu equipo, en un solo lugar."
                      : view === "voice"
                        ? "Agentes, voces y conversaciones, conectados con Sara IA."
                        : view === "inbox"
                          ? "Lee y responde a tus canales desde un solo lugar."
                          : view === "campaigns"
                            ? "Prepara imágenes, mensajes y elecciones antes de enviar."
                            : view === "workflows"
                              ? "Conecta los pasos de tu seguimiento."
                              : view === "pipeline"
                                ? "Una vista clara de cada conversación y su siguiente paso."
                                : view === "contacts"
                                  ? "Prospectos, contactos y origen de cada oportunidad."
                                  : view === "contracts"
                                    ? "De la cédula al contrato, en cuatro pasos sencillos."
                                  : view === "customers"
                                    ? "Clientes con lotes, contratos, pagos y cuotas."
                                  : "Que ninguna conversación se quede sin un siguiente paso."}
                  </p>
                </div>
                <div className="crm-heading-actions">
                  {view === "tasks" && (
                    <button
                      className="crm-button crm-secondary"
                      disabled={!data.contacts.length}
                      onClick={() => openTask()}
                    >
                      <Icon name="calendar" />
                      Nueva tarea
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
          {error && (
            <div className="crm-error crm-message" role="alert">
              {error}
              <button aria-label="Cerrar aviso" onClick={() => setError("")}>
                <Icon name="close" size={16} />
              </button>
            </div>
          )}
          <p
            className={`crm-save-status ${view === "sara" ? "sr-only" : ""}`}
            role="status"
          >
            {pending ? "Guardando cambios…" : notice}
          </p>
          {data.limited &&
            view !== "sara" &&
            view !== "voice" &&
            view !== "campaigns" &&
            view !== "broadcasts" &&
            view !== "inbox" &&
            view !== "customers" &&
            view !== "contracts" && (
              <p className="crm-limit-note">
                Esta vista muestra hasta 500 registros por sección. Los totales
                incluyen todos los registros. Se requiere paginación antes de
                superar este volumen.
              </p>
            )}
          {view === "sara" ? (
            <SaraPanel csrf={csrf} onChanged={refresh} />
          ) : view === "voice" ? (
            <VoiceWorkspace
              csrf={csrf}
              active={!settingsOpen}
              onChanged={refresh}
              onOpenConnection={() => {
                setSettingsTab("connections");
                setSettingsOpen(true);
              }}
            />
          ) : view === "inbox" ? (
            <InboxPanel
              csrf={csrf}
              active={!settingsOpen}
              onDirtyChange={setInboxDirty}
              onOpenConnections={() => {
                setSettingsTab("connections");
                setSettingsOpen(true);
              }}
            />
          ) : view === "broadcasts" ? (
            <BroadcastPanel csrf={csrf} onChanged={refresh} />
          ) : view === "campaigns" ? (
            <CampaignPanel csrf={csrf} onDirtyChange={setCampaignDirty} />
          ) : view === "workflows" ? (
            <WorkflowPanel
              csrf={csrf}
              contacts={data.contacts}
              onDirtyChange={setWorkflowDirty}
              onOpenConnections={() => {
                setSettingsTab("connections");
                setSettingsOpen(true);
              }}
            />
          ) : view === "contracts" ? (
            <ContractsPanel request={request} onCreated={refreshCustomer} onCustomers={() => void changeView("customers")} onDirtyChange={setContractsDirty} onBusyChange={setContractsBusy} />
          ) : view === "customers" ? (
            <ClientsPanel request={request} onOpen={openContact} onCreate={() => editContact("new")} onChanged={refreshCustomer} revision={data} />
          ) : view === "overview" ? (
            <>
              <FairCampaigns counts={data.fair_campaigns} selected={fairCampaign} pending={pending} onSelect={(value) => void filterFair(value)} />
              <LeadPeriods counts={data.lead_periods} selected={leadPeriod} pending={pending} onSelect={(value) => void filterPeriod(value)} />
              <div className="crm-stat-strip">
                <div>
                  <span>Leads registrados</span>
                  <strong>{data.counts.contacts}</strong>
                </div>
                <div>
                  <span>Oportunidades en curso</span>
                  <strong>{data.counts.active}</strong>
                </div>
                <div>
                  <span>Seguimientos vencidos</span>
                  <strong
                    className={data.counts.overdue ? "crm-warning-text" : ""}
                  >
                    {data.counts.overdue}
                  </strong>
                </div>
              </div>
              <LeadOrigins
                total={data.counts.contacts}
                origins={data.lead_origins}
                pending={pending}
                onSelect={(origin) => {
                  void filterBroadcast(origin).then((loaded) => {
                    if (loaded) void changeView("contacts");
                  });
                }}
              />
              <ContractMetricsPanel onOpen={() => void changeView("contracts")} />
              <div className="crm-overview-grid">
                <AnalyticsPanel />
                <section className="crm-panel crm-pipeline-summary">
                  <div className="crm-panel-heading">
                    <h2>Tu pipeline</h2>
                    <button
                      aria-label="Abrir pipeline"
                      className="crm-icon-button"
                      onClick={() => changeView("pipeline")}
                    >
                      <Icon name="arrow" size={16} />
                    </button>
                  </div>
                  {stages.map(([key, label]) => {
                    const count = data.deals.filter(
                      (deal) => deal.stage === key,
                    ).length;
                    return (
                      <div className="crm-stage-summary" key={key}>
                        <span className={`crm-stage-dot stage-${key}`} />
                        <span>{label}</span>
                        <div className="crm-stage-track">
                          <span
                            style={{
                              width: data.deals.length
                                ? `${(100 * count) / data.deals.length}%`
                                : "0%",
                            }}
                          />
                        </div>
                        <strong>{count}</strong>
                      </div>
                    );
                  })}
                  <p className="crm-subtle">
                    Ganado y descartado son estados comerciales; no registran
                    ventas ni reservas de lotes.
                  </p>
                </section>
              </div>
              <section className="crm-panel crm-recent">
                <div className="crm-panel-heading">
                  <h2>Actividad reciente</h2>
                  <span className="crm-subtle">Actualizaciones del equipo</span>
                </div>
                {data.activities.length ? (
                  <ol className="crm-activity-feed">
                    {data.activities.slice(0, 6).map((item) => (
                      <li key={item.id}>
                        <span className="crm-activity-mark" />
                        <div>
                          <p>{item.body}</p>
                          <time dateTime={item.created_at}>
                            {new Date(item.created_at).toLocaleString("es-CO", {
                              dateStyle: "medium",
                              timeStyle: "short",
                              timeZone: "America/Bogota",
                            })}
                          </time>
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="crm-quiet-empty">
                    Las acciones de tus clientes y negociaciones aparecerán
                    aquí.
                  </p>
                )}
              </section>
            </>
          ) : (
            <>
              <div className="crm-toolbar">
                <label className="crm-search">
                  <Icon name="search" />
                  <span className="crm-sr-only">
                    Buscar por nombre, celular u origen
                  </span>
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Buscar nombre, celular u origen…"
                    type="search"
                  />
                </label>
                <div className="crm-toolbar-right">
                  {view === "pipeline" && (
                    <div
                      className="crm-view-switch"
                      aria-label="Vista del pipeline"
                    >
                      <button
                        aria-pressed={!list}
                        onClick={() => setList(false)}
                      >
                        <Icon name="board" size={16} />
                        Kanban
                      </button>
                      <button aria-pressed={list} onClick={() => setList(true)}>
                        <Icon name="list" size={16} />
                        Lista
                      </button>
                    </div>
                  )}
                  {view === "contacts" && (
                    <span className="crm-subtle">
                      {filteredContacts.length} leads
                    </span>
                  )}
                  {view === "tasks" && (
                    <div className="crm-view-switch">
                      <button
                        aria-pressed={!completed}
                        onClick={() => setCompleted(false)}
                      >
                        Pendientes
                      </button>
                      <button
                        aria-pressed={completed}
                        onClick={() => setCompleted(true)}
                      >
                        Completadas
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {(view === "pipeline" || view === "contacts") && <><FairCampaigns counts={data.fair_campaigns} selected={fairCampaign} pending={pending} onSelect={(value) => void filterFair(value)} /><LeadPeriods counts={data.lead_periods} selected={leadPeriod} pending={pending} onSelect={(value) => void filterPeriod(value)} /></>}
              {(view === "pipeline" || view === "contacts") && (
                <label className="crm-broadcast-filter">
                  Origen o etiqueta
                  <select
                    value={broadcastFilter}
                    disabled={pending}
                    onChange={(event) =>
                      void filterBroadcast(event.target.value)
                    }
                  >
                    <option value="">Todos los leads</option>
                    <option value="campaign">Campañas y redes</option>
                    <option value="template">
                      Respuestas a templates · WhatsApp
                    </option>
                    <option value="imported">
                      Base importada · Sin respuesta a templates
                    </option>
                    <option value="other">Otros orígenes</option>
                    <option value="cold">
                      Historial de importaciones (todos)
                    </option>
                    {(data.broadcast_labels ?? []).map((label) => (
                      <option key={label.id} value={label.id}>
                        {label.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {view === "pipeline" && !list ? (
                <>
                  <p className="crm-board-hint">
                    Arrastra para mover. También puedes cambiar la etapa desde
                    cada tarjeta. Desliza el tablero para ver todas las etapas.
                  </p>
                  <div
                    className="crm-board"
                    role="region"
                    aria-label="Pipeline, desplazamiento horizontal"
                    tabIndex={0}
                  >
                    {stages.map(([key, label]) => {
                      const deals = visibleDeals.filter(
                        (deal) => deal.stage === key,
                      );
                      return (
                        <section
                          key={key}
                          className={`crm-column ${dragStage === key ? "is-drag-target" : ""}`}
                          aria-label={`Etapa ${label}`}
                          onDragOver={(event) => {
                            event.preventDefault();
                            setDragStage(key);
                          }}
                          onDragLeave={(event) => {
                            if (
                              !event.currentTarget.contains(
                                event.relatedTarget as Node,
                              )
                            )
                              setDragStage(null);
                          }}
                          onDrop={(event) => {
                            event.preventDefault();
                            setDragStage(null);
                            const id = event.dataTransfer.getData(
                              "application/x-crm-deal",
                            );
                            const deal = data.deals.find(
                              (item) => item.id === id,
                            );
                            if (deal) moveDeal(deal, key);
                          }}
                        >
                          <div className="crm-column-heading">
                            <span className={`crm-stage-dot stage-${key}`} />
                            <h2>{label}</h2>
                            <span>{deals.length}</span>
                            {key === "new" && (
                              <button
                                aria-label="Crear cliente en Nuevo"
                                onClick={() => editContact("new")}
                              >
                                <Icon name="plus" size={16} />
                              </button>
                            )}
                          </div>
                          <div className="crm-column-cards">
                            {deals.length ? (
                              deals.map((deal) => {
                                const contact = contactsById.get(
                                  deal.contact_id,
                                )!;
                                const next = data.tasks.find(
                                  (task) =>
                                    task.contact_id === contact.id &&
                                    !task.completed,
                                );
                                return (
                                  <article
                                    className="crm-deal-card"
                                    key={deal.id}
                                    draggable={!pending}
                                    onDragStart={(event) =>
                                      event.dataTransfer.setData(
                                        "application/x-crm-deal",
                                        deal.id,
                                      )
                                    }
                                    onDragEnd={() => setDragStage(null)}
                                  >
                                    <button
                                      className="crm-card-open"
                                      aria-label={`Abrir cliente ${contact.name}`}
                                      onClick={() => openContact(contact)}
                                    >
                                      <span className="crm-card-person">
                                        <span className="crm-avatar">
                                          {initials(contact.name)}
                                        </span>
                                        <strong>{contact.name}</strong>
                                      </span>
                                      <span className="crm-card-phone">
                                        {phoneLabel(contact.phone)}
                                      </span>
                                      <span className="crm-source-tag">
                                        {contact.lead_origin
                                          ? leadOriginLabels[
                                              contact.lead_origin
                                            ]
                                          : contact.template_lead
                                            ? "Template · WhatsApp"
                                            : sourceLabel(contact.source)}
                                      </span>
                                      {contact.cold_lead && (
                                        <span className="crm-cold-tag">
                                          Importado por CSV
                                        </span>
                                      )}
                                      {[
                                        ...(contact.template_tags ?? []),
                                        ...(contact.broadcast_tags ?? []),
                                      ].map((tag) => (
                                        <span
                                          className="crm-cold-tag"
                                          key={tag}
                                        >
                                          {tag}
                                        </span>
                                      ))}
                                    </button>
                                    <div className="crm-card-bottom">
                                      <span
                                        className={
                                          next && next.due_date < day
                                            ? "crm-warning-text"
                                            : ""
                                        }
                                      >
                                        <Icon name="calendar" size={13} />
                                        {next
                                          ? shortDate(next.due_date)
                                          : "Sin seguimiento"}
                                      </span>
                                      <StageSelect
                                        pending={pending}
                                        onMove={moveDeal}
                                        deal={deal}
                                        name={contact.name}
                                      />
                                    </div>
                                  </article>
                                );
                              })
                            ) : (
                              <div className="crm-column-empty">
                                {query
                                  ? "Sin coincidencias"
                                  : "Sin oportunidades"}
                              </div>
                            )}
                          </div>
                        </section>
                      );
                    })}
                  </div>
                </>
              ) : view === "pipeline" || view === "contacts" ? (
                <section className="crm-table-panel">
                  {filteredContacts.length ? (
                    <div
                      className="crm-table-scroll"
                      role="region"
                      aria-label="Listado de leads, desplazamiento horizontal"
                      tabIndex={0}
                    >
                      <table className="crm-table">
                        <thead>
                          <tr>
                            <th>Nombre</th>
                            <th>Celular</th>
                            <th>Medio de origen</th>
                            <th>Etapa</th>
                            <th>
                              <span className="crm-sr-only">Abrir ficha</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredContacts.map((contact) => {
                            const deal = data.deals.find(
                              (item) => item.contact_id === contact.id,
                            );
                            return (
                              <tr key={contact.id}>
                                <td>
                                  <button
                                    className="crm-table-name"
                                    onClick={() => openContact(contact)}
                                  >
                                    <span className="crm-avatar">
                                      {initials(contact.name)}
                                    </span>
                                    {contact.name}
                                  </button>
                                </td>
                                <td>
                                  {contact.phone ? (<a href={`tel:${contact.phone}`}>
                                    {phoneLabel(contact.phone)}
                                  </a>) : <span>{phoneLabel(contact.phone)}</span>}
                                </td>
                                <td>
                                  <span className="crm-source-tag">
                                    {contact.lead_origin
                                      ? leadOriginLabels[contact.lead_origin]
                                      : contact.template_lead
                                        ? "Template · WhatsApp"
                                        : sourceLabel(contact.source)}
                                  </span>
                                  {contact.cold_lead && (
                                    <span className="crm-cold-tag">
                                      Importado por CSV
                                    </span>
                                  )}
                                  {[
                                    ...(contact.template_tags ?? []),
                                    ...(contact.broadcast_tags ?? []),
                                  ].map((tag) => (
                                    <span className="crm-cold-tag" key={tag}>
                                      {tag}
                                    </span>
                                  ))}
                                </td>
                                <td>
                                  {deal && (
                                    <StageSelect
                                      pending={pending}
                                      onMove={moveDeal}
                                      deal={deal}
                                      name={contact.name}
                                    />
                                  )}
                                </td>
                                <td>
                                  <button
                                    className="crm-icon-button"
                                    aria-label={`Abrir cliente ${contact.name}`}
                                    onClick={() => openContact(contact)}
                                  >
                                    <Icon name="chevron" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <Empty
                      onCreate={() => editContact("new")}
                      title={
                        query
                          ? "No encontramos coincidencias."
                          : "Tu lista empieza aquí."
                      }
                      action={!query}
                    >
                      {query
                        ? "Prueba con otro nombre, celular o medio de origen."
                        : "Solo necesitas nombre, celular y medio de origen para registrar un lead."}
                    </Empty>
                  )}
                </section>
              ) : (
                <section className="crm-panel">
                  {data.tasks
                    .filter(
                      (task) =>
                        task.completed === completed &&
                        !!contactsById.get(task.contact_id) &&
                        matches(contactsById.get(task.contact_id)!),
                    )
                    .map((task) => (
                      <TaskRow
                        contact={contactsById.get(task.contact_id)}
                        day={day}
                        pending={pending}
                        onToggle={toggleTask}
                        onOpen={openContact}
                        key={task.id}
                        task={task}
                      />
                    ))}
                  {!data.tasks.some(
                    (task) =>
                      task.completed === completed &&
                      !!contactsById.get(task.contact_id) &&
                      matches(contactsById.get(task.contact_id)!),
                  ) && (
                    <Empty
                      onCreate={() => editContact("new")}
                      title={
                        query
                          ? "Sin coincidencias."
                          : completed
                            ? "Aún no hay tareas completadas."
                            : "Todo al día."
                      }
                      action={false}
                    >
                      {query
                        ? "Prueba una búsqueda diferente."
                        : "Programa una llamada, una visita o el siguiente paso desde la ficha de un cliente."}
                    </Empty>
                  )}
                </section>
              )}
            </>
          )}
          {view !== "sara" && (
            <footer className="crm-workspace-footer">
              <span>Jardines del Encanto · CRM</span>
              <span>Los cambios se confirman al guardarse en PostgreSQL.</span>
            </footer>
          )}
        </main>
      </div>
      <dialog
        ref={contactDialog}
        className="crm-modal"
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
        aria-labelledby="contact-form-title"
        onClose={() => {
          setContactEditor(null);
          setError("");
        }}
      >
        <div className="crm-modal-header">
          <div>
            <span className="crm-eyebrow">CLIENTES</span>
            <h2 id="contact-form-title">
              {contactEditor === "new"
                ? "Un nuevo contacto."
                : "Editar cliente"}
            </h2>
          </div>
          <button
            className="crm-icon-button"
            aria-label="Cerrar formulario de cliente"
            onClick={() => contactDialog.current?.close()}
            disabled={pending}
          >
            <Icon name="close" />
          </button>
        </div>
        {contactEditor && (
          <form
            key={
              contactEditor === "new"
                ? "new"
                : `${contactEditor.id}-${contactEditor.version}`
            }
            onSubmit={saveContact}
            className="crm-form"
          >
            <p>Solo lo esencial para empezar la conversación.</p>
            <label htmlFor="contact-name">Nombre</label>
            <input
              id="contact-name"
              disabled={pending}
              name="name"
              autoComplete="name"
              required
              maxLength={120}
              autoFocus
              defaultValue={contactEditor === "new" ? "" : contactEditor.name}
            />
            <label htmlFor="contact-phone">Celular</label>
            <input
              id="contact-phone"
              disabled={pending}
              name="phone"
              type="tel"
              autoComplete="tel"
              required
              maxLength={32}
              placeholder="300 123 4567"
              defaultValue={contactEditor === "new" ? "" : (contactEditor.phone ?? "")}
            />
            <label htmlFor="contact-source">Medio de origen</label>
            <select
              id="contact-source"
              disabled={pending}
              name="source"
              required
              defaultValue={contactEditor === "new" ? "" : contactEditor.source}
            >
              <option value="" disabled>
                Selecciona cómo llegó
              </option>
              {sources.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            {error && (
              <p className="crm-error" role="alert">
                {error}
              </p>
            )}
            <div className="crm-form-actions">
              <button
                type="button"
                className="crm-button crm-secondary"
                disabled={pending}
                onClick={() => contactDialog.current?.close()}
              >
                Cancelar
              </button>
              <button className="crm-button" type="submit" disabled={pending}>
                {contactEditor === "new" ? "Guardar contacto" : "Guardar cambios"}
              </button>
            </div>
            <span className="crm-form-status" role="status">
              {pending ? "Guardando…" : ""}
            </span>
          </form>
        )}
      </dialog>
      <dialog
        ref={taskDialog}
        className="crm-modal"
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
        aria-labelledby="task-form-title"
        onClose={() => {
          setTaskContact(null);
          setError("");
        }}
      >
        <div className="crm-modal-header">
          <div>
            <span className="crm-eyebrow">SEGUIMIENTOS</span>
            <h2 id="task-form-title">El siguiente paso.</h2>
          </div>
          <button
            className="crm-icon-button"
            aria-label="Cerrar formulario de tarea"
            disabled={pending}
            onClick={() => taskDialog.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        {taskContact !== null && (
          <form key={taskContact} onSubmit={saveTask} className="crm-form">
            <label htmlFor="task-contact">Cliente</label>
            <select
              id="task-contact"
              disabled={pending}
              name="contact_id"
              required
              defaultValue={taskContact}
            >
              <option value="" disabled>
                Selecciona un cliente
              </option>
              {selectedContact && !contactsById.has(selectedContact.id) && <option value={selectedContact.id}>{selectedContact.name}</option>}
              {data.contacts.map((contact) => (
                <option value={contact.id} key={contact.id}>
                  {contact.name}
                </option>
              ))}
            </select>
            <label htmlFor="task-title">¿Qué sigue?</label>
            <input
              id="task-title"
              disabled={pending}
              name="title"
              autoFocus
              required
              maxLength={160}
              placeholder="Por ejemplo, confirmar la visita"
            />
            <label htmlFor="task-date">Fecha</label>
            <input
              id="task-date"
              disabled={pending}
              name="due_date"
              type="date"
              required
              defaultValue={day}
            />
            {error && (
              <p className="crm-error" role="alert">
                {error}
              </p>
            )}
            <div className="crm-form-actions">
              <button
                type="button"
                className="crm-button crm-secondary"
                disabled={pending}
                onClick={() => taskDialog.current?.close()}
              >
                Cancelar
              </button>
              <button className="crm-button" type="submit" disabled={pending}>
                Guardar tarea
              </button>
            </div>
            <span className="crm-form-status" role="status">
              {pending ? "Guardando…" : ""}
            </span>
          </form>
        )}
      </dialog>
      <dialog
        ref={drawer}
        className={`crm-drawer${clientTab === "sales" ? " crm-drawer-sales" : ""}`}
        aria-labelledby="client-detail-title"
        onClose={() => {
          setSelection(null);
          setSelectedContact(null);
          setError("");
        }}
      >
        <div className="crm-drawer-heading">
          <span className="crm-eyebrow">FICHA DEL CLIENTE</span>
          <button
            className="crm-icon-button"
            aria-label="Cerrar ficha del cliente"
            onClick={() => drawer.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        {selected && (
          <div className="crm-drawer-body">
            <span className="crm-avatar crm-avatar-large">
              {initials(selected.name)}
            </span>
            <h2 id="client-detail-title">{selected.name}</h2>
            {selected.registration_code && (
              <p>
                Cupo de la página web:{" "}
                <strong>{selected.registration_code}</strong>
              </p>
            )}
            {selected.phone ? (<a href={`tel:${selected.phone}`} className="crm-detail-phone">
              {phoneLabel(selected.phone)}
            </a>) : <p className="crm-detail-phone">{phoneLabel(selected.phone)}</p>}
            <div className="crm-detail-actions">
              {selected.phone && (<a
                className="crm-button crm-secondary"
                href={`https://wa.me/${selected.phone.slice(1)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="message" size={16} />
                WhatsApp<span className="crm-sr-only"> en otra pestaña</span>
              </a>)}
              {view !== "customers" && <button
                className="crm-button crm-secondary"
                onClick={() => editContact(selected)}
              >
                Editar cliente
              </button>}
            </div>
            <dl className="crm-detail-facts">
              <div>
                <dt>Origen registrado</dt>
                <dd>{sourceLabel(selected.source)}</dd>
              </div>
              {selected.lead_origin && (
                <div>
                  <dt>Grupo en dashboard</dt>
                  <dd>{leadOriginLabels[selected.lead_origin]}</dd>
                </div>
              )}
              {selected.fair_campaign && <div>
                <dt>Campaña de captación</dt>
                <dd>{{
                  soacha_2026: "Feria Soacha · Hasta el 29 de noviembre",
                  kennedy_2026_12_06: "Feria Kennedy · 6 de diciembre de 2026",
                  suba_2026_12_13: "Feria Suba · 13 de diciembre de 2026",
                  pasadia_2026_12_20: "Pasadía Acacías · 20 de diciembre de 2026",
                }[selected.fair_campaign]}</dd>
              </div>}
              {!!selected.template_tags?.length && (
                <div>
                  <dt>Envío vinculado</dt>
                  <dd>{selected.template_tags.join(", ")}</dd>
                </div>
              )}
              <div>
                <dt>Etapa</dt>
                <dd>
                  {selectedDeal && (
                    <StageSelect
                      pending={pending}
                      onMove={moveDeal}
                      deal={selectedDeal}
                      name={selected.name}
                    />
                  )}
                </dd>
              </div>
            </dl>
            {error && (
              <p className="crm-error" role="alert">
                {error}
              </p>
            )}
            <div
              className="crm-client-tabs"
              role="tablist"
              aria-label="Información del cliente"
              onKeyDown={(event) => {
                if (
                  !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                    event.key,
                  )
                )
                  return;
                event.preventDefault();
                const next =
                  event.key === "Home"
                    ? "activity"
                    : event.key === "End"
                      ? "sales"
                      : clientTab === "activity"
                        ? "sales"
                        : "activity";
                setClientTab(next);
                if (next === "sales") setSalesOpened(true);
                event.currentTarget
                  .querySelector<HTMLButtonElement>(`#client-${next}-tab`)
                  ?.focus();
              }}
            >
              <button
                type="button"
                role="tab"
                id="client-activity-tab"
                aria-selected={clientTab === "activity"}
                tabIndex={clientTab === "activity" ? 0 : -1}
                aria-controls="client-activity-panel"
                onClick={() => setClientTab("activity")}
              >
                Seguimiento
              </button>
              <button
                type="button"
                role="tab"
                id="client-sales-tab"
                aria-selected={clientTab === "sales"}
                tabIndex={clientTab === "sales" ? 0 : -1}
                aria-controls="client-sales-panel"
                onClick={() => {
                  setClientTab("sales");
                  setSalesOpened(true);
                }}
              >
                Ventas y cartera
              </button>
            </div>
            <div
              role="tabpanel"
              id="client-sales-panel"
              aria-labelledby="client-sales-tab"
              hidden={clientTab !== "sales"}
            >
              {salesOpened && (
                <SalesPanel
                  key={selected.id}
                  contactId={selected.id}
                  request={request}
                  onChanged={refresh}
                />
              )}
            </div>
            <div
              role="tabpanel"
              id="client-activity-panel"
              aria-labelledby="client-activity-tab"
              hidden={clientTab !== "activity"}
            >
              {contextLoading && <p role="status">Cargando seguimiento del cliente…</p>}
              <section className="crm-detail-section">
                <div className="crm-panel-heading">
                  <h3>Próximos pasos</h3>
                  <button
                    className="crm-inline-link"
                    onClick={() => openTask(selected.id)}
                  >
                    <Icon name="plus" size={15} />
                    Agregar
                  </button>
                </div>
                {drawerTasks
                  .filter((task) => task.contact_id === selected.id)
                  .map((task) => (
                    <TaskRow
                      contact={selected}
                      day={day}
                      pending={pending}
                      onToggle={toggleTask}
                      onOpen={openContact}
                      key={task.id}
                      task={task}
                    />
                  ))}
                {!contextLoading && !drawerTasks.some(
                  (task) => task.contact_id === selected.id,
                ) && (
                  <p className="crm-subtle">
                    Aún no hay seguimientos para este cliente.
                  </p>
                )}
              </section>
              <section className="crm-detail-section">
                <h3>Notas de la conversación</h3>
                <form onSubmit={saveNote} className="crm-note-form">
                  <label htmlFor="client-note" className="crm-sr-only">
                    Nueva nota
                  </label>
                  <textarea
                    id="client-note"
                    disabled={pending}
                    name="body"
                    required
                    maxLength={2000}
                    rows={3}
                    placeholder="Lo que necesitas recordar…"
                  />
                  <button
                    className="crm-button crm-secondary"
                    type="submit"
                    disabled={pending}
                  >
                    Guardar nota
                  </button>
                </form>
              </section>
              <section className="crm-detail-section">
                <h3>Actividad</h3>
                {timelineLoading ? (
                  <p role="status" className="crm-subtle">
                    Cargando actividad…
                  </p>
                ) : (
                  <ol className="crm-activity-feed">
                    {timeline.map((item) => (
                      <li key={item.id}>
                        <span className="crm-activity-mark" />
                        <div>
                          <p>{item.body}</p>
                          <time dateTime={item.created_at}>
                            {new Date(item.created_at).toLocaleString("es-CO", {
                              dateStyle: "medium",
                              timeStyle: "short",
                              timeZone: "America/Bogota",
                            })}
                          </time>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
