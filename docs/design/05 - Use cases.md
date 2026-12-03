## 5. Use cases

### 5.1 Overview

| ID | Use case | Primary actor | Requirements |
| --- | --- | --- | --- |
| UC-01 | Start the system | Operator | NFR-09, NFR-10 |
| UC-02 | Register the first account | Owner | FR-01 |
| UC-03 | Sign in with password | Any user | FR-02, FR-03 |
| UC-04 | Complete second factor | Any user | FR-05 |
| UC-05 | Re-authenticate for a sensitive action (step-up) | Any user | FR-06 |
| UC-06 | Enable TOTP | Any user | FR-04 |
| UC-07 | Disable TOTP | Any user | FR-04 |
| UC-08 | Review and revoke signed-in devices | Any user | FR-07 |
| UC-09 | Sign out | Any user | FR-07 |
| UC-10 | Create a workspace | Any user | FR-08 |
| UC-11 | Switch the active workspace | Any user | FR-08 |
| UC-12 | Add a member | Owner, Admin | FR-09, FR-10 |
| UC-13 | Change a member's role | Owner, Admin | FR-09 |
| UC-14 | Remove a member | Owner, Admin | FR-09 |
| UC-15 | Create a personal access token | Member and above | FR-11 |
| UC-16 | Call the API with a token | API client | FR-11, FR-10 |
| UC-17 | Revoke a token | Member and above | FR-11 |
| UC-18 | Upload a file | Member and above | FR-14, FR-15 |
| UC-19 | Download a file | Any role with `core:file:read` | FR-14 |
| UC-20 | Review the audit log | Owner, Admin | FR-13 |
| UC-20 | Create the starter accounts | Owner, Admin, Member | - |
| UC-21 | Add or rename an account | Owner, Admin, Member | - |
| UC-22 | Record an expense | Member and above | - |
| UC-23 | Record income | Member and above | - |
| UC-24 | Transfer between my accounts | Member and above | - |
| UC-25 | Record a split or custom entry | Member and above | - |
| UC-26 | Record money sent to or received from a person | Member and above | - |
| UC-27 | Edit a transaction | Member and above | - |
| UC-28 | Void a transaction | Member and above | - |
| UC-29 | Check an account against the bank (register) | Any role with transaction read | - |
| UC-30 | Find transactions (filters, tags, search) | Any role with transaction read | - |
| UC-31 | Review the month (reports) | Any role with report read | - |
| UC-32 | Manage people and payees | Member and above | - |
| UC-40 | Import a statement (upload, read, review, commit) | - | - |
| UC-41 | Import the same or an overlapping period again | - | - |
| UC-42 | Reconcile entries typed by hand with the statement | - | -|
| UC-43 | Create a rule from a statement line | - | - |
| UC-44 | Roll back an import | - | - |
| UC-45 | Discard a batch that was read wrongly | - | - |


### 5.2 Detailed use cases

#### UC-02 Register the first account

- **Actor:** future Owner. **Trigger:** opens the app on a fresh installation.
- **Preconditions:** no user exists, or the operator set `ALLOW_REGISTRATION=true`.
- **Main flow:**
  1. The app asks `GET /setup` and shows 'Create the first account'.
  2. The user enters name, email, and a password of at least 12 characters.
  3. The API hashes the password with Argon2id and calls `api.user_register`.
  4. The routine creates the user, the password credential, a personal workspace, and an owner membership in one transaction.
  5. The API creates a session, sets the cookie, and writes `auth.register` to the audit log.
- **Alternative flows:** A1 registration closed, error `registration_closed` (403). A2 email already used, `email_taken` (409). A3 password too short, 400.
- **Postconditions:** user is signed in and owns a workspace.

#### UC-03 Sign in with password

- **Preconditions:** the user has an account and is not locked.
- **Main flow:**
  1. User submits email and password.
  2. API looks up the account. If it does not exist or is not active, it still verifies a dummy hash, writes `auth.login_failed`, and answers `invalid_credentials`.
  3. If `locked_until` is in the future, the API answers `locked` (423).
  4. API verifies the password. On failure it increments the failure counter (locking after five), audits, and answers `invalid_credentials`.
  5. On success without TOTP, the counter resets, a session is created, the cookie is set, `auth.login` is audited.
  6. On success with TOTP, a session in state `mfa_pending` is created and the response says `mfa_required: true`. The counter is not reset yet.
- **Postconditions:** an active session (no TOTP) or a pending session (TOTP).

#### UC-04 Complete second factor

- **Preconditions:** a pending session exists.
- **Main flow:** the user enters a 6-digit TOTP or a recovery code. The API checks the account is not locked, verifies the code (TOTP within one 30 s step of skew, step must be newer than the last used step; recovery codes are single use), marks the session complete, resets the failure counter, and audits `auth.login`.
- **Alternative flow:** wrong code, the failure counter increases, `auth.mfa_failed` is audited, answer `invalid_credentials`.
- **Postconditions:** the session is fully active and has a fresh strong-authentication timestamp.

#### UC-05 Step-up re-authentication

- **Trigger:** the user performs a sensitive action: enabling or disabling TOTP, creating a token, adding a member.
- **Main flow:**
  1. The API finds no strong authentication in the last 10 minutes and answers `step_up_required` (403).
  2. The web client opens a dialog, the user enters the password (and a code if TOTP is on).
  3. `POST /auth/step-up` verifies both, updates the session's strong-authentication time, audits `auth.step_up`.
  4. The client automatically retries the original request once.
- **Alternative flows:** wrong credentials, error shown in the dialog. User cancels, the original action is abandoned. API tokens can never satisfy step-up.

#### UC-06 Enable TOTP

- **Preconditions:** active session, recent strong authentication, TOTP not yet enabled.
- **Main flow:** the user starts setup, the API generates a 20-byte secret, stores it encrypted as unverified, and returns the Base32 secret and an `otpauth` URL. The user adds it to an authenticator app and submits a code. The API verifies it, marks TOTP verified, stores the first used step, generates 10 recovery codes (stored only as hashes), and returns them once.
- **Postconditions:** subsequent sign-ins require a second factor. Audit events `auth.totp_begin` and `auth.totp_enabled` exist.

#### UC-12 Add a member

- **Actor:** Owner or Admin. **Preconditions:** permission `core:member:invite`, recent strong authentication, the invitee already has an account.
- **Main flow:** enter email and role. If the role is `owner`, the actor must be an owner. The routine adds the membership and the API audits `workspace.member_added`.
- **Alternative flows:** unknown email (404), already a member (409), invalid role (400).
- **Business rule:** removing or demoting the last owner is rejected (`last_owner`, 409).

#### UC-15 Create a personal access token

- **Preconditions:** permission `core:token:manage`, session (not a token) authentication, recent strong authentication.
- **Main flow:** the user names the token, selects permissions from those they hold, and optionally an expiry (default 90 days, maximum 365). The API stores only the SHA-256 of the secret and returns `lpat_<id>_<secret>` once. Audit event `token.created`.
- **Rule:** a token's scopes can only narrow what its creator can do at the time of each request.

#### UC-16 Call the API with a token

- **Main flow:** the client sends `Authorization: Bearer lpat_...`. The API resolves the token (not revoked, not expired, user active), records last use, and builds a principal with the token's scopes and its pinned workspace. For each call the central policy requires both the user's role permission and the scope.
- **Limits:** tokens cannot use session-only endpoints (device list, TOTP, token management) and cannot satisfy step-up.

#### UC-18 Upload a file

- **Preconditions:** permission `core:file:write`.
- **Main flow:**
  1. The browser calls `POST /files/upload-url` with name and MIME type.
  2. The API creates a `pending` file row with key `<workspace>/<uuid>` and returns a presigned PUT URL (10 minutes) and the `Content-Type` header that must be sent.
  3. The browser uploads the bytes directly to RustFS.
  4. The browser calls `POST /files/{id}/complete`.
  5. The API issues `HEAD` against RustFS. If the object is missing, error. If it exceeds `MAX_UPLOAD_BYTES`, the object and the row are deleted and an error is returned. Otherwise the file is marked `ready` and `file.uploaded` is audited.
- **Postconditions:** file is `ready` and listed.

#### UC-19 Download a file

- **Main flow:** the API checks `core:file:read` (or a resource grant), confirms the file is `ready` in the active workspace, returns a presigned GET URL (5 minutes) with an attachment filename, and audits `file.download_url_issued`.

#### UC-20 Review the audit log

- **Preconditions:** `core:audit:read`. The user sees the latest events of the active workspace with time, actor, action, IP, and details, newest first, with cursor-style paging by id.

#### UC-22 Record an expense

- **Preconditions:** permission `finance:transaction:write`; at least one asset or liability account and one expense account.
- **Main flow:** the user opens New transaction in Expense mode, enters date, description, amount, the account it was paid from and the category, optionally payee, person, tags. The app builds two postings (category debit, paying account credit) and sends them with an Idempotency-Key. The routine validates and stores the transaction, links tags, appends an audit event, and the lists refresh.
- **Alternative flows:** A1 choosing a payee with a default category pre-selects the category. A2 amount has too many decimals for the currency, the form explains. A3 the account is closed before the date, `account_closed`. A4 network retry with the same key returns the first transaction.
- **Postconditions:** the paying account decreases and the category total increases by the same amount.

#### UC-24 Transfer between my accounts

- **Main flow:** From and To are both asset or liability accounts. The transaction debits the destination and credits the source. Nothing appears in spending reports because no expense account is touched.
- **Alternative flow:** accounts in different currencies are refused in Transfer mode; use Custom split with one posting pair per currency.

#### UC-26 Money sent to a person

- **Main flow:** record an Expense (or Custom split) and choose the **person**. The report 'People and organisations' counts the outflow from your asset accounts as *sent*. A payee linked to the person selects them automatically.
- **Rule:** do not attach a person to a transfer between your own accounts, it would count as both sent and received.

#### UC-27 Edit a transaction

- **Main flow:** the user opens Edit, changes values, saves. The client sends the version it loaded. The routine locks the row, stores the old version in the revision table, applies the change, increments the version, audits.
- **Alternative flow:** another session changed the transaction first, the routine answers `version_conflict`, the user reloads.

#### UC-28 Void a transaction

- **Main flow:** the user gives a reason. The routine stores a revision, sets status `void`, keeps the postings, audits. Balances and reports exclude it; the list shows it only with 'Show voided'.

#### UC-29 Check an account against the bank

- **Main flow:** open the account from Accounts. The register lists lines newest first with the running balance. The user compares the balance at a date with the bank app; a difference points to a missing or duplicated transaction.

#### UC-31 Review the month

- **Main flow:** choose a month. The page shows income, spent and net per currency, spending per top-level category with bars, money sent and received per person, and a six-month trend.


