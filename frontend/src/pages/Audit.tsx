import { useQuery } from "@tanstack/react-query";
import { get } from "../api/client";
import type { AuditRow } from "../api/types";

export function AuditPage() {
  const rows = useQuery({ queryKey: ["audit"], queryFn: () => get<AuditRow[]>("/audit-events?limit=100") });
  return (
    <>
      <h1>Audit log</h1>
      <section className="card">
        {rows.error && <p className="error">{rows.error.message}</p>}
        <table>
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>IP</th><th>Details</th></tr></thead>
          <tbody>
            {rows.data?.map((r) => (
              <tr key={r.id}>
                <td className="muted nowrap">{new Date(r.occurred_at).toLocaleString()}</td>
                <td>{r.actor_email ?? "system"}</td>
                <td><code>{r.action}</code></td>
                <td className="muted">{r.ip ?? ""}</td>
                <td className="muted">{r.metadata && Object.keys(r.metadata).length ? JSON.stringify(r.metadata) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
