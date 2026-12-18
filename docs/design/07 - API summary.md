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


All state-changing cookie requests need the `X-Requested-With: life` header. Errors use `application/problem+json`.

Create accepts an `Idempotency-Key` header. Update needs the `version` field. Money on the wire is `amount_minor` (integer) plus `currency`.


Import:
permission `finance:import:run`; commit and rollback also need `finance:transaction:write`
`POST/GET /finance/imports` · `GET/DELETE /finance/imports/{id}` · `GET /finance/imports/{id}/rows` · `PATCH /finance/imports/{id}/rows/{row_id}` ·
`POST /finance/imports/{id}/rows/bulk` · `POST /finance/imports/{id}/reapply|commit|rollback` · `GET/POST /finance/rules` · `PATCH/DELETE /finance/rules/{id}`.
All documented in Swagger UI under the tag *import*.

Trends:
permission `finance:report:read`; `net-worth` rejects a window longer than 30 years or with `from` after `to` (400).
`GET /finance/reports/net-worth` · `/category-monthly?kind=expense|income&depth=` · `/category-trend?account_id=` · `/category-breakdown?account_id=` ·
`/contact-trend?contact_id=` (all accept `from` and `to`). The existing `/monthly-summary` feeds the income and spending chart.

