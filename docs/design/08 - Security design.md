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
| `projects:project:read` | yes | yes | yes | yes |  |
| `projects:project:write` | yes | yes | yes |  |  |
| `core:ai:use` | yes | yes | yes |  |  |
| `core:ai:manage` | yes | yes |  |  |  |
| `finance:export:run` | yes | yes |  |  | yes |
| `core:contact:read` | yes | yes | yes | yes | yes |
| `core:contact:write` | yes | yes | yes |  |  |


`core:workspace:update` and `core:workspace:delete` exist but have no endpoints yet.

Role hierarchy rules enforced on top of the matrix: only an owner can assign the owner role, and only an owner can change or remove an
owner (an admin holds `core:member:manage` but cannot strip an owner). Adding a member, changing a role and removing a member all need
step-up. The last owner cannot be removed or demoted. Removing a member also deletes their resource grants and revokes their tokens for
that workspace.

### 8.2 Threats and mitigations

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Stolen database dump | Hashed sessions and tokens, Argon2id passwords, encrypted TOTP seeds | The encryption key lives in the API environment; protect it and back it up separately |
| SQL injection | The backend builds only `SELECT * FROM api.fn($1...)` and `CALL`, with bound parameters | Bugs inside PL/pgSQL routines |
| Compromised API process | Database role limited to `api` routines | Attacker can still call exposed routines with any parameters; workspace checks live in Rust handlers and policy |
| Cross-workspace access | Every routine takes `workspace_id`; policy checks membership permissions | Missing check in a future handler; mitigate with the authorization matrix test |
| Credential stuffing | Account lockout (5 failures, then 30 s doubling to 1 h), counted atomically before the password check so parallel guesses cannot slip past it; nginx rate limit; uniform responses and timing | Distributed attacks on many accounts |
| TOTP brute force | Lockout applies to second factor; failure counter not reset by password success alone; a replayed (already used) code is refused without counting as a guess | Short codes remain guessable within the lockout budget |
| Session theft | HttpOnly, Secure, SameSite cookie, hashed storage, revocable, idle and absolute timeout | Malware on the user's device |
| CSRF | SameSite=Lax plus mandatory custom header | Same-site subdomain attacks if other apps share the domain |
| XSS | React escaping, CSP set by nginx | Third-party script supply chain |
| Token leakage | Shown once, hashed, scoped, expiring, no step-up or session endpoints | User stores token insecurely |
| Audit tampering | Append-only trigger, hash chain, verify routine | Someone with owner database access can rebuild the chain; ship events off-host for stronger guarantees |
| Oversized or hostile uploads | Size check after upload with deletion, private bucket, attachment download | Size limit is not enforced during upload, and a presigned URL stays valid for its lifetime (the object could be replaced after `complete`); no malware scan |
| Lost update from two sessions | Version check on edit | A client that ignores the version |
| Double submit or retry | Idempotency key (the web app reuses a key only for an identical request body) | Clients that send no key |
| Silent history rewrite | Revision snapshots, void instead of delete, append-only audit | Database owner access |
| Cross-workspace reads | Every routine takes the workspace id; accounts, payees, contacts are checked against it | See the authorization matrix test gap |
| Wrong totals through rounding | Integer minor units only | None known |


### 8.3 Integrity layers

1. The web form builds balanced postings and shows a live balance in Custom mode.
2. The Rust domain function rejects invalid input with a clear message.
3. The write routine enforces every rule and raises specific errors.
4. A deferred constraint trigger refuses to commit any unbalanced transaction.
5. The audit event is written in the same transaction as the change, so a change without audit cannot be committed.


### 8.4 Authorization decision (summary)

Deny by default. A request is allowed only if the principal has an active workspace, any token scope allows the permission, and the user's role holds the permission in that workspace (or a resource grant exists for the specific resource).


