import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { get, post } from "../api/client";
import type { FileRow } from "../api/types";

interface UploadUrl { file_id: string; upload_url: string; headers: Record<string, string> }

const fmt = (n: number | null) => (n == null ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

export function FilesPage() {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const files = useQuery({ queryKey: ["files"], queryFn: () => get<FileRow[]>("/files") });

  // Browser -> RustFS directly via presigned URL; the API only issues the URL and verifies the result.
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const mime = file.type || "application/octet-stream";
      const u = await post<UploadUrl>("/files/upload-url", { name: file.name, mime_type: mime });
      const res = await fetch(u.upload_url, { method: "PUT", headers: u.headers, body: file });
      if (!res.ok) throw new Error(`Upload to storage failed (${res.status})`);
      await post(`/files/${u.file_id}/complete`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["files"] }),
  });

  const download = useMutation({
    mutationFn: async (id: string) => {
      const r = await get<{ url: string }>(`/files/${id}/download-url`);
      window.location.assign(r.url);
    },
  });

  return (
    <>
      <h1>Files</h1>
      <section className="card">
        <div className="row">
          <input ref={input} type="file" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
          {upload.isPending && <span className="muted">Uploading…</span>}
        </div>
        {upload.error && <p className="error">{upload.error.message}</p>}
        {download.error && <p className="error">{download.error.message}</p>}
      </section>
      <section className="card">
        <table>
          <thead><tr><th>Name</th><th>Type</th><th className="num">Size</th><th>Added</th><th /></tr></thead>
          <tbody>
            {files.data?.map((f) => (
              <tr key={f.id}>
                <td>{f.original_name}</td>
                <td className="muted">{f.mime_type}</td>
                <td className="num">{fmt(f.size_bytes)}</td>
                <td className="muted">{new Date(f.created_at).toLocaleString()}</td>
                <td className="end"><button className="ghost" onClick={() => download.mutate(f.id)}>Download</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {files.data?.length === 0 && <p className="muted">No files yet. Choose a file above to upload it to storage.</p>}
      </section>
    </>
  );
}
