export type ContractMetrics = {
  total: number;
  today: number;
  last_7_days: number;
  archived: number;
  timezone: "America/Bogota";
  updated_at: string;
  daily: { date: string; count: number }[];
};

export function parseContractMetrics(value: unknown): ContractMetrics {
  const data = value as ContractMetrics;
  const count = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
  if (!data || ![data.total, data.today, data.last_7_days, data.archived].every(count)
    || data.timezone !== "America/Bogota" || typeof data.updated_at !== "string"
    || !Number.isFinite(Date.parse(data.updated_at)) || !Array.isArray(data.daily) || data.daily.length !== 7) {
    throw new Error("Invalid contract metrics");
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: data.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(data.updated_at));
  const end = Date.parse(`${today}T12:00:00Z`);
  data.daily.forEach((day, i) => {
    const expected = new Date(end - (6 - i) * 86_400_000).toISOString().slice(0, 10);
    if (!day || day.date !== expected || !count(day.count)) throw new Error("Invalid contract timeline");
  });
  if (data.today !== data.daily[6].count || data.last_7_days !== data.daily.reduce((sum, day) => sum + day.count, 0)
    || data.last_7_days > data.total || data.archived > data.total) throw new Error("Invalid contract totals");
  return data;
}
