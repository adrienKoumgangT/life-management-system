## 8. Security design

### 8.1 Authorization matrix

Permissions per role as seeded by migration `0003`. Finance permissions are included now so M2 needs no role migration.

| Permission | owner | admin | member | viewer | accountant |
| --- | --- | --- | --- | --- | --- |
| `core:workspace:read` | yes | yes | yes | yes | yes |
| `core:workspace:update` | yes | yes |  |  |  |
| `core:workspace:delete` | yes |  |  |  |  |
| `core:member:read` | yes | yes | yes | yes |  |
| `core:member:invite`, `core:member:manage` | yes | yes |  |  |  |
| `core:audit:read` | yes | yes |  |  |  |
| `core:token:manage` | yes | yes | yes |  |  |
| `core:file:read` | yes | yes | yes | yes | yes |
| `core:file:write` | yes | yes | yes |  |  |
| `finance:account:read`, `finance:transaction:read`, `finance:report:read` | yes | yes | yes | yes | yes |
| `finance:account:write`, `finance:transaction:write` | yes | yes | yes |  |  |
| `finance:import:run`, `finance:budget:write` | yes | yes | yes |  |  |
| `finance:export:run` | yes | yes |  |  | yes |

`core:workspace:update` and `core:workspace:delete` exist but have no endpoints yet.

### 8.2 Threats and mitigations

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Stolen database dump | Hashed sessions and tokens, Argon2id passwords, encrypted TOTP seeds | The encryption key lives in the API environment; protect it and back it up separately |
| SQL injection | The backend builds only `SELECT * FROM api.fn($1...)` and `CALL`, with bound parameters | Bugs inside PL/pgSQL routines |
| Compromised API process | Database role limited to `api` routines | Attacker can still call exposed routines with any parameters; workspace checks live in Rust handlers and policy |
| Cross-workspace access | Every routine takes `workspace_id`; policy checks membership permissions | Missing check in a future handler; mitigate with the authorization matrix test |
| Credential stuffing | Account lockout, nginx rate limit, uniform responses and timing | Distributed attacks on many accounts |
| TOTP brute force | Lockout applies to second factor; failure counter not reset by password success alone | Short codes remain guessable within the lockout budget |
| Session theft | HttpOnly, Secure, SameSite cookie, hashed storage, revocable, idle and absolute timeout | Malware on the user's device |
| CSRF | SameSite=Lax plus mandatory custom header | Same-site subdomain attacks if other apps share the domain |
| XSS | React escaping, CSP set by nginx | Third-party script supply chain |
| Token leakage | Shown once, hashed, scoped, expiring, no step-up or session endpoints | User stores token insecurely |
| Audit tampering | Append-only trigger, hash chain, verify routine | Someone with owner database access can rebuild the chain; ship events off-host for stronger guarantees |
| Oversized or hostile uploads | Size check after upload with deletion, private bucket, attachment download | Size limit is not enforced during upload; no malware scan |

### 8.3 Authorization decision (summary)

Deny by default. A request is allowed only if the principal has an active workspace, any token scope allows the permission, and the user's role holds the permission in that workspace (or a resource grant exists for the specific resource).


