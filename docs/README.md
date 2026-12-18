# Documentation

| Where | What |
|---|---|
| `design/` | The design document, split into numbered chapters (problem, requirements, use cases, domain, API, security, architecture, tests, gaps, pages) |
| `adr/` | Architecture decision records. Where an ADR and the design chapters differ, the ADR wins |
| `database.md` | Migrations, how to write a routine, the SQL tests, what migration 0016 changed |
| `frontend.md` | Cloudscape conventions, the shared table, charts, how to add a page |
| `guides/` | How-to guides: `tracking-a-month.md`, `importing-a-statement.md` |
| `observability.md` | Metrics, logs, dashboards, alerts, Swagger, health checks, backups |
| `samples/` | Example statements |

ADRs: 0001 database function interface, 0002 RustFS presigned files, 0003 repo layout and stack, 0004 double-entry ledger,
0005 contacts and payees, 0006 observability stack, 0007 OpenAPI and health, 0008 statement import, 0009 charts, 0010 Cloudscape frontend, 0011 AI providers, 0012 PDF statements.

## Milestone status

| Milestone | Status |
|---|---|
| M0 Foundations: repo, Compose, Postgres, RustFS, migrations, API skeleton, web shell | built, stack starts and is healthy |
| M1 Auth core: users, workspaces, password + TOTP + recovery codes, sessions, PATs, RBAC, audit, step-up | built; passkeys not yet |
| M2 Ledger MVP: accounts tree, transactions with postings, balances, payees, contacts, tags, register, monthly reports | built; SQL tests pass |
| M2b Operations: Swagger/OpenAPI, Prometheus, Grafana, Loki, alerts, health checks, backups | built; CI workflow not in the repo yet |
| M2c Trends and detail pages | built |
| M2d Review pass: Cloudscape frontend, shared tables, migration 0016 and backend fixes | done (see `../MILESTONES.md`) |
| M3 Import: CSV/OFX/QIF, review inbox, duplicates, reconciliation, rules, rollback | built; SQL tests pass |
| M4 Budgets, receipts, recurring and forecast | budgets and receipts built; recurring and forecast still open |
| AI: switchable providers, assistant, import categorisation, receipt reading, project planning | built; tested against a fake provider only |
| Projects: total budget, categories, activities, products, supplies, expenses, people, dashboard | built; SQL tests pass; calendar view not built |

"Built" means the code compiles, the stack starts and the automated checks below pass; the manual checks (a real month, a real statement) are
still yours to do.

## First run checklist

1. `make up`, open http://localhost:8080, register the first user.
2. Automated checks: `cd backend && cargo test`; `make db-test`, `make db-test-ledger`, `make db-test-import`, `make db-test-trends`, `make db-test-fixes`;
   `cd frontend && npm install && npx tsc --noEmit`; `cd tools/pdf-to-csv && python3 -m unittest -v test_reader`.
3. Upload a file on the Files page (checks RustFS CORS and presigned URLs).
4. Enable TOTP, sign out, sign in again.
5. Accounts: create starter accounts, record a few transactions, check Reports (`guides/tracking-a-month.md`).
6. Import `docs/samples/intesa-example.csv` into a test account (`guides/importing-a-statement.md`).
7. `make obs-up`, open http://localhost:3000 (Grafana, folder Life) and http://localhost:8080/api/docs (Swagger UI).
8. `make backup`, then restore the dump into a scratch database once.

Known test status: `cargo test` has one failing test, `import::amount::tests::refuses_garbage_and_extra_precision`
(`38.761` with automatic decimals is read as thousands; the test expects a refusal). It fails without the review changes too; decide whether
the rule or the test is right.

## Known gaps

The list lives in `design/11 - Known gaps and risks.md`.

## Dependency constraints worth knowing

| Constraint | Why |
|---|---|
| `#[async_trait]` on every `FromRequestParts` impl (`http/extract.rs`) | axum 0.7 declares the extractor traits with `async_trait`; a plain `async fn` impl fails with a confusing E0195 "lifetime parameters ... do not match". Remove the attribute only when moving to axum 0.8 |
| One `utoipa` version in the whole workspace (`[workspace.dependencies]`) | Two versions give "the trait `ToSchema` is not implemented" even though the derive is present. Check with `cargo tree -d \| grep utoipa` |
| `utoipa` 5 with `utoipa-swagger-ui` 8 | Newer pairs need axum 0.8 |
| `zip = "~2.2"` build-dependency | `utoipa-swagger-ui` 8.1.0's build script does not compile against zip 2.3+ |
| `Cargo.lock` committed, Docker builds with `--locked` | Image builds match local builds |
