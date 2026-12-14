"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icon";
import { parseContractMetrics, type ContractMetrics } from "./contract-metrics-model";
import "./contract-metrics-panel.css";

const number = (value: number) => value.toLocaleString("es-CO");
const dateLabel = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString("es-CO", { day: "numeric", month: "short", timeZone: "America/Bogota" });

export function ContractMetricsSummary({ data, loading, error, onRetry, onOpen }: {
  data: ContractMetrics | null; loading: boolean; error: string; onRetry: () => void; onOpen: () => void;
}) {
  const max = Math.max(1, ...(data?.daily.map((day) => day.count) ?? []));
  return <section className="crm-panel crm-contract-metrics" aria-labelledby="contract-metrics-title" aria-busy={loading}>
    <div className="crm-contract-metrics-heading">
      <div><h2 id="contract-metrics-title"><Icon name="document" size={20} />Contratos creados</h2><p>Todo el proyecto · Independiente de los filtros de leads</p></div>
      <button className="crm-button crm-button-secondary" onClick={onOpen}>Ver contratos<Icon name="arrow" size={16} /></button>
    </div>
    {error && <div className="crm-contract-metrics-error" role="alert"><span>{error}{data && " Se muestran los últimos datos disponibles."}</span><button className="crm-button crm-button-secondary" onClick={onRetry} disabled={loading}>Reintentar</button></div>}
    {!data && <p role="status">{loading ? "Cargando contratos…" : "Métricas no disponibles."}</p>}
    {data && <>
      <div className="crm-contract-metrics-body">
        <dl className="crm-contract-metrics-kpis">
          <div className="crm-contract-metrics-total"><dt>Total creados</dt><dd>{number(data.total)}</dd></div>
          <div><dt>Hoy</dt><dd>{number(data.today)}</dd></div>
          <div><dt>Últimos 7 días</dt><dd>{number(data.last_7_days)}</dd></div>
        </dl>
        <div className="crm-contract-metrics-chart"><h3>Nuevos contratos por día</h3>
          <ol aria-label="Contratos creados por día, últimos siete días">{data.daily.map((day) => <li key={day.date}>
            <strong>{number(day.count)}</strong><div className="crm-contract-metrics-bar" aria-hidden="true"><span style={{ height: `${100 * day.count / max}%` }} /></div><time dateTime={day.date}>{dateLabel(day.date)}</time>
          </li>)}</ol>
          {!data.last_7_days && <p>Sin contratos nuevos en estos 7 días.</p>}
        </div>
      </div>
      <div className="crm-contract-metrics-footer"><span>Un contrato por lote con documento guardado; las versiones no se duplican. Incluye {number(data.archived)} archivados. No incluye eliminados.</span><time dateTime={data.updated_at}>Actualizado {new Date(data.updated_at).toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", timeZone: data.timezone })} · Colombia</time></div>
    </>}
  </section>;
}

export function ContractMetricsPanel({ onOpen }: { onOpen: () => void }) {
  const router = useRouter();
  const [data, setData] = useState<ContractMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const run = ++generation.current;
    let busy = false;
    let controller: AbortController | null = null;
    const load = async () => {
      if (busy || document.visibilityState === "hidden") return;
      busy = true;
      const current = new AbortController();
      controller = current;
      const timeout = window.setTimeout(() => current.abort(), 25_000);
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/crm/contracts/summary", { credentials: "same-origin", cache: "no-store", signal: current.signal });
        if (run !== generation.current) return;
        if (response.status === 401) { router.replace("/login"); return; }
        if (!response.ok) throw new Error("Contract metrics request failed");
        const summary = parseContractMetrics(await response.json());
        if (run === generation.current) setData(summary);
      } catch {
        if (run === generation.current) setError("No se pudieron actualizar los contratos.");
      } finally {
        window.clearTimeout(timeout);
        busy = false;
        if (run === generation.current) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { generation.current++; controller?.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [attempt, router]);
  return <ContractMetricsSummary data={data} loading={loading} error={error} onRetry={() => setAttempt((value) => value + 1)} onOpen={onOpen} />;
}
