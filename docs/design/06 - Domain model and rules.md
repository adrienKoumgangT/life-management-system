## 6. Domain model and rules

### 6.1 Core entities

| Entity | Description | Key rules |
| --- | --- | --- |
| User | A person who can sign in | Email stored lower-case and unique; status active, disabled, or pending |
| Credential | Password, TOTP seed, recovery code (passkey later) | One password and one TOTP per user; recovery codes unique per user |
| Session | A signed-in device | Stores only the hash of the cookie value; can be `mfa_pending`; absolute expiry plus idle timeout |
| Workspace | The unit of data ownership and sharing | Every future data row belongs to one workspace |
| Membership | User in workspace with a role | At least one owner per workspace |
| Role and role permission | Named bundle of permissions | Seeded by migration |
| Resource grant | Permission on a single resource for one user | Requires membership |
| API token | Scoped machine credential | Stores only the hash of the secret; pinned to a workspace |
| Audit event | Immutable record of an action | Hash chained; update and delete are blocked by a trigger |
| File | Metadata of an object in storage | Status `pending` or `ready`; key unique |
| Outbox event and job | Reserved for asynchronous work | Not yet consumed |

### 6.2 Error codes

| Database SQLSTATE | HTTP | API `code` | Meaning |
| --- | --- | --- | --- |
| LF400 | 400 | bad\_request | Invalid input |
| LF403 | 403 | forbidden | Not allowed (also closed registration, non-member) |
| LF404 | 404 | not\_found | Missing resource |
| LF409 | 409 | conflict | Duplicate, last owner |
| LF423 | 423 | locked | Account temporarily locked |
| (none) | 401 | unauthorized, invalid\_credentials | Not signed in or wrong credentials |
| (none) | 403 | step\_up\_required | Re-authenticate and retry |
| other | 500 | internal | Logged server-side, generic message to client |


