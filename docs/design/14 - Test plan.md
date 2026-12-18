
## 14. Test plan

| Level | What | Where |
| --- | --- | --- |
| Database | Balances and roll-up, unbalanced and placeholder rejected, idempotency, version conflict, revision stored, report by contact, void excludes from balances, monthly summary | `db/tests/ledger.sql` (`make db-test-ledger`) |
| Unit and property | Postings validation, off-by-one never validates, per-currency balance, tag normalisation | `life-finance` (`cargo test`) |
| Authorization matrix | Each role against each finance and contact endpoint, including cross-workspace access | To write (next) |
| End to end | Create accounts, record a month, compare with a spreadsheet | Playwright, to write |
| Frontend | `npx tsc --noEmit` and `npm run build` must pass; pages were rendered against a mock API during the Cloudscape rewrite (no automated UI tests yet) | `frontend/` |
| Manual | The month-tracking routine in `docs/guides/tracking-a-month.md` | You |
| Database | Regression tests for the review fixes: omitted status and tags kept, date-only cursor, grants and tokens removed with a member, lockout | `db/tests/review_fixes.sql` (`make db-test-fixes`) |
| Unit | Amount and date parsing (including two-digit years), CSV (the Intesa sample, BOM, `;`, Latin-1), OFX, QIF, fingerprints, merchant keys, rules | `life-finance` (`cargo test`) |
| Database | Stage, duplicate and match detection, commit refusal, commit, re-import, history, rollback, re-import after rollback | `db/tests/import.sql` (`make db-test-import`) |
| Tool | PDF row logic of the Python reader | `tools/pdf-to-csv/test_reader.py` |
| Manual | Import your real January statement over the hand-entered month | `guides/importing-a-statement.md` |


### 14.1 Trends

`make db-test-trends` checks net worth (including carry-forward and a window that starts later), the category series with roll-up, the breakdown,
monthly categories and the person series.
