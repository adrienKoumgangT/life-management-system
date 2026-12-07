import type { Tx } from "../api/types";
import { headline } from "../lib/tx";

/** Compact read-only list of transactions. */
export function TxList({ rows }: { rows: Tx[] }) {
  return (
    <table>
      <thead><tr><th>Date</th><th>Description</th><th>Accounts</th><th className="num">Amount</th></tr></thead>
      <tbody>
        {rows.map((t) => (
          <tr key={t.id}>
            <td className="nowrap">{t.booking_date}</td>
            <td>
              <strong>{t.description}</strong>
              <div className="muted small">
                {[t.payee_name, t.contact_name && `person: ${t.contact_name}`].filter(Boolean).join(" · ")}
                {t.tags.map((x) => <span key={x} className="tag">{x}</span>)}
              </div>
            </td>
            <td className="small">{t.postings.map((p, i) => <div key={i} className="muted">{p.account_path}</div>)}</td>
            <td className="num nowrap">{headline(t)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
