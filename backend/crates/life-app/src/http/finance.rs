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
use chrono::{Datelike, NaiveDate, Utc};
use life_core::{authz, AppError};
use life_finance::{domain, perm, repo};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

// Accounts ---------------------------------------------------------------------------------------------------
pub async fn accounts(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::AccountRow>>> {
    let ws = authz::require(&st.db, &p, perm::ACCOUNT_READ).await?;
    Ok(Json(repo::account_list(&st.db, ws).await?))
}

#[derive(Deserialize)]
pub struct AsOf {
    as_of: Option<NaiveDate>,
}

pub async fn balances(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<AsOf>) -> ApiResult<Json<Vec<repo::BalanceRow>>> {
    let ws = authz::require(&st.db, &p, perm::ACCOUNT_READ).await?;
    Ok(Json(repo::account_balances(&st.db, ws, q.as_of).await?))
}

#[derive(Deserialize)]
pub struct NewAccountBody {
    parent_id: Option<Uuid>,
    name: String,
    kind: Option<String>,
    currency: Option<String>,
    institution: Option<String>,
    is_placeholder: Option<bool>,
}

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

#[derive(Deserialize)]
pub struct UpdateAccountBody {
    name: String,
    institution: Option<String>,
    closed_on: Option<NaiveDate>,
}

pub async fn update_account(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<UpdateAccountBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::ACCOUNT_WRITE).await?;
    repo::account_update(&st.db, ws, id, &b.name, b.institution.as_deref(), b.closed_on, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn seed_defaults(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::ACCOUNT_WRITE).await?;
    let n = repo::seed_defaults(&st.db, ws, audit_ctx(&p, &ci)).await?;
    Ok(Json(json!({ "created": n })))
}

#[derive(Deserialize)]
pub struct RegisterQ {
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
    children: Option<bool>,
    limit: Option<i32>,
    offset: Option<i32>,
}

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
pub async fn payees(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::PayeeRow>>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_READ).await?;
    Ok(Json(repo::payee_list(&st.db, ws).await?))
}

#[derive(Deserialize)]
pub struct PayeeBody {
    name: String,
    default_account_id: Option<Uuid>,
    contact_id: Option<Uuid>,
    archived: Option<bool>,
}

pub async fn create_payee(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(b): Json<PayeeBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    let id = repo::payee_create(&st.db, ws, &b.name, b.default_account_id, b.contact_id, audit_ctx(&p, &ci)).await?;
    Ok(Json(json!({ "id": id })))
}

pub async fn update_payee(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<PayeeBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    repo::payee_update(&st.db, ws, id, &b.name, b.default_account_id, b.contact_id, b.archived.unwrap_or(false), audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn tags(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::TagRow>>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_READ).await?;
    Ok(Json(repo::tag_list(&st.db, ws).await?))
}

// Transactions -----------------------------------------------------------------------------------------------
#[derive(Deserialize)]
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

pub async fn list_transactions(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<TxQuery>) -> ApiResult<Json<Vec<repo::TransactionRow>>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_READ).await?;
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

pub async fn get_transaction(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<repo::TransactionRow>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_READ).await?;
    Ok(Json(repo::transaction_get(&st.db, ws, id).await?.ok_or(AppError::NotFound)?))
}

#[derive(Deserialize)]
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
                tags: self.tags.unwrap_or_default(),
            },
            version,
        ))
    }
}

pub async fn create_transaction(State(st): State<AppState>, ci: ClientInfo, headers: HeaderMap, Authed(p): Authed, Json(b): Json<TxBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    let (input, _) = b.into_input()?;
    let key = headers.get("idempotency-key").and_then(|v| v.to_str().ok()).filter(|k| !k.is_empty() && k.len() <= 100);
    let id = repo::transaction_create(&st.db, ws, p.user_id, &input, key, audit_ctx(&p, &ci)).await?;
    Ok(Json(json!({ "id": id })))
}

pub async fn update_transaction(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<TxBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    let (input, version) = b.into_input()?;
    let version = version.ok_or_else(|| AppError::BadRequest("version is required when updating".into()))?;
    let new_version = repo::transaction_update(&st.db, ws, p.user_id, id, version, &input, audit_ctx(&p, &ci)).await?;
    Ok(Json(json!({ "id": id, "version": new_version })))
}

#[derive(Deserialize)]
pub struct VoidBody {
    reason: String,
}

pub async fn void_transaction(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<VoidBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    repo::transaction_void(&st.db, ws, p.user_id, id, &b.reason, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

// Reports ------------------------------------------------------------------------------------------------------
#[derive(Deserialize)]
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

pub async fn monthly_summary(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<RangeQ>) -> ApiResult<Json<Vec<repo::MonthlyRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    let (from, to) = range(&q);
    Ok(Json(repo::report_monthly_summary(&st.db, ws, from, to).await?))
}

pub async fn spending(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<RangeQ>) -> ApiResult<Json<Vec<repo::SpendingRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    let (from, to) = range(&q);
    Ok(Json(repo::report_spending(&st.db, ws, from, to, q.depth.unwrap_or(2)).await?))
}

pub async fn by_contact(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<RangeQ>) -> ApiResult<Json<Vec<repo::ContactReportRow>>> {
    let ws = authz::require(&st.db, &p, perm::REPORT_READ).await?;
    let (from, to) = range(&q);
    Ok(Json(repo::report_by_contact(&st.db, ws, from, to).await?))
}
