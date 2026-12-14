import type { CustomerDirectoryEntry, InstallmentInput, Sale, SaleTerms } from "./sales-types";
import type { Contact } from "./types";

const maximum = 1_000_000_000_000;
const validMoney = (value: number) =>
  Number.isSafeInteger(value) && value > 0 && value <= maximum;
export function parseMoney(value: string): number {
  if (!/^\d+$/.test(value) || !validMoney(Number(value)))
    throw new Error(
      "Ingresa un valor entero en COP, sin puntos ni comas, entre 1 y 1.000.000.000.000.",
    );
  return Number(value);
}
export function calendarDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !value.startsWith("0000-") &&
    Number.isFinite(Date.parse(`${value}T12:00:00Z`)) &&
    new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value
  );
}
export function colombiaToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return ["year", "month", "day"]
    .map((key) => parts.find((part) => part.type === key)!.value)
    .join("-");
}
export function validateTerms(
  price: number,
  initial: number,
  due: string,
  installments: InstallmentInput[],
): string {
  if (!validMoney(price) || !validMoney(initial) || initial > price)
    return "El precio y la inicial deben ser enteros positivos; la inicial no puede superar el precio.";
  if (
    !calendarDate(due) ||
    installments.some((item) => !calendarDate(item.due_date))
  )
    return "Revisa las fechas de vencimiento.";
  if (installments.some((item) => !validMoney(item.amount)))
    return "Cada cuota debe tener un valor entero positivo en COP.";
  if (
    initial + installments.reduce((sum, item) => sum + item.amount, 0) !==
    price
  )
    return "La inicial más las cuotas debe coincidir exactamente con el precio acordado.";
  return "";
}
export function monthlySchedule(
  balance: number,
  count: number,
  firstDate: string,
): InstallmentInput[] {
  if (
    !validMoney(balance) ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 360 ||
    count > balance ||
    !calendarDate(firstDate)
  )
    throw new Error(
      "Indica un saldo positivo, de 1 a 360 cuotas y una fecha válida. Cada cuota debe ser al menos de 1 COP.",
    );
  const start = new Date(`${firstDate}T12:00:00Z`);
  const day = start.getUTCDate();
  const base = Math.floor(balance / count),
    remainder = balance % count;
  return Array.from({ length: count }, (_, index) => {
    const target = new Date(start);
    target.setUTCDate(1);
    target.setUTCMonth(start.getUTCMonth() + index);
    const end = new Date(target);
    end.setUTCMonth(end.getUTCMonth() + 1);
    end.setUTCDate(0);
    const lastDay = end.getUTCDate();
    target.setUTCDate(Math.min(day, lastDay));
    if (target.getUTCFullYear() > 9999)
      throw new Error("El plan supera el rango de fechas permitido.");
    return {
      amount: base + (index < remainder ? 1 : 0),
      due_date: target.toISOString().slice(0, 10),
    };
  });
}
export function validatePayment(
  amount: number,
  paidOn: string,
  balance: number,
  today = colombiaToday(),
): string {
  if (!validMoney(amount) || amount > balance)
    return "El abono debe ser positivo y no superar el saldo del concepto elegido.";
  if (!calendarDate(paidOn) || paidOn > today)
    return "La fecha del pago debe ser válida y no puede estar en el futuro.";
  return "";
}
export function documentError(file: { size: number; type: string }): string {
  if (file.size <= 0 || file.size > 5 * 1024 * 1024)
    return "El archivo debe tener contenido y pesar máximo 5 MiB.";
  if (!["application/pdf", "image/png", "image/jpeg"].includes(file.type))
    return "Solo se admiten PDF, PNG o JPEG.";
  return "";
}
export const moneyLabel = (value: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value);
export const dateLabel = (value: string) =>
  new Intl.DateTimeFormat("es-CO", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "America/Bogota",
  }).format(new Date(value.length === 10 ? `${value}T12:00:00Z` : value));

export function retryIdentity(
  cached: unknown,
  fingerprint: string,
  createId: () => string,
): { fingerprint: string; id: string } {
  if (
    cached &&
    typeof cached === "object" &&
    "fingerprint" in cached &&
    cached.fingerprint === fingerprint &&
    "id" in cached &&
    typeof cached.id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      cached.id,
    )
  ) {
    return { fingerprint, id: cached.id };
  }
  return { fingerprint, id: createId() };
}

// Optimistic concurrency metadata is not part of the business operation identity.
export function mutationIntent(payload: Record<string, unknown>): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(payload).filter(
        ([key]) => key !== "version" && key !== "request_id",
      ),
    ),
  );
}


export function customerName(customer: Pick<CustomerDirectoryEntry, "contact" | "profile" | "owner_names">): string {
  return customer.profile?.display_name?.trim() || customer.owner_names?.join(" / ") || customer.contact.name;
}
export function customerLedgerContact(customer: Pick<CustomerDirectoryEntry, "contact" | "profile" | "owner_names">): Contact {
  return { ...customer.contact, name: customerName(customer) };
}
export function customerProfilePayload(contact: Contact, name: string, phone: string, notes: string) {
  if (!name.trim() || name.trim().length > 120) throw new Error("Indica el nombre completo del cliente (máximo 120 caracteres).");
  if (notes.length > 2000) throw new Error("Las notas deben tener máximo 2000 caracteres.");
  return { version: contact.version, name: name.trim(), phone: phone.trim() || null, notes: notes.trim() };
}
export function collectionRatio(summary: { paid_total: number; agreed_total: number }): number | null {
  return summary.agreed_total > 0 ? summary.paid_total / summary.agreed_total : null;
}
export function completionTermsPayload(sale: Sale, terms: SaleTerms, openingConfirmed: boolean) {
  if (!openingConfirmed) throw new Error("Confirma que los abonos anteriores corresponden a la inicial.");
  if (terms.agreed_price !== sale.agreed_price) throw new Error("El precio acordado del lote no se puede modificar aquí.");
  const invalid = validateTerms(terms.agreed_price, terms.initial_amount, terms.initial_due_date, terms.installments);
  if (invalid) throw new Error(invalid);
  if ((sale.opening_paid ?? 0) > terms.initial_amount) throw new Error("La inicial no puede ser menor que los abonos anteriores recibidos.");
  return { ...terms, version: sale.version, opening_initial_confirmed: true };
}
