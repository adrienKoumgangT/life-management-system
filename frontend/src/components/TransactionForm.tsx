import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import FormField from "@cloudscape-design/components/form-field";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import SegmentedControl from "@cloudscape-design/components/segmented-control";
import SpaceBetween from "@cloudscape-design/components/space-between";
import StatusIndicator from "@cloudscape-design/components/status-indicator";
import DatePicker from "@cloudscape-design/components/date-picker";
import { useMutation } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { post, put } from "../api/client";
import type { Account, Contact, Me, Payee, Tx } from "../api/types";
import { postable } from "../lib/accounts";
import { explain } from "../lib/errors";
import { fmt, toInput, toMinor } from "../lib/money";
import { ErrorAlert, Pick } from "./common";

type Mode = "expense" | "income" | "transfer" | "custom";
interface Line { account_id: string; amount: string; memo: string; currency: string }
/** Values read from a receipt, to pre-fill a new expense. */
export interface Prefill { date?: string | null; description?: string | null; amountMinor?: number | null; currency?: string | null; categoryId?: string | null; notes?: string | null }
interface Props { me: Me; accounts: Account[]; payees: Payee[]; contacts: Contact[]; tx?: Tx; prefill?: Prefill; /** Attach this uploaded file to the new transaction. */ attachFileId?: string; onClose: () => void; onSaved: () => void }
interface PostingBody { account_id: string; amount_minor: number; currency: string; memo?: string }

const today = () => new Date().toLocaleDateString("en-CA");
const newKey = () => (typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const blankLine = (): Line => ({ account_id: "", amount: "", memo: "", currency: "" });

export function TransactionForm({ me, accounts, payees, contacts, tx, prefill, attachFileId, onClose, onSaved }: Props) {
  const base = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const used = new Set(tx?.postings.map((p) => p.account_id));
  const usable = accounts.filter((a) => postable(a) || used.has(a.id));
  const money = usable.filter((a) => a.kind === "asset" || a.kind === "liability");
  const expenses = usable.filter((a) => a.kind === "expense");
  const incomes = usable.filter((a) => a.kind === "income");
  const curOf = (id: string) => byId.get(id)?.currency ?? base;

  const [mode, setMode] = useState<Mode>(tx ? "custom" : "expense");
  const [date, setDate] = useState(tx?.booking_date ?? prefill?.date ?? today());
  const [description, setDescription] = useState(tx?.description ?? prefill?.description ?? "");
  const [payeeId, setPayeeId] = useState(tx?.payee_id ?? "");
  const [contactId, setContactId] = useState(tx?.contact_id ?? "");
  const [status, setStatus] = useState(tx?.status === "void" ? "cleared" : tx?.status ?? "cleared");
  const [tagsText, setTagsText] = useState(tx?.tags.join(" ") ?? "");
  const [notes, setNotes] = useState(tx?.notes ?? prefill?.notes ?? "");
  const [amount, setAmount] = useState(prefill?.amountMinor ? toInput(prefill.amountMinor, prefill.currency ?? base) : "");
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState(prefill?.categoryId && expenses.some((a) => a.id === prefill.categoryId) ? prefill.categoryId : "");
  const [lines, setLines] = useState<Line[]>(
    tx ? tx.postings.map((p) => ({ account_id: p.account_id, amount: toInput(p.amount_minor, p.currency), memo: p.memo ?? "", currency: p.currency })) : [blankLine(), blankLine()],
  );
  const [error, setError] = useState<string | null>(null);
  // One idempotency key per distinct request body: a retry of the same request is safe, an edited one is a new request.
  const keys = useRef(new Map<string, string>());

  const lineCur = (l: Line) => l.currency || curOf(l.account_id);
  const sums = new Map<string, number>();
  if (mode === "custom") {
    for (const l of lines) {
      const m = l.account_id ? toMinor(l.amount, lineCur(l)) : null;
      if (m !== null) sums.set(lineCur(l), (sums.get(lineCur(l)) ?? 0) + m);
    }
  }
  const off = [...sums].filter(([, v]) => v !== 0);

  const changeMode = (m: Mode) => {
    // The account lists differ per mode, so a previous choice would point at the wrong kind of account.
    setMode(m);
    setFromId("");
    setToId("");
    setError(null);
  };

  const pickPayee = (id: string) => {
    setPayeeId(id);
    const p = payees.find((x) => x.id === id);
    if (!p) return;
    if (mode === "expense" && !toId && p.default_account_id && expenses.some((a) => a.id === p.default_account_id)) setToId(p.default_account_id);
    if (!contactId && p.contact_id) setContactId(p.contact_id);
  };

  /** Turns the form into balanced postings (debit +, credit -). */
  const build = (): PostingBody[] | string => {
    if (mode === "custom") {
      const out: PostingBody[] = [];
      for (const l of lines) {
        if (!l.account_id && !l.amount) continue;
        if (!l.account_id) return "Choose an account for every line.";
        const m = toMinor(l.amount, lineCur(l));
        if (m === null || m === 0) return "Every line needs a non-zero amount with at most the currency's decimals.";
        out.push({ account_id: l.account_id, amount_minor: m, currency: lineCur(l), memo: l.memo || undefined });
      }
      return out.length < 2 ? "A transaction needs at least two lines." : out;
    }
    if (!fromId || !toId) return "Choose both accounts.";
    const cur = mode === "income" ? curOf(toId) : curOf(fromId);
    const m = toMinor(amount, cur);
    if (m === null || m <= 0) return `Enter a positive amount in ${cur}.`;
    const other = mode === "income" ? fromId : toId;
    const otherCur = byId.get(other)?.currency;
    if (otherCur && otherCur !== cur) return "The accounts use different currencies; use Custom for that.";
    // In every simple mode `toId` is debited (category, receiving account or destination) and `fromId` is credited.
    return [{ account_id: toId, amount_minor: m, currency: cur }, { account_id: fromId, amount_minor: -m, currency: cur }];
  };

  const save = useMutation({
    mutationFn: async (body: object) => {
      if (tx) return put(`/finance/transactions/${tx.id}`, { ...body, version: tx.version });
      const sig = JSON.stringify(body);
      let key = keys.current.get(sig);
      if (!key) { key = newKey(); keys.current.set(sig, key); }
      const created = await post<{ id: string }>("/finance/transactions", body, { "Idempotency-Key": key });
      if (attachFileId && created?.id) await post(`/finance/transactions/${created.id}/attachments`, { file_id: attachFileId, kind: "receipt" });
      return created;
    },
    onSuccess: onSaved,
    onError: (e) => setError(explain(e)),
  });

  const submit = () => {
    setError(null);
    if (!description.trim()) return setError("Add a short description.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError("Choose a valid date.");
    const postings = build();
    if (typeof postings === "string") return setError(postings);
    save.mutate({
      booking_date: date, description: description.trim(), payee_id: payeeId || null, contact_id: contactId || null, status,
      notes: notes.trim() || null, postings, tags: tagsText.split(/[\s,]+/).filter(Boolean),
    });
  };

  const upLine = (i: number, patch: Partial<Line>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const opts = (list: Account[]) => list.map((a) => ({ value: a.id, label: a.full_path }));
  const amountField = (
    <FormField label={`Amount${fromId || toId ? ` (${mode === "income" ? curOf(toId) : curOf(fromId)})` : ""}`}>
      <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.detail.value)} />
    </FormField>
  );

  return (
    <Modal
      visible size="large" onDismiss={onClose} header={tx ? "Edit transaction" : "New transaction"}
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} onClick={submit}>{tx ? "Save changes" : "Add transaction"}</Button>
      </SpaceBetween></Box>}
    >
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <SpaceBetween size="m">
          {!tx && (
            <SegmentedControl
              selectedId={mode}
              onChange={(e) => changeMode(e.detail.selectedId as Mode)}
              options={[{ id: "expense", text: "Expense" }, { id: "income", text: "Income" }, { id: "transfer", text: "Transfer" }, { id: "custom", text: "Custom split" }]}
            />
          )}
          <ColumnLayout columns={2}>
            <FormField label="Date"><DatePicker value={date} onChange={(e) => setDate(e.detail.value)} placeholder="YYYY/MM/DD" /></FormField>
            <FormField label="Description"><Input value={description} onChange={(e) => setDescription(e.detail.value)} autoFocus /></FormField>
          </ColumnLayout>

          {mode === "expense" && <ColumnLayout columns={3}>
            <FormField label="Paid from"><Pick value={fromId} onChange={setFromId} options={opts(money)} /></FormField>
            <FormField label="Category"><Pick value={toId} onChange={setToId} options={opts(expenses)} /></FormField>
            {amountField}
          </ColumnLayout>}
          {mode === "income" && <ColumnLayout columns={3}>
            <FormField label="Received into"><Pick value={toId} onChange={setToId} options={opts(money)} /></FormField>
            <FormField label="Source"><Pick value={fromId} onChange={setFromId} options={opts(incomes)} /></FormField>
            {amountField}
          </ColumnLayout>}
          {mode === "transfer" && <ColumnLayout columns={3}>
            <FormField label="From"><Pick value={fromId} onChange={setFromId} options={opts(money)} /></FormField>
            <FormField label="To"><Pick value={toId} onChange={setToId} options={opts(money)} /></FormField>
            {amountField}
          </ColumnLayout>}
          {mode === "custom" && (
            <SpaceBetween size="s">
              <Box color="text-body-secondary" fontSize="body-s">Positive amounts are debits (money in, or expense), negative are credits. Each currency must add up to zero.</Box>
              {lines.map((l, i) => (
                <ColumnLayout key={i} columns={lines.length > 2 ? 4 : 3}>
                  <FormField label="Account"><Pick value={l.account_id} onChange={(v) => upLine(i, { account_id: v, currency: "" })} options={opts(usable)} /></FormField>
                  <FormField label={`Amount (${l.account_id ? lineCur(l) : base})`}><Input inputMode="decimal" value={l.amount} onChange={(e) => upLine(i, { amount: e.detail.value })} /></FormField>
                  <FormField label="Memo"><Input value={l.memo} onChange={(e) => upLine(i, { memo: e.detail.value })} /></FormField>
                  {lines.length > 2 && <FormField label=" "><Button iconName="close" variant="icon" ariaLabel={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))} /></FormField>}
                </ColumnLayout>
              ))}
              <SpaceBetween direction="horizontal" size="m">
                <Button iconName="add-plus" onClick={() => setLines([...lines, blankLine()])}>Add line</Button>
                {off.length === 0 ? <StatusIndicator type="success">Balanced</StatusIndicator> : <StatusIndicator type="error">Off by {off.map(([c, v]) => fmt(v, c)).join(", ")}</StatusIndicator>}
              </SpaceBetween>
            </SpaceBetween>
          )}

          <ColumnLayout columns={3}>
            <FormField label="Payee">
              <Pick value={payeeId} onChange={pickPayee} empty="(none)" options={payees.filter((p) => !p.archived_at || p.id === payeeId).map((p) => ({ value: p.id, label: p.name }))} />
            </FormField>
            <FormField label="Person or organisation">
              <Pick value={contactId} onChange={setContactId} empty="(none)" options={contacts.filter((c) => !c.archived_at || c.id === contactId).map((c) => ({ value: c.id, label: c.name }))} />
            </FormField>
            <FormField label="Status">
              <Pick value={status} onChange={setStatus} options={[{ value: "cleared", label: "Cleared" }, { value: "pending", label: "Pending" }, ...(tx ? [{ value: "reconciled", label: "Reconciled" }] : [])]} />
            </FormField>
          </ColumnLayout>
          <ColumnLayout columns={2}>
            <FormField label="Tags" description="Separate with spaces."><Input value={tagsText} placeholder="trip:japan-2027 gift" onChange={(e) => setTagsText(e.detail.value)} /></FormField>
            <FormField label="Notes"><Input value={notes} onChange={(e) => setNotes(e.detail.value)} /></FormField>
          </ColumnLayout>
          <ErrorAlert error={error} />
        </SpaceBetween>
      </form>
    </Modal>
  );
}
