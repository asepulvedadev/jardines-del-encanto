import type { LeadPeriod, LeadPeriodCounts } from "./types";
import "./lead-periods.css";

const choices: { key: LeadPeriod; label: string }[] = [
  { key: "all", label: "Todos" },
  { key: "through_nov22", label: "Hasta el 22 de noviembre" },
  { key: "from_nov23", label: "Desde el 23 de noviembre" },
];
const number = new Intl.NumberFormat("es-CO");

export function LeadPeriods({ counts, selected, pending, onSelect }: {
  counts?: LeadPeriodCounts;
  selected: LeadPeriod;
  pending: boolean;
  onSelect: (value: LeadPeriod) => void;
}) {
  const valid = counts && choices.every(({ key }) => Number.isSafeInteger(counts[key]) && counts[key] >= 0)
    && counts.all === counts.through_nov22 + counts.from_nov23;
  return <section className="crm-lead-periods" aria-label="Leads por fecha de registro" aria-busy={pending}>
    <div className="crm-lead-period-heading"><h2>Leads por período</h2><p>Fecha de registro en el CRM · 2026 · Hora de Colombia</p></div>
    {!valid ? <p role="status">Desglose por fecha no disponible. Actualiza la vista.</p> : <div className="crm-lead-period-buttons" role="group" aria-label="Seleccionar período de leads">
      {choices.map(({ key, label }) => <button key={key} type="button" aria-pressed={selected === key} disabled={pending} onClick={() => onSelect(key)}>
        <span>{label}</span><strong>{number.format(counts[key])}</strong>
        <small>{key === "through_nov22" ? "22 de noviembre incluido" : key === "from_nov23" ? "Del 23 en adelante" : "Ambos períodos"}</small>
      </button>)}
    </div>}
    {pending && <p role="status">Actualizando período…</p>}
  </section>;
}
