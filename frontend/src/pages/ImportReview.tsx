import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { del, get, patch as httpPatch, post } from "../api/client";
import { useAccounts, useContacts, usePayees } from "../api/queries";
import type { ImportBatch, Me, StagedRow } from "../api/types";
import { RuleForm } from "../components/RuleForm";
import { postable } from "../lib/accounts";
import { explain } from "../lib/errors";
import { fmt } from "../lib/money";

type Tab = "all" | "attention" | "matches" | "duplicates" | "skipped";
const OUT_KINDS = ["expense", "liability", "asset", "equity"];
const IN_KINDS = ["income", "asset", "liability", "equity"];
const title = (s: string) => s.toLowerCase().split(" ").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
const needsAttention = (r: StagedRow) => r.decision === null || (r.decision === "create" && !r.proposal.category_account_id);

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
  const [open, setOpen] = useState<string | null>(null);
  const [ruleFor, setRuleFor] = useState<StagedRow | null>(null);
  const [bulkCategory, setBulkCategory] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const b = batch.data;
  const editable = b?.status === "review" && me.permissions.includes("finance:import:run") && me.permissions.includes("finance:transaction:write");
  const allRows = rows.data ?? [];

  const refresh = () => { for (const k of [["import", id], ["import-rows", id], ["imports"]]) qc.invalidateQueries({ queryKey: k }); };
  const refreshLedger = () => { for (const k of ["tx", "balances", "register", "reports", "tags", "contacts", "payees"]) qc.invalidateQueries({ queryKey: [k] }); };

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
    onSuccess: (r) => { setNotice(`Committed: ${r.created} created, ${r.linked} linked to your entries, ${r.skipped} skipped.`); refresh(); refreshLedger(); },
  });
  const discard = useMutation({ mutationFn: () => del(`/finance/imports/${id}`), onSuccess: () => { refresh(); nav("/import"); } });
  const rollback = useMutation({
    mutationFn: (reason: string) => post(`/finance/imports/${id}/rollback`, { reason }),
    onSuccess: () => { setNotice("Import rolled back."); refresh(); refreshLedger(); },
  });
  const error = patchRow.error ?? bulk.error ?? reapply.error ?? commit.error ?? discard.error ?? rollback.error;

  // Category choices: the most likely kinds first (expenses for money out, income for money in).
  const optionsFor = useMemo(() => {
    const base = (accounts.data ?? []).filter((a) => postable(a) && a.id !== b?.account_id);
    const sorted = (order: string[]) => {
      const rank = (k: string) => { const i = order.indexOf(k); return i < 0 ? 99 : i; };
      return [...base].sort((x, y) => rank(x.kind) - rank(y.kind) || x.full_path.localeCompare(y.full_path));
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
  const toggle = (rid: string) => setSelected((s) => { const n = new Set(s); if (n.has(rid)) n.delete(rid); else n.add(rid); return n; });
  const pending = (b?.undecided_count ?? 0) + (b?.needs_category_count ?? 0);

  const setRow = (r: StagedRow, patch: object) => patchRow.mutate({ rowId: r.id, patch });

  const renderRow = (r: StagedRow) => {
    const label = r.proposal.description || title(r.merchant_key) || r.description;
    const cat = r.proposal.category_account_id ?? "";
    const attention = needsAttention(r);
    return (
      <Fragment key={r.id}>
        <tr className={r.decision === "skip" ? "dim" : attention ? "attention" : undefined}>
          {editable && <td><input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label={`select row ${r.row_no}`} /></td>}
          <td className="nowrap">{r.booking_date}</td>
          <td>
            <strong>{label}</strong>
            {r.proposal.source === "rule" && <span className="tag">rule: {r.proposal.rule_name}</span>}
            {r.proposal.source === "history" && <span className="tag">learned</span>}
            {r.dup_kind === "exact" && <span className="tag">already imported</span>}
            <div className="muted small" title={r.description}>{r.description.length > 110 ? `${r.description.slice(0, 110)}…` : r.description}</div>
            {r.dup_kind === "possible" && <div className="small">Matches your entry “{r.match_description}” of {r.match_date}</div>}
          </td>
          <td className={`num nowrap ${r.amount_minor < 0 ? "neg" : "pos"}`}>{fmt(r.amount_minor, r.currency)}</td>
          <td>
            {editable ? (
              <select value={r.decision ?? ""} onChange={(e) => setRow(r, { decision: e.target.value || null })} disabled={patchRow.isPending}>
                <option value="">Decide…</option>
                {r.dup_kind !== "exact" && <option value="create">Create</option>}
                {r.match_transaction_id && r.dup_kind !== "exact" && <option value="link">Link to my entry</option>}
                <option value="skip">Skip</option>
              </select>
            ) : <span className="muted">{r.decision ?? ""}</span>}
          </td>
          <td>
            {editable && r.decision !== "skip" && r.decision !== "link" ? (
              <select value={cat} onChange={(e) => setRow(r, { category_account_id: e.target.value || null })} disabled={patchRow.isPending}>
                <option value="">Category…</option>
                {optionsFor(r).map((a) => <option key={a.id} value={a.id}>{a.full_path}</option>)}
              </select>
            ) : <span className="muted small">{accounts.data?.find((a) => a.id === cat)?.full_path ?? ""}</span>}
          </td>
          <td className="end">{editable && <button className="ghost" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? "Less" : "More"}</button>}</td>
        </tr>
        {editable && open === r.id && (
          <tr>
            <td colSpan={7}>
              <div className="row">
                <label className="grow">Payee
                  <select value={r.proposal.payee_id ?? ""} onChange={(e) => setRow(r, { payee_id: e.target.value || null })}>
                    <option value="">(none)</option>
                    {payees.data?.filter((p) => !p.archived_at).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <label className="grow">Person
                  <select value={r.proposal.contact_id ?? ""} onChange={(e) => setRow(r, { contact_id: e.target.value || null })}>
                    <option value="">(none)</option>
                    {contacts.data?.filter((c) => !c.archived_at).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="grow">Tags
                  <input key={`t-${r.id}-${r.proposal.tags.join(" ")}`} defaultValue={r.proposal.tags.join(" ")} placeholder="trip:japan-2027"
                    onBlur={(e) => { const t = e.target.value.split(/[\s,]+/).filter(Boolean); if (t.join(" ") !== r.proposal.tags.join(" ")) setRow(r, { tags: t }); }} />
                </label>
                <label className="grow">Description
                  <input key={`d-${r.id}-${r.proposal.description ?? ""}`} defaultValue={r.proposal.description ?? ""} placeholder={title(r.merchant_key)}
                    onBlur={(e) => { const v = e.target.value.trim(); if (v !== (r.proposal.description ?? "")) setRow(r, { description: v || null }); }} />
                </label>
                <button type="button" className="ghost" onClick={() => setRuleFor(r)}>Make rule from this line</button>
              </div>
            </td>
          </tr>
        )}
      </Fragment>
    );
  };

  return (
    <>
      <p><Link to="/import">← Imports</Link></p>
      <div className="row between">
        <h1>{b?.filename ?? "Import"}</h1>
        {b && <span className="tag">{b.status.replace("_", " ")}</span>}
      </div>
      {b && <p className="muted">Statement of <strong>{b.account_path}</strong> · {b.row_count} lines · {b.format.toUpperCase()}</p>}
      {b && b.warnings.length > 0 && (
        <details className="card">
          <summary>{b.warnings.length} lines were skipped while reading the file</summary>
          <ul className="small">{b.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </details>
      )}
      {notice && <p className="notice">{notice}</p>}
      {error && <p className="error">{explain(error)}</p>}

      {b?.status === "review" && (
        <section className="card">
          <div className="row between">
            <div>
              <strong>{b.create_count}</strong> to create · <strong>{b.link_count}</strong> to link to your entries · <strong>{b.skip_count}</strong> skipped
              {pending > 0 && <span className="neg"> · {pending} still need a decision or a category</span>}
            </div>
            {editable && (
              <div className="row">
                <button className="ghost" onClick={() => reapply.mutate()} disabled={reapply.isPending}>Re-apply rules</button>
                <button className="ghost danger" onClick={() => window.confirm("Throw this import away?") && discard.mutate()}>Discard</button>
                <button disabled={pending > 0 || commit.isPending} onClick={() => window.confirm(`Create ${b.create_count} transactions and link ${b.link_count}?`) && commit.mutate()}>Commit</button>
              </div>
            )}
          </div>
        </section>
      )}
      {b?.status === "committed" && (
        <section className="card row between">
          <span>Committed {b.committed_at && new Date(b.committed_at).toLocaleString()}: {b.created_tx} transactions created, {b.link_count} linked.</span>
          {me.permissions.includes("finance:transaction:write") && (
            <button className="ghost danger" onClick={() => { const reason = window.prompt("Why are you rolling this import back?"); if (reason?.trim()) rollback.mutate(reason.trim()); }}>Roll back</button>
          )}
        </section>
      )}
      {b?.status === "rolled_back" && <p className="muted">Rolled back{b.rollback_reason ? `: ${b.rollback_reason}` : ""}. The rows can be imported again.</p>}

      <div className="seg" role="tablist">
        {([["all", "All"], ["attention", "Needs attention"], ["matches", "Matches"], ["duplicates", "Duplicates"], ["skipped", "Skipped"]] as [Tab, string][]).map(([t, name]) => (
          <button key={t} type="button" className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{name} ({counts[t]})</button>
        ))}
      </div>

      {editable && selected.size > 0 && (
        <div className="card row">
          <strong>{selected.size} selected</strong>
          <select value={bulkCategory} onChange={(e) => setBulkCategory(e.target.value)}>
            <option value="">Category…</option>
            {(accounts.data ?? []).filter((a) => postable(a) && a.id !== b?.account_id).map((a) => <option key={a.id} value={a.id}>{a.full_path}</option>)}
          </select>
          <button disabled={!bulkCategory || bulk.isPending} onClick={() => bulk.mutate({ category_account_id: bulkCategory, decision: "create" })}>Set category and create</button>
          <button className="ghost" onClick={() => bulk.mutate({ decision: "skip" })}>Skip</button>
          <button className="ghost" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}

      <section className="card">
        <table>
          <thead>
            <tr>
              {editable && <th><input type="checkbox" aria-label="select all shown" checked={shown.length > 0 && shown.every((r) => selected.has(r.id))}
                onChange={(e) => setSelected(e.target.checked ? new Set(shown.map((r) => r.id)) : new Set())} /></th>}
              <th>Date</th><th>Description</th><th className="num">Amount</th><th>Action</th><th>Category</th><th />
            </tr>
          </thead>
          <tbody>{shown.map(renderRow)}</tbody>
        </table>
        {rows.isSuccess && shown.length === 0 && <p className="muted">Nothing here.</p>}
        <p className="muted small">Amounts use the statement’s sign: negative is money leaving the account. “Link to my entry” marks a transaction you typed by hand as reconciled instead of creating a duplicate.</p>
      </section>

      {ruleFor && accounts.data && (
        <div className="backdrop" role="dialog" aria-modal="true">
          <div className="dialog wide">
            <h2>Make a rule from this line</h2>
            <RuleForm
              me={me} accounts={accounts.data} payees={payees.data ?? []} contacts={contacts.data ?? []}
              initial={{
                name: title(ruleFor.merchant_key) || "New rule",
                conditions: { contains: [ruleFor.merchant_key.toLowerCase()], contains_any: [], direction: ruleFor.amount_minor < 0 ? "out" : "in" },
                actions: { category_account_id: ruleFor.proposal.category_account_id, payee_id: ruleFor.proposal.payee_id, contact_id: ruleFor.proposal.contact_id, tags: ruleFor.proposal.tags },
              }}
              onSaved={() => { setRuleFor(null); qc.invalidateQueries({ queryKey: ["rules"] }); reapply.mutate(); }}
              onCancel={() => setRuleFor(null)}
            />
          </div>
        </div>
      )}
    </>
  );
}
