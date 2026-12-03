import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { patch, post } from "../api/client";
import type { Account, Contact, ImportRule, Me, Payee } from "../api/types";
import { postable } from "../lib/accounts";
import { explain } from "../lib/errors";
import { toInput, toMinor } from "../lib/money";

interface Props {
  me: Me;
  accounts: Account[];
  payees: Payee[];
  contacts: Contact[];
  ruleId?: string;
  initial?: Partial<ImportRule>;
  onSaved: () => void;
  onCancel?: () => void;
}

const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

export function RuleForm({ me, accounts, payees, contacts, ruleId, initial, onSaved, onCancel }: Props) {
  const currency = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const c = initial?.conditions;
  const a = initial?.actions;
  const [name, setName] = useState(initial?.name ?? "");
  const [priority, setPriority] = useState(String(initial?.priority ?? 100));
  const [active, setActive] = useState(initial?.active ?? true);
  const [contains, setContains] = useState((c?.contains ?? []).join(", "));
  const [containsAny, setContainsAny] = useState((c?.contains_any ?? []).join(", "));
  const [regex, setRegex] = useState(c?.regex ?? "");
  const [direction, setDirection] = useState<string>(c?.direction ?? "");
  const [min, setMin] = useState(c?.amount_min_minor != null ? toInput(c.amount_min_minor, currency) : "");
  const [max, setMax] = useState(c?.amount_max_minor != null ? toInput(c.amount_max_minor, currency) : "");
  const [category, setCategory] = useState(a?.category_account_id ?? "");
  const [payee, setPayee] = useState(a?.payee_id ?? "");
  const [contact, setContact] = useState(a?.contact_id ?? "");
  const [tags, setTags] = useState((a?.tags ?? []).join(" "));
  const [description, setDescription] = useState(a?.description ?? "");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (body: object) => (ruleId ? patch(`/finance/rules/${ruleId}`, body) : post("/finance/rules", body)),
    onSuccess: onSaved,
    onError: (e) => setError(explain(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const lo = min.trim() ? toMinor(min, currency) : null;
    const hi = max.trim() ? toMinor(max, currency) : null;
    if ((min.trim() && lo === null) || (max.trim() && hi === null)) return setError("Amounts must be numbers such as 25 or 25.50.");
    if (!name.trim()) return setError("Give the rule a name.");
    save.mutate({
      name, priority: Number(priority) || 100, active,
      conditions: {
        contains: list(contains), contains_any: list(containsAny), regex: regex.trim() || null, direction: direction || null,
        amount_min_minor: lo, amount_max_minor: hi,
      },
      actions: {
        category_account_id: category || null, payee_id: payee || null, contact_id: contact || null,
        tags: tags.split(/[\s,]+/).filter(Boolean), description: description.trim() || null,
      },
    });
  };

  return (
    <form onSubmit={submit}>
      <div className="row">
        <label className="grow">Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Priority<input inputMode="numeric" value={priority} onChange={(e) => setPriority(e.target.value)} style={{ width: "5rem" }} /></label>
        <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Active</label>
      </div>

      <h3>When the statement line…</h3>
      <div className="row">
        <label className="grow">contains all of (comma separated)<input value={contains} placeholder="conad, supermercato" onChange={(e) => setContains(e.target.value)} /></label>
        <label className="grow">and any of<input value={containsAny} onChange={(e) => setContainsAny(e.target.value)} /></label>
      </div>
      <div className="row">
        <label>Direction
          <select value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="">Any</option><option value="out">Money out</option><option value="in">Money in</option>
          </select>
        </label>
        <label>Amount from ({currency})<input inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} style={{ width: "7rem" }} /></label>
        <label>to<input inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} style={{ width: "7rem" }} /></label>
        <label className="grow">Regular expression (advanced)<input value={regex} onChange={(e) => setRegex(e.target.value)} /></label>
      </div>

      <h3>…then</h3>
      <div className="row">
        <label className="grow">Category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">(none)</option>
            {accounts.filter(postable).map((x) => <option key={x.id} value={x.id}>{x.full_path}</option>)}
          </select>
        </label>
        <label className="grow">Payee
          <select value={payee} onChange={(e) => setPayee(e.target.value)}>
            <option value="">(none)</option>
            {payees.filter((p) => !p.archived_at).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="grow">Person
          <select value={contact} onChange={(e) => setContact(e.target.value)}>
            <option value="">(none)</option>
            {contacts.filter((x) => !x.archived_at).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
      </div>
      <div className="row">
        <label className="grow">Tags<input value={tags} placeholder="trip:japan-2027" onChange={(e) => setTags(e.target.value)} /></label>
        <label className="grow">Description to use<input value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      </div>
      <p className="muted small">The first active rule (lowest priority number) that matches wins. Text is matched without regard to upper or lower case.</p>
      {error && <p className="error">{error}</p>}
      <div className="row end">
        {onCancel && <button type="button" className="ghost" onClick={onCancel}>Cancel</button>}
        <button disabled={save.isPending}>{ruleId ? "Save rule" : "Create rule"}</button>
      </div>
    </form>
  );
}
