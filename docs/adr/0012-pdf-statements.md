# ADR 0012: PDF statements are read by a small Python service and reconciled

**Status:** accepted

- **Why a service.** Reading a statement PDF needs word positions (which column an amount is in). PyMuPDF does this well and has no good Rust equivalent
  without a C dependency, so the reader is a small Python service (`tools/pdf-to-csv`, service `pdf`). The Rust API sends it the PDF and gets rows back; the rest of the
  import (rules, duplicates, review, commit) is unchanged and shared with CSV, OFX and QIF.
- **Debit or credit comes from the column**, not from the wording. The first script guessed from words such as "a Vostro favore" and from any number it found; on the
  Q3 2026 statement it read 5,199.66 of debits against 3,905.41 printed.
- **Reconciliation is part of the format.** A statement prints its own control totals, so every read is checked: debit lines against the printed debit total, credit
  lines against the credit total, and opening − debits + credits against the closing balance. The result travels as batch warnings (`Reconciled:` or `Check failed:`)
  and the review page shows it above the lines. A mismatch does not block the import (the user may fix lines in the review), it only cannot be missed.
- **Same descriptions as the CSV.** Title and detail lines are joined with single spaces like the old CSV, so merchant keys, category suggestions and duplicate
  fingerprints keep working across a CSV and a PDF of the same period.
- **Locked down.** The service parses files from outside: it publishes no port, runs read-only as an unprivileged user with no capabilities, has memory and process limits,
  keeps nothing, and caps size (20 MB) and pages (80). The API calls it with a timeout and turns its errors into messages for the user.
- **Per bank.** The endpoint is `/v1/extract/intesa`; another bank adds a reader and an endpoint, and a `format` or option in the API.
- **Tests.** The parser is tested on synthetic statements built from word positions (no real bank data in the repository), including the fused title-and-amount words
  and OCR-style thousands separators seen in the real PDFs. The real statements were used locally to verify the checks.
