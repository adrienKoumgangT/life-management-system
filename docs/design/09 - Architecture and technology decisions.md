## 9. Architecture and technology decisions

- **Modular monolith** in Rust: crate `life-core` holds domain, data access, crypto, policy, storage; `life-app` holds HTTP and the binary. Modules for Finance and others will be added next to `life-core`.
- **Function interface** (ADR 0001): tables in schema `core`; routines in schema `api`; functions return data, procedures perform write-only actions. Routines are `SECURITY DEFINER` with a fixed `search_path`.
- **File storage** (ADR 0002): RustFS accessed through presigned URLs; two S3 clients, one internal for bucket, HEAD and DELETE, one signing for the browser-visible endpoint.
- **Frontend** (ADR 0010, `docs/frontend.md`): React, TypeScript, React Router, TanStack Query and the Cloudscape Design System; one shared table component; pages are lazy-loaded; a global step-up handler retries a request after re-authentication.
- **Deployment:** Docker Compose with Postgres 17, RustFS, a migration job, the API, and nginx serving the app and proxying `/api`.
- **Identifiers:** UUIDv7 generated in the database.


