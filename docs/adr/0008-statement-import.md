# ADR 0008: Statement import with a review inbox, duplicate fingerprints and reconciliation

**Status:** accepted (M3)

## Context
Typing a month by hand works, but the bank already has the data. Importing must never make the ledger worse: no duplicates when a file
is imported twice or overlaps a previous one, no silent loss of entries typed by hand, and an easy way back.

## Decision
- **Parse in Rust, not in SQL.** `life_finance::import` is pure (bytes in, rows out): CSV (delimiter, header and column detection, separate
  debit/credit columns or one signed amount), OFX/QFX (SGML and XML) and QIF. Amounts become integer minor units without floats; more
  precision than the currency has is refused, not rounded. The original upload stays in RustFS and is referenced by the batch.
- **Statement sign.** `amount_minor` positive = money into the statement account, negative = out. That equals the ledger sign of the posting
  on that account for both bank accounts (assets) and cards (liabilities), so a created transaction is `statement account: amount`,
  `category: -amount`.
- **Staging first.** A file becomes an `import_batch` with `staged_transaction` rows. Nothing touches the ledger until **commit**, which is
  one database transaction (all or nothing; errors name the row).
- **Duplicates.** Every row gets a fingerprint: `sha256(account, bank id)` when the file has one (OFX FITID), otherwise
  `sha256(account, date, amount, currency, normalised text, occurrence)`. The *occurrence* counter keeps two identical purchases on one day as
  two rows, and makes re-importing the same file or an overlapping period reproduce the same fingerprints. A row whose fingerprint is already
  on a non-void transaction is an **exact duplicate** and is skipped by default. Voiding a wrong import frees its fingerprints.
- **Reconciliation instead of duplication.** A new row that has the same amount on the same account within 4 days of a transaction you
  entered by hand (and not yet imported) is a **possible match**. The default is *link*: the manual entry is marked `reconciled`, gets the
  fingerprint, and no second transaction is created. The choice is visible per row and reversible by rollback.
- **Categorisation.** Rules (priority order, first match wins; conditions: contains all, contains any, regex, direction, amount range,
  account; actions: category, payee, person, tags, description) and, when no rule matches, the category used before for the same
  *merchant key* (the statement text without date, card and bank reference noise). Edits by hand are never overwritten by re-applying rules.
- **Rollback.** A committed batch can be rolled back: created transactions are voided (with a reason, history kept), linked entries return to
  their previous status and lose the fingerprint, and the rows can be imported again.
- **PDF stays outside for now.** The Python reader (`tools/pdf-to-csv`) produces a CSV; the importer reads that. M5 turns the reader into a service.

## Consequences
+ Safe to import repeatedly; manual tracking and imports coexist.
+ The parsers and the rules engine are plain functions with unit tests; the SQL side has its own test (`db/tests/import.sql`).
- A transfer between two imported accounts shows up in both statements. The second statement's line does not match the transaction the first import created (it already has a fingerprint), so skip one side. Matching imported-to-imported transfers is a later improvement.
- The match heuristic looks at amount and date, not text; a wrong default link is possible, which is why matches have their own tab.
- QIF dates do not say whether the day or the month comes first; the date format is configurable and defaults to day first.
