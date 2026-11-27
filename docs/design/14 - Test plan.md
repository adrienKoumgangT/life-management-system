
## 14. Test plan

| Level | What | Where |
| --- | --- | --- |
| Database | Balances and roll-up, unbalanced and placeholder rejected, idempotency, version conflict, revision stored, report by contact, void excludes from balances, monthly summary | `db/tests/ledger.sql` (`make db-test-ledger`) |
| Unit and property | Postings validation, off-by-one never validates, per-currency balance, tag normalisation | `life-finance` (`cargo test`) |
| Authorization matrix | Each role against each finance and contact endpoint, including cross-workspace access | To write (next) |
| End to end | Create accounts, record a month, compare with a spreadsheet | Playwright, to write |
| Manual | The month-tracking routine in `docs/guides/tracking-a-month.md` | You |

