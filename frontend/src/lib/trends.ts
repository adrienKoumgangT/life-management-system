import type { MonthlyRow } from "../api/types";

export interface Series {
  key: string;
  label: string;
  color: string;
  /** One value per month, in minor units. */
  values: number[];
  kind?: "bar" | "line";
  dashed?: boolean;
}

export const COLORS = { income: "var(--income)", spent: "var(--spent)", net: "var(--net)", other: "var(--c-other)" };
export const PALETTE = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)"];

export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
export const mean = (a: number[]) => (a.length ? Math.round(sum(a) / a.length) : 0);
/** Complete months only: the current month is still running and would pull averages down. */
export const completed = (a: number[]) => a.slice(0, -1);

/** One value per month key (missing months are 0), for one currency. */
export function seriesFor<T extends { month: string; currency: string }>(rows: T[] | undefined, currency: string, months: string[], pick: (r: T) => number): number[] {
  const m = new Map<string, number>();
  for (const r of rows ?? []) {
    if (r.currency !== currency) continue;
    const k = r.month.slice(0, 7);
    m.set(k, (m.get(k) ?? 0) + pick(r));
  }
  return months.map((k) => m.get(k) ?? 0);
}

export function pickCurrency(available: string[], base: string, chosen?: string): string {
  if (chosen && available.includes(chosen)) return chosen;
  if (available.includes(base)) return base;
  return available[0] ?? base;
}

export function incomeSpentSeries(rows: MonthlyRow[] | undefined, months: string[], currency: string): Series[] {
  const income = seriesFor(rows, currency, months, (r) => r.income_minor);
  const spent = seriesFor(rows, currency, months, (r) => r.expense_minor);
  return [
    { key: "income", label: "Income", color: COLORS.income, values: income },
    { key: "spent", label: "Spent", color: COLORS.spent, values: spent },
    { key: "net", label: "Net", color: COLORS.net, values: income.map((v, i) => v - spent[i]), kind: "line" },
  ];
}
