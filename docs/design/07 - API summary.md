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
| Members | `GET, POST /workspaces/members`, `PATCH, DELETE /workspaces/members/{user_id}` | permission | Add requires step-up |
| Tokens | `GET, POST /tokens`, `DELETE /tokens/{id}` | session | Create requires step-up |
| Files | `GET /files`, `POST /files/upload-url`, `POST /files/{id}/complete`, `GET /files/{id}/download-url` | permission | Presigned URLs |
| Audit | `GET /audit-events` | `core:audit:read` | `limit`, `before` |

All state-changing cookie requests need the `X-Requested-With: life` header. Errors use `application/problem+json`.


