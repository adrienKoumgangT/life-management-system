//! Typed wrappers around the finance `api.*` routines (one function per routine).
use crate::domain::PostingInput;
use chrono::{DateTime, NaiveDate, Utc};
use life_core::{db::Db, Result};
use serde::Serialize;
use serde_json::Value;
use sqlx::{types::Json, FromRow};
use uuid::Uuid;

// Accounts ------------------------------------------------------------------------------------------------
#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct AccountRow {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub name: String,
    pub full_path: String,
    pub kind: String,
    pub currency: Option<String>,
    pub institution: Option<String>,
    pub is_placeholder: bool,
    pub opened_on: Option<NaiveDate>,
    pub closed_on: Option<NaiveDate>,
}

pub async fn account_list(db: &Db, ws: Uuid) -> Result<Vec<AccountRow>> {
    db.function("api.account_list").arg(ws).rows().await
}

pub struct NewAccount<'a> {
    pub parent_id: Option<Uuid>,
    pub name: &'a str,
    pub kind: Option<&'a str>,
    pub currency: Option<&'a str>,
    pub institution: Option<&'a str>,
    pub is_placeholder: bool,
}

pub async fn account_create(db: &Db, ws: Uuid, a: &NewAccount<'_>, ctx: Value) -> Result<Uuid> {
    db.function("api.account_create")
        .arg(ws).arg(a.parent_id).arg(a.name).arg(a.kind).arg(a.currency).arg(a.institution).arg(a.is_placeholder).arg(ctx)
        .scalar().await
}

pub async fn account_update(db: &Db, ws: Uuid, id: Uuid, name: &str, institution: Option<&str>, closed_on: Option<NaiveDate>, ctx: Value) -> Result<()> {
    db.procedure("api.account_update").arg(ws).arg(id).arg(name).arg(institution).arg(closed_on).arg(ctx).exec().await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct BalanceRow {
    pub account_id: Uuid,
    pub currency: String,
    pub own_minor: i64,
    pub total_minor: i64,
}

pub async fn account_balances(db: &Db, ws: Uuid, as_of: Option<NaiveDate>) -> Result<Vec<BalanceRow>> {
    db.function("api.account_balances").arg(ws).arg(as_of).rows().await
}

pub async fn seed_defaults(db: &Db, ws: Uuid, ctx: Value) -> Result<i32> {
    db.function("api.finance_seed_defaults").arg(ws).arg(ctx).scalar().await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct RegisterRow {
    pub transaction_id: Uuid,
    pub booking_date: NaiveDate,
    pub description: String,
    pub payee_name: Option<String>,
    pub contact_name: Option<String>,
    pub counter_accounts: Option<String>,
    pub memo: Option<String>,
    pub amount_minor: i64,
    pub currency: String,
    pub balance_minor: i64,
    pub status: String,
}

pub struct RegisterQuery {
    pub include_children: bool,
    pub from: Option<NaiveDate>,
    pub to: Option<NaiveDate>,
    pub limit: i32,
    pub offset: i32,
}

pub async fn account_register(db: &Db, ws: Uuid, account_id: Uuid, q: &RegisterQuery) -> Result<Vec<RegisterRow>> {
    db.function("api.account_register")
        .arg(ws).arg(account_id).arg(q.include_children).arg(q.from).arg(q.to).arg(q.limit).arg(q.offset)
        .rows().await
}

// Payees and tags -----------------------------------------------------------------------------------------
#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct PayeeRow {
    pub id: Uuid,
    pub name: String,
    pub default_account_id: Option<Uuid>,
    pub default_account_path: Option<String>,
    pub contact_id: Option<Uuid>,
    pub contact_name: Option<String>,
    pub archived_at: Option<DateTime<Utc>>,
}

pub async fn payee_list(db: &Db, ws: Uuid) -> Result<Vec<PayeeRow>> {
    db.function("api.payee_list").arg(ws).rows().await
}

pub async fn payee_create(db: &Db, ws: Uuid, name: &str, default_account_id: Option<Uuid>, contact_id: Option<Uuid>, ctx: Value) -> Result<Uuid> {
    db.function("api.payee_create").arg(ws).arg(name).arg(default_account_id).arg(contact_id).arg(ctx).scalar().await
}

pub async fn payee_update(db: &Db, ws: Uuid, id: Uuid, name: &str, default_account_id: Option<Uuid>, contact_id: Option<Uuid>, archived: bool, ctx: Value) -> Result<()> {
    db.procedure("api.payee_update").arg(ws).arg(id).arg(name).arg(default_account_id).arg(contact_id).arg(archived).arg(ctx).exec().await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct TagRow {
    pub name: String,
    pub tx_count: i64,
}

pub async fn tag_list(db: &Db, ws: Uuid) -> Result<Vec<TagRow>> {
    db.function("api.tag_list").arg(ws).rows().await
}

// Transactions ---------------------------------------------------------------------------------------------
#[derive(Debug, serde::Deserialize, Serialize, utoipa::ToSchema)]
pub struct PostingView {
    pub account_id: Uuid,
    pub account_path: String,
    pub amount_minor: i64,
    pub currency: String,
    pub memo: Option<String>,
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct TransactionRow {
    pub id: Uuid,
    pub booking_date: NaiveDate,
    pub description: String,
    pub payee_id: Option<Uuid>,
    pub payee_name: Option<String>,
    pub contact_id: Option<Uuid>,
    pub contact_name: Option<String>,
    pub status: String,
    pub notes: Option<String>,
    pub version: i32,
    pub source: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub voided_at: Option<DateTime<Utc>>,
    pub void_reason: Option<String>,
    #[schema(value_type = Vec<PostingView>)]
    pub postings: Json<Vec<PostingView>>,
    pub tags: Vec<String>,
}

pub struct TransactionInput {
    pub booking_date: NaiveDate,
    pub description: String,
    pub payee_id: Option<Uuid>,
    pub contact_id: Option<Uuid>,
    pub status: Option<String>,
    pub notes: Option<String>,
    pub postings: Vec<PostingInput>,
    /// `None` leaves the existing tags alone on update; `Some(vec![])` clears them.
    pub tags: Option<Vec<String>>,
}

pub async fn transaction_create(db: &Db, ws: Uuid, user: Uuid, t: &TransactionInput, idempotency_key: Option<&str>, ctx: Value) -> Result<Uuid> {
    let postings = serde_json::to_value(&t.postings).map_err(|e| life_core::AppError::internal(e))?;
    db.function("api.transaction_create")
        .arg(ws).arg(user).arg(t.booking_date).arg(t.description.as_str()).arg(t.payee_id).arg(t.contact_id)
        .arg(t.status.as_deref()).arg(t.notes.as_deref()).arg(postings).arg(t.tags.clone()).arg(idempotency_key).arg(ctx)
        .scalar().await
}

pub async fn transaction_update(db: &Db, ws: Uuid, user: Uuid, id: Uuid, expected_version: i32, t: &TransactionInput, ctx: Value) -> Result<i32> {
    let postings = serde_json::to_value(&t.postings).map_err(|e| life_core::AppError::internal(e))?;
    db.function("api.transaction_update")
        .arg(ws).arg(user).arg(id).arg(expected_version).arg(t.booking_date).arg(t.description.as_str()).arg(t.payee_id)
        .arg(t.contact_id).arg(t.status.as_deref()).arg(t.notes.as_deref()).arg(postings).arg(t.tags.clone()).arg(ctx)
        .scalar().await
}

pub async fn transaction_void(db: &Db, ws: Uuid, user: Uuid, id: Uuid, reason: &str, ctx: Value) -> Result<()> {
    db.procedure("api.transaction_void").arg(ws).arg(user).arg(id).arg(reason).arg(ctx).exec().await
}

pub async fn transaction_get(db: &Db, ws: Uuid, id: Uuid) -> Result<Option<TransactionRow>> {
    db.function("api.transaction_get").arg(ws).arg(id).opt().await
}

#[derive(Default)]
pub struct TransactionFilter {
    pub from: Option<NaiveDate>,
    pub to: Option<NaiveDate>,
    pub account_id: Option<Uuid>,
    pub payee_id: Option<Uuid>,
    pub contact_id: Option<Uuid>,
    pub tag: Option<String>,
    pub q: Option<String>,
    pub include_void: bool,
    pub limit: i32,
    pub before_date: Option<NaiveDate>,
    pub before_id: Option<Uuid>,
}

pub async fn transaction_list(db: &Db, ws: Uuid, f: &TransactionFilter) -> Result<Vec<TransactionRow>> {
    db.function("api.transaction_list")
        .arg(ws).arg(f.from).arg(f.to).arg(f.account_id).arg(f.payee_id).arg(f.contact_id)
        .arg(f.tag.as_deref()).arg(f.q.as_deref()).arg(f.include_void).arg(f.limit).arg(f.before_date).arg(f.before_id)
        .rows().await
}

// Reports --------------------------------------------------------------------------------------------------
#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct MonthlyRow {
    pub month: NaiveDate,
    pub currency: String,
    pub income_minor: i64,
    pub expense_minor: i64,
    pub net_minor: i64,
}

pub async fn report_monthly_summary(db: &Db, ws: Uuid, from: Option<NaiveDate>, to: Option<NaiveDate>) -> Result<Vec<MonthlyRow>> {
    db.function("api.report_monthly_summary").arg(ws).arg(from).arg(to).rows().await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct SpendingRow {
    pub category: String,
    pub currency: String,
    pub total_minor: i64,
    pub tx_count: i64,
}

pub async fn report_spending(db: &Db, ws: Uuid, from: Option<NaiveDate>, to: Option<NaiveDate>, depth: i32) -> Result<Vec<SpendingRow>> {
    db.function("api.report_spending").arg(ws).arg(from).arg(to).arg(depth).rows().await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct ContactReportRow {
    pub contact_id: Uuid,
    pub contact_name: String,
    pub currency: String,
    pub sent_minor: i64,
    pub received_minor: i64,
    pub tx_count: i64,
}

pub async fn report_by_contact(db: &Db, ws: Uuid, from: Option<NaiveDate>, to: Option<NaiveDate>) -> Result<Vec<ContactReportRow>> {
    db.function("api.report_by_contact").arg(ws).arg(from).arg(to).rows().await
}

// Trends -----------------------------------------------------------------------------------------------------
#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct NetWorthRow {
    /// First day of the month; the values are the balances at the end of that month.
    pub month: NaiveDate,
    pub currency: String,
    pub assets_minor: i64,
    /// What you owe, shown as a positive number.
    pub liabilities_minor: i64,
    pub net_minor: i64,
}

pub async fn report_net_worth(db: &Db, ws: Uuid, from: NaiveDate, to: NaiveDate) -> Result<Vec<NetWorthRow>> {
    db.function("api.report_net_worth").arg(ws).arg(from).arg(to).rows().await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct CategoryMonthlyRow {
    pub month: NaiveDate,
    pub category: String,
    pub currency: String,
    pub total_minor: i64,
}

pub async fn report_category_monthly(db: &Db, ws: Uuid, from: Option<NaiveDate>, to: Option<NaiveDate>, depth: i32, kind: &str) -> Result<Vec<CategoryMonthlyRow>> {
    db.function("api.report_category_monthly").arg(ws).arg(from).arg(to).arg(depth).arg(kind).rows().await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct CategoryTrendRow {
    pub month: NaiveDate,
    pub currency: String,
    /// In the account's natural sign: expenses and income read as positive.
    pub total_minor: i64,
    pub tx_count: i64,
}

pub async fn report_category_trend(db: &Db, ws: Uuid, account_id: Uuid, from: Option<NaiveDate>, to: Option<NaiveDate>) -> Result<Vec<CategoryTrendRow>> {
    db.function("api.report_category_trend").arg(ws).arg(account_id).arg(from).arg(to).rows().await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct CategoryBreakdownRow {
    pub child_path: String,
    pub currency: String,
    pub total_minor: i64,
    pub tx_count: i64,
}

pub async fn report_category_breakdown(db: &Db, ws: Uuid, account_id: Uuid, from: Option<NaiveDate>, to: Option<NaiveDate>) -> Result<Vec<CategoryBreakdownRow>> {
    db.function("api.report_category_breakdown").arg(ws).arg(account_id).arg(from).arg(to).rows().await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct ContactTrendRow {
    pub month: NaiveDate,
    pub currency: String,
    pub sent_minor: i64,
    pub received_minor: i64,
    pub tx_count: i64,
}

pub async fn report_contact_trend(db: &Db, ws: Uuid, contact_id: Uuid, from: Option<NaiveDate>, to: Option<NaiveDate>) -> Result<Vec<ContactTrendRow>> {
    db.function("api.report_contact_trend").arg(ws).arg(contact_id).arg(from).arg(to).rows().await
}

// Budgets ---------------------------------------------------------------------------------------------------
#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct BudgetRow {
    pub id: Uuid,
    pub account_id: Option<Uuid>,
    pub account_path: Option<String>,
    pub tag: Option<String>,
    pub currency: String,
    pub amount_minor: i64,
    pub rollover: bool,
    pub starts_on: NaiveDate,
    pub ends_on: Option<NaiveDate>,
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct BudgetStatusRow {
    pub id: Uuid,
    pub account_id: Option<Uuid>,
    pub account_path: Option<String>,
    pub tag: Option<String>,
    pub currency: String,
    pub month: NaiveDate,
    pub amount_minor: i64,
    pub rollover: bool,
    /// What earlier months left over (negative: overspent); 0 without rollover.
    pub carried_minor: i64,
    pub spent_minor: i64,
    /// amount + carried - spent
    pub remaining_minor: i64,
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct BudgetHistoryRow {
    pub month: NaiveDate,
    pub amount_minor: i64,
    pub carried_minor: i64,
    pub spent_minor: i64,
}

pub struct NewBudget<'a> {
    pub account_id: Option<Uuid>,
    pub tag: Option<&'a str>,
    pub currency: &'a str,
    pub amount_minor: i64,
    pub rollover: bool,
    pub starts_on: NaiveDate,
    pub ends_on: Option<NaiveDate>,
}

pub async fn budget_create(db: &Db, ws: Uuid, b: &NewBudget<'_>, ctx: Value) -> Result<Uuid> {
    db.function("api.budget_create")
        .arg(ws).arg(b.account_id).arg(b.tag).arg(b.currency).arg(b.amount_minor).arg(b.rollover).arg(b.starts_on).arg(b.ends_on).arg(ctx)
        .scalar().await
}

pub async fn budget_update(db: &Db, ws: Uuid, id: Uuid, amount_minor: i64, rollover: bool, ends_on: Option<NaiveDate>, ctx: Value) -> Result<()> {
    db.procedure("api.budget_update").arg(ws).arg(id).arg(amount_minor).arg(rollover).arg(ends_on).arg(ctx).exec().await
}

pub async fn budget_archive(db: &Db, ws: Uuid, id: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.budget_archive").arg(ws).arg(id).arg(ctx).exec().await
}

pub async fn budget_list(db: &Db, ws: Uuid) -> Result<Vec<BudgetRow>> {
    db.function("api.budget_list").arg(ws).rows().await
}

pub async fn budget_status(db: &Db, ws: Uuid, month: NaiveDate) -> Result<Vec<BudgetStatusRow>> {
    db.function("api.budget_status").arg(ws).arg(month).rows().await
}

pub async fn budget_history(db: &Db, ws: Uuid, id: Uuid, from: Option<NaiveDate>, to: NaiveDate) -> Result<Vec<BudgetHistoryRow>> {
    db.function("api.budget_history").arg(ws).arg(id).arg(from).arg(to).rows().await
}

// Attachments (receipts and invoices) ------------------------------------------------------------------------
#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct AttachmentRow {
    pub file_id: Uuid,
    pub kind: String,
    pub original_name: Option<String>,
    pub mime_type: String,
    pub size_bytes: Option<i64>,
    pub attached_at: DateTime<Utc>,
}

pub async fn attachment_list(db: &Db, ws: Uuid, tx: Uuid) -> Result<Vec<AttachmentRow>> {
    db.function("api.transaction_file_list").arg(ws).arg(tx).rows().await
}

pub async fn attachment_add(db: &Db, ws: Uuid, tx: Uuid, file: Uuid, kind: &str, ctx: Value) -> Result<()> {
    db.procedure("api.transaction_file_attach").arg(ws).arg(tx).arg(file).arg(kind).arg(ctx).exec().await
}

pub async fn attachment_remove(db: &Db, ws: Uuid, tx: Uuid, file: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.transaction_file_detach").arg(ws).arg(tx).arg(file).arg(ctx).exec().await
}
