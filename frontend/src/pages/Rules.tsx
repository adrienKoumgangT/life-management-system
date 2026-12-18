import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Header from "@cloudscape-design/components/header";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { DataTable } from "../components/DataTable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { del, get, patch } from "../api/client";
import { useAccounts, useContacts, usePayees } from "../api/queries";
import type { ImportRule, Me } from "../api/types";
import { ConfirmModal, ErrorAlert } from "../components/common";
import { RuleForm } from "../components/RuleForm";
import { fmt } from "../lib/money";

export function RulesPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const accounts = useAccounts();
  const payees = usePayees();
  const contacts = useContacts(true);
  const rules = useQuery({ queryKey: ["rules"], queryFn: () => get<ImportRule[]>("/finance/rules") });
  const [editing, setEditing] = useState<ImportRule | "new" | null>(null);
  const [deleting, setDeleting] = useState<ImportRule | null>(null);
  const canRun = me.permissions.includes("finance:import:run");
  const currency = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const refresh = () => qc.invalidateQueries({ queryKey: ["rules"] });
  const remove = useMutation({ mutationFn: (id: string) => del(`/finance/rules/${id}`), onSuccess: () => { setDeleting(null); refresh(); }, onError: () => setDeleting(null) });
  const toggle = useMutation({
    mutationFn: (r: ImportRule) => patch(`/finance/rules/${r.id}`, { name: r.name, priority: r.priority, active: !r.active, conditions: r.conditions, actions: r.actions }),
    onSuccess: refresh,
  });

  const accountName = (id?: string | null) => accounts.data?.find((a) => a.id === id)?.full_path;
  const when = (r: ImportRule) => {
    const c = r.conditions;
    return [
      c.contains.length ? `contains ${c.contains.map((x) => `“${x}”`).join(" and ")}` : "",
      c.contains_any.length ? `any of ${c.contains_any.map((x) => `“${x}”`).join(", ")}` : "",
      c.regex ? `matches /${c.regex}/` : "",
      c.direction === "in" ? "money in" : c.direction === "out" ? "money out" : "",
      c.amount_min_minor != null ? `from ${fmt(c.amount_min_minor, currency)}` : "",
      c.amount_max_minor != null ? `up to ${fmt(c.amount_max_minor, currency)}` : "",
    ].filter(Boolean).join(", ");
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
    <SpaceBetween size="l">
      <Header variant="h1" description="Rules decide the category of imported statement lines. They run in priority order and the first match wins. Lines no rule matches get the category you used for the same shop before."
        actions={canRun && <Button variant="primary" onClick={() => setEditing("new")}>New rule</Button>}>Categorisation rules</Header>
      <ErrorAlert error={remove.error ?? toggle.error ?? rules.error} />
      <DataTable
        id="rules"
        title="Rules"
        loading={rules.isPending}
        items={rules.data ?? []}
        trackBy="id"
        searchText={(r) => `${r.name} ${when(r)} ${then(r)}`}
        searchPlaceholder="Find a rule"
        defaultSort={{ columnId: "prio" }}
        emptyText="No rules yet. They are easiest to create from the import review: open a line and choose “Make rule from this line”."
        columnDefinitions={[
          { id: "prio", header: "Priority", sortingField: "priority", cell: (r) => r.priority, width: 90 },
          { id: "name", header: "Name", sortingField: "name", cell: (r) => <span><strong>{r.name}</strong>{!r.active && <> <Badge color="grey">off</Badge></>}</span> },
          { id: "when", header: "When", cell: when },
          { id: "then", header: "Then", cell: (r) => <Box color="text-body-secondary">{then(r)}</Box> },
          { id: "act", header: "", cell: (r) => canRun && (
            <SpaceBetween direction="horizontal" size="xs">
              <Button variant="inline-link" onClick={() => toggle.mutate(r)}>{r.active ? "Turn off" : "Turn on"}</Button>
              <Button variant="inline-link" onClick={() => setEditing(r)}>Edit</Button>
              <Button variant="inline-link" onClick={() => setDeleting(r)}>Delete</Button>
            </SpaceBetween>
          ) },
        ]}
      />
      {editing && accounts.data && (
        <RuleForm
          me={me} accounts={accounts.data} payees={payees.data ?? []} contacts={contacts.data ?? []}
          title={editing === "new" ? "New rule" : "Edit rule"}
          ruleId={editing === "new" ? undefined : editing.id} initial={editing === "new" ? undefined : editing}
          onSaved={() => { setEditing(null); refresh(); }} onCancel={() => setEditing(null)}
        />
      )}
      {deleting && <ConfirmModal title="Delete rule" confirmLabel="Delete" message={<>Delete rule <strong>{deleting.name}</strong>?</>} onDismiss={() => setDeleting(null)} onConfirm={() => remove.mutate(deleting.id)} />}
    </SpaceBetween>
  );
}
