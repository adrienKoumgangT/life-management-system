import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Table from "@cloudscape-design/components/table";
import Tabs from "@cloudscape-design/components/tabs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { del, get, put, qs } from "../api/client";
import type { Me, Project, ProjectTx, Tx } from "../api/types";
import { ConfirmModal, ErrorAlert, RLink, Stat } from "../components/common";
import { DataTable } from "../components/DataTable";
import { ProjectDashboard } from "../components/ProjectDashboard";
import { ProjectForm, STATUS_LABEL } from "../components/ProjectForm";
import { ProjectPeople } from "../components/ProjectPeople";
import { ProjectPlan } from "../components/ProjectPlan";
import { TxAmount } from "../components/TxCells";
import { useDebounced } from "../lib/hooks";
import { fmt } from "../lib/money";
import { useAiPage } from "../lib/aiPanel";

const VIA_LABEL = { tag: "Tag", linked: "Linked", both: "Tag and link" } as const;

export function ProjectDetailPage({ me }: { me: Me }) {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const canWrite = me.permissions.includes("projects:project:write");
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [linking, setLinking] = useState(false);

  const project = useQuery({ queryKey: ["projects", "one", id], queryFn: () => get<Project>(`/projects/${id}`) });
  const txs = useQuery({ queryKey: ["projects", "tx", id], queryFn: () => get<ProjectTx[]>(`/projects/${id}/transactions`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["projects"] });

  const unlink = useMutation({ mutationFn: (txId: string) => del(`/projects/${id}/transactions/${txId}`), onSuccess: refresh });
  const remove = useMutation({
    mutationFn: () => del(`/projects/${id}`),
    onSuccess: () => { refresh(); nav("/projects"); },
    onError: () => setDeleting(false),
  });

  const p = project.data;
  useAiPage("project", p?.name, id);

  return (
    <SpaceBetween size="l">
      <Header variant="h1" description={p?.description ?? undefined}
        actions={canWrite && p && (
          <SpaceBetween direction="horizontal" size="xs">
            <Button onClick={() => setEditing(true)}>Edit</Button>
            <Button onClick={() => setDeleting(true)}>Delete</Button>
          </SpaceBetween>
        )}>{p?.name ?? "Project"}</Header>
      <RLink to="/projects">All projects</RLink>
      <ErrorAlert error={project.error ?? txs.error ?? unlink.error ?? remove.error} />

      {p && (
        <Container>
          <ColumnLayout columns={4} variant="text-grid">
            <Stat label="Status">{STATUS_LABEL[p.status]}</Stat>
            <Stat label="Due">{p.due_on ?? "–"}</Stat>
            <Stat label="Progress">{p.progress}%</Stat>
            <Stat label="Total budget">{p.budget_minor != null ? fmt(p.budget_minor, p.currency) : "–"}</Stat>
          </ColumnLayout>
          <Box margin={{ top: "s" }} color="text-body-secondary">
            {p.tag ? <>Tag <Badge>{p.tag}</Badge></> : "No tag"}
            {" · "}{p.budget_label ? <>Linked budget <RLink to="/budgets">{p.budget_label}</RLink></> : "No linked budget"}
            {p.starts_on && <> · Starts {p.starts_on}</>}
          </Box>
        </Container>
      )}

      {p && (
        <Tabs tabs={[
          { id: "dashboard", label: "Dashboard", content: <ProjectDashboard projectId={id} /> },
          { id: "plan", label: "Plan", content: <ProjectPlan project={p} canWrite={canWrite} canAi={me.permissions.includes("core:ai:use")} /> },
          { id: "people", label: "People", content: <ProjectPeople projectId={id} canWrite={canWrite} /> },
          { id: "tx", label: "Transactions", content: (
            <SpaceBetween size="m">
<DataTable
                id="project-transactions"
                title="Transactions"
                description="Expense postings of transactions with the project's tag, or linked by hand. Voided ones are not counted."
                loading={txs.isPending}
                items={txs.data ?? []}
                trackBy="transaction_id"
                paginate={false}
                emptyText="No transactions yet. Tag a transaction with the project's tag, or link one."
                actions={canWrite && <Button onClick={() => setLinking(true)}>Link a transaction</Button>}
                columnDefinitions={[
                  { id: "date", header: "Date", sortingField: "booking_date", cell: (t) => t.booking_date, width: 120 },
                  { id: "desc", header: "Description", sortingField: "description", cell: (t) => <RLink to={`/transactions?q=${encodeURIComponent(t.description)}`}>{t.description}</RLink> },
                  { id: "via", header: "Counted by", cell: (t) => VIA_LABEL[t.via], width: 130 },
                  { id: "cost", header: "Cost", cell: (t) => <Box color="text-status-error" fontWeight="bold"><span className="num">{fmt(t.cost_minor, t.currency)}</span></Box>, width: 130 },
                  ...(canWrite ? [{ id: "act", header: "", width: 90, cell: (t: ProjectTx) => t.via !== "tag" && <Button variant="inline-link" onClick={() => unlink.mutate(t.transaction_id)}>Unlink</Button> }] : []),
                ]}
              />

            </SpaceBetween>
          ) },
        ]} />
      )}

      {editing && p && <ProjectForm project={p} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); refresh(); }} />}
      {deleting && p && <ConfirmModal title="Delete project" confirmLabel="Delete" message={`Delete “${p.name}” and its tasks? Transactions, tags and budgets are kept.`} onDismiss={() => setDeleting(false)} onConfirm={() => remove.mutate()} />}
      {linking && <LinkTransaction projectId={id} onClose={() => setLinking(false)} onLinked={refresh} />}
    </SpaceBetween>
  );
}

/** Search the ledger and link a transaction to the project. */
function LinkTransaction({ projectId, onClose, onLinked }: { projectId: string; onClose: () => void; onLinked: () => void }) {
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim());
  const found = useQuery({ queryKey: ["tx", "link-search", query], queryFn: () => get<Tx[]>(`/finance/transactions${qs({ q: query, limit: 15 })}`) });
  const link = useMutation({ mutationFn: (txId: string) => put(`/projects/${projectId}/transactions/${txId}`), onSuccess: onLinked });
  const [done, setDone] = useState<Set<string>>(new Set());
  return (
    <Modal visible size="large" onDismiss={onClose} header="Link a transaction" footer={<Box float="right"><Button variant="primary" onClick={onClose}>Close</Button></Box>}>
      <SpaceBetween size="m">
        <ErrorAlert error={found.error ?? link.error} />
        <Input value={q} onChange={(e) => setQ(e.detail.value)} placeholder="Search by description or payee" type="search" autoFocus />
        <Table
          variant="embedded"
          loading={found.isPending}
          items={found.data ?? []}
          trackBy="id"
          empty={<Box color="text-body-secondary" textAlign="center">No transactions found.</Box>}
          columnDefinitions={[
            { id: "date", header: "Date", cell: (t) => t.booking_date, width: 110 },
            { id: "desc", header: "Description", cell: (t) => t.description },
            { id: "amount", header: "Amount", cell: (t) => <TxAmount t={t} />, width: 130 },
            { id: "act", header: "", width: 90, cell: (t) => done.has(t.id)
              ? <Badge color="green">Linked</Badge>
              : <Button variant="inline-link" onClick={() => link.mutate(t.id, { onSuccess: () => setDone((s) => new Set(s).add(t.id)) })}>Link</Button> },
          ]}
        />
      </SpaceBetween>
    </Modal>
  );
}
