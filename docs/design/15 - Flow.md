# 15 Flow


## Import

1. Browser uploads the file to RustFS (presigned URL), then `POST /finance/imports {file_id, account_id, format, options}`.
2. API reads the object, parses (pure Rust), loads rules and history, computes fingerprints and proposals, and calls `api.import_stage`.
3. `api.import_stage` stores the batch and rows, marks exact duplicates, finds one-to-one possible matches and sets default decisions.
4. Review: `PATCH /imports/{id}/rows/{row}` and `/rows/bulk`; `POST /imports/{id}/reapply` after rule changes.
5. `POST /imports/{id}/commit` creates or links in one database transaction; `POST /imports/{id}/rollback` undoes it.

