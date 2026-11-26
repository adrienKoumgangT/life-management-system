## 3. Actors and stakeholders

| Actor | Type | Description |
| --- | --- | --- |
| Owner | Human | Full control of a workspace. The first registered user owns their personal workspace. |
| Admin | Human | Manages members and data, cannot delete the workspace. |
| Member | Human | Reads and writes workspace data, can manage own API tokens. |
| Viewer | Human | Read-only access. |
| Accountant | Human | Read-only finance access plus export (finance arrives in M2 and later). |
| API client | Machine | Script or integration authenticated by a personal access token (PAT) with limited scopes. |
| Operator | Human | The person who deploys, backs up, and upgrades the system. Usually the same person as the Owner. |
| Browser app | System | The React single-page app; holds no secrets, relies on the session cookie. |
| nginx | System | Serves the app, proxies `/api`, rate limits credential endpoints, forwards client IP. |
| RustFS | System | S3-compatible object storage. |
| PostgreSQL | System | System of record; enforces data rules inside routines. |

