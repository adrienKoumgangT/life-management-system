use super::{
    error::ApiResult,
    extract::{audit_ctx, Authed, ClientInfo},
};
use crate::state::AppState;
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{Datelike, Months, NaiveDate, Utc};
use life_core::{authz, AppError};
use life_finance::{domain, perm, repo};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

// Accounts ---------------------------------------------------------------------------------------------------
#[utoipa::path(get, path = "/api/v1/finance/accounts", tag = "finance", summary = "List accounts", responses((status = 200, description = "OK", body = Vec<life_finance::repo::AccountRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn accounts(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::AccountRow>>> {
    let ws = authz::require(&st.db, &p, perm::ACCOUNT_READ).await?;
    Ok(Json(repo::account_list(&st.db, ws).await?))
}

#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct AsOf {
    as_of: Option<NaiveDate>,
}

#[utoipa::path(get, path = "/api/v1/finance/balances", tag = "finance", summary = "Balances per account and currency", params(AsOf), responses((status = 200, description = "OK", body = Vec<life_finance::repo::BalanceRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn balances(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<AsOf>) -> ApiResult<Json<Vec<repo::BalanceRow>>> {
    let ws = authz::require(&st.db, &p, perm::ACCOUNT_READ).await?;
    Ok(Json(repo::account_balances(&st.db, ws, q.as_of).await?))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct NewAccountBody {
    parent_id: Option<Uuid>,
    name: String,
    kind: Option<String>,
    currency: Option<String>,
    institution: Option<String>,
    is_placeholder: Option<bool>,
}

#[utoipa::path(post, path = "/api/v1/finance/accounts", tag = "finance", summary = "Create an account", request_body = NewAccountBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn create_account(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(b): Json<NewAccountBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::ACCOUNT_WRITE).await?;
    let currency = b.currency.as_deref().filter(|c| !c.is_empty()).map(|c| c.to_uppercase());
    let a = repo::NewAccount {
        parent_id: b.parent_id,
        name: &b.name,
        kind: b.kind.as_deref(),
        currency: currency.as_deref(),
        institution: b.institution.as_deref(),
        is_placeholder: b.is_placeholder.unwrap_or(false),
    };
    let id = repo::account_create(&st.db, ws, &a, audit_ctx(&p, &ci)).await?;
    Ok(Json(json!({ "id": id })))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct UpdateAccountBody {
    name: String,
    /// Omit to keep the current value; send `null` to clear it.
    #[serde(default, deserialize_with = "present")]
    #[schema(value_type = Option<String>)]
    institution: Option<Option<String>>,
    /// Omit to keep the current value; send `null` to reopen the account.
    #[serde(default, deserialize_with = "present")]
    #[schema(value_type = Option<String>, format = Date)]
    closed_on: Option<Option<NaiveDate>>,
}

/// Tells "field missing" (`None`) apart from "field is null" (`Some(None)`).
fn present<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

#[utoipa::path(patch, path = "/api/v1/finance/accounts/{id}", tag = "finance", summary = "Rename, set institution, close or reopen", params(("id" = Uuid, Path, description = "Account id")), request_body = UpdateAccountBody, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn update_account(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<UpdateAccountBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::ACCOUNT_WRITE).await?;
    // The routine replaces both fields, so anything the caller left out is read back first (a rename must not reopen a closed account).
    let (institution, closed_on) = match (b.institution, b.closed_on) {
        (Some(i), Some(c)) => (i, c),
        (i, c) => {
            let cur = repo::account_list(&st.db, ws).await?.into_iter().find(|a| a.id == id).ok_or_else(|| AppError::NotFound)?;
            (i.unwrap_or(cur.institution), c.unwrap_or(cur.closed_on))
        }
    };
    repo::account_update(&st.db, ws, id, &b.name, institution.as_deref(), closed_on, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(post, path = "/api/v1/finance/accounts/seed-defaults", tag = "finance", summary = "Create the starter chart of accounts", responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn seed_defaults(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::ACCOUNT_WRITE).await?;
    let n = repo::seed_defaults(&st.db, ws, audit_ctx(&p, &ci)).await?;
    Ok(Json(json!({ "created": n })))
}

#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct RegisterQ {
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    children: Option<bool>,
    limit: Option<i32>,
    offset: Option<i32>,
}

#[utoipa::path(get, path = "/api/v1/finance/accounts/{id}/register", tag = "finance", summary = "Account register with running balance", params(("id" = Uuid, Path, description = "Account id"), RegisterQ), responses((status = 200, description = "OK", body = Vec<life_finance::repo::RegisterRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn register(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>, Query(q): Query<RegisterQ>) -> ApiResult<Json<Vec<repo::RegisterRow>>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_READ).await?;
    let query = repo::RegisterQuery {
        include_children: q.children.unwrap_or(true),
        from: q.from,
        to: q.to,
        limit: q.limit.unwrap_or(200),
        offset: q.offset.unwrap_or(0),
    };
    Ok(Json(repo::account_register(&st.db, ws, id, &query).await?))
}

// Payees and tags ---------------------------------------------------------------------------------------------
#[utoipa::path(get, path = "/api/v1/finance/payees", tag = "finance", summary = "List payees", responses((status = 200, description = "OK", body = Vec<life_finance::repo::PayeeRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn payees(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::PayeeRow>>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_READ).await?;
    Ok(Json(repo::payee_list(&st.db, ws).await?))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct PayeeBody {
    name: String,
    default_account_id: Option<Uuid>,
    contact_id: Option<Uuid>,
    archived: Option<bool>,
}

#[utoipa::path(post, path = "/api/v1/finance/payees", tag = "finance", summary = "Create a payee", request_body = PayeeBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn create_payee(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(b): Json<PayeeBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    let id = repo::payee_create(&st.db, ws, &b.name, b.default_account_id, b.contact_id, audit_ctx(&p, &ci)).await?;
    Ok(Json(json!({ "id": id })))
}

#[utoipa::path(patch, path = "/api/v1/finance/payees/{id}", tag = "finance", summary = "Update or archive a payee", params(("id" = Uuid, Path, description = "Payee id")), request_body = PayeeBody, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn update_payee(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<PayeeBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    repo::payee_update(&st.db, ws, id, &b.name, b.default_account_id, b.contact_id, b.archived.unwrap_or(false), audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(get, path = "/api/v1/finance/tags", tag = "finance", summary = "List tags", responses((status = 200, description = "OK", body = Vec<life_finance::repo::TagRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn tags(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::TagRow>>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_READ).await?;
    Ok(Json(repo::tag_list(&st.db, ws).await?))
}

// Transactions -----------------------------------------------------------------------------------------------
#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct TxQuery {
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    account_id: Option<Uuid>,
    payee_id: Option<Uuid>,
    contact_id: Option<Uuid>,
    tag: Option<String>,
    q: Option<String>,
    include_void: Option<bool>,
    limit: Option<i32>,
    before_date: Option<NaiveDate>,
    before_id: Option<Uuid>,
}

#[utoipa::path(get, path = "/api/v1/finance/transactions", tag = "finance", summary = "List transactions (filters, keyset paging)", params(TxQuery), responses((status = 200, description = "OK", body = Vec<life_finance::repo::TransactionRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn list_transactions(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<TxQuery>) -> ApiResult<Json<Vec<repo::TransactionRow>>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_READ).await?;
    if q.before_date.is_some() != q.before_id.is_some() {
        return Err(AppError::BadRequest("before_date and before_id go together".into()).into());
    }
    let f = repo::TransactionFilter {
        from: q.from,
        to: q.to,
        account_id: q.account_id,
        payee_id: q.payee_id,
        contact_id: q.contact_id,
        tag: q.tag.filter(|s| !s.is_empty()),
        q: q.q.filter(|s| !s.is_empty()),
        include_void: q.include_void.unwrap_or(false),
        limit: q.limit.unwrap_or(50),
        before_date: q.before_date,
        before_id: q.before_id,
    };
    Ok(Json(repo::transaction_list(&st.db, ws, &f).await?))
}

#[utoipa::path(get, path = "/api/v1/finance/transactions/{id}", tag = "finance", summary = "Get one transaction", params(("id" = Uuid, Path, description = "Transaction id")), responses((status = 200, description = "OK", body = life_finance::repo::TransactionRow), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn get_transaction(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<repo::TransactionRow>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_READ).await?;
    Ok(Json(repo::transaction_get(&st.db, ws, id).await?.ok_or(AppError::NotFound)?))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct TxBody {
    booking_date: NaiveDate,
    description: String,
    payee_id: Option<Uuid>,
    contact_id: Option<Uuid>,
    status: Option<String>,
    notes: Option<String>,
    postings: Vec<domain::PostingInput>,
    tags: Option<Vec<String>>,
    /// Required on update: the version the client edited (optimistic concurrency).
    version: Option<i32>,
}

impl TxBody {
    fn into_input(self) -> Result<(repo::TransactionInput, Option<i32>), AppError> {
        domain::validate_postings(&self.postings)?;
        let version = self.version;
        Ok((
            repo::TransactionInput {
                booking_date: self.booking_date,
                description: self.description,
                payee_id: self.payee_id,
                contact_id: self.contact_id,
                status: self.status,
                notes: self.notes,
                postings: self.postings,
                tags: self.tags,
            },
            version,
        ))
    }
}

#[utoipa::path(post, path = "/api/v1/finance/transactions", tag = "finance", summary = "Create a transaction (send an Idempotency-Key header)", params(("Idempotency-Key" = Option<String>, Header, description = "Makes retries safe")), request_body = TxBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn create_transaction(State(st): State<AppState>, ci: ClientInfo, headers: HeaderMap, Authed(p): Authed, Json(b): Json<TxBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    let (input, _) = b.into_input()?;
    let key = headers.get("idempotency-key").and_then(|v| v.to_str().ok()).filter(|k| !k.is_empty() && k.len() <= 100);
    let id = repo::transaction_create(&st.db, ws, p.user_id, &input, key, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("transaction_created");
    Ok(Json(json!({ "id": id })))
}

#[utoipa::path(put, path = "/api/v1/finance/transactions/{id}", tag = "finance", summary = "Edit a transaction (send the version you loaded)", params(("id" = Uuid, Path, description = "Transaction id")), request_body = TxBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn update_transaction(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<TxBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    let (input, version) = b.into_input()?;
    let version = version.ok_or_else(|| AppError::BadRequest("version is required when updating".into()))?;
    let new_version = repo::transaction_update(&st.db, ws, p.user_id, id, version, &input, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("transaction_updated");
    Ok(Json(json!({ "id": id, "version": new_version })))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct VoidBody {
    reason: String,
}

#[utoipa::path(post, path = "/api/v1/finance/transactions/{id}/void", tag = "finance", summary = "Void a transaction with a reason", params(("id" = Uuid, Path, description = "Transaction id")), request_body = VoidBody, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn void_transaction(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<VoidBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    repo::transaction_void(&st.db, ws, p.user_id, id, &b.reason, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("transaction_voided");
    Ok(StatusCode::NO_CONTENT)
}

// Reports ------------------------------------------------------------------------------------------------------
#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct RangeQ {
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    depth: Option<i32>,
}

/// Defaults to the current month so the report page works without parameters.
fn range(q: &RangeQ) -> (Option<NaiveDate>, Option<NaiveDate>) {
    let today = Utc::now().date_naive();
    let from = q.from.or_else(|| today.with_day(1));
    let to = q.to.or(Some(today));
    (from, to)
}

#[utoipa::path(get, path = "/api/v1/finance/reports/monthly-summary", tag = "reports", summary = "Income, spending and net per month", params(RangeQ), responses((status = 200, description = "OK", body = Vec<life_finance::repo::MonthlyRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn monthly_summary(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<RangeQ>) -> ApiResult<Json<Vec<repo::MonthlyRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    let (from, to) = range(&q);
    Ok(Json(repo::report_monthly_summary(&st.db, ws, from, to).await?))
}

#[utoipa::path(get, path = "/api/v1/finance/reports/spending", tag = "reports", summary = "Spending by category", params(RangeQ), responses((status = 200, description = "OK", body = Vec<life_finance::repo::SpendingRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn spending(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<RangeQ>) -> ApiResult<Json<Vec<repo::SpendingRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    let (from, to) = range(&q);
    Ok(Json(repo::report_spending(&st.db, ws, from, to, q.depth.unwrap_or(2)).await?))
}

#[utoipa::path(get, path = "/api/v1/finance/reports/by-contact", tag = "reports", summary = "Money sent to and received from people", params(RangeQ), responses((status = 200, description = "OK", body = Vec<life_finance::repo::ContactReportRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn by_contact(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<RangeQ>) -> ApiResult<Json<Vec<repo::ContactReportRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    let (from, to) = range(&q);
    Ok(Json(repo::report_by_contact(&st.db, ws, from, to).await?))
}

// Trends --------------------------------------------------------------------------------------------------------
#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct WindowQ {
    /// Default: eleven months before `to`, from the first day of that month (twelve months in all).
    from: Option<NaiveDate>,
    /// Default: today.
    to: Option<NaiveDate>,
}

/// The report builds one row per month in the window, so the window must be sane (at most 30 years).
fn default_window(q: &WindowQ) -> Result<(NaiveDate, NaiveDate), AppError> {
    let to = q.to.unwrap_or_else(|| Utc::now().date_naive());
    let from = q.from.unwrap_or_else(|| to.with_day(1).and_then(|d| d.checked_sub_months(Months::new(11))).unwrap_or(to));
    if from > to {
        return Err(AppError::BadRequest("from must not be after to".into()));
    }
    if (to - from).num_days() > 30 * 366 {
        return Err(AppError::BadRequest("the window can span at most 30 years".into()));
    }
    Ok((from, to))
}

/// Balances at the end of every month in the window, so the line also reflects everything before the window.
#[utoipa::path(get, path = "/api/v1/finance/reports/net-worth", tag = "reports", summary = "Net worth at the end of each month",
    params(WindowQ),
    responses((status = 200, description = "OK", body = Vec<life_finance::repo::NetWorthRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn net_worth(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<WindowQ>) -> ApiResult<Json<Vec<repo::NetWorthRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    let (from, to) = default_window(&q)?;
    Ok(Json(repo::report_net_worth(&st.db, ws, from, to).await?))
}

#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CategoryMonthlyQ {
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    /// Path segments kept (2 = Expenses:Food). Default 2.
    depth: Option<i32>,
    /// expense (default) or income.
    kind: Option<String>,
}

#[utoipa::path(get, path = "/api/v1/finance/reports/category-monthly", tag = "reports", summary = "Spending or income per month and category",
    params(CategoryMonthlyQ),
    responses((status = 200, description = "OK", body = Vec<life_finance::repo::CategoryMonthlyRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn category_monthly(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<CategoryMonthlyQ>) -> ApiResult<Json<Vec<repo::CategoryMonthlyRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    let kind = q.kind.as_deref().unwrap_or("expense");
    if kind != "expense" && kind != "income" {
        return Err(AppError::BadRequest("kind must be expense or income".into()).into());
    }
    Ok(Json(repo::report_category_monthly(&st.db, ws, q.from, q.to, q.depth.unwrap_or(2), kind).await?))
}

#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct CategoryQ {
    account_id: Uuid,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
}

#[utoipa::path(get, path = "/api/v1/finance/reports/category-trend", tag = "reports", summary = "One account (with sub-accounts) per month",
    params(CategoryQ),
    responses((status = 200, description = "OK", body = Vec<life_finance::repo::CategoryTrendRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn category_trend(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<CategoryQ>) -> ApiResult<Json<Vec<repo::CategoryTrendRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    Ok(Json(repo::report_category_trend(&st.db, ws, q.account_id, q.from, q.to).await?))
}

#[utoipa::path(get, path = "/api/v1/finance/reports/category-breakdown", tag = "reports", summary = "One account split by its direct sub-accounts",
    params(CategoryQ),
    responses((status = 200, description = "OK", body = Vec<life_finance::repo::CategoryBreakdownRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn category_breakdown(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<CategoryQ>) -> ApiResult<Json<Vec<repo::CategoryBreakdownRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    Ok(Json(repo::report_category_breakdown(&st.db, ws, q.account_id, q.from, q.to).await?))
}

#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ContactQ {
    contact_id: Uuid,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
}

#[utoipa::path(get, path = "/api/v1/finance/reports/contact-trend", tag = "reports", summary = "Money sent to and received from one person, per month",
    params(ContactQ),
    responses((status = 200, description = "OK", body = Vec<life_finance::repo::ContactTrendRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)),
    security(("session" = []), ("bearer" = [])))]
pub async fn contact_trend(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<ContactQ>) -> ApiResult<Json<Vec<repo::ContactTrendRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    Ok(Json(repo::report_contact_trend(&st.db, ws, q.contact_id, q.from, q.to).await?))
}
