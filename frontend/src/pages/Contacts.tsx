import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { del, patch, post } from "../api/client";
import { useAccounts, useContacts, usePayees } from "../api/queries";
import type { Contact, Me } from "../api/types";
import { postable } from "../lib/accounts";
import { explain } from "../lib/errors";

interface Draft { name: string; kind: "person" | "organization"; email: string; phone: string; notes: string }
const empty: Draft = { name: "", kind: "person", email: "", phone: "", notes: "" };

export function ContactsPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const canContacts = me.permissions.includes("core:contact:write");
  const canPayees = me.permissions.includes("finance:transaction:write");
  const [showArchived, setShowArchived] = useState(false);
  const contacts = useContacts(showArchived);
  const payees = usePayees();
  const accounts = useAccounts();
  const [draft, setDraft] = useState<Draft>(empty);
  const [editing, setEditing] = useState<string | null>(null);
  const [payeeName, setPayeeName] = useState("");
  const [payeeAccount, setPayeeAccount] = useState("");
  const [payeeContact, setPayeeContact] = useState("");

  const refresh = () => { for (const k of ["contacts", "payees"]) qc.invalidateQueries({ queryKey: [k] }); };
  const save = useMutation({
    mutationFn: () => (editing ? patch(`/contacts/${editing}`, draft) : post("/contacts", draft)),
    onSuccess: () => { setDraft(empty); setEditing(null); refresh(); },
  });
  const archive = useMutation({ mutationFn: (v: { id: string; archived: boolean }) => (v.archived ? del(`/contacts/${v.id}`) : post(`/contacts/${v.id}/restore`)), onSuccess: refresh });
  const addPayee = useMutation({
    mutationFn: () => post("/finance/payees", { name: payeeName, default_account_id: payeeAccount || null, contact_id: payeeContact || null }),
    onSuccess: () => { setPayeeName(""); setPayeeAccount(""); setPayeeContact(""); refresh(); },
  });

  const edit = (c: Contact) => { setEditing(c.id); setDraft({ name: c.name, kind: c.kind, email: c.email ?? "", phone: c.phone ?? "", notes: c.notes ?? "" }); };
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate(); };
  const submitPayee = (e: FormEvent) => { e.preventDefault(); addPayee.mutate(); };
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });

  return (
    <>
      <h1>People and payees</h1>
      <p className="muted">A <strong>person or organisation</strong> is who you send money to or receive it from. A <strong>payee</strong> is the name on the transaction (a shop, a landlord); it can suggest a category and be linked to a person.</p>

      <section className="card">
        <div className="row between"><h2>People and organisations</h2>
          <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Show archived</label></div>
        <table>
          <thead><tr><th>Name</th><th>Contact</th><th className="num">Transactions</th><th /></tr></thead>
          <tbody>
            {contacts.data?.map((c) => (
              <tr key={c.id} className={c.archived_at ? "dim" : undefined}>
                <td><Link to={`/contacts/${c.id}`}><strong>{c.name}</strong></Link> <span className="tag">{c.kind === "person" ? "person" : "organisation"}</span>{c.notes && <div className="muted small">{c.notes}</div>}</td>
                <td className="muted small">{[c.email, c.phone].filter(Boolean).join(" · ")}</td>
                <td className="num">{c.tx_count > 0 ? <Link to={`/transactions?contact=${c.id}`}>{c.tx_count}</Link> : 0}</td>
                <td className="end nowrap">
                  {canContacts && <button className="ghost" onClick={() => edit(c)}>Edit</button>}
                  {canContacts && <button className="ghost" onClick={() => archive.mutate({ id: c.id, archived: !c.archived_at })}>{c.archived_at ? "Restore" : "Archive"}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {contacts.data?.length === 0 && <p className="muted">No one yet.</p>}
        {canContacts && (
          <form onSubmit={submit}>
            <h3>{editing ? "Edit" : "Add"}</h3>
            <div className="row">
              <label className="grow">Name<input value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
              <label>Type<select value={draft.kind} onChange={(e) => set({ kind: e.target.value as Draft["kind"] })}><option value="person">Person</option><option value="organization">Organisation</option></select></label>
              <label>Email<input type="email" value={draft.email} onChange={(e) => set({ email: e.target.value })} /></label>
              <label>Phone<input value={draft.phone} onChange={(e) => set({ phone: e.target.value })} /></label>
            </div>
            <div className="row">
              <label className="grow">Notes<input value={draft.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
              {editing && <button type="button" className="ghost" onClick={() => { setEditing(null); setDraft(empty); }}>Cancel</button>}
              <button disabled={!draft.name || save.isPending}>{editing ? "Save" : "Add"}</button>
            </div>
            {(save.error ?? archive.error) && <p className="error">{explain(save.error ?? archive.error)}</p>}
          </form>
        )}
      </section>

      <section className="card">
        <h2>Payees</h2>
        <table>
          <thead><tr><th>Payee</th><th>Suggests category</th><th>Linked person</th></tr></thead>
          <tbody>
            {payees.data?.map((p) => (
              <tr key={p.id}><td>{p.name}</td><td className="muted">{p.default_account_path}</td><td className="muted">{p.contact_name}</td></tr>
            ))}
          </tbody>
        </table>
        {canPayees && (
          <form onSubmit={submitPayee}>
            <h3>Add a payee</h3>
            <div className="row">
              <label className="grow">Name<input value={payeeName} onChange={(e) => setPayeeName(e.target.value)} /></label>
              <label>Default category
                <select value={payeeAccount} onChange={(e) => setPayeeAccount(e.target.value)}>
                  <option value="">(none)</option>
                  {accounts.data?.filter((a) => postable(a) && a.kind === "expense").map((a) => <option key={a.id} value={a.id}>{a.full_path}</option>)}
                </select>
              </label>
              <label>Linked person
                <select value={payeeContact} onChange={(e) => setPayeeContact(e.target.value)}>
                  <option value="">(none)</option>
                  {contacts.data?.filter((c) => !c.archived_at).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <button disabled={!payeeName || addPayee.isPending}>Add</button>
            </div>
            {addPayee.error && <p className="error">{explain(addPayee.error)}</p>}
          </form>
        )}
      </section>
    </>
  );
}
