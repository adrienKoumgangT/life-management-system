## 2. Quality attributes

| Attribute | Target | Mechanism |
| --- | --- | --- |
| Security | Compromised API process cannot read tables | Dedicated DB role with `EXECUTE` on `api` only; `SECURITY DEFINER` routines |
| Security | Stolen database dump does not reveal sessions, tokens, or TOTP seeds | Session ids and token secrets stored as SHA-256 hashes; TOTP seeds encrypted with AES-256-GCM; passwords hashed with Argon2id |
| Security | Online guessing is slow | Per-account lockout (5 failures, then 30 s doubling to 1 h), nginx rate limit on credential endpoints |
| Privacy and ownership | All data stays on operator hardware, exportable | Self-hosted, open formats, no third-party calls |
| Auditability | Tampering with history is detectable | Append-only table, update/delete trigger, SHA-256 hash chain, verify routine |
| Operability | One command to start, one to reset | Compose, Makefile, migration container |
| Maintainability | New capability needs few touchpoints | Migration, typed repo wrapper, handler (see README) |
| Performance | Interactive responses for one household | Single Postgres, connection pool, no premature caching |

