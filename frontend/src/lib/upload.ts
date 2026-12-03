import { post } from "../api/client";

interface UploadUrl { file_id: string; upload_url: string; headers: Record<string, string> }

/** Browser -> RustFS directly with a presigned URL; the API only issues the URL and verifies the result. */
export async function uploadFile(file: File): Promise<string> {
  const mime = file.type || "application/octet-stream";
  const u = await post<UploadUrl>("/files/upload-url", { name: file.name, mime_type: mime });
  const res = await fetch(u.upload_url, { method: "PUT", headers: u.headers, body: file });
  if (!res.ok) throw new Error(`Upload to storage failed (${res.status})`);
  await post(`/files/${u.file_id}/complete`);
  return u.file_id;
}
