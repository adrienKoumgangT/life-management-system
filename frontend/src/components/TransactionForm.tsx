import { useMutation } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import { post, put } from "../api/client";
import type { Account, Contact, Me, Payee, Tx } from "../api/types";
import { postable } from "../lib/accounts";
import { explain } from "../lib/errors";
import { fmt, toInput, toMinor } from "../lib/money";

type Mode = "expense" | "income" | "transfer" | "custom";
interface Line { account_id: string; amount: string; memo: string; currency: string }
interface Props { me: Me; accounts: Account[]; payees: Payee[]; contacts: Contact[]; tx?: Tx; onClose: () => void; onSaved: () => void }
interface PostingBody { account_id: string; amount_minor: number; currency: string; memo?: string }

const today = () => new Date().toLocaleDateString("en-CA");
const newKey = () => (typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const blankLine = (): Line => ({ account_id: "", amount: "", memo: "", currency: "" });

export function TransactionForm({ me, accounts, payees, contacts, tx, onClose, onSaved }: Props) {
  const base = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const used = new Set(tx?.postings.map((p) => p.account_id));
  const usable = accounts.filter((a) => postable(a) || used.has(a.id));
  const money = usable.filter((a) => a.kind === "asset" || a.kind === "liability");
  const expenses = usable.filter((a) => a.kind === "expense");
  const incomes = usable.filter((a) => a.kind === "income");
  const curOf = (id: string) => byId.get(id)?.currency ?? base;

  const [mode, setMode] = useState<Mode>(tx ? "custom" : "expense");
  const [date, setDate] = useState(tx?.booking_date ?? today());
  const [description, setDescription] = useState(tx?.description ?? "");
  const [payeeId, setPayeeId] = useState(tx?.payee_id ?? "");
  const [contactId, setContactId] = useState(tx?.contact_id ?? "");
  const [status, setStatus] = useState(tx?.status === "void" ? "cleared" : tx?.status ?? "cleared");
  const [tagsText, setTagsText] = useState(tx?.tags.join(" ") ?? "");
  const [notes, setNotes] = useState(tx?.notes ?? "");
  const [amount, setAmount] = useState("");
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [lines, setLines] = useState<Line[]>(
    tx ? tx.postings.map((p) => ({ account_id: p.account_id, amount: toInput(p.amount_minor, p.currency), memo: p.memo ?? "", currency: p.currency })) : [blankLine(), blankLine()],
  );
  const [error, setError] = useState<string | null>(null);
  const [key] = useState(newKey);

  const lineCur = (l: Line) => l.currency || curOf(l.account_id);
  const sums = new Map<string, number>();
  if (mode === "custom") {
    for (const l of lines) {
      const m = l.account_id ? toMinor(l.amount, lineCur(l)) : null;
      if (m !== null) sums.set(lineCur(l), (sums.get(lineCur(l)) ?? 0) + m);
    }
  }
  const off = [...sums].filter(([, v]) => v !== 0);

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
    mutationFn: async (body: object) =>
      tx ? put(`/finance/transactions/${tx.id}`, { ...body, version: tx.version }) : post("/finance/transactions", body, { "Idempotency-Key": key }),
    onSuccess: onSaved,
    onError: (e) => setError(explain(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!description.trim()) return setError("Add a short description.");
    const postings = build();
    if (typeof postings === "string") return setError(postings);
    save.mutate({
      booking_date: date, description, payee_id: payeeId || null, contact_id: contactId || null, status,
      notes: notes || null, postings, tags: tagsText.split(/[\s,]+/).filter(Boolean),
    });
  };

  const acct = (label: string, value: string, set: (v: string) => void, list: Account[]) => (
    <label>{label}
      <select value={value} onChange={(e) => set(e.target.value)}>
        <option value="">Choose…</option>
        {list.map((a) => <option key={a.id} value={a.id}>{a.full_path}</option>)}
      </select>
    </label>
  );

  return (
    <div className="backdrop" role="dialog" aria-modal="true" aria-labelledby="tx-title">
      <form className="dialog wide" onSubmit={submit}>
        <h2 id="tx-title">{tx ? "Edit transaction" : "New transaction"}</h2>
        {!tx && (
          <div className="seg" role="tablist">
            {(["expense", "income", "transfer", "custom"] as Mode[]).map((m) => (
              <button type="button" key={m} className={m === mode ? "on" : ""} onClick={() => setMode(m)}>{m === "custom" ? "Custom split" : m[0].toUpperCase() + m.slice(1)}</button>
            ))}
          </div>
        )}
        <div className="row">
          <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label className="grow">Description<input value={description} onChange={(e) => setDescription(e.target.value)} autoFocus /></label>
        </div>

        {mode === "expense" && <div className="row">
          {acct("Paid from", fromId, setFromId, money)}
          {acct("Category", toId, setToId, expenses)}
          <label>Amount<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: "8rem" }} /></label>
        </div>}
        {mode === "income" && <div className="row">
          {acct("Received into", toId, setToId, money)}
          {acct("Source", fromId, setFromId, incomes)}
          <label>Amount<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: "8rem" }} /></label>
        </div>}
        {mode === "transfer" && <div className="row">
          {acct("From", fromId, setFromId, money)}
          {acct("To", toId, setToId, money)}
          <label>Amount<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: "8rem" }} /></label>
        </div>}
        {mode === "custom" && (
          <div>
            <p className="muted small">Positive amounts are debits (money in, or expense), negative are credits. Each currency must add up to zero.</p>
            {lines.map((l, i) => (
              <div className="row" key={i}>
                <label className="grow">Account
                  <select value={l.account_id} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, account_id: e.target.value, currency: "" } : x)))}>
                    <option value="">Choose…</option>
                    {usable.map((a) => <option key={a.id} value={a.id}>{a.full_path}</option>)}
                  </select>
                </label>
                <label>Amount ({l.account_id ? lineCur(l) : base})<input inputMode="decimal" value={l.amount} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} style={{ width: "8rem" }} /></label>
                <label className="grow">Memo<input value={l.memo} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, memo: e.target.value } : x)))} /></label>
                {lines.length > 2 && <button type="button" className="ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>}
              </div>
            ))}
            <div className="row">
              <button type="button" className="ghost" onClick={() => setLines([...lines, blankLine()])}>Add line</button>
              {off.length === 0 ? <span className="pos">Balanced</span> : <span className="neg">Off by {off.map(([c, v]) => fmt(v, c)).join(", ")}</span>}
            </div>
          </div>
        )}

        <div className="row">
          <label className="grow">Payee
            <select value={payeeId} onChange={(e) => pickPayee(e.target.value)}>
              <option value="">(none)</option>
              {payees.filter((p) => !p.archived_at || p.id === payeeId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="grow">Person or organisation
            <select value={contactId} onChange={(e) => setContactId(e.target.value)}>
              <option value="">(none)</option>
              {contacts.filter((c) => !c.archived_at || c.id === contactId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label>Status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="cleared">Cleared</option><option value="pending">Pending</option>
              {tx && <option value="reconciled">Reconciled</option>}
            </select>
          </label>
        </div>
        <div className="row">
          <label className="grow">Tags<input value={tagsText} placeholder="trip:japan-2027 gift" onChange={(e) => setTagsText(e.target.value)} /></label>
          <label className="grow">Notes<input value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="row end">
          <button type="button" className="ghost" onClick={onClose}>Cancel</button>
          <button disabled={save.isPending}>{tx ? "Save changes" : "Add transaction"}</button>
        </div>
      </form>
    </div>
  );
}
