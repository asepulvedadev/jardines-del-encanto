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
