# ADR 0007: OpenAPI generated from the handlers, plus liveness and readiness endpoints

**Status:** accepted (M2b)

- The API description is **generated** with `utoipa` from annotations next to each handler and served as Swagger UI (`/api/docs`) and JSON (`/api/openapi.json`).
Request and response types derive `ToSchema`, so schemas follow the Rust types.
- Errors are documented once as `ProblemDetails` (RFC 9457 with a stable `code`).
- Two security schemes are declared: the session cookie and the Bearer personal access token.
Swagger UI adds the CSRF header automatically.
- `ENABLE_API_DOCS` turns the documentation off (default off in code, on in the dev `.env`).
- `/health` (process + database), `/readyz` (database + object storage, 503 on failure)
and a `life-app healthcheck` subcommand for container health checks (the runtime image has no curl).
- The frontend can generate TypeScript types from the live document (`npm run gen:api`); migrating the hand-written types is incremental.

## Consequences
+ Documentation cannot drift from the code; clients can be generated.
- Every new endpoint needs an annotation and an entry in `openapi.rs`; forgetting it only hides the endpoint from the docs.
