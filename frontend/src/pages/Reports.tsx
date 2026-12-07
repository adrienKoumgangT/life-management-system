import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { get, qs } from "../api/client";
import { useAccounts } from "../api/queries";
import type { ContactReportRow, MonthlyRow, SpendingRow } from "../api/types";
import { fmt } from "../lib/money";

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate();

function groupBy<T extends { currency: string }>(rows: T[]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(r.currency, [...(m.get(r.currency) ?? []), r]);
  return [...m];
}

export function ReportsPage() {
  const accounts = useAccounts();
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}`);
  const [y, m] = month.split("-").map(Number);
  const from = iso(y, m, 1);
  const to = iso(y, m, lastDay(y, m));
  const start = new Date(y, m - 1 - 5, 1); // six months ending with the selected one
  const trendFrom = iso(start.getFullYear(), start.getMonth() + 1, 1);

  const trend = useQuery({ queryKey: ["reports", "trend", trendFrom, to], queryFn: () => get<MonthlyRow[]>(`/finance/reports/monthly-summary${qs({ from: trendFrom, to })}`) });
  const spending = useQuery({ queryKey: ["reports", "spending", from, to], queryFn: () => get<SpendingRow[]>(`/finance/reports/spending${qs({ from, to, depth: 2 })}`) });
  const people = useQuery({ queryKey: ["reports", "people", from, to], queryFn: () => get<ContactReportRow[]>(`/finance/reports/by-contact${qs({ from, to })}`) });

  const thisMonth = trend.data?.filter((r) => r.month === from) ?? [];

  return (
    <>
      <div className="row between">
        <h1>Reports</h1>
        <label>Month<input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
      </div>
      <p className="muted">Figures are per currency; amounts in different currencies are never added together.</p>

      {thisMonth.map((r) => (
        <section className="card" key={r.currency}>
          <h2>{month} in {r.currency}</h2>
          <div className="row stats">
            <div><span className="muted">Income</span><div className="big pos">{fmt(r.income_minor, r.currency)}</div></div>
            <div><span className="muted">Spent</span><div className="big">{fmt(r.expense_minor, r.currency)}</div></div>
            <div><span className="muted">Net</span><div className={`big ${r.net_minor < 0 ? "neg" : "pos"}`}>{fmt(r.net_minor, r.currency)}</div></div>
          </div>
        </section>
      ))}
      {trend.data && thisMonth.length === 0 && <p className="muted">Nothing recorded for {month} yet.</p>}

      <section className="card">
        <h2>Where the money went</h2>
        {groupBy(spending.data ?? []).map(([cur, rows]) => {
          const max = Math.max(...rows.map((r) => r.total_minor), 1);
          return (
            <div key={cur}>
              <h3>{cur}</h3>
              {rows.map((r) => (
                <div className="barrow" key={r.category}>
                  <span className="barlabel">{(() => {
                    const label = r.category.replace(/^Expenses:?/, "") || "Expenses";
                    const id = accounts.data?.find((a) => a.full_path === r.category)?.id;
                    return id ? <Link to={`/categories/${id}`}>{label}</Link> : label;
                  })()}</span>
                  <span className="bar"><span style={{ width: `${Math.max(2, (Math.max(r.total_minor, 0) / max) * 100)}%` }} /></span>
                  <span className="num">{fmt(r.total_minor, cur)}</span>
                </div>
              ))}
            </div>
          );
        })}
        {spending.data?.length === 0 && <p className="muted">No expenses this month.</p>}
      </section>

      <section className="card">
        <h2>People and organisations</h2>
        <table>
          <thead><tr><th>Name</th><th className="num">Sent</th><th className="num">Received</th><th className="num">Transactions</th></tr></thead>
          <tbody>
            {people.data?.map((r) => (
              <tr key={`${r.contact_id}-${r.currency}`}>
                <td>{r.contact_name}</td>
                <td className="num">{r.sent_minor ? fmt(r.sent_minor, r.currency) : ""}</td>
                <td className="num">{r.received_minor ? fmt(r.received_minor, r.currency) : ""}</td>
                <td className="num">{r.tx_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {people.data?.length === 0 && <p className="muted">No transactions with a person this month.</p>}
        <p className="muted small">Sent = money leaving your asset accounts or charged to a liability. Received = money arriving in an asset account.</p>
      </section>

      <section className="card">
        <h2>Last six months</h2>
        {groupBy(trend.data ?? []).map(([cur, rows]) => (
          <div key={cur}>
            <h3>{cur}</h3>
            <table>
              <thead><tr><th>Month</th><th className="num">Income</th><th className="num">Spent</th><th className="num">Net</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.month}>
                    <td>{r.month.slice(0, 7)}</td>
                    <td className="num">{fmt(r.income_minor, cur)}</td>
                    <td className="num">{fmt(r.expense_minor, cur)}</td>
                    <td className={`num ${r.net_minor < 0 ? "neg" : "pos"}`}>{fmt(r.net_minor, cur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </section>
    </>
  );
}
