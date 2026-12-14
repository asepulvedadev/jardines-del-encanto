import { calendarDate } from "./sales-model";

export type ContractBuyer = {
  name: string;
  document_number: string;
  document_city: string;
  phone: string;
  address: string;
  civil_status: string;
};
export type WizardDetails = {
  buyer: ContractBuyer;
  lot: string;
  manualLot?: { block: string; lot: string };
  area: string;
  price: string;
  discount: string;
  reservation?: string;
  initialAmount?: string;
  count: number;
  contractDate: string;
  initialDue: string;
  firstDate: string;
};
export const emptyContractBuyer: ContractBuyer = {
  name: "",
  document_number: "",
  document_city: "",
  phone: "",
  address: "",
  civil_status: "",
};
export function manualLotIdentity(block: string, lot: string) {
  function canonical(value: string) {
    const clean = value
      .replace(/\s+/g, "")
      .toUpperCase()
      .replace(/[0-9]+/g, (digits) => digits.replace(/^0+(?=\d)/, ""));
    if (value.length > 64 || clean.length > 32 || !/^[A-Z0-9-]+$/.test(clean))
      throw new Error(
        "Escribe una manzana y un lote válidos, con letras, números o guiones.",
      );
    return clean;
  }
  return { block: canonical(block), lot: canonical(lot) };
}

export function validateContractDates(contractDate: string, initialDue: string, firstDate: string) {
  if (![contractDate, initialDue, firstDate].every(calendarDate))
    throw new Error("Completa las fechas contractuales con fechas válidas.");
  if (initialDue < contractDate)
    throw new Error("La fecha de pago de la inicial no puede ser anterior al contrato.");
  if (firstDate <= initialDue)
    throw new Error("La primera cuota debe ser posterior al vencimiento de la inicial.");
}

export function wizardPayload(value: WizardDetails) {
  validateContractDates(value.contractDate, value.initialDue, value.firstDate);
  if (
    !/^[0-9]{1,6}(?:\.[0-9]{1,2})?$/.test(value.area.trim()) ||
    Number(value.area) <= 0
  )
    throw new Error("Completa el área contractual verificada, en m².");
  return {
    buyer: value.buyer,
    ...(value.manualLot
      ? {
          manual_lot: manualLotIdentity(value.manualLot.block, value.manualLot.lot),
        }
      : { lot_reference: value.lot }),
    area_m2: value.area.trim(),
    list_price: Number(value.price),
    discount: Number(value.discount),
    ...(value.initialAmount !== undefined ? { initial_amount: Number(value.initialAmount) } : {}),
    reservation_amount: Number(value.reservation ?? "500000"),
    installment_count: value.count,
    contract_date: value.contractDate,
    initial_due_date: value.initialDue,
    first_installment_date: value.firstDate,
  };
}

export function dateAfterDays(value: string, days: number): string {
  if (!calendarDate(value)) throw new Error("Revisa la fecha de separación.");
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  if (date.getUTCFullYear() > 9999)
    throw new Error("La fecha supera el rango permitido.");
  return date.toISOString().slice(0, 10);
}
export function initialDeadline(value: string): string {
  return dateAfterDays(value, 20);
}
export function initialPaymentSummary(
  initial: number,
  amount: number,
  reservation = 500000,
) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > initial)
    throw new Error(
      "El pago debe ser positivo y no superar la inicial acordada.",
    );
  return {
    amount,
    balance: initial - amount,
    label:
      amount === initial
        ? "Inicial completa"
        : amount === reservation
          ? "Separación incluida en la inicial"
          : "Abono a la inicial",
  };
}
