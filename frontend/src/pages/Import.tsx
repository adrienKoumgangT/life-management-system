import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { get, post } from "../api/client";
import { useAccounts } from "../api/queries";
import type { ImportBatch, Me } from "../api/types";
import { postable } from "../lib/accounts";
import { explain } from "../lib/errors";
import { uploadFile } from "../lib/upload";

const STATUS: Record<ImportBatch["status"], string> = { review: "In review", committed: "Committed", rolled_back: "Rolled back", discarded: "Discarded" };

function formatOf(file: File): string {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return ext === "ofx" || ext === "qfx" ? "ofx" : ext === "qif" ? "qif" : "csv";
}

export function ImportPage({ me }: { me: Me }) {
  const nav = useNavigate();
  const accounts = useAccounts();
  const batches = useQuery({ queryKey: ["imports"], queryFn: () => get<ImportBatch[]>("/finance/imports") });
  const canRun = me.permissions.includes("finance:import:run");
  const [accountId, setAccountId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [delimiter, setDelimiter] = useState("");
  const [decimal, setDecimal] = useState("auto");
  const [dateFormat, setDateFormat] = useState("");
  const [invert, setInvert] = useState(false);

  const start = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Choose a file");
      const fileId = await uploadFile(file);
      const options: Record<string, unknown> = {};
      if (delimiter) options.delimiter = delimiter[0];
      if (decimal !== "auto") options.decimal = decimal;
      if (dateFormat) options.date_format = dateFormat;
      if (invert) options.invert_sign = true;
      return post<{ id: string }>("/finance/imports", { file_id: fileId, account_id: accountId, format: formatOf(file), options });
    },
    onSuccess: (r) => nav(`/import/${r.id}`),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); start.mutate(); };
  const statementAccounts = (accounts.data ?? []).filter((a) => postable(a) && (a.kind === "asset" || a.kind === "liability"));

  return (
    <>
      <div className="row between">
        <h1>Import</h1>
        <Link to="/rules">Categorisation rules →</Link>
      </div>
      <p className="muted">Bring in a bank statement (CSV, OFX or QIF). Nothing is written to your ledger until you have reviewed it and pressed Commit.</p>

      {canRun && (
        <form className="card" onSubmit={submit}>
          <h2>New import</h2>
          <div className="row">
            <label className="grow">Account the statement belongs to
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">Choose…</option>
                {statementAccounts.map((a) => <option key={a.id} value={a.id}>{a.full_path}</option>)}
              </select>
            </label>
            <label className="grow">File
              <input type="file" accept=".csv,.ofx,.qfx,.qif,.txt" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
            <button disabled={!file || !accountId || start.isPending}>{start.isPending ? "Reading…" : "Read statement"}</button>
          </div>
          <details>
            <summary>File settings (only needed if the preview looks wrong)</summary>
            <div className="row">
              <label>Delimiter<input value={delimiter} maxLength={1} placeholder="auto" onChange={(e) => setDelimiter(e.target.value)} style={{ width: "5rem" }} /></label>
              <label>Decimal separator
                <select value={decimal} onChange={(e) => setDecimal(e.target.value)}>
                  <option value="auto">Detect</option><option value="dot">Dot (1,234.56)</option><option value="comma">Comma (1.234,56)</option>
                </select>
              </label>
              <label>Date format<input value={dateFormat} placeholder="%d.%m.%Y" onChange={(e) => setDateFormat(e.target.value)} style={{ width: "9rem" }} /></label>
              <label className="check"><input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} />Flip signs</label>
            </div>
            <p className="muted small">Columns are found by name (data_operazione, data_valuta, descrizione, addebiti, accrediti, or date, description, amount…). Statements with separate debit and credit columns, like the Intesa Sanpaolo export, work as they are.</p>
          </details>
          {start.error && <p className="error">{explain(start.error)}</p>}
        </form>
      )}

      <section className="card">
        <h2>Imports</h2>
        <table>
          <thead><tr><th>When</th><th>File</th><th>Account</th><th>Status</th><th>Rows</th><th /></tr></thead>
          <tbody>
            {batches.data?.map((b) => (
              <tr key={b.id}>
                <td className="nowrap muted">{new Date(b.created_at).toLocaleString()}</td>
                <td>{b.filename ?? "(file)"} <span className="tag">{b.format}</span></td>
                <td className="small muted">{b.account_path}</td>
                <td>{STATUS[b.status]}</td>
                <td className="small">
                  {b.status === "committed"
                    ? `${b.created_tx} created, ${b.link_count} linked`
                    : `${b.row_count - b.exact_count - b.possible_count} new, ${b.possible_count} matches, ${b.exact_count} duplicates`}
                </td>
                <td className="end"><Link to={`/import/${b.id}`}>{b.status === "review" ? "Review" : "Open"}</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
        {batches.data?.length === 0 && <p className="muted">Nothing imported yet.</p>}
      </section>
    </>
  );
}
