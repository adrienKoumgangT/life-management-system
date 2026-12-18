import Alert from "@cloudscape-design/components/alert";
import Badge from "@cloudscape-design/components/badge";
import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import ExpandableSection from "@cloudscape-design/components/expandable-section";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import SegmentedControl from "@cloudscape-design/components/segmented-control";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { DataTable } from "../components/DataTable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { del, get, patch as httpPatch, post } from "../api/client";
import { useAccounts, useContacts, usePayees } from "../api/queries";
import type { ImportBatch, Me, StagedRow } from "../api/types";
import { AiSuggestImport } from "../components/AiSuggestImport";
import { ConfirmModal, ErrorAlert, Pick, PromptModal, RLink } from "../components/common";
import { RuleForm } from "../components/RuleForm";
import { postable } from "../lib/accounts";
import { fmt } from "../lib/money";
import { useAiPage } from "../lib/aiPanel";

type Tab = "all" | "attention" | "matches" | "duplicates" | "skipped";
const OUT_KINDS = ["expense", "liability", "asset", "equity"];
const IN_KINDS = ["income", "asset", "liability", "equity"];
const title = (s: string) => s.toLowerCase().split(" ").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
const needsAttention = (r: StagedRow) => r.decision === null || (r.decision === "create" && !r.proposal.category_account_id);
const STATUS_COLOR = { review: "blue", committed: "green", rolled_back: "red", discarded: "grey" } as const;

export function ImportReviewPage({ me }: { me: Me }) {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const batch = useQuery({ queryKey: ["import", id], queryFn: () => get<ImportBatch>(`/finance/imports/${id}`) });
  const rows = useQuery({ queryKey: ["import-rows", id], queryFn: () => get<StagedRow[]>(`/finance/imports/${id}/rows`) });
  const accounts = useAccounts();
  const payees = usePayees();
  const contacts = useContacts();
  const [tab, setTab] = useState<Tab>("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<StagedRow | null>(null);
  const [ruleFor, setRuleFor] = useState<StagedRow | null>(null);
  const [bulkCategory, setBulkCategory] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"commit" | "discard" | "rollback" | null>(null);
  const [aiOpen, setAiOpen] = useState(false);

  const b = batch.data;
  useAiPage("import", b?.filename ?? undefined);
  const editable = b?.status === "review" && me.permissions.includes("finance:import:run") && me.permissions.includes("finance:transaction:write");
  const allRows = rows.data ?? [];

  const refresh = () => { for (const k of [["import", id], ["import-rows", id], ["imports"]]) qc.invalidateQueries({ queryKey: k }); };
  const refreshLedger = () => { for (const k of ["tx", "balances", "register", "reports", "budgets", "tags", "contacts", "payees"]) qc.invalidateQueries({ queryKey: [k] }); };

  const patchRow = useMutation({
    mutationFn: (v: { rowId: string; patch: object }) => httpPatch(`/finance/imports/${id}/rows/${v.rowId}`, { patch: v.patch }),
    onSuccess: refresh,
  });
  const bulk = useMutation({
    mutationFn: (patch: object) => post(`/finance/imports/${id}/rows/bulk`, { row_ids: [...selected], patch }),
    onSuccess: () => { setSelected(new Set()); setBulkCategory(""); refresh(); },
  });
  const reapply = useMutation({
    mutationFn: () => post<{ updated: number }>(`/finance/imports/${id}/reapply`),
    onSuccess: (r) => { setNotice(`Rules applied to ${r.updated} rows.`); refresh(); },
  });
  const commit = useMutation({
    mutationFn: () => post<{ created: number; linked: number; skipped: number }>(`/finance/imports/${id}/commit`),
    onSuccess: (r) => { setDialog(null); setSelected(new Set()); setNotice(`Committed: ${r.created} created, ${r.linked} linked to your entries, ${r.skipped} skipped.`); refresh(); refreshLedger(); },
    onError: () => setDialog(null),
  });
  const discard = useMutation({ mutationFn: () => del(`/finance/imports/${id}`), onSuccess: () => { refresh(); nav("/import"); }, onError: () => setDialog(null) });
  const rollback = useMutation({
    mutationFn: (reason: string) => post(`/finance/imports/${id}/rollback`, { reason }),
    onSuccess: () => { setDialog(null); setNotice("Import rolled back."); refresh(); refreshLedger(); },
    onError: () => setDialog(null),
  });
  const error = batch.error ?? rows.error ?? patchRow.error ?? bulk.error ?? reapply.error ?? commit.error ?? discard.error ?? rollback.error;

  // Category choices: the most likely kinds first (expenses for money out, income for money in).
  const optionsFor = useMemo(() => {
    const base = (accounts.data ?? []).filter((a) => postable(a) && a.id !== b?.account_id);
    const sorted = (order: string[]) => {
      const rank = (k: string) => { const i = order.indexOf(k); return i < 0 ? 99 : i; };
      return [...base].sort((x, y) => rank(x.kind) - rank(y.kind) || x.full_path.localeCompare(y.full_path)).map((a) => ({ value: a.id, label: a.full_path }));
    };
    const outList = sorted(OUT_KINDS);
    const inList = sorted(IN_KINDS);
    return (r: StagedRow) => (r.amount_minor < 0 ? outList : inList);
  }, [accounts.data, b?.account_id]);

  const counts: Record<Tab, number> = {
    all: allRows.length,
    attention: allRows.filter(needsAttention).length,
    matches: allRows.filter((r) => r.dup_kind === "possible").length,
    duplicates: allRows.filter((r) => r.dup_kind === "exact").length,
    skipped: allRows.filter((r) => r.decision === "skip").length,
  };
  const shown = allRows.filter((r) =>
    tab === "all" ? true : tab === "attention" ? needsAttention(r) : tab === "matches" ? r.dup_kind === "possible" : tab === "duplicates" ? r.dup_kind === "exact" : r.decision === "skip");
  const pending = (b?.undecided_count ?? 0) + (b?.needs_category_count ?? 0);
  const setRow = (r: StagedRow, patch: object) => patchRow.mutate({ rowId: r.id, patch });
  const accountPath = (aid: string) => accounts.data?.find((a) => a.id === aid)?.full_path ?? "";

  return (
    <SpaceBetween size="l">
      <Box><RLink to="/import">← Imports</RLink></Box>
      <Header variant="h1" description={b ? `Statement of ${b.account_path} · ${b.row_count} lines · ${b.format.toUpperCase()}` : undefined}
        info={b && <Badge color={STATUS_COLOR[b.status]}>{b.status.replace("_", " ")}</Badge>}>{b?.filename ?? "Import"}</Header>

      {b && (() => {
        const failed = b.warnings.filter((w) => w.startsWith("Check failed"));
        const reconciled = b.warnings.find((w) => w.startsWith("Reconciled"));
        const rest = b.warnings.filter((w) => !w.startsWith("Check failed") && !w.startsWith("Reconciled"));
        return (
          <>
            {failed.length > 0 && (
              <Alert type="error" header="The lines do not add up to the statement">
                <ul>{failed.map((w, i) => <li key={i}>{w.replace(/^Check failed: /, "")}</li>)}</ul>
              </Alert>
            )}
            {reconciled && <Alert type="success" header="Matches the statement">{reconciled.replace(/^Reconciled: /, "")}</Alert>}
            {rest.length > 0 && (
              <ExpandableSection headerText={`${rest.length} note${rest.length === 1 ? "" : "s"} from reading the file`}>
                <ul>{rest.map((w, i) => <li key={i}>{w}</li>)}</ul>
              </ExpandableSection>
            )}
          </>
        );
      })()}
      {aiOpen && <AiSuggestImport batchId={id} rows={allRows} onClose={() => setAiOpen(false)} onApplied={(n) => { setAiOpen(false); setNotice(`${n} AI suggestion${n === 1 ? "" : "s"} applied. Check them before you commit.`); refresh(); }} />}
      {notice && <Alert type="success" dismissible onDismiss={() => setNotice(null)}>{notice}</Alert>}
      <ErrorAlert error={error} />

      {b?.status === "review" && (
        <Container>
          <SpaceBetween size="s" direction="horizontal">
            <Box><strong>{b.create_count}</strong> to create · <strong>{b.link_count}</strong> to link to your entries · <strong>{b.skip_count}</strong> skipped</Box>
            {pending > 0 && <Box color="text-status-error">{pending} still need a decision or a category</Box>}
            {editable && (
              <SpaceBetween size="xs" direction="horizontal">
                <Button onClick={() => reapply.mutate()} loading={reapply.isPending}>Re-apply rules</Button>
                {me.permissions.includes("core:ai:use") && <Button iconName="gen-ai" onClick={() => setAiOpen(true)}>Suggest with AI</Button>}
                <Button onClick={() => setDialog("discard")}>Discard</Button>
                <Button variant="primary" disabled={pending > 0} loading={commit.isPending} onClick={() => setDialog("commit")}>Commit</Button>
              </SpaceBetween>
            )}
          </SpaceBetween>
        </Container>
      )}
      {b?.status === "committed" && (
        <Container>
          <SpaceBetween size="s" direction="horizontal">
            <Box>Committed {b.committed_at && new Date(b.committed_at).toLocaleString()}: {b.created_tx} transactions created, {b.link_count} linked.</Box>
            {me.permissions.includes("finance:transaction:write") && <Button onClick={() => setDialog("rollback")}>Roll back</Button>}
          </SpaceBetween>
        </Container>
      )}
      {b?.status === "rolled_back" && <Alert type="info">Rolled back{b.rollback_reason ? `: ${b.rollback_reason}` : ""}. The rows can be imported again.</Alert>}

      <SegmentedControl
        selectedId={tab}
        onChange={(e) => setTab(e.detail.selectedId as Tab)}
        options={([["all", "All"], ["attention", "Needs attention"], ["matches", "Matches"], ["duplicates", "Duplicates"], ["skipped", "Skipped"]] as [Tab, string][]).map(([t, name]) => ({ id: t, text: `${name} (${counts[t]})` }))}
      />

      <DataTable
        id="import-review"
        title="Statement lines"
        pageSize={50}
        loading={rows.isPending}
        items={shown}
        trackBy="id"
        searchText={(r) => `${r.description} ${r.proposal.description ?? ""} ${r.merchant_key} ${r.booking_date} ${fmt(r.amount_minor, r.currency)}`}
        searchPlaceholder="Find a line"
        selectionType={editable ? "multi" : undefined}
        // The table hands back the complete selection (this page changes, other pages and tabs stay as they are).
        selectedItems={allRows.filter((r) => selected.has(r.id))}
        onSelectionChange={(e) => setSelected(new Set(e.detail.selectedItems.map((r) => r.id)))}
        ariaLabels={{ selectionGroupLabel: "Statement lines", allItemsSelectionLabel: () => "select all shown", itemSelectionLabel: (_, r) => `select row ${r.row_no}` }}
        actions={editable && selected.size > 0 && (
            <SpaceBetween direction="horizontal" size="xs">
              <Box variant="strong" padding={{ top: "xs" }}>{selected.size} selected</Box>
              <div style={{ minWidth: 260 }}>
                <Pick value={bulkCategory} onChange={setBulkCategory} placeholder="Category…" options={(accounts.data ?? []).filter((a) => postable(a) && a.id !== b?.account_id).map((a) => ({ value: a.id, label: a.full_path }))} />
              </div>
              <Button variant="primary" disabled={!bulkCategory} loading={bulk.isPending} onClick={() => bulk.mutate({ category_account_id: bulkCategory, decision: "create" })}>Set category and create</Button>
              <Button onClick={() => bulk.mutate({ decision: "skip" })}>Skip</Button>
              <Button variant="link" onClick={() => setSelected(new Set())}>Clear</Button>
            </SpaceBetween>
          )}
        emptyText="Nothing here."
        footer={<Box color="text-body-secondary" fontSize="body-s">Amounts use the statement’s sign: negative is money leaving the account. “Link to my entry” marks a transaction you typed by hand as reconciled instead of creating a duplicate.</Box>}
        columnDefinitions={[
          { id: "date", header: "Date", sortingField: "booking_date", cell: (r) => r.booking_date, width: 115 },
          { id: "desc", header: "Description", minWidth: 280, cell: (r) => {
            const label = r.proposal.description || title(r.merchant_key) || r.description;
            return (
              <SpaceBetween size="xxs">
                <span>
                  <strong>{label}</strong>
                  {r.proposal.source === "rule" && <> <Badge color="blue">rule: {r.proposal.rule_name}</Badge></>}
                  {r.proposal.source === "history" && <> <Badge>learned</Badge></>}
                  {r.dup_kind === "exact" && <> <Badge color="grey">already imported</Badge></>}
                  {needsAttention(r) && r.decision !== "skip" && <> <Badge color="red">needs attention</Badge></>}
                </span>
                <Box color="text-body-secondary" fontSize="body-s">{r.description.length > 110 ? `${r.description.slice(0, 110)}…` : r.description}</Box>
                {r.dup_kind === "possible" && <Box fontSize="body-s">Matches your entry “{r.match_description}” of {r.match_date}</Box>}
              </SpaceBetween>
            );
          } },
          { id: "amount", header: "Amount", width: 130, sortingField: "amount_minor", cell: (r) => <span className="num"><Box display="inline" color={r.amount_minor < 0 ? "text-status-error" : "text-status-success"}>{fmt(r.amount_minor, r.currency)}</Box></span> },
          { id: "action", header: "Action", minWidth: 170, cell: (r) => editable ? (
            <Pick value={r.decision ?? ""} ariaLabel={`Action for row ${r.row_no}`} disabled={patchRow.isPending} onChange={(v) => setRow(r, { decision: v || null })}
              options={[
                { value: "", label: "Decide…" },
                ...(r.dup_kind !== "exact" ? [{ value: "create", label: "Create" }] : []),
                ...(r.match_transaction_id && r.dup_kind !== "exact" ? [{ value: "link", label: "Link to my entry" }] : []),
                { value: "skip", label: "Skip" },
              ]} />
          ) : (r.decision ?? "") },
          { id: "cat", header: "Category", minWidth: 240, cell: (r) => editable && r.decision !== "skip" && r.decision !== "link" ? (
            <Pick value={r.proposal.category_account_id ?? ""} ariaLabel={`Category for row ${r.row_no}`} placeholder="Category…" disabled={patchRow.isPending}
              onChange={(v) => setRow(r, { category_account_id: v || null })} options={optionsFor(r)} />
          ) : <Box color="text-body-secondary" fontSize="body-s">{accountPath(r.proposal.category_account_id ?? "")}</Box> },
          { id: "more", header: "", width: 90, cell: (r) => editable && <Button variant="inline-link" onClick={() => setDetail(r)}>More</Button> },
        ]}
      />

      {detail && <RowDetails key={detail.id} row={detail} payees={payees.data ?? []} contacts={contacts.data ?? []} saving={patchRow.isPending}
        onClose={() => setDetail(null)} onRule={() => { setRuleFor(detail); setDetail(null); }}
        onSave={(patch) => patchRow.mutate({ rowId: detail.id, patch }, { onSuccess: () => setDetail(null) })} />}

      {dialog === "commit" && b && <ConfirmModal title="Commit import" confirmLabel="Commit" onDismiss={() => setDialog(null)} onConfirm={() => commit.mutate()}
        message={`Create ${b.create_count} transactions and link ${b.link_count} to your own entries? You can roll the import back afterwards.`} />}
      {dialog === "discard" && <ConfirmModal title="Discard import" confirmLabel="Discard" onDismiss={() => setDialog(null)} onConfirm={() => discard.mutate()} message="Throw this import away? Nothing has been written to your ledger." />}
      {dialog === "rollback" && <PromptModal title="Roll back import" label="Why are you rolling this import back?" confirmLabel="Roll back" onDismiss={() => setDialog(null)} onConfirm={(reason) => rollback.mutate(reason)} />}

      {ruleFor && accounts.data && (
        <RuleForm
          me={me} accounts={accounts.data} payees={payees.data ?? []} contacts={contacts.data ?? []}
          title="Make a rule from this line"
          initial={{
            name: title(ruleFor.merchant_key) || "New rule",
            conditions: { contains: [ruleFor.merchant_key.toLowerCase()], contains_any: [], direction: ruleFor.amount_minor < 0 ? "out" : "in" },
            actions: { category_account_id: ruleFor.proposal.category_account_id, payee_id: ruleFor.proposal.payee_id, contact_id: ruleFor.proposal.contact_id, tags: ruleFor.proposal.tags },
          }}
          onSaved={() => { setRuleFor(null); qc.invalidateQueries({ queryKey: ["rules"] }); reapply.mutate(); }}
          onCancel={() => setRuleFor(null)}
        />
      )}
    </SpaceBetween>
  );
}

/** Payee, person, tags and description of one statement line, saved together. */
function RowDetails({ row, payees, contacts, saving, onClose, onRule, onSave }: {
  row: StagedRow; payees: { id: string; name: string; archived_at: string | null }[]; contacts: { id: string; name: string; archived_at: string | null }[];
  saving: boolean; onClose: () => void; onRule: () => void; onSave: (patch: object) => void;
}) {
  const p = row.proposal;
  const [payee, setPayee] = useState(p.payee_id ?? "");
  const [contact, setContact] = useState(p.contact_id ?? "");
  const [tags, setTags] = useState(p.tags.join(" "));
  const [description, setDescription] = useState(p.description ?? "");
  const save = () => onSave({
    payee_id: payee || null, contact_id: contact || null,
    tags: tags.split(/[\s,]+/).filter(Boolean), description: description.trim() || null,
  });
  return (
    <Modal visible size="large" onDismiss={onClose} header={`Line ${row.row_no}: ${row.description.slice(0, 60)}`}
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onRule}>Make rule from this line</Button>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={saving} onClick={save}>Save</Button>
      </SpaceBetween></Box>}>
      <ColumnLayout columns={2}>
        <FormField label="Payee"><Pick value={payee} onChange={setPayee} empty="(none)" options={payees.filter((x) => !x.archived_at || x.id === payee).map((x) => ({ value: x.id, label: x.name }))} /></FormField>
        <FormField label="Person"><Pick value={contact} onChange={setContact} empty="(none)" options={contacts.filter((x) => !x.archived_at || x.id === contact).map((x) => ({ value: x.id, label: x.name }))} /></FormField>
        <FormField label="Tags"><Input value={tags} placeholder="trip:japan-2027" onChange={(e) => setTags(e.detail.value)} /></FormField>
        <FormField label="Description"><Input value={description} placeholder={title(row.merchant_key)} onChange={(e) => setDescription(e.detail.value)} /></FormField>
      </ColumnLayout>
    </Modal>
  );
}
