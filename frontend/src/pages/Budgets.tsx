import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import DatePicker from "@cloudscape-design/components/date-picker";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Modal from "@cloudscape-design/components/modal";
import ProgressBar from "@cloudscape-design/components/progress-bar";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { del, get, qs } from "../api/client";
import { useAccounts } from "../api/queries";
import type { Budget, BudgetHistoryRow, BudgetStatus, Me } from "../api/types";
import { BudgetForm } from "../components/BudgetForm";
import { ConfirmModal, ErrorAlert, RLink, Stat } from "../components/common";
import { DataTable } from "../components/DataTable";
import { MonthChart } from "../components/MonthChart";
import { fmt } from "../lib/money";
import { monthKey, monthLabel } from "../lib/months";
import { COLORS } from "../lib/trends";
import { useAiPage } from "../lib/aiPanel";

const label = (b: { account_path: string | null; tag: string | null }) => b.account_path ?? `#${b.tag}`;

export function BudgetsPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const canWrite = me.permissions.includes("finance:budget:write");
  const base = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const [month, setMonth] = useState(monthKey(new Date()));
  useAiPage("budgets", `Budgets for ${month}`);
  const [editing, setEditing] = useState<Budget | "new" | null>(null);
  const [archiving, setArchiving] = useState<BudgetStatus | null>(null);
  const [history, setHistory] = useState<BudgetStatus | null>(null);
  const accounts = useAccounts();
  const status = useQuery({ queryKey: ["budgets", "status", month], queryFn: () => get<BudgetStatus[]>(`/finance/budgets/status${qs({ month: `${month}-01` })}`) });
  const all = useQuery({ queryKey: ["budgets", "list"], queryFn: () => get<Budget[]>("/finance/budgets") });

  const refresh = () => qc.invalidateQueries({ queryKey: ["budgets"] });
  const archive = useMutation({ mutationFn: (id: string) => del(`/finance/budgets/${id}`), onSuccess: () => { setArchiving(null); refresh(); }, onError: () => setArchiving(null) });

  const rows = status.data ?? [];
  const totals = new Map<string, { available: number; spent: number }>();
  for (const r of rows) {
    const t = totals.get(r.currency) ?? { available: 0, spent: 0 };
    t.available += r.amount_minor + r.carried_minor;
    t.spent += r.spent_minor;
    totals.set(r.currency, t);
  }
  const inactive = (all.data ?? []).filter((b) => !rows.some((r) => r.id === b.id));

  return (
    <SpaceBetween size="l">
      <Header variant="h1" description="A monthly amount per expense category or tag. With rollover, what is left over (or overspent) moves to the next month."
        actions={
          <SpaceBetween direction="horizontal" size="s">
            <FormField label="Month"><DatePicker granularity="month" value={month} onChange={(e) => e.detail.value && setMonth(e.detail.value.slice(0, 7))} placeholder="YYYY/MM" /></FormField>
            {canWrite && <Button variant="primary" onClick={() => setEditing("new")}>New budget</Button>}
          </SpaceBetween>
        }>Budgets</Header>
      <ErrorAlert error={status.error ?? all.error ?? archive.error} />

      {totals.size > 0 && [...totals].map(([cur, t]) => (
        <Container key={cur} header={<Header variant="h2">{monthLabel(month)} in {cur}</Header>}>
          <ColumnLayout columns={3} variant="text-grid">
            <Stat label="Available (budget + carried over)">{fmt(t.available, cur)}</Stat>
            <Stat label="Spent">{fmt(t.spent, cur)}</Stat>
            <Stat label="Remaining" tone={t.available - t.spent < 0 ? "bad" : "good"}>{fmt(t.available - t.spent, cur)}</Stat>
          </ColumnLayout>
        </Container>
      ))}

      <DataTable
        id="budgets"
        title="Budget versus actual"
        description="Amounts are for the month chosen above. Void transactions are ignored."
        loading={status.isPending}
        items={rows}
        trackBy="id"
        searchText={(r) => `${label(r)} ${r.currency}`}
        searchPlaceholder="Find a budget"
        defaultSort={{ columnId: "target" }}
        emptyText={all.data?.length ? "No budget applies to this month." : "No budgets yet. Create one to see how spending compares with it."}
        columnDefinitions={[
          { id: "target", header: "Budget for", sortingField: "account_path", sortingComparator: (a, b) => label(a).localeCompare(label(b)), cell: (r) => (
            <span>
              {r.account_id ? <RLink to={`/categories/${r.account_id}`}>{r.account_path}</RLink> : <RLink to={`/transactions?tag=${encodeURIComponent(r.tag ?? "")}`}>#{r.tag}</RLink>}
              {r.rollover && <> <Badge color="blue">rollover</Badge></>}
            </span>
          ) },
          { id: "progress", header: "Used", minWidth: 220, cell: (r) => {
            const available = r.amount_minor + r.carried_minor;
            const pct = available > 0 ? Math.min(100, Math.round((r.spent_minor / available) * 100)) : r.spent_minor > 0 ? 100 : 0;
            return <ProgressBar value={pct} status={r.remaining_minor < 0 ? "error" : "in-progress"} resultText={r.remaining_minor < 0 ? "Over" : undefined} additionalInfo={`${available > 0 ? Math.round((r.spent_minor / available) * 100) : 0}%`} variant="standalone" ariaLabel={`${label(r)} budget used`} />;
          } },
          { id: "amount", header: "Budget", sortingField: "amount_minor", cell: (r) => <span className="num">{fmt(r.amount_minor, r.currency)}</span> },
          { id: "carried", header: "Carried over", sortingField: "carried_minor", cell: (r) => <span className="num">{r.rollover ? fmt(r.carried_minor, r.currency) : "–"}</span> },
          { id: "spent", header: "Spent", sortingField: "spent_minor", cell: (r) => <span className="num">{fmt(r.spent_minor, r.currency)}</span> },
          { id: "remaining", header: "Remaining", sortingField: "remaining_minor", cell: (r) => (
            <span className="num"><Box display="inline" color={r.remaining_minor < 0 ? "text-status-error" : "text-status-success"}>{fmt(r.remaining_minor, r.currency)}</Box></span>
          ) },
          { id: "act", header: "", cell: (r) => (
            <SpaceBetween direction="horizontal" size="xs">
              <Button variant="inline-link" onClick={() => setHistory(r)}>History</Button>
              {canWrite && <Button variant="inline-link" onClick={() => { const b = all.data?.find((x) => x.id === r.id); if (b) setEditing(b); }}>Edit</Button>}
              {canWrite && <Button variant="inline-link" onClick={() => setArchiving(r)}>Archive</Button>}
            </SpaceBetween>
          ) },
        ]}
      />

      {inactive.length > 0 && (
        <Box color="text-body-secondary" fontSize="body-s">
          Not active in {monthLabel(month)}: {inactive.map((b) => `${label(b)} (${b.starts_on.slice(0, 7)}${b.ends_on ? ` to ${b.ends_on.slice(0, 7)}` : " on"})`).join(", ")}.
        </Box>
      )}

      {editing && accounts.data && (
        <BudgetForm accounts={accounts.data} currency={base} budget={editing === "new" ? undefined : editing}
          onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />
      )}
      {archiving && (
        <ConfirmModal title="Archive budget" confirmLabel="Archive" onDismiss={() => setArchiving(null)} onConfirm={() => archive.mutate(archiving.id)}
          message={<>Archive the budget for <strong>{label(archiving)}</strong>? Your transactions are not affected, and you can create it again later.</>} />
      )}
      {history && <HistoryModal budget={history} onClose={() => setHistory(null)} />}
    </SpaceBetween>
  );
}

function HistoryModal({ budget, onClose }: { budget: BudgetStatus; onClose: () => void }) {
  const rows = useQuery({ queryKey: ["budgets", "history", budget.id], queryFn: () => get<BudgetHistoryRow[]>(`/finance/budgets/${budget.id}/history`) });
  const data = rows.data ?? [];
  const months = data.map((r) => r.month.slice(0, 7));
  return (
    <Modal visible size="large" onDismiss={onClose} header={`${label(budget)}: month by month`} footer={<Box float="right"><Button onClick={onClose}>Close</Button></Box>}>
      <SpaceBetween size="m">
        <ErrorAlert error={rows.error} />
        <MonthChart months={months} currency={budget.currency} ariaLabel={`${label(budget)} spending against its budget`} series={[
          { key: "spent", label: "Spent", color: COLORS.spent, values: data.map((r) => r.spent_minor) },
          { key: "available", label: budget.rollover ? "Available (budget + carried over)" : "Budget", color: COLORS.net, kind: "line", values: data.map((r) => r.amount_minor + r.carried_minor) },
        ]} />
      </SpaceBetween>
    </Modal>
  );
}
