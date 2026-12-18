# Life: milestones

A private, self-hosted personal life management system. Stack: PostgreSQL, Rust API, React + TypeScript, RustFS for files, Python only for document extraction later.

Status legend: **done** (built and running), **built** (code written, needs the checks listed), **next**, **planned**.

## Done and in progress

### M0: Foundations (done)
- Single repo with a folder per layer: `backend`, `frontend`, `db`, `infra`, `docs`, `scripts`.
- Docker Compose stack: Postgres, RustFS, one-shot migration job, API, nginx web app.
- The API talks to the database only through `api.*` functions and procedures; its role cannot read tables.
- Files go through RustFS with presigned upload and download URLs.
- `make up` creates `.env` with random secrets and starts everything.

### M1: Auth core (done, passkeys still missing)
- First-user registration, password login with Argon2id, account lockout.
- TOTP with recovery codes, step-up re-authentication for sensitive actions.
- Server-side sessions with device list and revoke; personal access tokens with scopes.
- Workspaces, members, roles and permissions, one central policy check.
- Hash-chained append-only audit log.
- Web app: sign in, security settings, members, files, audit log.

### M2: Ledger MVP (built, one trial left)
- Account tree with a starter chart of accounts, double-entry transactions with splits and transfers.
- Balances with roll-up, per-account register with running balance, payees, tags.
- People (contacts): record who money was sent to or received from, with a report per person.
- Edit with version check, void with reason, idempotent create, audit written in the same transaction.
- Reports: monthly income, spending and net; spending by category; money by person.
- Migration `0012` fixes the deferred balance trigger permission error.
- Still to do: run `make db-test-ledger` and `cargo test`, then track one real month and match every balance to the bank (`docs/guides/tracking-a-month.md`).

### M2b: Operations and API docs (built, needs first run)
- Swagger UI and OpenAPI document generated from the handlers (`/api/docs`).
- Prometheus metrics from the API (HTTP, per-routine database timings, sign-in and ledger events), Alertmanager with alert rules.
- Grafana dashboards (API, Infrastructure, Logs), Loki and Alloy for container logs, exporters for Postgres and nginx, black-box probes.
- Liveness and readiness endpoints, container health checks, JSON logs with request ids.
- Backup and restore scripts, CI workflow (backend, frontend, database tests, Compose validation).
- Details: `docs/observability.md`.

### M2c: Trends and detail pages (built, needs first run)
- Trends page: income vs spending vs net, net worth at each month end, spending by category stacked, 6/12/24 months, averages over complete months.
- Person page: sent and received per month, all-time totals, latest transactions.
- Category page: monthly trend with average, share of spending, breakdown by sub-category, latest transactions.
- Charts use Cloudscape's SVG chart; series come from SQL routines (`0015`).

### M2d: Review pass (done)
- Frontend rebuilt on the Cloudscape Design System (ADR 0010, `docs/frontend.md`): app shell, forms, dialogs, charts, dark mode.
- One shared table (`DataTable`) with sorting, search, paging, resizable and hideable columns and remembered preferences.
- Frontend bugs fixed: concurrent step-up requests, sign-out, rule priority 0, stale accounts in the transaction form, non-JSON API errors, import-review selection across pages.
- Backend and SQL fixes (migration `0016`, `docs/database.md`): owner protection and step-up for member changes, omitted status/tags kept on edit, account update no longer reopens, date and OFX parsing, atomic lockout, registration race, member removal cleans grants and tokens.
- Open items from the review are in `docs/design/11 - Known gaps and risks.md`.

### M3: Import (built, needs first run)
- CSV (column auto-detection, separate debit/credit or signed amount, Italian and English numbers), OFX/QFX and QIF.
- Review inbox: decisions per line, bulk edit, categories proposed by rules and by earlier use of the same merchant.
- Duplicates: re-importing the same or an overlapping file creates nothing; identical purchases on one day stay separate.
- Reconciliation: statement lines that match entries typed by hand are linked (marked reconciled) instead of duplicated.
- Rules (contains, any, regex, direction, amount, account) with "make rule from this line"; atomic commit; rollback of a whole import.
- Tool: `tools/pdf-to-csv` turns an Intesa PDF statement into the CSV; since M5a the app also reads the PDF directly.
- Still to do: build and run, then import a real month over your hand-entered one.

## Next

### M4a: Budgets (built)
- Monthly amount per expense category (sub-categories included) or tag, optional rollover. Migration `0017`, `api.budget_*`, `/budgets` page.
- Void transactions are ignored; spending is counted in the budget currency only.
- Still to do: compare against your spreadsheet (the exit check).

### M4b: Receipts (built)
- Receipts and invoices attached to transactions (migration `0018`), using the file service; "Receipts" action on the Transactions page.

### M4c: Recurring and forecast (not started)
- Recurring transactions and a simple cash-flow forecast.

## Planned

### M5a: PDF statements (built)
- The Import page reads Intesa Sanpaolo PDF statements through a small Python service (`pdf` in `docker-compose.yml`, `tools/pdf-to-csv`, ADR 0012). Migration `0023`.
- Every statement is reconciled: debit total, credit total and opening to closing balance. The three 2026 statements match to the cent. A mismatch is shown on the review page.
- Still to do: other banks, scans without a text layer (needs OCR), a real month imported by you.

### M5b: More extraction (not started)
- Small stateless Python service: bank statement and receipt extraction from PDF and scans.
- Balance check on every statement (opening + rows = closing).
- Per-bank parsers with test fixtures; everything lands in the review inbox.
- Distributed tracing (OpenTelemetry) is worth adding here, once there are two services.
- Exit check: 90% of rows approved without edits.

### M6: Bank sync and insights
- Open banking (PSD2) through an aggregator, if it covers your banks.
- Exchange rates and net worth in one currency, savings goals, subscription detector.
- Exports (CSV, JSON, ledger format) and tax-ready reports.
- Exit check: routine spending needs almost no manual entry.

### After M6: other modules
- **AI:** built (ADR 0011): switchable providers (Claude, OpenAI, Gemini, DeepSeek, local), assistant chat over your data (floating window or side drawer on every page, Ctrl/Cmd + K, with page labels and confirmable actions), import categorisation, receipt reading, project plan suggestions. Not yet tried with real provider keys.
- **Projects:** built (M6a): projects with total budget, categories, activities (effort, progress), products, supplies, expenses (cost and price), people, a dashboard, links to budgets, tags and transactions (migrations 0019, 0020). Calendar view still planned.
- **Travel:** trips with budget, bookings and documents; trip costs come from tagged transactions.
- **Assistant:** natural-language questions over your data, with redaction and an opt-in or local model.

## Carry-over backlog

| Item | Why it matters |
|---|---|
| Passkeys (WebAuthn) | Stronger sign-in than password + TOTP |
| Password change and reset, email verification | Today a lost password needs database access to fix |
| Revoke other sessions when credentials change | A stolen session should not survive |
| Invite members who have no account yet | Onboarding is two steps today |
| Account settings screen (rename, close) | The API exists, the screen does not |
| Authorization matrix test | Proves every role can only do what it should, across workspaces |
| Migrate hand-written frontend types to the generated OpenAPI types | Removes drift between API and UI |
| Integration tests against a real Postgres, Playwright end-to-end tests | Catch bugs like the deferred-trigger permission error earlier |
| HTTPS reverse proxy, off-machine backups, a tested restore | Needed before real use outside localhost |

## Decisions that apply to every milestone
- Money is integer minor units plus a currency code; no floats in storage or calculations.
- History is never rewritten: edits keep a snapshot, deletes are voids, the audit log is append-only.
- All data access goes through database routines; no SQL in the backend.
- Build and finish one module at a time; do not start Projects or Travel before the ledger is trusted.
