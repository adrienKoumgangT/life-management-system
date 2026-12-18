//! Statement import: upload (via the files API) -> parse and stage -> review in the inbox -> commit (or roll back).
use super::{
    error::ApiResult,
    extract::{audit_ctx, Authed, ClientInfo},
};
use crate::state::AppState;
use axum::{extract::{Path, State}, http::StatusCode, Json};
use life_core::{authz, repo, AppError};
use life_finance::{
    domain::normalize_tag,
    import::{
        self, fingerprint,
        rules::{self, Actions, Conditions, Rule, RuleSet, StatementRow},
        Format, ParseOptions,
    },
    import_repo as irepo, perm, repo as frepo,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use uuid::Uuid;

/// Reading a batch needs the import permission; changing the ledger (commit, rollback) also needs transaction write.
async fn require_import(st: &AppState, p: &life_core::authz::Principal) -> Result<Uuid, AppError> {
    authz::require(&st.db, p, perm::IMPORT_RUN).await
}

async fn require_ledger_write(st: &AppState, p: &life_core::authz::Principal) -> Result<Uuid, AppError> {
    let ws = authz::require(&st.db, p, perm::IMPORT_RUN).await?;
    authz::require(&st.db, p, perm::TRANSACTION_WRITE).await?;
    Ok(ws)
}

fn clean_tags(tags: &[String]) -> Result<Vec<String>, AppError> {
    tags.iter()
        .map(|t| normalize_tag(t).ok_or_else(|| AppError::BadRequest(format!("invalid tag {t:?}: use letters, digits and : _ . - only"))))
        .collect()
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct StartImportBody {
    /// A file already uploaded through /files/upload-url.
    file_id: Uuid,
    /// The ledger account the statement belongs to (a bank account or a card).
    account_id: Uuid,
    /// csv, ofx, qif or pdf (an Intesa Sanpaolo statement; read by the PDF service)
    format: String,
    options: Option<ParseOptions>,
}

/// Reads the uploaded file, proposes categories (rules, then history), finds duplicates and matches with entries you
/// made by hand, and stages everything for review. Nothing reaches the ledger yet.
#[utoipa::path(post, path = "/api/v1/finance/imports", tag = "import", summary = "Parse an uploaded statement into a review batch",
    request_body = StartImportBody,
    responses((status = 200, description = "Batch created", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn start(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(b): Json<StartImportBody>) -> ApiResult<Json<Value>> {
    let ws = require_import(&st, &p).await?;
    let format = Format::parse(&b.format).ok_or_else(|| AppError::BadRequest("format must be csv, ofx, qif or pdf".into()))?;
    let file = repo::file::get(&st.db, ws, b.file_id).await?.ok_or(AppError::NotFound)?;
    if file.status != "ready" {
        return Err(AppError::BadRequest("the file upload has not finished".into()).into());
    }
    let accounts = frepo::account_list(&st.db, ws).await?;
    let account = accounts.iter().find(|a| a.id == b.account_id).ok_or(AppError::NotFound)?;
    let base = repo::workspace::list(&st.db, p.user_id).await?.into_iter().find(|w| w.id == ws).map(|w| w.base_currency).unwrap_or_else(|| "EUR".into());
    let currency = account.currency.clone().unwrap_or(base);

    let bytes = st.storage.get_bytes(&file.storage_key, import::MAX_IMPORT_BYTES).await?;
    let opts = b.options.unwrap_or_default();
    let opts_json = serde_json::to_value(&opts).map_err(AppError::internal)?;
    let parse_currency = currency.clone();
    let parsed = if format == Format::Pdf {
        import::pdf::into_parsed(read_pdf(&st, bytes).await?)?
    } else {
        tokio::task::spawn_blocking(move || import::parse(format, &bytes, &parse_currency, &opts))
            .await
            .map_err(|e| AppError::Internal(e.into()))??
    };
    if let Some(c) = parsed.currency.as_deref() {
        if c != currency {
            return Err(AppError::BadRequest(format!("the file is in {c} but the account is in {currency}")).into());
        }
    }

    let ruleset = RuleSet::new(irepo::rule_list(&st.db, ws).await?);
    let keys: Vec<String> = parsed.rows.iter().map(|r| fingerprint::merchant_key(&r.description)).collect();
    let unique: Vec<String> = keys.iter().cloned().collect::<HashSet<_>>().into_iter().collect();
    let history = irepo::history(&st.db, ws, unique).await?;
    let fingerprints = fingerprint::assign(account.id, &currency, &parsed.rows);

    let rows: Vec<Value> = parsed
        .rows
        .iter()
        .zip(&keys)
        .zip(&fingerprints)
        .map(|((r, key), fp)| {
            let row = StatementRow { account_id: account.id, description: &r.description, amount_minor: r.amount_minor };
            let proposal = rules::propose(&ruleset, &history, &row, key);
            json!({
                "row_no": r.row_no,
                "booking_date": r.booking_date.to_string(),
                "value_date": r.value_date.map(|d| d.to_string()),
                "description": r.description,
                "amount_minor": r.amount_minor,
                "external_id": r.external_id,
                "fingerprint": fp,
                "merchant_key": key,
                "raw": r.raw,
                "proposal": proposal,
            })
        })
        .collect();

    let input = irepo::StageInput {
        account_id: account.id,
        file_id: Some(file.id),
        filename: file.original_name.as_deref(),
        format: format.as_str(),
        currency: &currency,
        options: opts_json,
        rows: Value::Array(rows),
        warnings: json!(parsed.warnings),
    };
    let id = irepo::stage(&st.db, ws, p.user_id, &input, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("import_staged");
    Ok(Json(json!({ "id": id, "rows": parsed.rows.len(), "warnings": parsed.warnings })))
}

/// Sends the PDF to the PDF service and returns what it read. The service keeps nothing.
async fn read_pdf(st: &AppState, bytes: Vec<u8>) -> Result<import::pdf::PdfStatement, AppError> {
    let base = st.cfg.pdf_service_url.as_deref().ok_or_else(|| AppError::BadRequest("PDF import is not set up on this server (PDF_SERVICE_URL is empty)".into()))?;
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(90)).connect_timeout(std::time::Duration::from_secs(5)).build().map_err(AppError::internal)?;
    let res = client.post(format!("{base}/v1/extract/intesa")).header("content-type", "application/pdf").body(bytes).send().await.map_err(|e| {
        tracing::warn!(error = %e, "PDF service unreachable");
        AppError::Upstream("the PDF reader is not reachable; try again in a moment".into())
    })?;
    let status = res.status();
    if status.is_success() {
        return res.json().await.map_err(|_| AppError::Upstream("the PDF reader sent an unreadable answer".into()));
    }
    let detail = res.json::<serde_json::Value>().await.ok().and_then(|v| v["error"].as_str().map(str::to_owned));
    match status.as_u16() {
        413 | 422 => Err(AppError::BadRequest(detail.unwrap_or_else(|| "the PDF could not be read".into()))),
        _ => Err(AppError::Upstream(format!("the PDF reader failed ({status})"))),
    }
}

#[utoipa::path(get, path = "/api/v1/finance/imports", tag = "import", summary = "List import batches",
    responses((status = 200, description = "OK", body = Vec<life_finance::import_repo::BatchSummary>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn list(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<irepo::BatchSummary>>> {
    let ws = require_import(&st, &p).await?;
    Ok(Json(irepo::list(&st.db, ws).await?))
}

#[utoipa::path(get, path = "/api/v1/finance/imports/{id}", tag = "import", summary = "One import batch with live counts",
    params(("id" = Uuid, Path, description = "Import id")),
    responses((status = 200, description = "OK", body = life_finance::import_repo::BatchSummary), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn get(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<irepo::BatchSummary>> {
    let ws = require_import(&st, &p).await?;
    Ok(Json(irepo::get(&st.db, ws, id).await?.ok_or(AppError::NotFound)?))
}

#[utoipa::path(get, path = "/api/v1/finance/imports/{id}/rows", tag = "import", summary = "Rows of a batch (the review inbox)",
    params(("id" = Uuid, Path, description = "Import id")),
    responses((status = 200, description = "OK", body = Vec<life_finance::import_repo::StagedRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn rows(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<Vec<irepo::StagedRow>>> {
    let ws = require_import(&st, &p).await?;
    Ok(Json(irepo::rows(&st.db, ws, id).await?))
}

fn clean_patch(patch: Value) -> Result<Value, AppError> {
    let Value::Object(mut map) = patch else {
        return Err(AppError::BadRequest("patch must be an object".into()));
    };
    if let Some(Value::Array(tags)) = map.get("tags").cloned() {
        let strings: Vec<String> = tags.iter().filter_map(|t| t.as_str().map(str::to_string)).collect();
        if strings.len() != tags.len() {
            return Err(AppError::BadRequest("tags must be a list of text".into()));
        }
        map.insert("tags".into(), json!(clean_tags(&strings)?));
    }
    Ok(Value::Object(map))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct PatchBody {
    /// Any of: decision (create, link, skip, or null), category_account_id, payee_id, contact_id, tags, description.
    /// A key set to null clears it.
    #[schema(value_type = Object)]
    patch: Value,
}

#[utoipa::path(patch, path = "/api/v1/finance/imports/{id}/rows/{row_id}", tag = "import", summary = "Change the decision or proposal of one row",
    params(("id" = Uuid, Path, description = "Import id"), ("row_id" = Uuid, Path, description = "Row id")),
    request_body = PatchBody,
    responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn update_row(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path((id, row_id)): Path<(Uuid, Uuid)>, Json(b): Json<PatchBody>) -> ApiResult<StatusCode> {
    let ws = require_import(&st, &p).await?;
    irepo::update_row(&st.db, ws, id, row_id, clean_patch(b.patch)?, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct BulkBody {
    row_ids: Vec<Uuid>,
    #[schema(value_type = Object)]
    patch: Value,
}

#[utoipa::path(post, path = "/api/v1/finance/imports/{id}/rows/bulk", tag = "import", summary = "Apply the same change to many rows",
    params(("id" = Uuid, Path, description = "Import id")),
    request_body = BulkBody,
    responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn bulk(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<BulkBody>) -> ApiResult<StatusCode> {
    let ws = require_import(&st, &p).await?;
    if b.row_ids.is_empty() || b.row_ids.len() > 5000 {
        return Err(AppError::BadRequest("choose between 1 and 5000 rows".into()).into());
    }
    irepo::bulk(&st.db, ws, id, b.row_ids, clean_patch(b.patch)?, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Recomputes proposals with the current rules and history. Rows you edited by hand keep your choices.
#[utoipa::path(post, path = "/api/v1/finance/imports/{id}/reapply", tag = "import", summary = "Re-run the categorisation rules on a batch",
    params(("id" = Uuid, Path, description = "Import id")),
    responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn reapply(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let ws = require_import(&st, &p).await?;
    let batch = irepo::get(&st.db, ws, id).await?.ok_or(AppError::NotFound)?;
    if batch.status != "review" {
        return Err(AppError::Conflict("import_not_in_review".into()).into());
    }
    let rows = irepo::rows(&st.db, ws, id).await?;
    let ruleset = RuleSet::new(irepo::rule_list(&st.db, ws).await?);
    let unique: Vec<String> = rows.iter().map(|r| r.merchant_key.clone()).collect::<HashSet<_>>().into_iter().collect();
    let history = irepo::history(&st.db, ws, unique).await?;
    let proposals: Vec<Value> = rows
        .iter()
        .filter(|r| r.proposal.0.source != "manual")
        .map(|r| {
            let row = StatementRow { account_id: batch.account_id, description: &r.description, amount_minor: r.amount_minor };
            json!({ "row_id": r.id, "proposal": rules::propose(&ruleset, &history, &row, &r.merchant_key) })
        })
        .collect();
    let n = proposals.len();
    irepo::reapply(&st.db, ws, id, Value::Array(proposals), audit_ctx(&p, &ci)).await?;
    Ok(Json(json!({ "updated": n })))
}

/// Creates the transactions, links matched entries, marks the batch committed. All or nothing.
#[utoipa::path(post, path = "/api/v1/finance/imports/{id}/commit", tag = "import", summary = "Write the reviewed rows to the ledger",
    params(("id" = Uuid, Path, description = "Import id")),
    responses((status = 200, description = "Committed", body = life_finance::import_repo::CommitResult), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn commit(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<irepo::CommitResult>> {
    let ws = require_ledger_write(&st, &p).await?;
    let result = irepo::commit(&st.db, ws, p.user_id, id, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("import_committed");
    Ok(Json(result))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct RollbackBody {
    reason: String,
}

/// Voids every transaction the import created and puts linked entries back as they were.
#[utoipa::path(post, path = "/api/v1/finance/imports/{id}/rollback", tag = "import", summary = "Undo a committed import",
    params(("id" = Uuid, Path, description = "Import id")),
    request_body = RollbackBody,
    responses((status = 204, description = "Rolled back"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn rollback(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<RollbackBody>) -> ApiResult<StatusCode> {
    let ws = require_ledger_write(&st, &p).await?;
    irepo::rollback(&st.db, ws, p.user_id, id, &b.reason, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("import_rolled_back");
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/api/v1/finance/imports/{id}", tag = "import", summary = "Throw away a batch that is still in review",
    params(("id" = Uuid, Path, description = "Import id")),
    responses((status = 204, description = "Discarded"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn discard(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = require_import(&st, &p).await?;
    irepo::discard(&st.db, ws, id, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

// Rules ------------------------------------------------------------------------------------------------------------
#[derive(Deserialize, utoipa::ToSchema)]
pub struct RuleBody {
    name: String,
    /// Lower numbers run first; the first matching rule wins. Default 100.
    priority: Option<i32>,
    active: Option<bool>,
    conditions: Conditions,
    actions: Actions,
}

fn check_rule(b: &mut RuleBody) -> Result<(), AppError> {
    b.conditions.validate()?;
    b.actions.tags = clean_tags(&b.actions.tags)?;
    if b.actions.is_empty() {
        return Err(AppError::BadRequest("a rule needs at least one action (category, payee, person, tags or description)".into()));
    }
    Ok(())
}

#[utoipa::path(get, path = "/api/v1/finance/rules", tag = "import", summary = "List categorisation rules",
    responses((status = 200, description = "OK", body = Vec<Rule>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn rules(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<Rule>>> {
    let ws = require_import(&st, &p).await?;
    Ok(Json(irepo::rule_list(&st.db, ws).await?))
}

#[utoipa::path(post, path = "/api/v1/finance/rules", tag = "import", summary = "Create a categorisation rule",
    request_body = RuleBody,
    responses((status = 200, description = "Created", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn create_rule(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(mut b): Json<RuleBody>) -> ApiResult<Json<Value>> {
    let ws = require_import(&st, &p).await?;
    check_rule(&mut b)?;
    let id = irepo::rule_create(&st.db, ws, &b.name, b.priority.unwrap_or(100), &b.conditions, &b.actions, audit_ctx(&p, &ci)).await?;
    Ok(Json(json!({ "id": id })))
}

#[utoipa::path(patch, path = "/api/v1/finance/rules/{id}", tag = "import", summary = "Replace a categorisation rule",
    params(("id" = Uuid, Path, description = "Rule id")),
    request_body = RuleBody,
    responses((status = 204, description = "Updated"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn update_rule(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(mut b): Json<RuleBody>) -> ApiResult<StatusCode> {
    let ws = require_import(&st, &p).await?;
    check_rule(&mut b)?;
    irepo::rule_update(&st.db, ws, id, &b.name, b.priority.unwrap_or(100), b.active.unwrap_or(true), &b.conditions, &b.actions, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/api/v1/finance/rules/{id}", tag = "import", summary = "Delete a categorisation rule",
    params(("id" = Uuid, Path, description = "Rule id")),
    responses((status = 204, description = "Deleted"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn delete_rule(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = require_import(&st, &p).await?;
    irepo::rule_delete(&st.db, ws, id, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}
