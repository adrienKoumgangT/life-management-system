# Documentation

- `design/` Design document for Core, Auth and Finance (export the Claude doc to Markdown here).
- `adr/` Architecture decision records (0004 ledger, 0005 contacts and payees).
- `guides/` How-to guides, starting with `tracking-a-month.md`.
- `observability.md` Metrics, logs, dashboards, alerts, Swagger, health checks, backups.

## Milestone status

| Milestone | Status |
|---|---|
| M0 Foundations: repo, Compose, Postgres, RustFS, migrations, API skeleton, web shell | scaffolded |
| M1 Auth core: users, workspaces, password + TOTP + recovery codes, sessions, PATs, RBAC, audit, step-up | scaffolded; passkeys not yet |
| M2 Ledger MVP: accounts tree, transactions with postings, balances, payees, contacts, tags, register, monthly reports | scaffolded (not compiled or run) |
| M2b Operations: Swagger/OpenAPI, Prometheus, Grafana, Loki, alerts, health checks, backups, CI | scaffolded (not compiled or run) |
| M3 CSV import and review inbox | next |

## First run checklist

1. `cd backend && cargo generate-lockfile && cargo build` fix any compile errors; commit `Cargo.lock`.
2. `cd frontend && npm install && npx tsc --noEmit`; commit `package-lock.json`.
3. `make up`, open http://localhost:8080, register the first user.
4. `make db-test` (the API role must not be able to read `core.*`).
5. Upload a file on the Files page (checks RustFS CORS + presigned URLs).
6. Enable TOTP, log out, log in again.
7. `make db-test-ledger` (ledger invariants: balance, idempotency, versions, reports).
8. Accounts → create starter accounts, record a few transactions, check Reports (see `guides/tracking-a-month.md`).
9. `cd backend && cargo test` (domain and property tests).
10. `make obs-up`, open http://localhost:3000 (Grafana, folder Life) and http://localhost:8080/api/docs (Swagger UI).
11. `make backup`, then restore the dump into a scratch database once.

## Known gaps in M1

- **Passkeys (WebAuthn)** are not implemented yet; the `credential` table already has the columns.
- No OpenAPI generation yet; `frontend/src/api/types.ts` is written by hand.
- No Rust integration tests or Playwright tests yet (the authorization matrix test is the first to add).
- Row-level security is replaced by the function interface (see ADR 0001); revisit if you add a second DB client.
