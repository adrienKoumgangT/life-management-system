import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { del, get, patch } from "../api/client";
import { useAccounts, useContacts, usePayees } from "../api/queries";
import type { ImportRule, Me } from "../api/types";
import { RuleForm } from "../components/RuleForm";
import { explain } from "../lib/errors";
import { fmt } from "../lib/money";

export function RulesPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const accounts = useAccounts();
  const payees = usePayees();
  const contacts = useContacts();
  const rules = useQuery({ queryKey: ["rules"], queryFn: () => get<ImportRule[]>("/finance/rules") });
  const [editing, setEditing] = useState<ImportRule | "new" | null>(null);
  const canRun = me.permissions.includes("finance:import:run");
  const currency = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const refresh = () => qc.invalidateQueries({ queryKey: ["rules"] });
  const remove = useMutation({ mutationFn: (id: string) => del(`/finance/rules/${id}`), onSuccess: refresh });
  const toggle = useMutation({
    mutationFn: (r: ImportRule) => patch(`/finance/rules/${r.id}`, { name: r.name, priority: r.priority, active: !r.active, conditions: r.conditions, actions: r.actions }),
    onSuccess: refresh,
  });

  const accountName = (id?: string | null) => accounts.data?.find((a) => a.id === id)?.full_path;
  const when = (r: ImportRule) => {
    const c = r.conditions;
    const parts = [
      c.contains.length ? `contains ${c.contains.map((x) => `“${x}”`).join(" and ")}` : "",
      c.contains_any.length ? `any of ${c.contains_any.map((x) => `“${x}”`).join(", ")}` : "",
      c.regex ? `matches /${c.regex}/` : "",
      c.direction === "in" ? "money in" : c.direction === "out" ? "money out" : "",
      c.amount_min_minor != null ? `from ${fmt(c.amount_min_minor, currency)}` : "",
      c.amount_max_minor != null ? `up to ${fmt(c.amount_max_minor, currency)}` : "",
    ].filter(Boolean);
    return parts.join(", ");
  };
  const then = (r: ImportRule) => {
    const a = r.actions;
    return [
      accountName(a.category_account_id),
      a.payee_id ? `payee ${payees.data?.find((p) => p.id === a.payee_id)?.name ?? ""}` : "",
      a.contact_id ? `person ${contacts.data?.find((c) => c.id === a.contact_id)?.name ?? ""}` : "",
      a.tags.length ? `tags ${a.tags.join(" ")}` : "",
      a.description ? `description “${a.description}”` : "",
    ].filter(Boolean).join(" · ");
  };

  return (
    <>
      <div className="row between">
        <h1>Categorisation rules</h1>
        {canRun && <button onClick={() => setEditing("new")}>New rule</button>}
      </div>
      <p className="muted">Rules decide the category of imported statement lines. They run in priority order and the first match wins. Lines no rule matches get the category you used for the same shop before.</p>
      {(remove.error ?? toggle.error) && <p className="error">{explain(remove.error ?? toggle.error)}</p>}
      <section className="card">
        <table>
          <thead><tr><th>Priority</th><th>Name</th><th>When</th><th>Then</th><th /></tr></thead>
          <tbody>
            {rules.data?.map((r) => (
              <tr key={r.id} className={r.active ? undefined : "dim"}>
                <td>{r.priority}</td>
                <td><strong>{r.name}</strong></td>
                <td className="small">{when(r)}</td>
                <td className="small muted">{then(r)}</td>
                <td className="end nowrap">
                  {canRun && <>
                    <button className="ghost" onClick={() => toggle.mutate(r)}>{r.active ? "Turn off" : "Turn on"}</button>
                    <button className="ghost" onClick={() => setEditing(r)}>Edit</button>
                    <button className="ghost danger" onClick={() => window.confirm(`Delete rule “${r.name}”?`) && remove.mutate(r.id)}>Delete</button>
                  </>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rules.data?.length === 0 && <p className="muted">No rules yet. They are easiest to create from the import review: open a line and choose “Make rule”.</p>}
      </section>
      {editing && accounts.data && (
        <div className="backdrop" role="dialog" aria-modal="true">
          <div className="dialog wide">
            <h2>{editing === "new" ? "New rule" : "Edit rule"}</h2>
            <RuleForm
              me={me} accounts={accounts.data} payees={payees.data ?? []} contacts={contacts.data ?? []}
              ruleId={editing === "new" ? undefined : editing.id} initial={editing === "new" ? undefined : editing}
              onSaved={() => { setEditing(null); refresh(); }} onCancel={() => setEditing(null)}
            />
          </div>
        </div>
      )}
    </>
  );
}
