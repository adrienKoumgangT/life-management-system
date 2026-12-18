## 11. Known gaps and risks

Grouped by area. Items fixed by the review pass (migration `0016` and the frontend rewrite) are listed at the end so they are not rediscovered.

### 11.1 Authentication and access

| Gap | Impact | Plan |
| --- | --- | --- |
| Passkeys not implemented | Password plus TOTP only | Add WebAuthn registration and login |
| No password change, reset, or email verification | A lost password cannot be recovered without database access | Password change with step-up; an operator recovery procedure |
| Disabling TOTP or changing credentials does not revoke other sessions | A stolen session survives | Revoke other sessions on credential changes |
| A step-up right after MFA sign-in with the same code is refused | The user must wait for the next 30 s code (it no longer counts as a failed login) | Accept a step-up in the same step as the sign-in, or say so in the dialog |
| Members can only be existing users | Onboarding needs two steps | Invitation flow with email |
| No workspace rename or delete endpoint | Permissions exist without UI | Add with step-up and audit |
| `require_on` falls back to resource grants even when a token's scope check failed | Latent: nothing creates grants yet | Check scope first; apply grants to session principals only |
| Client IP is trusted from nginx headers | Spoofable if the API is exposed directly | Keep the API port bound to localhost or the private network |
| Audit write failures are logged but do not fail the request | A security event could be lost | Fail closed for finance writes |

### 11.2 Files

| Gap | Impact | Plan |
| --- | --- | --- |
| Upload size is enforced after upload, and the presigned PUT URL stays valid for its lifetime | An oversized object can exist briefly, or replace a file after `complete` | POST-policy upload with `content-length-range`; re-check size before download; sweep uncompleted objects |

### 11.3 Ledger

| Gap | Impact | Plan |
| --- | --- | --- |
| No currency conversion | Net worth only per currency | Exchange rates in a later milestone |
| No UI to rename or close accounts | API exists, screen missing | Account settings dialog |
| Posting ids change on edit | History is in revisions, not in posting ids | Accepted; see ADR 0004 |
| Reconciled status cannot be chosen on create | Reconciliation happens through import matching | Accepted |
| A payee's person refills when cleared | Cannot record a person-less transaction with a linked payee | Use another payee or unlink it |
| Amount headline is the sum of debits | For complex splits it is the size of the movement, not one number | Accepted |
| The category page shows one category at a time | No overview with sparklines | Later |
| No budget line on the charts | Arrives with M4 | M4 |

### 11.4 Import

| Gap | Impact | Plan |
| --- | --- | --- |
| A bank reference column (`id`, `reference`, `cro`) or QIF `N` field that repeats across rows becomes the fingerprint | Distinct lines are skipped as exact duplicates and cannot be committed | Use the external id only when it is unique in the file, or add an occurrence counter |
| Automatic decimal detection reads `38.761` as thousands | Ambiguous input is accepted instead of refused (`cargo test` has one failing test for this) | Decide the rule; the test or the heuristic must change |
| Transfers between two imported accounts | Appear twice unless one side is skipped | Match against imported transactions' counter-postings |
| Match heuristic ignores text | A wrong default link is possible | Show similarity; require a click when the date differs by more than a day |
| OFX and QIF lightly tested | Odd exports may fail | Add real samples as fixtures |
| QIF date order | Ambiguous | Configurable format (exists); no auto-detection |
| Rules only set category, payee, person, tags, description | No splitting of one line | Split rules later |
| Staged rows are deleted when a batch is discarded | No history of discarded reads | Keep if needed |

### 11.5 Quality and operations

| Gap | Impact | Plan |
| --- | --- | --- |
| No authorization matrix test | Cross-workspace regressions are possible | First test to add |
| No Rust integration tests, no Playwright tests, no frontend unit tests | Regressions possible; the frontend was only checked by type-check and by rendering against a mock API | Integration tests against a real Postgres; Playwright end to end |
| No CI workflow in the repo | Checks run only when someone runs them | Add `.github/workflows/ci.yml` (cargo test, tsc, `db-test*`, compose validation) |
| Frontend API types are hand-written | May drift from the API | Generate from the OpenAPI document (`npm run gen:api`) |
| Concurrent first-run requests, parallel logins | Fixed in 0016; keep the regression tests | — |
| No HTTPS proxy, off-machine backups or tested restore | Needed before use outside localhost | See `observability.md` |

### 11.6 Fixed in the review pass

| Problem | Fix |
| --- | --- |
| An admin could demote or remove an owner | Owner-only for owner changes; step-up on role change and removal |
| Editing a transaction without `status` reset it to `cleared`; omitting `tags` deleted them | `0016`: omitted values are kept |
| A rename-only account update reopened a closed account | The handler reads back omitted fields |
| Two-digit years in imports read as year 0025; OFX amounts with three decimals misread | Date parser rejects implausible years; OFX amounts use a dot decimal |
| Net-worth report accepted a window of thousands of years | Window limited to 30 years |
| Paging with half a cursor returned nothing | `0016` and a 400 in the handler |
| Parallel logins could bypass the lockout; two first-run registrations could both become owner | `api.login_attempt`; advisory lock in registration |
| Removing a member left grants and tokens | `0016` removes them |
| Logout did not clear the `__Host-` cookie in the browser | The clearing cookie has the same attributes |
| Frontend: step-up requests hung when concurrent; sign-out did not show the sign-in page; rule priority 0 became 100; transaction form kept stale accounts when switching mode; non-JSON API errors crashed the client | Fixed in the Cloudscape rewrite (`docs/frontend.md`) |
