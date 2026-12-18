# Database

Postgres 17. Tables live in `core` (identity, workspaces, files, audit) and `finance` (ledger, import). The API role (`app_api`) cannot read
any table; it can only `EXECUTE` routines in the `api` schema (ADR 0001).

## Migrations

Files in `db/migrations`, applied in order by `make up` (the `migrate` job). **Never edit a migration that has been applied**; add a new one.

| # | Purpose |
|---|---|
| 0001 | Schemas `core` and `api`, grants and default privileges |
| 0002 | Core tables, UUIDv7 generator |
| 0003 | Roles and permissions (RBAC seed) |
| 0004 | Auth routines: users, credentials, sessions, TOTP, lockout |
| 0005 | Workspaces, members, authorization lookups |
| 0006 | API tokens, files, audit log |
| 0007 | Lockdown: the API role touches no tables |
| 0008 | Ledger tables, contacts, tags, revisions |
| 0009 | Master data routines: contacts, accounts, payees, tags, starter chart |
| 0010 | Transactions: create, edit (version check, revision snapshot), void, list |
| 0011 | Register and monthly reports |
| 0012 | Balance trigger runs with the owner's rights |
| 0013 | Import tables (batches, staged rows, rules) |
| 0014 | Import routines: stage, review, commit, rollback |
| 0015 | Trends: net worth, category series, person series |
| 0016 | Review fixes (see below) |
| 0017 | Budgets: `finance.budget`, `api.budget_*` routines (monthly amount per expense category or tag, optional rollover) |
| 0018 | Attachments: `finance.transaction_file`, `api.transaction_file_*` (receipts and invoices linked to transactions; the bytes stay in object storage) |
| 0019 | Projects: `projects` schema (project, task, project_transaction), `api.project_*` and `api.task_*`, `projects:project:read/write` permissions |
| 0020 | Project planning: total budget and currency, categories, activities with effort and progress, products, supplies, expenses (cost and price), people, dashboard |
| 0021 | Projects: `projected_minor` (price where known, else cost) on the project list, for the projects dashboard |
| 0022 | AI providers: `core.ai_provider` (encrypted key), `api.ai_provider_*`, `core:ai:use` and `core:ai:manage` permissions |
| 0023 | Import batches may have format `pdf` |

### 0016: review fixes

Every routine keeps its signature (`CREATE OR REPLACE`), so grants are unchanged.

| Routine | Before | Now |
|---|---|---|
| `api.transaction_update` | Omitted `status` reset to `cleared` | Omitted status keeps the current one |
| `finance.apply_tags` | Always deleted existing tags | `NULL` keeps tags, `'{}'` clears them |
| `api.transaction_list` | A cursor with only `before_date` returned nothing | Date-only cursor pages by date |
| `api.user_register` | Two first-run requests could both create an owner | Serialised with an advisory lock |
| `api.member_remove` | Left resource grants and tokens behind | Deletes grants, revokes the member's tokens for the workspace |
| `api.login_attempt` (new) | Lockout check and failure count were separate steps, so parallel guesses all got through | Counts the attempt under a row lock before the password check; returns the lock expiry |

Matching Rust changes: update handlers pass `tags: None` when the client omits them; `PATCH /finance/accounts/{id}` reads back the current
institution and closed date when the client omits them (send `null` to clear); login counts the attempt before verifying the password;
a replayed (already used) authenticator code returns 400 and does not count towards the lockout.

## Writing a routine

1. `SECURITY DEFINER`, `SET search_path = pg_catalog, core, pg_temp`, parameters prefixed `p_`.
2. Grants are automatic (default privileges give `EXECUTE` on new `api` routines to `app_api`).
3. Business errors use `ERRCODE 'LF400|LF403|LF404|LF409|LF423'`; they map to HTTP statuses.
4. Write routines take `p_ctx` (actor, token, IP, request id) and write the audit event in the same transaction.
5. For "field omitted" versus "field cleared", pass `NULL` for omitted and decide in the routine; do not use `coalesce(p_x, <default>)` where
   the default would overwrite stored data.
6. Add a regression test in `db/tests`.

## Tests

Plain SQL, each in a transaction that is rolled back. Run as the owner role.

| Target | File | Checks |
|---|---|---|
| `make db-test` | `isolation.sql` | The API role cannot read `core.*` |
| `make db-test-ledger` | `ledger.sql` | Balances and roll-up, rejection of unbalanced/placeholder postings, idempotency, version conflict, revisions, void |
| `make db-test-import` | `import.sql` | Staging, duplicates, matches, commit, re-import, rollback |
| `make db-test-trends` | `trends.sql` | Net worth, category series, breakdown, person series |
| `make db-test-fixes` | `review_fixes.sql` | The 0016 fixes |
| `make db-test-budgets` | `budgets.sql` | Budget vs. actual, rollover, void ignored, tag budgets, validation, workspace isolation |
| `make db-test-attachments` | `attachments.sql` | Attach and detach, kinds, pending files refused, workspace isolation |
| `make db-test-projects` | `projects.sql` | Tasks and deadlines, cost by tag or link, planning (categories, activities, items, people), dashboard totals, validation, isolation |
| `make db-test-ai` | `ai.sql` | Providers: default handling, key kept or replaced or cleared and never listed, validation, isolation |

`db/tests/ledger.sql` reads `finance` tables directly, so it needs the owner role (`life_owner`), not `app_api`.
