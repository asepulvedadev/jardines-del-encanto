export const pasadia = {
  date: "2026-12-20",
  dateLabel: "Domingo 20 de diciembre de 2026",
  place: "Acacías, Meta",
  withTransport: 80_000,
  withoutTransport: 40_000,
  maxAttendees: 50,
  closesAt: "2026-12-21T00:00:00-05:00",
} as const;

export function pasadiaTotal(withTransport: number, withoutTransport: number) {
  return withTransport * pasadia.withTransport + withoutTransport * pasadia.withoutTransport;
}

export function eventMoney(amount: number) {
  return "$" + new Intl.NumberFormat("es-CO", { useGrouping: "always" }).format(amount);
}

export type PasadiaCoupon = {
  code: string;
  paid: boolean;
  total: number;
  with_transport: number;
  without_transport: number;
};

export const couponCodePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPasadiaCoupon(value: unknown): value is PasadiaCoupon {
  if (!value || typeof value !== "object") return false;
  const { code, paid, total, with_transport, without_transport } = value as Partial<PasadiaCoupon>;
  if (typeof code !== "string" || !couponCodePattern.test(code) || typeof paid !== "boolean"
    || typeof with_transport !== "number" || typeof without_transport !== "number"
    || !Number.isInteger(with_transport) || !Number.isInteger(without_transport)
    || with_transport < 0 || without_transport < 0) return false;
  const quantity = with_transport + without_transport;
  return quantity >= 1 && quantity <= pasadia.maxAttendees
    && total === pasadiaTotal(with_transport, without_transport);
}
