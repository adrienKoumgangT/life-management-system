import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { get, post, qs } from "../api/client";
import { useAccounts, useContacts, usePayees, useTags } from "../api/queries";
import type { Me, Tx } from "../api/types";
import { TransactionForm } from "../components/TransactionForm";
import { explain } from "../lib/errors";
import { fmt } from "../lib/money";

interface Cursor { date: string; id: string }
const PAGE = 50;

/** Headline amount = sum of debits per currency (the size of the movement). */
const headline = (t: Tx) => {
  const m = new Map<string, number>();
  for (const p of t.postings) if (p.amount_minor > 0) m.set(p.currency, (m.get(p.currency) ?? 0) + p.amount_minor);
  return [...m].map(([c, v]) => fmt(v, c)).join(" + ");
};

export function TransactionsPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const [sp] = useSearchParams();
  const canWrite = me.permissions.includes("finance:transaction:write");
  const [f, setF] = useState({
    from: "", to: "", q: "", account_id: sp.get("account") ?? "", contact_id: sp.get("contact") ?? "",
    tag: sp.get("tag") ?? "", include_void: false,
  });
  const [editing, setEditing] = useState<Tx | "new" | null>(null);
  const accounts = useAccounts();
  const payees = usePayees();
  const contacts = useContacts(true);
  const tags = useTags();

  const list = useInfiniteQuery({
    queryKey: ["tx", f],
    initialPageParam: null as Cursor | null,
    queryFn: ({ pageParam }) => get<Tx[]>(`/finance/transactions${qs({ ...f, limit: PAGE, before_date: pageParam?.date, before_id: pageParam?.id })}`),
    getNextPageParam: (last) => (last.length === PAGE ? { date: last[last.length - 1].booking_date, id: last[last.length - 1].id } : undefined),
  });
  const rows = list.data?.pages.flat() ?? [];

  const refresh = () => {
    for (const k of ["tx", "balances", "register", "reports", "tags", "contacts"]) qc.invalidateQueries({ queryKey: [k] });
  };
  const voidTx = useMutation({
    mutationFn: (v: { id: string; reason: string }) => post(`/finance/transactions/${v.id}/void`, { reason: v.reason }),
    onSuccess: refresh,
  });
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });

  return (
    <>
      <div className="row between">
        <h1>Transactions</h1>
        {canWrite && accounts.data && accounts.data.length > 0 && <button onClick={() => setEditing("new")}>New transaction</button>}
      </div>
      {accounts.data?.length === 0 && <p className="muted">Create your accounts first (Accounts page), then come back to record transactions.</p>}

      <div className="card row">
        <label>From<input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} /></label>
        <label>To<input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} /></label>
        <label>Account
          <select value={f.account_id} onChange={(e) => set({ account_id: e.target.value })}>
            <option value="">All</option>
            {accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.full_path}</option>)}
          </select>
        </label>
        <label>Person
          <select value={f.contact_id} onChange={(e) => set({ contact_id: e.target.value })}>
            <option value="">All</option>
            {contacts.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>Tag
          <select value={f.tag} onChange={(e) => set({ tag: e.target.value })}>
            <option value="">All</option>
            {tags.data?.map((t) => <option key={t.name} value={t.name}>{t.name} ({t.tx_count})</option>)}
          </select>
        </label>
        <label className="grow">Search<input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="description, payee, person, notes" /></label>
        <label className="check"><input type="checkbox" checked={f.include_void} onChange={(e) => set({ include_void: e.target.checked })} />Show voided</label>
      </div>

      {voidTx.error && <p className="error">{explain(voidTx.error)}</p>}
      <section className="card">
        <table>
          <thead><tr><th>Date</th><th>Description</th><th>Accounts</th><th className="num">Amount</th><th /></tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className={t.status === "void" ? "dim" : undefined}>
                <td className="nowrap">{t.booking_date}</td>
                <td>
                  <strong>{t.description}</strong>
                  {t.status === "void" && <span className="tag">voided</span>}
                  {t.status === "pending" && <span className="tag">pending</span>}
                  <div className="muted small">
                    {[t.payee_name, t.contact_name && `person: ${t.contact_name}`].filter(Boolean).join(" · ")}
                    {t.tags.map((x) => <span key={x} className="tag">{x}</span>)}
                  </div>
                </td>
                <td className="small">{t.postings.map((p, i) => <div key={i} className="muted">{p.account_path}</div>)}</td>
                <td className="num nowrap">{headline(t)}</td>
                <td className="end nowrap">
                  {canWrite && t.status !== "void" && (
                    <>
                      <button className="ghost" onClick={() => setEditing(t)}>Edit</button>
                      <button className="ghost danger" onClick={() => {
                        const reason = window.prompt("Why are you voiding this transaction?");
                        if (reason?.trim()) voidTx.mutate({ id: t.id, reason: reason.trim() });
                      }}>Void</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.isPending && rows.length === 0 && <p className="muted">No transactions match.</p>}
        {list.hasNextPage && <button className="ghost" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>Load more</button>}
      </section>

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
    </>
  );
}
