import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { post } from "../api/client";
import { useAccounts, useBalances } from "../api/queries";
import { type Kind, type Me } from "../api/types";
import { KIND_LABEL, balancesOf, natural, withDepth } from "../lib/accounts";
import { explain } from "../lib/errors";
import { fmt } from "../lib/money";

const ROOT_KINDS: Kind[] = ["asset", "liability", "income", "expense", "equity"];

export function AccountsPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const accounts = useAccounts();
  const balances = useBalances();
  const canWrite = me.permissions.includes("finance:account:write");
  const refresh = () => { qc.invalidateQueries({ queryKey: ["accounts"] }); qc.invalidateQueries({ queryKey: ["balances"] }); };

  const [parentId, setParentId] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Kind>("asset");
  const [currency, setCurrency] = useState("");
  const [placeholder, setPlaceholder] = useState(false);

  const seed = useMutation({ mutationFn: () => post("/finance/accounts/seed-defaults"), onSuccess: refresh });
  const create = useMutation({
    mutationFn: () => post("/finance/accounts", {
      parent_id: parentId || undefined, name, kind: parentId ? undefined : kind,
      currency: currency || undefined, is_placeholder: placeholder,
    }),
    onSuccess: () => { setName(""); setCurrency(""); setPlaceholder(false); refresh(); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); create.mutate(); };

  const list = accounts.data ?? [];
  const bal = balances.data ?? [];

  // Net worth per currency: assets minus liabilities, using the root accounts' rolled-up totals.
  const worth = new Map<string, number>();
  for (const a of list.filter((x) => x.parent_id === null && (x.kind === "asset" || x.kind === "liability"))) {
    for (const b of balancesOf(a.id, bal)) worth.set(b.currency, (worth.get(b.currency) ?? 0) + b.total_minor);
  }

  return (
    <>
      <h1>Accounts</h1>
      <p className="muted">A tree of places money can be: what you own, what you owe, where it comes from and where it goes.</p>

      {worth.size > 0 && (
        <section className="card">
          <h2>Net worth</h2>
          {[...worth].map(([cur, v]) => <p key={cur} className="big">{fmt(v, cur)}</p>)}
          <p className="muted">Assets minus liabilities, per currency. No conversion between currencies.</p>
        </section>
      )}

      {list.length === 0 && !accounts.isPending && (
        <section className="card">
          <h2>Start with a chart of accounts</h2>
          <p className="muted">Creates a small starter tree (bank, cash, card, income, common expense categories). You can rename or add to it afterwards.</p>
          {canWrite && <button onClick={() => seed.mutate()} disabled={seed.isPending}>Create starter accounts</button>}
          {seed.error && <p className="error">{explain(seed.error)}</p>}
        </section>
      )}

      <section className="card">
        <table>
          <thead><tr><th>Account</th><th>Type</th><th className="num">Balance</th><th /></tr></thead>
          <tbody>
            {withDepth(list).map(({ account: a, depth }) => (
              <tr key={a.id} className={a.closed_on ? "dim" : undefined}>
                <td style={{ paddingLeft: `${0.5 + depth * 1.25}rem` }}>
                  {a.is_placeholder ? <strong>{a.name}</strong> : <Link to={`/accounts/${a.id}`}>{a.name}</Link>}
                  {a.currency && <span className="tag">{a.currency}</span>}
                  {a.closed_on && <span className="tag">closed</span>}
                </td>
                <td className="muted">{KIND_LABEL[a.kind]}</td>
                <td className="num">
                  {balancesOf(a.id, bal).map((b) => (
                    <div key={b.currency}>{fmt(natural(a.kind, b.total_minor), b.currency)}</div>
                  ))}
                </td>
                <td className="end small">{(a.kind === "expense" || a.kind === "income") && <Link to={`/categories/${a.id}`}>Trend</Link>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {canWrite && (
        <form className="card" onSubmit={submit}>
          <h2>Add an account</h2>
          <div className="row">
            <label>Inside
              <select value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">(top level)</option>
                {list.map((a) => <option key={a.id} value={a.id}>{a.full_path}</option>)}
              </select>
            </label>
            {!parentId && (
              <label>Type
                <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                  {ROOT_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                </select>
              </label>
            )}
            <label className="grow">Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label>Currency<input value={currency} maxLength={3} placeholder="any" onChange={(e) => setCurrency(e.target.value.toUpperCase())} style={{ width: "5rem" }} /></label>
            <label className="check"><input type="checkbox" checked={placeholder} onChange={(e) => setPlaceholder(e.target.checked)} />Group only</label>
            <button disabled={!name || create.isPending}>Add</button>
          </div>
          {create.error && <p className="error">{explain(create.error)}</p>}
        </form>
      )}
    </>
  );
}
