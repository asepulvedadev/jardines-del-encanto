export const sources = [
  ["in_person", "Presencial"],
  ["social_campaign", "Campaña de redes"],
  ["web", "Página web"],
  ["referral", "Referido"],
  ["whatsapp", "WhatsApp"],
  ["other", "Otro"],
] as const;
export const stages = [
  ["new", "Nuevo"],
  ["contacted", "Contactado"],
  ["won", "Ganado"],
] as const;
export type Stage = (typeof stages)[number][0];
export type Source = (typeof sources)[number][0];
export type LeadOrigin = "campaign" | "template" | "imported" | "other";
export const leadOriginLabels: Record<LeadOrigin, string> = {
  campaign: "Campañas y redes",
  template: "Respuestas a templates",
  imported: "Base importada",
  other: "Otros orígenes",
};
export type LeadOriginsData = Record<LeadOrigin, number> & {
  other_sources: { source: Source; count: number }[];
};
export type Contact = {
  id: string;
  name: string;
  phone: string;
  source: Source;
  version: number;
  created_at: string;
  registration_code?: string | null;
  template_lead?: boolean;
  template_tags?: string[];
  cold_lead?: boolean;
  broadcast_tags?: string[];
  lead_origin?: LeadOrigin;
  fair_campaign?: Exclude<FairCampaign, "all">;
};
export type Deal = {
  id: string;
  contact_id: string;
  stage: Stage;
  version: number;
  created_at: string;
  updated_at: string;
};
export type Task = {
  id: string;
  contact_id: string;
  title: string;
  due_date: string;
  completed: boolean;
  version: number;
};
export type Activity = {
  id: string;
  deal_id: string;
  kind: string;
  body: string;
  created_at: string;
};
export type LeadPeriod = "all" | "through_nov22" | "from_nov23";
export type LeadPeriodCounts = Record<LeadPeriod, number>;
export type FairCampaign = "all" | "soacha_2026" | "kennedy_2026_12_06" | "suba_2026_12_13" | "pasadia_2026_12_20";
export type FairCampaignCounts = Record<FairCampaign, number>;
export type WorkspaceData = {
  fair_campaigns?: FairCampaignCounts;
  lead_periods?: LeadPeriodCounts;
  lead_origins?: LeadOriginsData;
  broadcast_labels?: { id: string; name: string }[];
  contacts: Contact[];
  deals: Deal[];
  tasks: Task[];
  activities: Activity[];
  counts: {
    contacts: number;
    cold_leads?: number;
    campaign_leads?: number;
    template_leads?: number;
    active: number;
    won: number;
    pending: number;
    overdue: number;
  };
  limited: boolean;
};
export type View =
  | "overview"
  | "sara"
  | "voice"
  | "workflows"
  | "broadcasts"
  | "campaigns"
  | "inbox"
  | "pipeline"
  | "contracts"
  | "customers"
  | "contacts"
  | "tasks";
export const labels: Record<View, string> = {
  overview: "Dashboard",
  sara: "Sara IA",
  voice: "Voz",
  workflows: "Secuencias",
  campaigns: "Plantillas",
  broadcasts: "Envíos masivos",
  inbox: "Inbox",
  pipeline: "Pipeline",
  contacts: "Leads",
  customers: "Clientes",
  contracts: "Contratos",
  tasks: "Seguimientos",
};
export const sourceLabel = (source: Source) =>
  sources.find(([key]) => key === source)?.[1] ?? source;
export const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export const shortDate = (date: string) =>
  new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" }).format(
    new Date(`${date}T12:00:00-05:00`),
  );
export const phoneLabel = (phone: string) =>
  !phone ? "Sin celular confirmado" : phone.startsWith("+57") && phone.length === 13
    ? `+57 ${phone.slice(3, 6)} ${phone.slice(6, 9)} ${phone.slice(9)}`
    : phone;
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
export const errorMessage = (code: string) =>
  ({
    document_reader_unavailable: "El lector local no está disponible. Puedes diligenciar los datos manualmente.",
    document_reader_busy: "El lector está ocupado. Espera un momento y vuelve a intentar.",
    document_reader_timeout: "La lectura tardó demasiado. Prueba una foto más nítida o diligencia los datos manualmente.",
    document_unreadable: "No pudimos leer este documento. Usa PDF, PNG o JPEG legible, máximo 2 MiB y dos páginas.",
    receipt_already_recorded: "Este comprobante ya está vinculado a un pago del lote. Revisa el historial antes de registrar otro abono.",
    payment_receipt_conflict: "No se pudo vincular el comprobante. Actualiza la cartera y revisa si el abono quedó registrado.",
    invalid_credentials: "El usuario o la contraseña no son correctos.",
    login_throttled:
      "Demasiados intentos. Espera 15 minutos antes de volver a intentar.",
    login_busy:
      "Estamos procesando otros accesos. Intenta de nuevo en unos segundos.",
    customer_not_available: "Este cliente no está disponible para tu cuenta. Actualiza el listado de tus clientes.",
    customer_not_found: "No se encontró el cliente. Actualiza el directorio.",
    customer_cancelled: "Este cliente está anulado. Puedes consultar su historial, pero no editarlo ni crearle contratos.",
    contract_cancelled: "Este contrato está anulado. Puedes consultar y descargar sus documentos, pero no editarlo.",
    contract_revision_unavailable: "Faltan datos verificados de este contrato. Completa la información necesaria antes de crear una nueva versión.",
    contact_version_conflict: "La información del cliente cambió en otra sesión. Copia tus cambios y vuelve a abrir la edición antes de guardar.",
    duplicate_phone: "Este celular ya pertenece a otro contacto. Verifica el número antes de guardar.",
    sale_price_mismatch: "El precio acordado cambió. Actualiza la cartera antes de completar la financiación.",
    opening_exceeds_initial: "La inicial acordada no puede ser menor que el total recibido anteriormente.",
    phone_already_exists: "Ya existe un cliente con este celular.",
    contract_lot_not_verified: "La referencia del lote es ambigua o no se pudo verificar en el plano. Confírmala antes de generar el contrato.",
    contract_terms_mismatch: "Las condiciones calculadas no coinciden con el acuerdo registrado. Actualiza o completa el acuerdo en Lotes y cartera; no se modificarán pagos ni cuotas automáticamente.",
    lot_already_assigned:
      "Esta manzana y lote ya están registrados en una venta. Revisa la asignación antes de continuar.",
    sale_version_conflict:
      "La venta cambió en otra sesión. Actualiza la cartera y revisa los saldos antes de volver a guardar.",
    sale_terms_pending:
      "Las condiciones de la venta importada están pendientes de confirmación. No se pueden registrar abonos ni editar el acuerdo todavía.",
    initial_payment_required:
      "Completa la inicial acordada antes de registrar cuotas de financiación.",
    sale_terms_locked:
      "Las condiciones no se pueden cambiar después de registrar pagos o un contrato firmado.",
    idempotency_conflict:
      "Esta operación ya fue registrada con otros datos. Actualiza la cartera antes de continuar.",
    sale_conflict:
      "Otra operación está modificando la venta. Actualiza y comprueba su estado.",
    invalid_installment: "Selecciona una cuota de esta venta.",
    payment_exceeds_balance:
      "El pago supera el saldo pendiente del concepto seleccionado.",
    invalid_receipt_payment:
      "El comprobante debe asociarse a un pago de esta venta.",
    invalid_document:
      "Revisa el documento y sus datos. Solo se admiten PDF, PNG o JPEG.",
    contract_packet_too_large: "El expediente supera 5 MiB. Usa copias más livianas de los documentos y reintenta; no se guardó ningún cambio.",
    invalid_document_size:
      "El documento debe tener contenido y pesar máximo 5 MiB.",
    invalid_document_signature:
      "El contenido del documento no coincide con su formato PDF, PNG o JPEG.",
    contact_not_found: "No se encontró el cliente. Actualiza el listado.",
    sale_not_found: "No se encontró esta venta. Actualiza la cartera.",
    document_not_found: "No se encontró el documento de esta venta.",
    request_too_large:
      "La solicitud supera el tamaño permitido. Reduce su tamaño e inténtalo de nuevo.",
    record_changed:
      "Este registro cambió en otra sesión. Copia tus cambios y recarga la página antes de volver a guardar.",
    invalid_input:
      "Revisa los datos ingresados y completa los campos requeridos.",
    invalid_csrf:
      "Tu sesión cambió. Recarga la página antes de volver a guardar.",
    invalid_origin: "No se pudo validar el origen de la solicitud.",
    authentication_required: "Tu sesión finalizó. Vuelve a ingresar.",
  })[code] ??
  "No pudimos completar la solicitud. Intenta de nuevo; tus cambios no se han confirmado.";
