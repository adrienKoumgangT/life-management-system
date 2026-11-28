# ADR 0004: Double-entry ledger with immutable history

**Status:** accepted (M2)

## Decision
- Every transaction has 2 to 50 **postings**; postings sum to zero **per currency**. Debit is positive, credit is negative.
  Transfers between your own accounts are therefore never spending, and credit cards, loans and splits need no special cases.
- Money is `bigint` minor units plus an ISO currency code. No floats in the database, the API, or any calculation
  (the UI uses floats only to *display* a value).
- Accounts form a tree (`Expenses:Food:Groceries`). Group accounts (`is_placeholder`) never receive postings. Balances are
  **derived** from postings (own and rolled-up), never stored.
- Rules are enforced in three places: Rust (`life_finance::domain`, fast friendly errors), the write routines (authoritative),
  and a deferred constraint trigger on `finance.posting` (even a buggy routine cannot commit an unbalanced transaction).
- **History is immutable.** Editing a transaction stores a snapshot of the previous state in `finance.transaction_revision` and bumps `version`;
voiding keeps the row with `status = 'void'` and a reason.
Edits require the version the client saw (`version_conflict` otherwise).
Voided transactions are excluded from balances and reports.
- Finance write routines append their **audit event inside the same database transaction** (fail-closed):
no committed change without its audit record.
They receive the actor context as a `p_ctx` JSON parameter.
- `Idempotency-Key` on create makes retries safe.
- No currency conversion in M2: balances and reports are per currency.

## Consequences
+ Integrity is checkable by anyone with SQL access (sum of postings per transaction is zero).
+ Sign flipping for display (liability, income, equity) is a presentation concern handled in the UI.
- Editing replaces postings, so a transaction's posting ids are not stable across versions; use the revision snapshots for history.
- Multi-currency totals (net worth in one currency) need the exchange-rate table, planned later.
