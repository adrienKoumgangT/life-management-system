# Life: personal life management system

Self-hosted, multi-user-ready. Current scope: **M0 foundations, M1 auth core, M2 ledger MVP** (see `docs/`).

```
life/
├─ backend/     Rust workspace (axum + sqlx). life-core = domain/data access, life-app = HTTP + binary
├─ db/          SQL migrations (schema + the `api.*` function/procedure interface) and DB tests
├─ frontend/    React + TypeScript (Vite) with Cloudscape Design System, served by nginx in Docker
├─ infra/       Container init scripts, Postgres role bootstrap, observability configs
├─ tools/       Stand-alone helpers (PDF to CSV)
├─ docs/        Design chapters, ADRs, database and frontend guides
├─ scripts/     Helper scripts
├─ docker-compose.yml
└─ Makefile
```
`backend/crates/life-finance` holds the ledger (accounts, transactions, reports). Later: `file-service/` (Python PDF extraction, M5), more Rust modules (`finance`, ...).

## Run it

```bash
make up            # creates .env with random secrets, builds, starts everything
open http://localhost:8080
```
The first account you register becomes the owner of its workspace.
After that registration is closed unless `ALLOW_REGISTRATION=true`.

| Service | URL | Notes |
|---|---|---|
| Web + API | http://localhost:8080 | nginx serves the SPA and proxies `/api` |
| API direct | http://localhost:8081 | for `make web-dev` (Vite on :5173) |
| RustFS S3 | http://localhost:9000 | presigned URLs point here |
| RustFS console | http://localhost:9001 | login with `RUSTFS_ACCESS_KEY/SECRET_KEY` |
| Postgres | localhost:5432 | owner role only; the API uses `app_api` |

Useful: `make logs`, `make psql`, `make db-test` (and `db-test-ledger`, `-import`, `-trends`, `-fixes`), `make reset` (destroys data).

## The three rules that shape the code

1. **No SQL in the backend.** The API role can only `EXECUTE` routines in the `api` schema; tables
   live in `core` and are invisible to it. Rust calls routines through `life_core::db::Call`
   (functions for reads and writes that return data, procedures for write-only actions). See `docs/adr/0001`.
2. **Files never pass through the API.** The API issues presigned PUT/GET URLs for RustFS; the browser talks to
   RustFS directly. See `docs/adr/0002`.
3. **One policy function.** Handlers call `authz::require(...)`; they never inspect roles. See `docs/design`.

## Ledger (M2)

Accounts tree, double-entry transactions, balances, payees, people (contacts), tags, per-account register with running balance,
and monthly reports (income and spending, spending by category, money sent to and received from people).
Start with `docs/guides/tracking-a-month.md`. Rules: `docs/adr/0004-double-entry-ledger.md`.
Run `make db-test-ledger` to check the ledger invariants against the database.

## Import (M3)

Read a bank statement (CSV, OFX, QIF), review it in an inbox, and commit. Duplicates are recognised (also across overlapping files), lines that
match entries you typed by hand reconcile them instead of duplicating, categories come from rules and from what you did before, and a
committed import can be rolled back. Guide: `docs/guides/importing-a-statement.md`. Intesa PDFs: `tools/pdf-to-csv`.

## Operations (M2b)

- **API docs:** Swagger UI at http://localhost:8080/api/docs (generated from the code; disable with `ENABLE_API_DOCS=false`).
- **Observability:** `make obs-up` starts Prometheus, Alertmanager, Grafana (http://localhost:3000), Loki and exporters.
- **Health:** `/api/v1/health`, `/api/v1/readyz`, container health checks.
- **Backups:** `make backup` / `scripts/restore.sh`. There is no CI workflow in the repo yet (see `docs/design/11 - Known gaps and risks.md`).
Details in `docs/observability.md`.

## Adding a database capability

1. New migration in `db/migrations/NNNN_name.sql` creating `api.some_function` (`SECURITY DEFINER`, `SET search_path = pg_catalog, core, pg_temp`).
Grants are automatic (default privileges).
2. A typed wrapper in `backend/crates/life-core/src/repo/`.
3. Raise business errors with `ERRCODE 'LF400|LF403|LF404|LF409|LF423'`; they map to HTTP statuses.

## Frontend

React + TypeScript on the Cloudscape Design System (light/dark follows the OS). Every list is a shared `DataTable` with sorting, search,
paging and column preferences. Conventions and how to add a page: `docs/frontend.md`.

## Status

The stack builds and starts (`make up`), the SQL tests pass, and migration `0016` is applied. Still to do by hand: the manual checks in the
"First run checklist" of `docs/README.md` (a real month, a real statement) and the items in `docs/design/11 - Known gaps and risks.md`.
