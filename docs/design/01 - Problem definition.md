## 1. Problem definition

### 1.1 Context

A person's life is managed across many separate tools: a banking app, a spreadsheet for budgets, a task manager, a calendar, a travel planner, folders of PDFs. Each tool holds a fragment of the truth, and none of them knows about the others.

### 1.2 Problem statement

1. **Fragmented data.** Money, time, projects, and plans live in different silos, so questions that cross domains ('Can I afford this trip given my project deadlines?') cannot be answered without manual work.
2. **No ownership.** Personal data, especially financial data, sits in third-party services whose terms, pricing, and export options can change at any time.
3. **Weak access control for shared use.** A partner, an accountant, or an automation script each need a different slice of access. Consumer tools give all-or-nothing sharing.
4. **Fragile security for sensitive data.** A system that will hold bank transactions and documents needs strong sign-in, revocable sessions, scoped automation credentials, and an audit trail from the first day, not as an afterthought.
5. Money is spread over a bank account, a card, cash, and payments to people. Bank apps show a list of transactions but cannot answer simple questions: what did I spend on groceries last month, how much did I send to my brother this year, does my balance match what I think I own. A spreadsheet can answer them but breaks as soon as there are transfers, cards, or splits.
6. Recording every transaction by hand costs time and invites mistakes, while the bank already has the data. Import must be fast, must not create  duplicates (the same file twice, overlapping periods, entries typed by hand), and must be reversible. It must also keep the ledger rules intact: balanced transactions, integer money, history preserved.
7. Trends:
  - **Month:** the booking date's calendar month. Voided transactions are never counted.
  - **Income / spent / net:** credits to income accounts, debits to expense accounts, and the difference (same as the monthly report).
  - **Averages and "Saved":** computed over **complete** months only, because the current month is still running and would pull them down.
  Saved = (income - spent) / income over those months.
  - **Net worth:** at the end of each month, assets minus liabilities, counting everything booked up to then (also what happened before the window).
  It includes opening balances, so enter them (see `guides/tracking-a-month.md`) or the line starts at zero.
  - **Category values** are shown in the account's natural sign (expenses and income as positive numbers) and include sub-accounts.
  - **Sent / received (person):** sent = money leaving your asset accounts or charged to a liability in transactions that have that person;
  received = money arriving in an asset account. Do not attach a person to transfers between your own accounts.
  - **Currencies** are never added together; a selector appears when you have more than one.



### 1.3 Vision

A private, self-hosted personal operating system where money, time, projects, and plans are connected through one shared data layer, with modules on top. The long-term modules are Finance, Projects, and Travel.
A ledger you can trust, used by hand for one real month. The exit criterion is practical: **you track a real month manually, and every account balance and report matches your bank statements.**

### 1.4 What M... solve

M0 and M1 do not deliver any life-management feature yet. They deliver the **foundation every module depends on**:

- A reproducible, containerized stack that one person can run on their own hardware (M0).
- A secure identity and access layer: accounts, workspaces, roles, sessions, second factor, scoped API tokens, and an audit log (M1).
- A file storage service with presigned URLs, ready for receipts and statements (M0).
- A strict data-access rule: the application can only call database routines, never read tables directly (M0).
- Besides the shop or landlord on a transaction (the payee), you can record **who the money went to or came from**: a person or an organisation. This answers 'how much did I send to X' and keeps a small address book that Travel and Projects can reuse later.

### 1.5 Success criteria

| ID | Criterion | How it is checked |
| --- | --- | --- |
| SC-1 | The whole stack starts from a clean machine with `make up` | Manual run on a fresh clone |
| SC-2 | The first user can register, sign in, and enable TOTP | End-to-end walkthrough |
| SC-3 | A user in one workspace can never read data of another workspace | Authorization matrix tests (to be written) |
| SC-4 | The API database role cannot read any table | `make db-test` |
| SC-5 | A file can be uploaded and downloaded without its bytes passing through the API | Files page walkthrough, API logs |
| SC-6 | Every security-relevant action produces an audit event | Audit log review; chain verification routine |
| SC-7 | A sensitive action fails without recent re-authentication and succeeds after it | Manual and automated test |
| SC-M2-1 | A month of real transactions is recorded in under 2 minutes per day | Month trial |
| SC-M2-2 | Every account balance equals the bank's balance at month end | Weekly reconciliation with the register view |
| SC-M2-3 | Monthly income, spending per category and net match a manual check | Reports page vs. statements |
| SC-M2-4 | It is impossible to commit an unbalanced transaction | `make db-test-ledger`, property tests |
| SC-M2-5 | Money sent to and received from each person is reported per month | Reports page |
| SC-M2-6 | Every change is traceable (audit event, previous version kept) | Audit log, revision table |


### 1.6 Scope

| In scope | Out of scope (later) |
| --- | --- |
| Docker Compose stack: Postgres, RustFS, API, web | Ledger, budgets, import (M2 to M4) |
| Database function/procedure interface | PDF extraction service (M5) |
| Registration of the first user, password sign-in | Passkeys (WebAuthn), planned inside M1 follow-up |
| TOTP and recovery codes, step-up re-authentication | Password reset and email verification |
| Server-side sessions, device list and revoke | Email invitations of new users |
| Workspaces, memberships, roles, permissions | Billing, public sign-up, multi-region |
| Personal access tokens with scopes | Projects and Travel modules |
| Audit log with hash chain | Native mobile apps |
| File upload and download via presigned URLs | Virus scanning, file versioning |
| Account tree, starter chart of accounts, open and close accounts | CSV, OFX and PDF import (M3 and M5) |
| Double-entry transactions, splits, transfers | Budgets and recurring transactions (M4) |
| Payees with default category, people (contacts), tags | Currency conversion and net worth in one currency |
| Balances with roll-up, register with running balance | Investments, loans with interest |
| Edit with version check, void with reason, idempotent create | Bank reconciliation flag and statement matching |
| Reports: monthly summary, spending by category, money by person | Charts beyond simple bars, exports |
| CSV (auto-detected columns, debit/credit or signed amount), OFX/QFX, QIF | PDF reading inside the app (M5, the Python tool covers it meanwhile) |
| Staging, review inbox, bulk edit, commit, rollback, discard | Bank sync (M6) |
| Exact duplicates, possible matches with manual entries (reconciliation) | Matching imported-to-imported transfers |
| Rules (contains, any, regex, direction, amount, account) and learning from history | Rule learning for payees, fuzzy matching |
| Original file kept in object storage and linked to the batch | Virus scanning |


### 1.7 Assumptions and constraints

- **Single operator.** One person deploys and maintains the system on a home server or small VPS.
- **Technology is fixed:** PostgreSQL, Rust (REST API), React with TypeScript (web), RustFS for object storage, Python only for later document extraction.
- **No SQL in the backend.** The API reaches data only through `api.*` functions and procedures (ADR 0001).
- **Browser-reachable storage.** Presigned URLs are signed for the host the browser uses, so RustFS must be reachable from the browser and must allow the web origin via CORS (ADR 0002).
- **Local development first.** HTTPS termination is expected from a reverse proxy in production; local runs use plain HTTP with `COOKIE_SECURE=false`.
