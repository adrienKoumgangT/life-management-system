//! Monthly budgets per expense category or tag, with optional rollover. Reading needs `finance:report:read`, writing `finance:budget:write`.
use super::{
    error::ApiResult,
    extract::{audit_ctx, Authed, ClientInfo},
};
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::{Datelike, NaiveDate, Utc};
use life_core::{authz, AppError};
use life_finance::{perm, repo};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

/// A budget month is always the first day of a month; any date inside the month is accepted and snapped.
fn month_start(d: NaiveDate) -> NaiveDate {
    d.with_day(1).unwrap_or(d)
}

fn check_amount(amount_minor: i64) -> Result<(), AppError> {
    if amount_minor <= 0 {
        return Err(AppError::BadRequest("amount_minor must be positive".into()));
    }
    Ok(())
}

#[utoipa::path(get, path = "/api/v1/finance/budgets", tag = "budgets", summary = "List budgets", responses((status = 200, description = "OK", body = Vec<life_finance::repo::BudgetRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn list(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::BudgetRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    Ok(Json(repo::budget_list(&st.db, ws).await?))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct CreateBudgetBody {
    /// An expense account; its sub-accounts count too. Give this or `tag`, not both.
    account_id: Option<Uuid>,
    /// A tag (for example a trip). Created if it does not exist yet.
    tag: Option<String>,
    /// Three-letter currency code; amounts of other currencies are not counted.
    currency: String,
    /// Positive amount per month, in minor units.
    amount_minor: i64,
    #[serde(default)]
    rollover: bool,
    /// Any date in the first month the budget applies to.
    starts_on: NaiveDate,
    /// Any date in the last month it applies to; omit for open-ended.
    ends_on: Option<NaiveDate>,
}

#[utoipa::path(post, path = "/api/v1/finance/budgets", tag = "budgets", summary = "Create a monthly budget", request_body = CreateBudgetBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn create(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(b): Json<CreateBudgetBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::BUDGET_WRITE).await?;
    check_amount(b.amount_minor)?;
    let currency = b.currency.trim().to_uppercase();
    if currency.len() != 3 || !currency.chars().all(|c| c.is_ascii_alphabetic()) {
        return Err(AppError::BadRequest("currency must be a three-letter code".into()).into());
    }
    let new = repo::NewBudget {
        account_id: b.account_id,
        tag: b.tag.as_deref().map(str::trim).filter(|t| !t.is_empty()),
        currency: &currency,
        amount_minor: b.amount_minor,
        rollover: b.rollover,
        starts_on: month_start(b.starts_on),
        ends_on: b.ends_on.map(month_start),
    };
    let id = repo::budget_create(&st.db, ws, &new, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("budget_created");
    Ok(Json(json!({ "id": id })))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct UpdateBudgetBody {
    amount_minor: i64,
    #[serde(default)]
    rollover: bool,
    /// Any date in the last month it applies to; `null` for open-ended. The target and the start month cannot change.
    ends_on: Option<NaiveDate>,
}

#[utoipa::path(patch, path = "/api/v1/finance/budgets/{id}", tag = "budgets", summary = "Change amount, rollover or end month", params(("id" = Uuid, Path, description = "Budget id")), request_body = UpdateBudgetBody, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn update(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<UpdateBudgetBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::BUDGET_WRITE).await?;
    check_amount(b.amount_minor)?;
    repo::budget_update(&st.db, ws, id, b.amount_minor, b.rollover, b.ends_on.map(month_start), audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("budget_updated");
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/api/v1/finance/budgets/{id}", tag = "budgets", summary = "Archive a budget", params(("id" = Uuid, Path, description = "Budget id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn archive(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::BUDGET_WRITE).await?;
    repo::budget_archive(&st.db, ws, id, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("budget_archived");
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct StatusQ {
    /// Any date in the month; default: the current month.
    month: Option<NaiveDate>,
}

#[utoipa::path(get, path = "/api/v1/finance/budgets/status", tag = "budgets", summary = "Budget versus actual for one month", params(StatusQ), responses((status = 200, description = "OK", body = Vec<life_finance::repo::BudgetStatusRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn status(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<StatusQ>) -> ApiResult<Json<Vec<repo::BudgetStatusRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    let month = month_start(q.month.unwrap_or_else(|| Utc::now().date_naive()));
    Ok(Json(repo::budget_status(&st.db, ws, month).await?))
}

#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct HistoryQ {
    from: Option<NaiveDate>,
    /// Default: the current month.
    to: Option<NaiveDate>,
}

#[utoipa::path(get, path = "/api/v1/finance/budgets/{id}/history", tag = "budgets", summary = "One budget month by month", params(("id" = Uuid, Path, description = "Budget id"), HistoryQ), responses((status = 200, description = "OK", body = Vec<life_finance::repo::BudgetHistoryRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn history(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>, Query(q): Query<HistoryQ>) -> ApiResult<Json<Vec<repo::BudgetHistoryRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    let to = q.to.unwrap_or_else(|| Utc::now().date_naive());
    // One row per month from the budget's start, so a hostile `to` must not ask for centuries.
    if to.year() > Utc::now().year() + 10 {
        return Err(AppError::BadRequest("to is too far in the future".into()).into());
    }
    if q.from.is_some_and(|f| f > to) {
        return Err(AppError::BadRequest("from must not be after to".into()).into());
    }
    Ok(Json(repo::budget_history(&st.db, ws, id, q.from, to).await?))
}
