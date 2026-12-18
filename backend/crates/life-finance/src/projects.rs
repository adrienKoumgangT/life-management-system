//! Projects: tasks and deadlines linked to budgets, tags and transactions. Typed wrappers around the `api.project_*` and `api.task_*` routines.
use chrono::{DateTime, NaiveDate, Utc};
use life_core::{db::Db, Result};
use serde::Serialize;
use serde_json::Value;
use sqlx::{types::Json, FromRow};
use uuid::Uuid;

pub const READ: &str = "projects:project:read";
pub const WRITE: &str = "projects:project:write";

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct ProjectRow {
    pub id: Uuid,
    pub name: String,
    pub description: Option<String>,
    /// `active`, `on_hold`, `done` or `archived`.
    pub status: String,
    pub starts_on: Option<NaiveDate>,
    pub due_on: Option<NaiveDate>,
    /// The tag whose transactions count towards this project.
    pub tag: Option<String>,
    pub budget_id: Option<Uuid>,
    pub budget_label: Option<String>,
    /// Currency of every planned amount; fixed when the project is created.
    pub currency: String,
    /// Total money available for the whole project, in minor units.
    pub budget_minor: Option<i64>,
    pub tasks_open: i64,
    pub tasks_done: i64,
    pub tasks_overdue: i64,
    pub next_due: Option<NaiveDate>,
    /// Estimate: the sum of all planned costs.
    pub cost_minor: i64,
    /// What it really cost, summed over the lines whose price is known.
    pub price_minor: i64,
    /// Price where known, cost otherwise: what the project is expected to cost in the end.
    pub projected_minor: i64,
    /// Overall progress of the activities, 0 to 100, weighted by effort.
    pub progress: i32,
    /// Spent per currency: `[{ "currency": "EUR", "spent_minor": 12500 }]`.
    #[schema(value_type = Object)]
    pub costs: Json<Value>,
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct TaskRow {
    pub id: Uuid,
    pub project_id: Uuid,
    pub category_id: Option<Uuid>,
    pub title: String,
    pub notes: Option<String>,
    /// `todo`, `doing` or `done`.
    pub status: String,
    pub due_on: Option<NaiveDate>,
    pub completed_at: Option<DateTime<Utc>>,
    /// Estimated cost, minor units.
    pub cost_minor: i64,
    /// Real cost, minor units; null until known.
    pub price_minor: Option<i64>,
    pub effort: Option<f64>,
    /// `hours` or `days`.
    pub effort_unit: String,
    /// 0 to 100.
    pub progress: i32,
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct CategoryRow {
    pub id: Uuid,
    pub name: String,
    pub position: i32,
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct ItemRow {
    pub id: Uuid,
    pub project_id: Uuid,
    pub category_id: Option<Uuid>,
    /// `product`, `supply` or `expense`.
    pub kind: String,
    pub name: String,
    pub notes: Option<String>,
    pub quantity: f64,
    pub unit: Option<String>,
    /// Estimated cost of the whole line, minor units.
    pub cost_minor: i64,
    /// Real cost of the whole line, minor units; null until known.
    pub price_minor: Option<i64>,
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct PersonRow {
    pub contact_id: Uuid,
    pub name: String,
    pub kind: String,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub role: Option<String>,
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct UpcomingTaskRow {
    pub id: Uuid,
    pub project_id: Uuid,
    pub project_name: String,
    pub title: String,
    pub status: String,
    pub due_on: NaiveDate,
    pub overdue: bool,
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct ProjectTxRow {
    pub transaction_id: Uuid,
    pub booking_date: NaiveDate,
    pub description: String,
    pub currency: String,
    pub cost_minor: i64,
    /// `tag`, `linked` or `both`.
    pub via: String,
}

/// Everything a project stores that the user can edit.
pub struct ProjectInput<'a> {
    pub name: &'a str,
    pub description: Option<&'a str>,
    pub starts_on: Option<NaiveDate>,
    pub due_on: Option<NaiveDate>,
    pub tag: Option<&'a str>,
    pub budget_id: Option<Uuid>,
    pub budget_minor: Option<i64>,
}

/// Everything an activity stores that the user can edit.
pub struct TaskInput<'a> {
    pub category_id: Option<Uuid>,
    pub title: &'a str,
    pub notes: Option<&'a str>,
    pub due_on: Option<NaiveDate>,
    pub cost_minor: i64,
    pub price_minor: Option<i64>,
    pub effort: Option<f64>,
    pub effort_unit: &'a str,
    pub progress: i32,
}

pub struct ItemInput<'a> {
    pub category_id: Option<Uuid>,
    pub name: &'a str,
    pub notes: Option<&'a str>,
    pub quantity: f64,
    pub unit: Option<&'a str>,
    pub cost_minor: i64,
    pub price_minor: Option<i64>,
}

pub async fn project_list(db: &Db, ws: Uuid, include_archived: bool) -> Result<Vec<ProjectRow>> {
    db.function("api.project_list").arg(ws).arg(include_archived).rows().await
}

pub async fn project_get(db: &Db, ws: Uuid, id: Uuid) -> Result<Option<ProjectRow>> {
    db.function("api.project_get").arg(ws).arg(id).opt().await
}

pub async fn project_create(db: &Db, ws: Uuid, p: &ProjectInput<'_>, currency: Option<&str>, ctx: Value) -> Result<Uuid> {
    db.function("api.project_create")
        .arg(ws).arg(p.name).arg(p.description).arg(p.starts_on).arg(p.due_on).arg(p.tag).arg(p.budget_id).arg(currency).arg(p.budget_minor).arg(ctx)
        .scalar().await
}

pub async fn project_update(db: &Db, ws: Uuid, id: Uuid, status: &str, p: &ProjectInput<'_>, ctx: Value) -> Result<()> {
    db.procedure("api.project_update")
        .arg(ws).arg(id).arg(p.name).arg(p.description).arg(status).arg(p.starts_on).arg(p.due_on).arg(p.tag).arg(p.budget_id).arg(p.budget_minor).arg(ctx)
        .exec().await
}

pub async fn project_delete(db: &Db, ws: Uuid, id: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.project_delete").arg(ws).arg(id).arg(ctx).exec().await
}

pub async fn task_list(db: &Db, ws: Uuid, project: Uuid) -> Result<Vec<TaskRow>> {
    db.function("api.task_list").arg(ws).arg(project).rows().await
}

pub async fn task_upcoming(db: &Db, ws: Uuid, until: NaiveDate) -> Result<Vec<UpcomingTaskRow>> {
    db.function("api.task_upcoming").arg(ws).arg(until).rows().await
}

pub async fn task_create(db: &Db, ws: Uuid, project: Uuid, t: &TaskInput<'_>, ctx: Value) -> Result<Uuid> {
    db.function("api.task_create")
        .arg(ws).arg(project).arg(t.category_id).arg(t.title).arg(t.notes).arg(t.due_on).arg(t.cost_minor).arg(t.price_minor)
        .arg(t.effort).arg(t.effort_unit).arg(t.progress).arg(ctx)
        .scalar().await
}

pub async fn task_update(db: &Db, ws: Uuid, id: Uuid, status: &str, t: &TaskInput<'_>, ctx: Value) -> Result<()> {
    db.procedure("api.task_update")
        .arg(ws).arg(id).arg(t.category_id).arg(t.title).arg(t.notes).arg(status).arg(t.due_on).arg(t.cost_minor).arg(t.price_minor)
        .arg(t.effort).arg(t.effort_unit).arg(t.progress).arg(ctx)
        .exec().await
}

pub async fn task_delete(db: &Db, ws: Uuid, id: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.task_delete").arg(ws).arg(id).arg(ctx).exec().await
}

pub async fn transactions(db: &Db, ws: Uuid, project: Uuid) -> Result<Vec<ProjectTxRow>> {
    db.function("api.project_transactions").arg(ws).arg(project).rows().await
}

pub async fn tx_link(db: &Db, ws: Uuid, project: Uuid, tx: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.project_tx_link").arg(ws).arg(project).arg(tx).arg(ctx).exec().await
}

pub async fn tx_unlink(db: &Db, ws: Uuid, project: Uuid, tx: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.project_tx_unlink").arg(ws).arg(project).arg(tx).arg(ctx).exec().await
}

// Categories, items, people, dashboard -------------------------------------------------------------------------
pub async fn category_list(db: &Db, ws: Uuid, project: Uuid) -> Result<Vec<CategoryRow>> {
    db.function("api.category_list").arg(ws).arg(project).rows().await
}

pub async fn category_create(db: &Db, ws: Uuid, project: Uuid, name: &str, ctx: Value) -> Result<Uuid> {
    db.function("api.category_create").arg(ws).arg(project).arg(name).arg(ctx).scalar().await
}

pub async fn category_update(db: &Db, ws: Uuid, id: Uuid, name: &str, ctx: Value) -> Result<()> {
    db.procedure("api.category_update").arg(ws).arg(id).arg(name).arg(ctx).exec().await
}

pub async fn category_delete(db: &Db, ws: Uuid, id: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.category_delete").arg(ws).arg(id).arg(ctx).exec().await
}

pub async fn item_list(db: &Db, ws: Uuid, project: Uuid) -> Result<Vec<ItemRow>> {
    db.function("api.item_list").arg(ws).arg(project).rows().await
}

pub async fn item_create(db: &Db, ws: Uuid, project: Uuid, kind: &str, i: &ItemInput<'_>, ctx: Value) -> Result<Uuid> {
    db.function("api.item_create")
        .arg(ws).arg(project).arg(i.category_id).arg(kind).arg(i.name).arg(i.notes).arg(i.quantity).arg(i.unit).arg(i.cost_minor).arg(i.price_minor).arg(ctx)
        .scalar().await
}

pub async fn item_update(db: &Db, ws: Uuid, id: Uuid, i: &ItemInput<'_>, ctx: Value) -> Result<()> {
    db.procedure("api.item_update")
        .arg(ws).arg(id).arg(i.category_id).arg(i.name).arg(i.notes).arg(i.quantity).arg(i.unit).arg(i.cost_minor).arg(i.price_minor).arg(ctx)
        .exec().await
}

pub async fn item_delete(db: &Db, ws: Uuid, id: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.item_delete").arg(ws).arg(id).arg(ctx).exec().await
}

pub async fn person_list(db: &Db, ws: Uuid, project: Uuid) -> Result<Vec<PersonRow>> {
    db.function("api.project_person_list").arg(ws).arg(project).rows().await
}

pub async fn person_set(db: &Db, ws: Uuid, project: Uuid, contact: Uuid, role: Option<&str>, ctx: Value) -> Result<()> {
    db.procedure("api.project_person_set").arg(ws).arg(project).arg(contact).arg(role).arg(ctx).exec().await
}

pub async fn person_remove(db: &Db, ws: Uuid, project: Uuid, contact: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.project_person_remove").arg(ws).arg(project).arg(contact).arg(ctx).exec().await
}

pub async fn dashboard(db: &Db, ws: Uuid, project: Uuid) -> Result<Value> {
    db.function("api.project_dashboard").arg(ws).arg(project).scalar::<Json<Value>>().await.map(|j| j.0)
}
