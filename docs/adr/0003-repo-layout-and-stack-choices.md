# ADR 0003: Monorepo layout and stack choices for M0 to M1

**Status:** accepted

- One repo, one folder per layer: `backend/`, `frontend/`, `db/`, `infra/`, `docs/`, later `file-service/`.
- Rust: axum 0.7, sqlx 0.8 (runtime queries only), `argon2`, `aes-gcm` (TOTP secrets at rest), own small RFC 6238 TOTP implementation.
- Frontend: React Router (instead of TanStack Router in the design doc, to keep the routing surface small), TanStack Query, and the Cloudscape Design System for components, layout and theming (light/dark follows the OS).
- UUIDv7 generated in Postgres (`core.uuid_v7()`) so the DB is the single ID authority.
- Emails are stored lower-cased text (not `citext`) with a CHECK constraint.
- Per-IP rate limiting is done by nginx (`limit_req`), per-account lockout by the database.
- Passkeys are deferred to a follow-up inside M1.
