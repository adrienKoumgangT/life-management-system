import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { get, qs } from "../api/client";
import { useAccounts } from "../api/queries";
import type { RegisterRow } from "../api/types";
import { natural } from "../lib/accounts";
import { fmt } from "../lib/money";

export function RegisterPage() {
  const { id = "" } = useParams();
  const accounts = useAccounts();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const account = accounts.data?.find((a) => a.id === id);
  const rows = useQuery({
    queryKey: ["register", id, from, to],
    queryFn: () => get<RegisterRow[]>(`/finance/accounts/${id}/register${qs({ children: true, limit: 500, from, to })}`),
    enabled: !!id,
  });
  const kind = account?.kind ?? "asset";

  return (
    <>
      <p><Link to="/accounts">← Accounts</Link></p>
      <h1>{account?.full_path ?? "Account"}</h1>
      <div className="card row">
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <section className="card">
        {rows.error && <p className="error">{rows.error.message}</p>}
        <table>
          <thead><tr><th>Date</th><th>Description</th><th>Other side</th><th className="num">Amount</th><th className="num">Balance</th></tr></thead>
          <tbody>
            {rows.data?.map((r, i) => {
              const amount = natural(kind, r.amount_minor);
              return (
                <tr key={`${r.transaction_id}-${i}`}>
                  <td className="nowrap">{r.booking_date}</td>
                  <td>
                    {r.description}
                    {(r.payee_name || r.contact_name) && <div className="muted small">{[r.payee_name, r.contact_name && `to/from ${r.contact_name}`].filter(Boolean).join(" · ")}</div>}
                  </td>
                  <td className="muted small">{r.counter_accounts}</td>
                  <td className={`num ${amount < 0 ? "neg" : "pos"}`}>{fmt(amount, r.currency)}</td>
                  <td className="num">{fmt(natural(kind, r.balance_minor), r.currency)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.data?.length === 0 && <p className="muted">No transactions in this period.</p>}
        <p className="muted small">Newest first. The balance is the running total after each line, per currency.</p>
      </section>
    </>
  );
}
