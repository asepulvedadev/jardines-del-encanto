import type { FairCampaign, FairCampaignCounts } from "./types";
import "./lead-periods.css";

const choices: { key: FairCampaign; label: string; detail: string }[] = [
  { key: "all", label: "Todas las campañas", detail: "Histórico y pasadía · Sin duplicar leads" },
  { key: "soacha_2026", label: "Feria Soacha", detail: "Leads hasta el 29 de noviembre de 2026" },
  { key: "kennedy_2026_12_06", label: "Feria Kennedy", detail: "Campaña anterior · Feria 6 de diciembre" },
  { key: "suba_2026_12_13", label: "Feria Suba", detail: "Campaña anterior · Feria 13 de diciembre" },
  { key: "pasadia_2026_12_20", label: "Pasadía Acacías", detail: "Nueva campaña · 20 de diciembre" },
];

export function FairCampaigns({ counts, selected, pending, onSelect }: {
  counts?: FairCampaignCounts;
  selected: FairCampaign;
  pending: boolean;
  onSelect: (value: FairCampaign) => void;
}) {
  const valid = counts && choices.every(({ key }) => Number.isSafeInteger(counts[key]) && counts[key] >= 0)
    && counts.all === choices.reduce((total, { key }) => total + (key === "all" ? 0 : counts[key]), 0);
  return <section className="crm-lead-periods" aria-label="Campañas por feria" aria-busy={pending}>
    <div className="crm-lead-period-heading"><h2>Campañas por feria</h2><p>Clientes aparte. El origen Meta, TikTok o template se conserva.</p></div>
    {!valid ? <p role="status">Desglose por feria no disponible. Actualiza la vista.</p> :
      <div className="crm-lead-period-buttons" role="group" aria-label="Seleccionar campaña por feria">
        {choices.map(({ key, label, detail }) => <button key={key} type="button" aria-pressed={selected === key} disabled={pending} onClick={() => onSelect(key)}>
          <span>{label}</span><strong>{counts[key].toLocaleString("es-CO")}</strong><small>{detail}</small>
        </button>)}
      </div>}
  </section>;
}
