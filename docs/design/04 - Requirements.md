## 4. Requirements

### 4.1 Functional requirements

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-01 | The first user can register; further registration is closed unless the operator enables it. | Must |
| FR-02 | A user can sign in with email and password. Passwords must be 12 to 256 characters. | Must |
| FR-03 | After five failed attempts an account is locked with exponentially growing delay. | Must |
| FR-04 | A user can enable TOTP, receives 10 single-use recovery codes, and can disable TOTP. | Must |
| FR-05 | When TOTP is enabled, sign-in requires a TOTP or recovery code before the session becomes usable. | Must |
| FR-06 | Sensitive actions require re-authentication within the last 10 minutes (step-up). | Must |
| FR-07 | A user can list and revoke their signed-in devices; sign-out revokes the current session. | Must |
| FR-08 | A user can belong to several workspaces and switch the active one. | Must |
| FR-09 | Authorized users can add existing users to a workspace, change roles, and remove members. A workspace must always keep at least one owner. | Must |
| FR-10 | Permissions are named `module:resource:action` and granted through roles; one central function decides. | Must |
| FR-11 | A user can create personal access tokens limited to a subset of their permissions, with expiry, shown once, revocable. | Must |
| FR-12 | Resource-level grants can extend a permission to a single resource (storage ready, no endpoints yet). | Should |
| FR-13 | Security-relevant actions are written to an append-only, hash-chained audit log, readable by owners and admins. | Must |
| FR-14 | Users with permission can upload a file via a presigned URL and download it via a presigned URL. | Must |
| FR-15 | The system rejects uploads larger than the configured limit and removes them. | Should |
| FR-16 | Domain events can be recorded in a transactional outbox (dispatcher arrives with the first consumer). | Could |
| FR-20 | Accounts form a tree with a type: asset, liability, income, expense, equity. Group accounts never hold postings. | Must |
| FR-21 | A starter chart of accounts can be created once on an empty ledger. | Should |
| FR-22 | An account can be renamed (descendants follow) and closed only when its balance is zero. | Must |
| FR-23 | A transaction has a date, description, status, optional notes, tags, optional payee, optional person, and 2 to 50 postings. | Must |
| FR-24 | The postings of a transaction sum to zero in every currency. Amounts are integer minor units; zero amounts are rejected. | Must |
| FR-25 | A posting's currency must match its account's currency when the account has one. | Must |
| FR-26 | Transactions can be edited. The previous version is stored; edits need the version the client saw. | Must |
| FR-27 | Transactions can be voided with a reason. Voided transactions leave balances and reports but stay visible on request. | Must |
| FR-28 | Creating a transaction twice with the same Idempotency-Key creates it once. | Should |
| FR-29 | Balances are derived from postings, per account (own) and including sub-accounts (total), per currency, optionally as of a date. | Must |
| FR-30 | The register of an account lists its postings newest first with a running balance per currency, filterable by date. | Must |
| FR-31 | Transactions can be listed and filtered by date, account (with sub-accounts), payee, person, tag and free text, with keyset paging. | Must |
| FR-32 | Payees have an optional default category and an optional linked person. A payee's person fills in when none is chosen. | Should |
| FR-33 | People are persons or organisations with name, email, phone and notes. They are archived, never deleted. | Must |
| FR-34 | Tags are lower-case labels like `trip:japan-2027`, created on use. | Must |
| FR-35 | Reports: monthly income, spending and net; spending by category (depth 2); sent and received per person. All per currency. | Must |
| FR-36 | Every finance write appends an audit event in the same database transaction. | Must |
| FR-30 | A statement can be read from CSV, OFX or QIF with sensible defaults and overridable settings. | Must |
| FR-31 | Lines are staged and visible before anything reaches the ledger. | Must |
| FR-32 | A line already imported is never imported again (exact duplicate), including overlapping files; identical lines on one day stay separate. | Must |
| FR-33 | A line that matches an entry made by hand (same account and amount, within 4 days) is offered as a link, which reconciles instead of duplicating. | Must |
| FR-34 | Each line gets a proposed category from rules, otherwise from earlier use of the same merchant. | Must |
| FR-35 | Rules can be created from a statement line and re-applied to a batch without overwriting manual choices. | Must |
| FR-36 | Commit is atomic, requires a decision for every line and a category for every line to create, and names the failing line on error. | Must |
| FR-37 | A committed import can be rolled back; created transactions are voided, linked entries restored. | Must |
| FR-38 | Every import action is audited in the same transaction as the change. | Must |


### 4.2 Non-functional requirements

| ID | Requirement |
| --- | --- |
| NFR-01 | The API database role holds no privileges on tables or on routines outside `api`. |
| NFR-02 | Session cookie is HttpOnly, SameSite=Lax, Secure in production, with the `__Host-` prefix when Secure. |
| NFR-03 | State-changing, cookie-authenticated requests must carry the `X-Requested-With: life` header. |
| NFR-04 | Unknown-email and wrong-password sign-ins are indistinguishable by response and timing. |
| NFR-05 | TOTP time steps and recovery codes cannot be replayed. |
| NFR-06 | Session lifetime: 14 days idle timeout and 90 days absolute. |
| NFR-07 | Presigned upload URLs live 10 minutes, download URLs 5 minutes. |
| NFR-08 | Errors follow RFC 9457 problem+json with a stable machine-readable `code`. |
| NFR-09 | Migrations are forward-only and run in a one-shot container with the owner role before the API starts. |
| NFR-10 | Secrets come from environment variables generated by `make env`; none are committed. |
| NFR-20 | Ledger integrity is enforced by Rust validation, write routines, and a deferred constraint trigger. |
| NFR-21 | No floating point in storage, API or calculations; the UI floats are for display only. |
| NFR-22 | Currencies are ISO codes; decimals follow the currency (JPY has none). |
| NFR-23 | List endpoints are bounded (50 by default, 200 maximum; register up to 1000). |
| NFR-24 | Finance reads and writes respect the workspace boundary and the permissions in section 8. |
| NFR-30 | Amounts are exact: text to minor units without floats; extra precision is refused. |
| NFR-31 | Files up to 10 MB and 5000 lines; larger files are rejected with a clear message. |


