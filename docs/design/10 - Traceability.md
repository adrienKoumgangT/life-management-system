## 10. Traceability

| Requirement | Use cases | Implemented in |
| --- | --- | --- |
| FR-01, FR-02 | UC-02, UC-03 | `http/auth.rs`, `api.user_register`, `api.user_auth_get` |
| FR-03 | UC-03 | `api.login_failed`, `api.login_succeeded` |
| FR-04, FR-05 | UC-04, UC-06, UC-07 | `totp.rs`, `crypto.rs`, `api.totp_*`, `api.recovery_*` |
| FR-06 | UC-05 | `Principal::require_step_up`, `api.session_mark_strong`, `StepUp.tsx` |
| FR-07 | UC-08, UC-09 | `api.session_*`, Security page |
| FR-08, FR-09 | UC-10 to UC-14 | `api.workspace_*`, `api.member_*`, Members page |
| FR-10, FR-12 | UC-12, UC-16 | `authz.rs`, `api.authz_*`, `api.grant_*` |
| FR-11 | UC-15 to UC-17 | `http/tokens.rs`, `api.token_*` |
| FR-13 | UC-20 | `api.audit_*`, `extract::audit`, Audit page |
| FR-14, FR-15 | UC-18, UC-19 | `storage.rs`, `http/files.rs`, `api.file_*`, Files page |
| NFR-01 | UC-01 | Migrations `0001`, `0007`, `db/tests/isolation.sql` |
| NFR-03 | all | `require_csrf_header` middleware |
| FR-20 to FR-22 | UC-20, UC-21 | `api.account_*`, `api.finance_seed_defaults`, Accounts page |
| FR-23 to FR-25, FR-28 | UC-22 to UC-26 | `api.transaction_create`, `finance.apply_postings`, `life_finance::domain`, TransactionForm |
| FR-26, FR-27 | UC-27, UC-28 | `api.transaction_update`, `api.transaction_void`, `finance.transaction_revision` |
| FR-29, FR-30 | UC-29 | `api.account_balances`, `api.account_register`, Register page |
| FR-31 | UC-30 | `api.transaction_list`, Transactions page |
| FR-32 to FR-34 | UC-26, UC-32 | `api.payee_*`, `api.contact_*`, `api.tag_list`, People page |
| FR-35 | UC-31 | `api.report_*`, Reports page |
| FR-36 | all writes | `core.audit_ctx` called inside each routine |


