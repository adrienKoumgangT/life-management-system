## 1. Problem definition

### 1.1 Context

A person's life is managed across many separate tools: a banking app, a spreadsheet for budgets, a task manager, a calendar, a travel planner, folders of PDFs. Each tool holds a fragment of the truth, and none of them knows about the others.

### 1.2 Problem statement

1. **Fragmented data.** Money, time, projects, and plans live in different silos, so questions that cross domains ('Can I afford this trip given my project deadlines?') cannot be answered without manual work.
2. **No ownership.** Personal data, especially financial data, sits in third-party services whose terms, pricing, and export options can change at any time.
3. **Weak access control for shared use.** A partner, an accountant, or an automation script each need a different slice of access. Consumer tools give all-or-nothing sharing.
4. **Fragile security for sensitive data.** A system that will hold bank transactions and documents needs strong sign-in, revocable sessions, scoped automation credentials, and an audit trail from the first day, not as an afterthought.

### 1.3 Vision

A private, self-hosted personal operating system where money, time, projects, and plans are connected through one shared data layer, with modules on top. The long-term modules are Finance, Projects, and Travel.

### 1.4 What M0 and M1 solve

M0 and M1 do not deliver any life-management feature yet. They deliver the **foundation every module depends on**:

- A reproducible, containerized stack that one person can run on their own hardware (M0).
- A secure identity and access layer: accounts, workspaces, roles, sessions, second factor, scoped API tokens, and an audit log (M1).
- A file storage service with presigned URLs, ready for receipts and statements (M0).
- A strict data-access rule: the application can only call database routines, never read tables directly (M0).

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

### 1.6 Scope

| In scope (M0 and M1) | Out of scope (later) |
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

### 1.7 Assumptions and constraints

- **Single operator.** One person deploys and maintains the system on a home server or small VPS.
- **Technology is fixed:** PostgreSQL, Rust (REST API), React with TypeScript (web), RustFS for object storage, Python only for later document extraction.
- **No SQL in the backend.** The API reaches data only through `api.*` functions and procedures (ADR 0001).
- **Browser-reachable storage.** Presigned URLs are signed for the host the browser uses, so RustFS must be reachable from the browser and must allow the web origin via CORS (ADR 0002).
- **Local development first.** HTTPS termination is expected from a reverse proxy in production; local runs use plain HTTP with `COOKIE_SECURE=false`.
