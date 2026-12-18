## 7. API summary (base path `/api/v1`)

| Area | Endpoint | Auth | Notes |
| --- | --- | --- | --- |
| System | `GET /health`, `GET /setup` | none | Setup tells the app whether to show first-run registration |
| Auth | `POST /auth/register`, `/auth/login` | none | Rate limited by nginx |
| Auth | `POST /auth/mfa/verify` | pending session | TOTP or recovery code |
| Auth | `POST /auth/logout` | session | Revokes current session |
| Auth | `POST /auth/step-up` | session | Password plus code if TOTP on |
| Auth | `GET /auth/sessions`, `DELETE /auth/sessions/{id}` | session | Device list and revoke |
| Auth | `POST /auth/totp/begin`, `POST /auth/totp/confirm`, `DELETE /auth/totp` | session, step-up | TOTP lifecycle |
| Identity | `GET /me`, `PUT /me/workspace` | session or token | Profile, workspaces, permissions; switch workspace (session only) |
| Workspaces | `GET, POST /workspaces` | session | List and create |
| Members | `GET, POST /workspaces/members`, `PATCH, DELETE /workspaces/members/{user_id}` | permission | Add, role change and removal require step-up. Only an owner can assign the owner role or change or remove an owner |
| Tokens | `GET, POST /tokens`, `DELETE /tokens/{id}` | session | Create requires step-up |
| Files | `GET /files`, `POST /files/upload-url`, `POST /files/{id}/complete`, `GET /files/{id}/download-url` | permission | Presigned URLs |
| Audit | `GET /audit-events` | `core:audit:read` | `limit`, `before` |
| Accounts | `GET, POST /finance/accounts`, `PATCH /finance/accounts/{id}` (omit `institution` or `closed_on` to keep it, send `null` to clear), `POST /finance/accounts/seed-defaults`, `GET /finance/balances?as_of=` | `finance:account:read` or `write` | - |
| Register | `GET /finance/accounts/{id}/register?from&to&children&limit&offset` | `finance:transaction:read` | - |
| Transactions | `GET, POST /finance/transactions`, `GET, PUT /finance/transactions/{id}`, `POST /finance/transactions/{id}/void` | `finance:transaction:read` or `write` | List paging: send `before_date` and `before_id` together (400 otherwise). On PUT, an omitted `status` or `tags` keeps the stored value; `tags: []` clears them |
| Payees and tags | `GET, POST /finance/payees`, `PATCH /finance/payees/{id}`, `GET /finance/tags` | `finance:transaction:read` or `write` | - |
| People | `GET, POST /contacts`, `PATCH, DELETE /contacts/{id}`, `POST /contacts/{id}/restore` | `core:contact:read` or `write` | - |
| Reports | `GET /finance/reports/monthly-summary`, `/spending`, `/by-contact` (`from`, `to`, `depth`) | `finance:report:read` | - |
| Budgets | `GET, POST /finance/budgets`, `PATCH, DELETE /finance/budgets/{id}`, `GET /finance/budgets/status?month=`, `GET /finance/budgets/{id}/history?from=&to=` | read: `finance:report:read`; write: `finance:budget:write` | Months snap to the first day. One active budget per account or tag and currency (409 `budget_exists`). PATCH changes amount, rollover, end month only. DELETE archives |
| Attachments | `GET, POST /finance/transactions/{id}/attachments` (`{file_id, kind}`), `DELETE /finance/transactions/{id}/attachments/{file_id}` | read: `finance:transaction:read`; write: `finance:transaction:write` | Upload with the normal file flow first; only a ready file can be attached. Detaching keeps the file. Download via `/files/{id}/download-url` |
| Projects | `GET, POST /projects`, `GET, PUT, DELETE /projects/{id}`, `GET, POST /projects/{id}/tasks`, `PUT, DELETE /tasks/{id}`, `GET /tasks/upcoming?until=`, `GET /projects/{id}/transactions`, `PUT, DELETE /projects/{id}/transactions/{tx_id}` | read: `projects:project:read`; write: `projects:project:write` | PUT replaces all editable fields. Cost = expense postings of non-void transactions with the project tag or linked by hand. Deleting a project removes tasks and links only |
| Project planning | `GET /projects/{id}/dashboard`; `GET, POST /projects/{id}/categories`, `PUT, DELETE /categories/{id}`; `GET, POST /projects/{id}/items` (`kind`: product, supply, expense), `PUT, DELETE /items/{id}`; `GET /projects/{id}/people`, `PUT, DELETE /projects/{id}/people/{contact_id}` | read: `projects:project:read`; write: `projects:project:write` | Every line has `cost_minor` (estimate) and `price_minor` (real, null until known), in the project currency (set on create, fixed). Activities (`/tasks`) also carry `effort` + `effort_unit` (hours or days) and `progress` 0-100; done and 100 % imply each other. Deleting a category keeps its lines as uncategorised |
| AI | `GET, POST /ai/providers`, `PUT, DELETE /ai/providers/{id}`, `POST /ai/providers/{id}/default`, `POST /ai/providers/{id}/test`; `POST /ai/chat`, `POST /ai/imports/{id}/suggest`, `POST /ai/receipt`, `POST /ai/project-plan` | use: `core:ai:use`; providers: `core:ai:manage` (list: use); the actions also need the permission of what they read | Optional `provider_id` picks a provider, else the default. Chat has read-only tools plus `propose_*` tools: the reply carries `actions` (title, summary, method, path, body) that the client sends to the normal endpoint after the user confirms; the reply `answer` is Markdown and `suggestions` holds up to 4 follow-up replies for buttons; the chat body takes a `context` (page kind, label, optional id). Suggestions are never saved by the server. Provider failures are 502 (`upstream`). See ADR 0011 |


All state-changing cookie requests need the `X-Requested-With: life` header. Errors use `application/problem+json`.

Create accepts an `Idempotency-Key` header. Update needs the `version` field. Money on the wire is `amount_minor` (integer) plus `currency`.


Import:
permission `finance:import:run`; commit and rollback also need `finance:transaction:write`
`POST/GET /finance/imports` · `GET/DELETE /finance/imports/{id}` · `GET /finance/imports/{id}/rows` · `PATCH /finance/imports/{id}/rows/{row_id}` ·
`POST /finance/imports/{id}/rows/bulk` · `POST /finance/imports/{id}/reapply|commit|rollback` · `GET/POST /finance/rules` · `PATCH/DELETE /finance/rules/{id}`.
`format` is `csv`, `ofx`, `qif` or `pdf`. A PDF is an Intesa Sanpaolo statement, read by the PDF service (`PDF_SERVICE_URL`, ADR 0012); the batch warnings carry the result of its
reconciliation (`Reconciled: ...` or `Check failed: ...`). All documented in Swagger UI under the tag *import*.

Trends:
permission `finance:report:read`; `net-worth` rejects a window longer than 30 years or with `from` after `to` (400).
`GET /finance/reports/net-worth` · `/category-monthly?kind=expense|income&depth=` · `/category-trend?account_id=` · `/category-breakdown?account_id=` ·
`/contact-trend?contact_id=` (all accept `from` and `to`). The existing `/monthly-summary` feeds the income and spending chart.

