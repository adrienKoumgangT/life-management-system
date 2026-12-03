//! Typed wrappers around the import routines (rules, staging, review, commit, rollback).
use crate::import::rules::{Actions, Conditions, Proposal, Rule};
use chrono::{DateTime, NaiveDate, Utc};
use life_core::{db::Db, AppError, Result};
use serde::Serialize;
use serde_json::Value;
use sqlx::{types::Json, FromRow};
use std::collections::HashMap;
use utoipa::ToSchema;
use uuid::Uuid;

// Rules ---------------------------------------------------------------------------------------------------------
#[derive(Debug, FromRow)]
struct RuleRow {
    id: Uuid,
    name: String,
    priority: i32,
    active: bool,
    conditions: Json<Conditions>,
    actions: Json<Actions>,
}

pub async fn rule_list(db: &Db, ws: Uuid) -> Result<Vec<Rule>> {
    let rows: Vec<RuleRow> = db.function("api.rule_list").arg(ws).rows().await?;
    Ok(rows
        .into_iter()
        .map(|r| Rule { id: r.id, name: r.name, priority: r.priority, active: r.active, conditions: r.conditions.0, actions: r.actions.0 })
        .collect())
}

fn json<T: Serialize>(v: &T) -> Result<Value> {
    serde_json::to_value(v).map_err(AppError::internal)
}

pub async fn rule_create(db: &Db, ws: Uuid, name: &str, priority: i32, c: &Conditions, a: &Actions, ctx: Value) -> Result<Uuid> {
    db.function("api.rule_create").arg(ws).arg(name).arg(priority).arg(json(c)?).arg(json(a)?).arg(ctx).scalar().await
}

pub async fn rule_update(db: &Db, ws: Uuid, id: Uuid, name: &str, priority: i32, active: bool, c: &Conditions, a: &Actions, ctx: Value) -> Result<()> {
    db.procedure("api.rule_update").arg(ws).arg(id).arg(name).arg(priority).arg(active).arg(json(c)?).arg(json(a)?).arg(ctx).exec().await
}

pub async fn rule_delete(db: &Db, ws: Uuid, id: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.rule_delete").arg(ws).arg(id).arg(ctx).exec().await
}

#[derive(Debug, FromRow)]
struct HistoryRow {
    merchant_key: String,
    account_id: Uuid,
    n: i64,
}

/// merchant key -> the category used most often for it before.
pub async fn history(db: &Db, ws: Uuid, keys: Vec<String>) -> Result<HashMap<String, Uuid>> {
    if keys.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<HistoryRow> = db.function("api.import_history").arg(ws).arg(keys).rows().await?;
    let mut best: HashMap<String, (i64, Uuid)> = HashMap::new();
    for r in rows {
        let e = best.entry(r.merchant_key).or_insert((0, r.account_id));
        if r.n > e.0 {
            *e = (r.n, r.account_id);
        }
    }
    Ok(best.into_iter().map(|(k, (_, a))| (k, a)).collect())
}

// Batches and rows ---------------------------------------------------------------------------------------------
pub struct StageInput<'a> {
    pub account_id: Uuid,
    pub file_id: Option<Uuid>,
    pub filename: Option<&'a str>,
    pub format: &'a str,
    pub currency: &'a str,
    pub options: Value,
    pub rows: Value,
    pub warnings: Value,
}

pub async fn stage(db: &Db, ws: Uuid, user: Uuid, i: &StageInput<'_>, ctx: Value) -> Result<Uuid> {
    db.function("api.import_stage")
        .arg(ws).arg(user).arg(i.account_id).arg(i.file_id).arg(i.filename).arg(i.format).arg(i.currency)
        .arg(i.options.clone()).arg(i.rows.clone()).arg(i.warnings.clone()).arg(ctx)
        .scalar().await
}

#[derive(Debug, FromRow, Serialize, ToSchema)]
pub struct BatchSummary {
    pub id: Uuid,
    pub account_id: Uuid,
    pub account_path: String,
    pub file_id: Option<Uuid>,
    pub filename: Option<String>,
    pub format: String,
    pub currency: String,
    /// review, committed, rolled_back or discarded
    pub status: String,
    #[schema(value_type = Vec<String>)]
    pub warnings: Json<Vec<String>>,
    pub created_at: DateTime<Utc>,
    pub committed_at: Option<DateTime<Utc>>,
    pub rolled_back_at: Option<DateTime<Utc>>,
    pub rollback_reason: Option<String>,
    pub row_count: i64,
    pub exact_count: i64,
    pub possible_count: i64,
    pub create_count: i64,
    pub link_count: i64,
    pub skip_count: i64,
    pub undecided_count: i64,
    pub needs_category_count: i64,
    pub created_tx: i64,
}

pub async fn list(db: &Db, ws: Uuid) -> Result<Vec<BatchSummary>> {
    db.function("api.import_list").arg(ws).rows().await
}

pub async fn get(db: &Db, ws: Uuid, id: Uuid) -> Result<Option<BatchSummary>> {
    db.function("api.import_get").arg(ws).arg(id).opt().await
}

#[derive(Debug, FromRow, Serialize, ToSchema)]
pub struct StagedRow {
    pub id: Uuid,
    pub row_no: i32,
    pub booking_date: NaiveDate,
    pub value_date: Option<NaiveDate>,
    pub description: String,
    /// Statement sign: positive = money in, negative = money out.
    pub amount_minor: i64,
    pub currency: String,
    pub merchant_key: String,
    pub external_id: Option<String>,
    /// exact (already imported) or possible (matches an entry you made by hand)
    pub dup_kind: Option<String>,
    /// create, link or skip; null = undecided
    pub decision: Option<String>,
    #[schema(value_type = Proposal)]
    pub proposal: Json<Proposal>,
    pub match_transaction_id: Option<Uuid>,
    pub match_description: Option<String>,
    pub match_date: Option<NaiveDate>,
    pub transaction_id: Option<Uuid>,
}

pub async fn rows(db: &Db, ws: Uuid, batch: Uuid) -> Result<Vec<StagedRow>> {
    db.function("api.import_rows").arg(ws).arg(batch).rows().await
}

pub async fn update_row(db: &Db, ws: Uuid, batch: Uuid, row: Uuid, patch: Value, ctx: Value) -> Result<()> {
    db.procedure("api.import_row_update").arg(ws).arg(batch).arg(row).arg(patch).arg(ctx).exec().await
}

pub async fn bulk(db: &Db, ws: Uuid, batch: Uuid, rows: Vec<Uuid>, patch: Value, ctx: Value) -> Result<()> {
    db.procedure("api.import_rows_bulk").arg(ws).arg(batch).arg(rows).arg(patch).arg(ctx).exec().await
}

pub async fn reapply(db: &Db, ws: Uuid, batch: Uuid, proposals: Value, ctx: Value) -> Result<()> {
    db.procedure("api.import_reapply").arg(ws).arg(batch).arg(proposals).arg(ctx).exec().await
}

#[derive(Debug, FromRow, Serialize, ToSchema)]
pub struct CommitResult {
    pub created: i32,
    pub linked: i32,
    pub skipped: i32,
}

pub async fn commit(db: &Db, ws: Uuid, user: Uuid, batch: Uuid, ctx: Value) -> Result<CommitResult> {
    db.function("api.import_commit").arg(ws).arg(user).arg(batch).arg(ctx).one().await
}

pub async fn rollback(db: &Db, ws: Uuid, user: Uuid, batch: Uuid, reason: &str, ctx: Value) -> Result<()> {
    db.procedure("api.import_rollback").arg(ws).arg(user).arg(batch).arg(reason).arg(ctx).exec().await
}

pub async fn discard(db: &Db, ws: Uuid, batch: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.import_discard").arg(ws).arg(batch).arg(ctx).exec().await
}
