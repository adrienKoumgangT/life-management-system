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


