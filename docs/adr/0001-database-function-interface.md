# ADR 0001: The API talks to PostgreSQL only through functions and procedures

**Status:** accepted

## Context
We want the backend to contain no ad-hoc SQL (`SELECT ... FROM table`). Data rules (ledger balance, last-owner
protection, audit hash chain) should live next to the data and be impossible to bypass.

## Decision
- Tables live in schema `core` (later `finance`, ...). A schema `api` holds the public interface.
- The API connects as role `app_api`, which has `USAGE` on `api` and `EXECUTE` on its routines, and **no privileges on any table**.
- Routines are `SECURITY DEFINER` with a pinned `search_path`. They take explicit parameters (including `workspace_id`) and enforce tenancy themselves.
- **Functions** (`SELECT * FROM api.fn(...)`) return data. **Procedures** (`CALL api.proc(...)`) are for writes with no result.
  Postgres procedures cannot return row sets, hence both.
- Rust uses one helper, `life_core::db::Call`, which only builds `SELECT * FROM <routine>(...)` / `CALL <routine>(...)` with bound parameters.
  Wrapper functions in `life_core::repo::*` give each routine a typed signature.
- Business errors are raised with custom SQLSTATEs (`LF400/403/404/409/423`) and mapped to HTTP statuses.
- Migrations run as the owner role in a one-shot container before the API starts.

## Consequences
+ A compromised API process cannot read or alter tables directly, only call the exposed routines.
+ Invariants are enforced in one place; psql and tests exercise the same interface.
- No `sqlx::query!` compile-time checking (runtime-checked instead). Mitigation: integration tests against a real Postgres.
- Logic is split between PL/pgSQL and Rust; keep Rust for crypto, policy and orchestration, SQL for data rules.
- Row-level security is not used: `SECURITY DEFINER` routines bypass it, so tenancy is enforced by the explicit `workspace_id` parameters.
