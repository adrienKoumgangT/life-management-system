# ADR 0002: File storage in RustFS with presigned URLs

**Status:** accepted

## Decision
- RustFS (S3-compatible) runs in Compose. The API creates the bucket at startup.
- Upload: `POST /files/upload-url` creates a `pending` row and returns a presigned PUT URL (10 min).
  The browser uploads directly, then calls `POST /files/:id/complete`; the API `HEAD`s the object, enforces `MAX_UPLOAD_BYTES`
  (deleting oversize objects), and marks the file `ready`.
- Download: `GET /files/:id/download-url` returns a presigned GET URL (5 min) after a permission check.
- Presigned URLs are signed for `S3_PUBLIC_ENDPOINT` (what the browser can reach), while the API talks to RustFS on the internal `S3_ENDPOINT`.
  Presigning is local computation; it needs no network call.
- Object keys are `<workspace_id>/<file_id>`; the DB row is the source of truth for ownership.
- RustFS must allow the web origin via CORS (`RUSTFS_CORS_ALLOWED_ORIGINS`).
- Request checksums are set to "when required" in the S3 client so presigned URLs do not carry extra checksum headers that some S3-compatible servers reject.

## Consequences
+ The API never streams file bytes. 
- The size limit is enforced after upload, not during; a POST-policy upload could enforce it earlier if needed.
