## 11. Known gaps and risks

| Gap | Impact | Plan |
| --- | --- | --- |
| Code not compiled or run | Unknown compile and runtime errors | First task: build, fix, run the checklist in `docs/README.md` |
| Passkeys not implemented | Password plus TOTP only | Add WebAuthn registration and login |
| No password change, reset, or email verification | A lost password cannot be recovered without database access | Add password change with step-up; define an operator recovery procedure |
| Disabling TOTP or changing credentials does not revoke other sessions | A stolen session survives | Revoke other sessions on credential changes |
| Members can only be existing users | Onboarding needs two steps | Invitation flow with email |
| No workspace rename or delete endpoint | Permissions exist without UI | Add with step-up and audit |
| Audit write failures are logged but do not fail the request | A security event could be lost | Fail closed for finance writes in M2 |
| Upload size enforced after upload | Storage can briefly hold an oversized object | POST-policy upload if needed |
| Client IP is trusted from nginx headers | Spoofable if the API is exposed directly | Keep the API port bound to localhost or the private network |
| No automated tests beyond unit tests | Regressions possible | Authorization matrix, integration tests with a real Postgres, Playwright |
| No OpenAPI document | Hand-written client types may drift | Generate the spec and client in CI |
| Code not compiled or run | Unknown compile and runtime errors | Build, fix, run the checklist in `docs/README.md` |
| No currency conversion | Net worth only per currency | Exchange rates in a later milestone |
| No UI to rename or close accounts | API exists, screen missing | Add an account settings dialog |
| Posting ids change on edit | History is in revisions, not in posting ids | Acceptable; documented in ADR 0004 |
| Reconciled status not exposed on create | Reconciliation is manual by comparison | Statement matching with import (M3) |
| A payee's person refills when cleared | Cannot record a person-less transaction with a linked payee | Use another payee or unlink it |
| Amount headline is the sum of debits | For complex splits it is the size of the movement, not one number | Fine for M2 |
| No authorization matrix test yet | Cross-workspace regressions are possible | First test to add |
| Not compiled or run | Compile and runtime errors likely | Build, run the checklist in `docs/README.md` |
| Transfers between two imported accounts | Appear twice unless one side is skipped | Match against imported transactions' counter-postings |
| Match heuristic ignores text | A wrong default link is possible | Show similarity, require a click when the date differs by more than 1 day |
| OFX and QIF lightly tested | Odd exports may fail | Add real samples as fixtures |
| QIF date order | Ambiguous | Configurable format |
| Rules only set category, payee, person, tags, description | No splitting of one line into several | Split rules later |
| Staged rows are deleted when a batch is discarded | No history of discarded reads | Keep if needed |


### 11.1 trends

- The category page lists one category at a time; there is no overview of all categories with sparklines yet.
- No budget line on the charts (arrives with M4).
- Net worth is per currency; there is no conversion into one currency until exchange rates exist.

