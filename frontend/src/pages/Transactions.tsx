import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Checkbox from "@cloudscape-design/components/checkbox";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import DatePicker from "@cloudscape-design/components/date-picker";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { DataTable } from "../components/DataTable";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { get, post, qs } from "../api/client";
import { useAccounts, useContacts, usePayees, useTags } from "../api/queries";
import type { Me, Tx } from "../api/types";
import { ErrorAlert, Pick, PromptModal } from "../components/common";
import { AttachmentsModal } from "../components/Attachments";
import { TagList, TxAmount } from "../components/TxCells";
import { ReceiptDialog } from "../components/ReceiptDialog";
import { TransactionForm, type Prefill } from "../components/TransactionForm";
import { useDebounced } from "../lib/hooks";

interface Cursor { date: string; id: string }
const PAGE = 50;

export function TransactionsPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const [sp] = useSearchParams();
  const canWrite = me.permissions.includes("finance:transaction:write");
  const [f, setF] = useState({
    from: "", to: "", q: sp.get("q") ?? "", account_id: sp.get("account") ?? "", contact_id: sp.get("contact") ?? "",
    tag: sp.get("tag") ?? "", include_void: false,
  });
  const [editing, setEditing] = useState<Tx | "new" | null>(null);
  const [voiding, setVoiding] = useState<Tx | null>(null);
  const [attaching, setAttaching] = useState<Tx | null>(null);
  const [scanning, setScanning] = useState(false);
  const [fromReceipt, setFromReceipt] = useState<{ prefill: Prefill; fileId: string } | null>(null);
  const accounts = useAccounts();
  const payees = usePayees();
  const contacts = useContacts(true);
  const tags = useTags();

  const q = useDebounced(f.q.trim());
  const filter = { ...f, q };
  const badRange = !!f.from && !!f.to && f.from > f.to;

  const list = useInfiniteQuery({
    queryKey: ["tx", filter],
    initialPageParam: null as Cursor | null,
    enabled: !badRange,
    queryFn: ({ pageParam }) => get<Tx[]>(`/finance/transactions${qs({ ...filter, limit: PAGE, before_date: pageParam?.date, before_id: pageParam?.id })}`),
    getNextPageParam: (last) => (last.length === PAGE ? { date: last[last.length - 1].booking_date, id: last[last.length - 1].id } : undefined),
  });
  const rows = badRange ? [] : list.data?.pages.flat() ?? [];

  const refresh = () => {
    for (const k of ["tx", "balances", "register", "reports", "budgets", "tags", "contacts"]) qc.invalidateQueries({ queryKey: [k] });
  };
  const voidTx = useMutation({
    mutationFn: (v: { id: string; reason: string }) => post(`/finance/transactions/${v.id}/void`, { reason: v.reason }),
    onSuccess: () => { setVoiding(null); refresh(); },
    onError: () => setVoiding(null),
  });
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const hasAccounts = (accounts.data?.length ?? 0) > 0;
  const clear = () => setF({ from: "", to: "", q: sp.get("q") ?? "", account_id: "", contact_id: "", tag: "", include_void: false });

  return (
    <SpaceBetween size="l">
      <Header variant="h1" actions={canWrite && hasAccounts && <SpaceBetween direction="horizontal" size="xs">
        {me.permissions.includes("core:ai:use") && <Button iconName="gen-ai" onClick={() => setScanning(true)}>From a receipt</Button>}
        <Button variant="primary" onClick={() => setEditing("new")}>New transaction</Button>
      </SpaceBetween>}>Transactions</Header>
      {accounts.isSuccess && !hasAccounts && <Box color="text-body-secondary">Create your accounts first (Accounts page), then come back to record transactions.</Box>}

      <Container header={<Header variant="h2" actions={<Button onClick={clear}>Clear filters</Button>}>Filters</Header>}>
        <SpaceBetween size="m">
          <ColumnLayout columns={3}>
            <FormField label="From"><DatePicker value={f.from} onChange={(e) => set({ from: e.detail.value })} placeholder="YYYY/MM/DD" /></FormField>
            <FormField label="To" errorText={badRange ? "The end date is before the start date." : undefined}>
              <DatePicker value={f.to} onChange={(e) => set({ to: e.detail.value })} placeholder="YYYY/MM/DD" />
            </FormField>
            <FormField label="Account">
              <Pick value={f.account_id} onChange={(v) => set({ account_id: v })} empty="All" options={(accounts.data ?? []).map((a) => ({ value: a.id, label: a.full_path }))} />
            </FormField>
            <FormField label="Person">
              <Pick value={f.contact_id} onChange={(v) => set({ contact_id: v })} empty="All" options={(contacts.data ?? []).map((c) => ({ value: c.id, label: c.name }))} />
            </FormField>
            <FormField label="Tag">
              <Pick value={f.tag} onChange={(v) => set({ tag: v })} empty="All" options={(tags.data ?? []).map((t) => ({ value: t.name, label: `${t.name} (${t.tx_count})` }))} />
            </FormField>
            <FormField label="Search">
              <Input type="search" value={f.q} onChange={(e) => set({ q: e.detail.value })} placeholder="description, payee, person, notes" />
            </FormField>
          </ColumnLayout>
          <Checkbox checked={f.include_void} onChange={(e) => set({ include_void: e.detail.checked })}>Show voided</Checkbox>
        </SpaceBetween>
      </Container>

      <ErrorAlert error={voidTx.error ?? list.error} />
      <DataTable
        id="transactions"
        title="Ledger"
        paginate={false}
        loading={list.isPending && !badRange}
        items={rows}
        countSuffix={list.hasNextPage ? "+" : ""}
        trackBy="id"
        emptyText="No transactions match."
        footer={list.hasNextPage && <Box textAlign="center"><Button onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>Load more</Button></Box>}
        columnDefinitions={[
          { id: "date", header: "Date", cell: (t) => t.booking_date, width: 120 },
          { id: "desc", header: "Description", cell: (t) => (
            <SpaceBetween size="xxs">
              <span>
                <strong style={t.status === "void" ? { textDecoration: "line-through" } : undefined}>{t.description}</strong>
                {t.status === "void" && <> <Badge color="red">voided</Badge></>}
                {t.status === "pending" && <> <Badge color="blue">pending</Badge></>}
              </span>
              <TagList t={t} />
            </SpaceBetween>
          ) },
          { id: "acc", header: "Accounts", cell: (t) => t.postings.map((p, i) => <Box key={i} color="text-body-secondary" fontSize="body-s">{p.account_path}</Box>) },
          { id: "amount", header: "Amount", cell: (t) => <TxAmount t={t} />, width: 150 },
          { id: "act", header: "", width: 210, cell: (t) => (
            <SpaceBetween direction="horizontal" size="xs">
              <Button variant="inline-link" iconName="file" onClick={() => setAttaching(t)}>Receipts</Button>
              {canWrite && t.status !== "void" && <Button variant="inline-link" onClick={() => setEditing(t)}>Edit</Button>}
              {canWrite && t.status !== "void" && <Button variant="inline-link" onClick={() => setVoiding(t)}>Void</Button>}
            </SpaceBetween>
          ) },
        ]}
      />

      {editing && accounts.data && (
        <TransactionForm
          me={me}
          accounts={accounts.data}
          payees={payees.data ?? []}
          contacts={contacts.data ?? []}
          tx={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); refresh(); }}
        />
      )}
      {attaching && <AttachmentsModal tx={attaching} canWrite={canWrite} onClose={() => setAttaching(null)} />}
      {scanning && <ReceiptDialog onClose={() => setScanning(false)} onRead={(r, fileId) => { setScanning(false); setFromReceipt({ fileId, prefill: { date: r.date, description: r.description ?? r.merchant, amountMinor: r.total_minor, currency: r.currency, categoryId: r.category_id, notes: r.notes } }); }} />}
      {fromReceipt && accounts.data && (
        <TransactionForm me={me} accounts={accounts.data} payees={payees.data ?? []} contacts={contacts.data ?? []} prefill={fromReceipt.prefill} attachFileId={fromReceipt.fileId}
          onClose={() => setFromReceipt(null)} onSaved={() => { setFromReceipt(null); refresh(); }} />
      )}
      {voiding && (
        <PromptModal title="Void transaction" label={`Why are you voiding “${voiding.description}”?`} confirmLabel="Void" onDismiss={() => setVoiding(null)} onConfirm={(reason) => voidTx.mutate({ id: voiding.id, reason })} />
      )}
    </SpaceBetween>
  );
}
