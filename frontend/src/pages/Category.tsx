import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { get, qs } from "../api/client";
import { useAccounts } from "../api/queries";
import type { CategoryBreakdownRow, CategoryTrendRow, Me, MonthlyRow, Tx } from "../api/types";
import { MonthChart } from "../components/MonthChart";
import { TxList } from "../components/TxList";
import { fmt } from "../lib/money";
import { lastMonths, monthEnd, monthLabel, monthStart } from "../lib/months";
import { COLORS, completed, mean, pickCurrency, seriesFor, sum, type Series } from "../lib/trends";

const WINDOWS = [6, 12, 24];

export function CategoryPage({ me }: { me: Me }) {
  const { id = "" } = useParams();
  const [n, setN] = useState(12);
  const [chosen, setChosen] = useState<string>();
  const accounts = useAccounts();
  const account = accounts.data?.find((a) => a.id === id);
  const all = useMemo(() => lastMonths(24), []);
  const from = monthStart(all[0]);
  const to = monthEnd(all[all.length - 1]);
  const months = all.slice(all.length - n);

  const trend = useQuery({ queryKey: ["reports", "cat-trend", id, from, to], queryFn: () => get<CategoryTrendRow[]>(`/finance/reports/category-trend${qs({ account_id: id, from, to })}`), enabled: !!id });
  const breakdown = useQuery({
    queryKey: ["reports", "cat-breakdown", id, months[0], to],
    queryFn: () => get<CategoryBreakdownRow[]>(`/finance/reports/category-breakdown${qs({ account_id: id, from: monthStart(months[0]), to })}`),
    enabled: !!id,
  });
  const summary = useQuery({ queryKey: ["reports", "trend-summary", from, to], queryFn: () => get<MonthlyRow[]>(`/finance/reports/monthly-summary${qs({ from, to })}`) });
  const txs = useQuery({ queryKey: ["tx", "category", id], queryFn: () => get<Tx[]>(`/finance/transactions${qs({ account_id: id, limit: 15 })}`), enabled: !!id });

  const base = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const currencies = [...new Set((trend.data ?? []).map((r) => r.currency))];
  const currency = pickCurrency(currencies, base, chosen);
  const values = seriesFor(trend.data, currency, months, (r) => r.total_minor);
  const done = completed(values);
  const average = mean(done);
  const series: Series[] = [
    { key: "total", label: account?.name ?? "Total", color: account?.kind === "income" ? COLORS.income : COLORS.spent, values },
    { key: "avg", label: "Average (complete months)", color: COLORS.net, values: months.map(() => average), kind: "line", dashed: true },
  ];
  const peak = values.reduce((best, v, i) => (v > values[best] ? i : best), 0);
  const total = sum(values);

  // Share of all spending (or of all income) over the same months.
  const spentTotal = sum(seriesFor(summary.data, currency, months, (r) => r.expense_minor));
  const incomeTotal = sum(seriesFor(summary.data, currency, months, (r) => r.income_minor));
  const denominator = account?.kind === "expense" ? spentTotal : account?.kind === "income" ? incomeTotal : 0;

  const idOf = (path: string) => accounts.data?.find((a) => a.full_path === path)?.id;
  const parent = account?.parent_id ? accounts.data?.find((a) => a.id === account.parent_id) : undefined;
  const parts = (breakdown.data ?? []).filter((r) => r.currency === currency);
  const biggest = Math.max(...parts.map((r) => r.total_minor), 1);

  if (accounts.isSuccess && !account) return <p className="error">That category does not exist. <Link to="/accounts">Back to accounts</Link></p>;

  return (
    <>
      <p>{parent ? <Link to={`/categories/${parent.id}`}>← {parent.full_path}</Link> : <Link to="/trends">← Trends</Link>}</p>
      <div className="row between">
        <h1>{account?.full_path ?? "Category"}</h1>
        <div className="row">
          {currencies.length > 1 && (
            <select value={currency} onChange={(e) => setChosen(e.target.value)} aria-label="Currency">{currencies.map((c) => <option key={c}>{c}</option>)}</select>
          )}
          <div className="seg" role="tablist">
            {WINDOWS.map((w) => <button key={w} type="button" className={n === w ? "on" : ""} onClick={() => setN(w)}>{w} months</button>)}
          </div>
        </div>
      </div>
      <p className="muted">Includes everything in its sub-categories. Figures are in {currency}.</p>

      <section className="card">
        <div className="row stats">
          <div><span className="muted">This month so far</span><div className="big">{fmt(values[values.length - 1] ?? 0, currency)}</div></div>
          <div><span className="muted">Average per month</span><div className="big">{fmt(average, currency)}</div></div>
          <div><span className="muted">Highest month</span><div className="big">{fmt(values[peak] ?? 0, currency)} <span className="muted small">{values[peak] ? monthLabel(months[peak]) : ""}</span></div></div>
          <div><span className="muted">{denominator > 0 ? `Share of ${account?.kind === "income" ? "income" : "spending"}` : `Last ${n} months`}</span>
            <div className="big">{denominator > 0 ? `${Math.round((total / denominator) * 100)}%` : fmt(total, currency)}</div></div>
        </div>
      </section>

      <section className="card">
        <h2>Month by month</h2>
        <MonthChart months={months} series={series} currency={currency} ariaLabel={`${account?.full_path ?? "Category"} per month`} />
      </section>

      {parts.length > 1 && (
        <section className="card">
          <h2>What it is made of (last {n} months)</h2>
          {parts.map((r) => {
            const child = idOf(r.child_path);
            const label = r.child_path === account?.full_path ? "(booked directly here)" : r.child_path.slice((account?.full_path.length ?? 0) + 1);
            return (
              <div className="barrow" key={r.child_path}>
                <span className="barlabel">{child && child !== id ? <Link to={`/categories/${child}`}>{label}</Link> : label}</span>
                <span className="bar"><span style={{ width: `${Math.max(2, (Math.max(r.total_minor, 0) / biggest) * 100)}%` }} /></span>
                <span className="num">{fmt(r.total_minor, currency)}</span>
              </div>
            );
          })}
        </section>
      )}

      <section className="card">
        <div className="row between"><h2>Latest transactions</h2><Link to={`/transactions?account=${id}`}>All transactions →</Link></div>
        {txs.data && txs.data.length > 0 ? <TxList rows={txs.data} /> : <p className="muted">No transactions in this category.</p>}
      </section>
    </>
  );
}
