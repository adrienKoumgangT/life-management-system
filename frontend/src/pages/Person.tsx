import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { get, qs } from "../api/client";
import { useContacts } from "../api/queries";
import type { ContactTrendRow, Me, Tx } from "../api/types";
import { MonthChart } from "../components/MonthChart";
import { TxList } from "../components/TxList";
import { fmt } from "../lib/money";
import { lastMonths } from "../lib/months";
import { COLORS, pickCurrency, seriesFor, sum, type Series } from "../lib/trends";

const WINDOWS = [6, 12, 24];

export function PersonPage({ me }: { me: Me }) {
  const { id = "" } = useParams();
  const [n, setN] = useState(12);
  const [chosen, setChosen] = useState<string>();
  const contacts = useContacts(true);
  const contact = contacts.data?.find((c) => c.id === id);
  const trend = useQuery({ queryKey: ["reports", "contact-trend", id], queryFn: () => get<ContactTrendRow[]>(`/finance/reports/contact-trend${qs({ contact_id: id })}`), enabled: !!id });
  const txs = useQuery({ queryKey: ["tx", "person", id], queryFn: () => get<Tx[]>(`/finance/transactions${qs({ contact_id: id, limit: 15 })}`), enabled: !!id });

  const base = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const currencies = [...new Set((trend.data ?? []).map((r) => r.currency))];
  const currency = pickCurrency(currencies, base, chosen);
  const months = useMemo(() => lastMonths(n), [n]);

  const sent = seriesFor(trend.data, currency, months, (r) => r.sent_minor);
  const received = seriesFor(trend.data, currency, months, (r) => r.received_minor);
  const series: Series[] = [
    { key: "received", label: "Received from them", color: COLORS.income, values: received },
    { key: "sent", label: "Sent to them", color: COLORS.spent, values: sent },
  ];
  const rows = (trend.data ?? []).filter((r) => r.currency === currency);
  const totalSent = sum(rows.map((r) => r.sent_minor));
  const totalReceived = sum(rows.map((r) => r.received_minor));
  const first = rows[0]?.month.slice(0, 7);

  return (
    <>
      <p><Link to="/contacts">← People</Link></p>
      <div className="row between">
        <h1>{contact?.name ?? "Person"}</h1>
        <div className="row">
          {currencies.length > 1 && (
            <select value={currency} onChange={(e) => setChosen(e.target.value)} aria-label="Currency">{currencies.map((c) => <option key={c}>{c}</option>)}</select>
          )}
          <div className="seg" role="tablist">
            {WINDOWS.map((w) => <button key={w} type="button" className={n === w ? "on" : ""} onClick={() => setN(w)}>{w} months</button>)}
          </div>
        </div>
      </div>
      {contact && (
        <p className="muted">
          {contact.kind === "person" ? "Person" : "Organisation"}
          {[contact.email, contact.phone].filter(Boolean).map((x) => ` · ${x}`).join("")}
          {contact.archived_at && " · archived"}
          {contact.notes && <><br />{contact.notes}</>}
        </p>
      )}

      <section className="card">
        <div className="row stats">
          <div><span className="muted">Sent, all time</span><div className="big">{fmt(totalSent, currency)}</div></div>
          <div><span className="muted">Received, all time</span><div className="big pos">{fmt(totalReceived, currency)}</div></div>
          <div><span className="muted">Balance</span><div className={`big ${totalReceived - totalSent < 0 ? "neg" : "pos"}`}>{fmt(totalReceived - totalSent, currency)}</div></div>
          <div><span className="muted">Last {n} months</span><div className="big">{fmt(sum(sent), currency)} <span className="muted small">sent</span></div></div>
        </div>
        {first && <p className="muted small">Activity since {first}. “Sent” is money leaving your accounts in transactions with this person; “received” is money arriving.</p>}
      </section>

      <section className="card">
        <h2>Sent and received per month</h2>
        {trend.isSuccess && rows.length === 0
          ? <p className="muted">No money sent to or received from this person yet. Choose them as the person when you record or import a transaction.</p>
          : <MonthChart months={months} series={series} currency={currency} ariaLabel="Money sent to and received from this person per month" />}
      </section>

      <section className="card">
        <div className="row between"><h2>Latest transactions</h2><Link to={`/transactions?contact=${id}`}>All transactions →</Link></div>
        {txs.data && txs.data.length > 0 ? <TxList rows={txs.data} /> : <p className="muted">No transactions with this person.</p>}
      </section>
    </>
  );
}
