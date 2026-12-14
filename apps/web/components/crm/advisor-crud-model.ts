import type { Contact } from "./types";
import type { Sale, CustomerProfile } from "./sales-types";
import { isContractInstallmentCount, contractPlan } from "./contract-model";
import {
  emptyContractBuyer,
  validateContractDates,
  manualLotIdentity,
} from "./contracts-wizard-model";
import type { ContractBuyer } from "./contracts-wizard-model";

export type ManagementStatus = "active" | "cancelled";
export type Cancellation = {
  reason: string;
  created_at: string;
  actor_username: string;
};
export type AdvisorContractInput = {
  buyer: ContractBuyer;
  co_buyer?: ContractBuyer | null;
  lot_reference?: string | null;
  manual_lot?: { block: string; lot: string };
  area_m2: string;
  list_price: number;
  discount: number;
  reservation_amount: number;
  initial_amount?: number;
  installment_count: number;
  contract_date: string;
  initial_due_date: string;
  first_installment_date: string;
  sale_id?: string;
  version?: number;
};
export type AdvisorSale = Sale & {
  management_status?: ManagementStatus;
  cancellation?: Cancellation | null;
  terms_editable?: boolean;
  lot_reference?: string | null;
  contract_input?: AdvisorContractInput | null;
  known_reservation_amount?: number | null;
};
export type AdvisorCustomer = {
  contact: Contact;
  profile: CustomerProfile | null;
  created_by: string;
  owned_since: string;
  management_status?: ManagementStatus;
  cancellation?: Cancellation | null;
  lots: { block: string; lot: string; status: string }[];
};
export type AdvisorDetail = Omit<AdvisorCustomer, "lots"> & {
  sales: AdvisorSale[];
  history?: Sale["history"];
};
export type RevisionDraft = {
  buyer: ContractBuyer;
  coBuyer: ContractBuyer;
  hasCoBuyer: boolean;
  area: string;
  price: string;
  discount: string;
  reservation: string;
  initialAmount?: string;
  count: number;
  contractDate: string;
  initialDue: string;
  firstDate: string;
};

// Legacy legal/physical facts stay blank; only known accounting values are reused.
export function revisionDraft(
  sale: AdvisorSale,
  contact: Pick<Contact, "name" | "phone">,
): RevisionDraft {
  const input = sale.contract_input;
  return {
    buyer: {
      ...emptyContractBuyer,
      name: contact.name,
      phone: contact.phone ?? "",
      ...input?.buyer,
    },
    coBuyer: { ...emptyContractBuyer, ...input?.co_buyer },
    hasCoBuyer: Boolean(input?.co_buyer),
    area: input?.area_m2 ?? "",
    price: String(input?.list_price ?? sale.agreed_price),
    discount: String(input?.discount ?? 0),
    initialAmount: (input?.initial_amount ?? sale.initial_amount) == null ? undefined : String(input?.initial_amount ?? sale.initial_amount),
    reservation:
      (input?.reservation_amount ?? sale.known_reservation_amount) == null
        ? ""
        : String(input?.reservation_amount ?? sale.known_reservation_amount),
    count:
      input?.installment_count ??
      (isContractInstallmentCount(sale.installments.length)
        ? sale.installments.length
        : 0),
    contractDate:
      input?.contract_date ?? sale.import_metadata?.source_contract_date ?? "",
    initialDue: input?.initial_due_date ?? sale.initial_due_date ?? "",
    firstDate:
      input?.first_installment_date ?? sale.installments[0]?.due_date ?? "",
  };
}

export function revisionPayload(
  sale: AdvisorSale,
  draft: RevisionDraft,
): AdvisorContractInput {
  if (sale.management_status === "cancelled")
    throw new Error(
      "Este contrato está anulado en CRM y solo permite consulta.",
    );
  const manualLot = sale.contract_input?.manual_lot;
  const reference = sale.lot_reference ?? sale.contract_input?.lot_reference;
  if (!manualLot && !reference)
    throw new Error(
      "El lote no tiene referencia contractual verificada. Solicita revisión en administración.",
    );
  for (const buyer of [
    draft.buyer,
    ...(draft.hasCoBuyer ? [draft.coBuyer] : []),
  ]) {
    if (Object.values(buyer).some((value) => !value.trim()))
      throw new Error(
        "Completa y verifica todos los datos del comprador y del segundo comprador, si aplica.",
      );
  }
  if (
    !/^[0-9]{1,6}(?:\.[0-9]{1,2})?$/.test(draft.area) ||
    Number(draft.area) <= 0
  )
    throw new Error("Completa el área contractual verificada, en m².");
  validateContractDates(draft.contractDate, draft.initialDue, draft.firstDate);
  const plan = contractPlan(
    Number(draft.price),
    Number(draft.discount),
    draft.count,
    draft.firstDate,
    Number(draft.reservation),
    draft.initialAmount === undefined ? undefined : Number(draft.initialAmount),
  );
  if (
    !sale.terms_editable &&
    (((sale.contract_input?.reservation_amount ??
      sale.known_reservation_amount) != null &&
      plan.reservation_amount !==
        (sale.contract_input?.reservation_amount ??
          sale.known_reservation_amount)) ||
      plan.agreed_price !== sale.agreed_price ||
      plan.initial_amount !== sale.initial_amount ||
      draft.initialDue !== sale.initial_due_date ||
      plan.installments.length !== sale.installments.length ||
      plan.installments.some(
        (row, index) =>
          row.due_date !== sale.installments[index].due_date ||
          row.amount !== sale.installments[index].amount,
      ))
  )
    throw new Error(
      "Las condiciones financieras están bloqueadas. Deben coincidir exactamente con la venta; solicita revisión en administración.",
    );
  return {
    sale_id: sale.id,
    version: sale.version,
    buyer: { ...draft.buyer },
    co_buyer: draft.hasCoBuyer ? { ...draft.coBuyer } : null,
    ...(manualLot
      ? { manual_lot: manualLotIdentity(sale.block, sale.lot) }
      : { lot_reference: reference }),
    area_m2: draft.area,
    list_price: plan.list_price,
    discount: plan.discount,
    reservation_amount: plan.reservation_amount,
    ...(draft.initialAmount !== undefined ? { initial_amount: plan.initial_amount } : {}),
    installment_count: draft.count,
    contract_date: draft.contractDate,
    initial_due_date: draft.initialDue,
    first_installment_date: draft.firstDate,
  };
}
export function cancellationPayload(
  version: number,
  reason: string,
  confirmed: boolean,
) {
  if (!confirmed)
    throw new Error(
      "Confirma que comprendes el alcance de la anulación en CRM.",
    );
  const clean = reason.trim();
  if (clean.length < 5 || clean.length > 500)
    throw new Error("Escribe un motivo entre 5 y 500 caracteres.");
  return { version, reason: clean };
}
export function advisorError(failure: unknown) {
  const code = (failure as { code?: string })?.code;
  const messages: Record<string, string> = {
    customer_cancelled:
      "El cliente está anulado en CRM. Puedes consultar su historial y descargar documentos.",
    contract_cancelled:
      "El contrato está anulado en CRM. Puedes consultar y descargar sus documentos.",
    contract_revision_unavailable:
      "No se puede preparar esta revisión. Solicita verificación en administración.",
    sale_terms_locked:
      "Las condiciones financieras están bloqueadas por pagos o un contrato firmado.",
    contract_terms_mismatch:
      "Las condiciones deben coincidir exactamente con la venta registrada. Revisa en administración.",
    sale_version_conflict:
      "La venta cambió. Conservamos tus datos; recarga la versión actual antes de continuar.",
    contact_version_conflict:
      "El cliente cambió. Conservamos tus datos; recarga la versión actual antes de continuar.",
    idempotency_conflict:
      "La solicitud ya tiene otros datos asociados. Verifica el historial antes de volver a guardar.",
  };
  return code && messages[code]
    ? messages[code]
    : failure instanceof Error
      ? failure.message
      : "No se pudo confirmar la operación. Conservamos tus datos para reintentar.";
}
export function staleAdvisorFailure(failure: unknown) {
  return [
    "sale_version_conflict",
    "contact_version_conflict",
    "customer_cancelled",
    "contract_cancelled",
  ].includes((failure as { code?: string })?.code ?? "");
}
