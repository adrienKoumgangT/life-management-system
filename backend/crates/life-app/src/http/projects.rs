//! Projects: tasks and deadlines linked to a budget, a tag and transactions.
//! Reading needs `projects:project:read`, writing `projects:project:write`.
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
use chrono::{Duration, NaiveDate, Utc};
use life_core::{authz, AppError};
use life_finance::projects::{self as repo, ItemInput, ProjectInput, TaskInput};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

const STATUSES: [&str; 4] = ["active", "on_hold", "done", "archived"];
const TASK_STATUSES: [&str; 3] = ["todo", "doing", "done"];

fn blank_none(s: &Option<String>) -> Option<&str> {
    s.as_deref().map(str::trim).filter(|x| !x.is_empty())
}

#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Include archived projects.
    #[serde(default)]
    archived: bool,
}

#[utoipa::path(get, path = "/api/v1/projects", tag = "projects", summary = "List projects with task counts and cost", params(ListQuery), responses((status = 200, description = "OK", body = Vec<life_finance::projects::ProjectRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn list(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<ListQuery>) -> ApiResult<Json<Vec<repo::ProjectRow>>> {
    let ws = authz::require(&st.db, &p, repo::READ).await?;
    Ok(Json(repo::project_list(&st.db, ws, q.archived).await?))
}

#[utoipa::path(get, path = "/api/v1/projects/{id}", tag = "projects", summary = "One project", params(("id" = Uuid, Path, description = "Project id")), responses((status = 200, description = "OK", body = life_finance::projects::ProjectRow), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn get(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<repo::ProjectRow>> {
    let ws = authz::require(&st.db, &p, repo::READ).await?;
    Ok(Json(repo::project_get(&st.db, ws, id).await?.ok_or(AppError::NotFound)?))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct ProjectBody {
    name: String,
    description: Option<String>,
    /// Only on update: `active` (default), `on_hold`, `done` or `archived`.
    status: Option<String>,
    starts_on: Option<NaiveDate>,
    due_on: Option<NaiveDate>,
    /// Transactions with this tag count towards the project. Created if it does not exist.
    tag: Option<String>,
    /// A budget from the Budgets page to compare the project's cost with.
    budget_id: Option<Uuid>,
    /// Total money available for the whole project, in minor units. Omit for no limit.
    budget_minor: Option<i64>,
    /// Only on create: three-letter currency of the plan. Default: the workspace currency. Cannot change later.
    currency: Option<String>,
}

impl ProjectBody {
    fn input(&self) -> Result<ProjectInput<'_>, AppError> {
        if self.name.trim().is_empty() || self.name.len() > 200 {
            return Err(AppError::BadRequest("name must be 1 to 200 characters".into()));
        }
        if let (Some(s), Some(d)) = (self.starts_on, self.due_on) {
            if d < s {
                return Err(AppError::BadRequest("due_on is before starts_on".into()));
            }
        }
        if self.budget_minor.is_some_and(|b| b < 0) {
            return Err(AppError::BadRequest("budget_minor cannot be negative".into()));
        }
        Ok(ProjectInput { name: self.name.trim(), description: blank_none(&self.description), starts_on: self.starts_on, due_on: self.due_on, tag: blank_none(&self.tag), budget_id: self.budget_id, budget_minor: self.budget_minor })
    }
}

#[utoipa::path(post, path = "/api/v1/projects", tag = "projects", summary = "Create a project", request_body = ProjectBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn create(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(b): Json<ProjectBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    let currency = b.currency.as_deref().map(|c| c.trim().to_uppercase()).filter(|c| !c.is_empty());
    if currency.as_deref().is_some_and(|c| c.len() != 3 || !c.chars().all(|x| x.is_ascii_alphabetic())) {
        return Err(AppError::BadRequest("currency must be three letters".into()).into());
    }
    let id = repo::project_create(&st.db, ws, &b.input()?, currency.as_deref(), audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("project_created");
    Ok(Json(json!({ "id": id })))
}

#[utoipa::path(put, path = "/api/v1/projects/{id}", tag = "projects", summary = "Replace a project's fields", params(("id" = Uuid, Path, description = "Project id")), request_body = ProjectBody, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn update(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<ProjectBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    let status = b.status.as_deref().unwrap_or("active");
    if !STATUSES.contains(&status) {
        return Err(AppError::BadRequest("status must be active, on_hold, done or archived".into()).into());
    }
    repo::project_update(&st.db, ws, id, status, &b.input()?, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("project_updated");
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/api/v1/projects/{id}", tag = "projects", summary = "Delete a project and its tasks (transactions are kept)", params(("id" = Uuid, Path, description = "Project id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn delete(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    repo::project_delete(&st.db, ws, id, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("project_deleted");
    Ok(StatusCode::NO_CONTENT)
}

// Tasks -------------------------------------------------------------------------------------------------------
#[utoipa::path(get, path = "/api/v1/projects/{id}/tasks", tag = "projects", summary = "Tasks of a project", params(("id" = Uuid, Path, description = "Project id")), responses((status = 200, description = "OK", body = Vec<life_finance::projects::TaskRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn tasks(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<Vec<repo::TaskRow>>> {
    let ws = authz::require(&st.db, &p, repo::READ).await?;
    Ok(Json(repo::task_list(&st.db, ws, id).await?))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct TaskBody {
    title: String,
    notes: Option<String>,
    /// Only on update: `todo` (default), `doing` or `done`. `done` sets progress to 100; progress 100 sets `done`.
    status: Option<String>,
    due_on: Option<NaiveDate>,
    /// A category of this project.
    category_id: Option<Uuid>,
    /// Estimated cost in minor units (default 0).
    cost_minor: Option<i64>,
    /// Real cost in minor units, once known.
    price_minor: Option<i64>,
    /// Hours or days of work, see `effort_unit`.
    effort: Option<f64>,
    /// `hours` (default) or `days`.
    effort_unit: Option<String>,
    /// 0 to 100 (default 0).
    progress: Option<i32>,
}

fn check_title(t: &str) -> Result<&str, AppError> {
    let t = t.trim();
    if t.is_empty() || t.len() > 300 {
        return Err(AppError::BadRequest("title must be 1 to 300 characters".into()));
    }
    Ok(t)
}

fn check_money(cost: Option<i64>, price: Option<i64>) -> Result<(), AppError> {
    if cost.is_some_and(|c| c < 0) || price.is_some_and(|c| c < 0) {
        return Err(AppError::BadRequest("amounts cannot be negative".into()));
    }
    Ok(())
}

impl TaskBody {
    fn input(&self) -> Result<TaskInput<'_>, AppError> {
        check_money(self.cost_minor, self.price_minor)?;
        let unit = self.effort_unit.as_deref().unwrap_or("hours");
        if !["hours", "days"].contains(&unit) {
            return Err(AppError::BadRequest("effort_unit must be hours or days".into()));
        }
        if self.effort.is_some_and(|e| !e.is_finite() || !(0.0..=100_000.0).contains(&e)) {
            return Err(AppError::BadRequest("effort must be between 0 and 100000".into()));
        }
        let progress = self.progress.unwrap_or(0);
        if !(0..=100).contains(&progress) {
            return Err(AppError::BadRequest("progress must be between 0 and 100".into()));
        }
        Ok(TaskInput {
            category_id: self.category_id, title: check_title(&self.title)?, notes: blank_none(&self.notes), due_on: self.due_on,
            cost_minor: self.cost_minor.unwrap_or(0), price_minor: self.price_minor, effort: self.effort, effort_unit: unit, progress,
        })
    }
}

#[utoipa::path(post, path = "/api/v1/projects/{id}/tasks", tag = "projects", summary = "Add an activity (task)", params(("id" = Uuid, Path, description = "Project id")), request_body = TaskBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn task_create(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<TaskBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    let task = repo::task_create(&st.db, ws, id, &b.input()?, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("task_created");
    Ok(Json(json!({ "id": task })))
}

#[utoipa::path(put, path = "/api/v1/tasks/{id}", tag = "projects", summary = "Replace an activity's fields", params(("id" = Uuid, Path, description = "Task id")), request_body = TaskBody, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn task_update(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<TaskBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    let status = b.status.as_deref().unwrap_or("todo");
    if !TASK_STATUSES.contains(&status) {
        return Err(AppError::BadRequest("status must be todo, doing or done".into()).into());
    }
    repo::task_update(&st.db, ws, id, status, &b.input()?, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("task_updated");
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/api/v1/tasks/{id}", tag = "projects", summary = "Delete a task", params(("id" = Uuid, Path, description = "Task id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn task_delete(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    repo::task_delete(&st.db, ws, id, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("task_deleted");
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct UpcomingQuery {
    /// Open tasks due on or before this date (overdue ones included). Default: 14 days from today; at most one year ahead.
    until: Option<NaiveDate>,
}

#[utoipa::path(get, path = "/api/v1/tasks/upcoming", tag = "projects", summary = "Deadlines: open tasks due soon or overdue, across projects", params(UpcomingQuery), responses((status = 200, description = "OK", body = Vec<life_finance::projects::UpcomingTaskRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn upcoming(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<UpcomingQuery>) -> ApiResult<Json<Vec<repo::UpcomingTaskRow>>> {
    let ws = authz::require(&st.db, &p, repo::READ).await?;
    let today = Utc::now().date_naive();
    let until = q.until.unwrap_or(today + Duration::days(14));
    if until > today + Duration::days(366) {
        return Err(AppError::BadRequest("until is more than a year ahead".into()).into());
    }
    Ok(Json(repo::task_upcoming(&st.db, ws, until).await?))
}

// Transactions ------------------------------------------------------------------------------------------------
#[utoipa::path(get, path = "/api/v1/projects/{id}/transactions", tag = "projects", summary = "Transactions that count towards the project (by tag or linked by hand)", params(("id" = Uuid, Path, description = "Project id")), responses((status = 200, description = "OK", body = Vec<life_finance::projects::ProjectTxRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn transactions(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<Vec<repo::ProjectTxRow>>> {
    let ws = authz::require(&st.db, &p, repo::READ).await?;
    Ok(Json(repo::transactions(&st.db, ws, id).await?))
}

#[utoipa::path(put, path = "/api/v1/projects/{id}/transactions/{tx_id}", tag = "projects", summary = "Link a transaction to the project", params(("id" = Uuid, Path, description = "Project id"), ("tx_id" = Uuid, Path, description = "Transaction id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn link(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path((id, tx)): Path<(Uuid, Uuid)>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    repo::tx_link(&st.db, ws, id, tx, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("project_tx_linked");
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/api/v1/projects/{id}/transactions/{tx_id}", tag = "projects", summary = "Remove a manual link (a tagged transaction still counts)", params(("id" = Uuid, Path, description = "Project id"), ("tx_id" = Uuid, Path, description = "Transaction id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn unlink(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path((id, tx)): Path<(Uuid, Uuid)>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    repo::tx_unlink(&st.db, ws, id, tx, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("project_tx_unlinked");
    Ok(StatusCode::NO_CONTENT)
}

// Categories --------------------------------------------------------------------------------------------------
#[derive(Deserialize, utoipa::ToSchema)]
pub struct CategoryBody {
    name: String,
}

fn check_name(n: &str, max: usize) -> Result<&str, AppError> {
    let n = n.trim();
    if n.is_empty() || n.len() > max {
        return Err(AppError::BadRequest(format!("name must be 1 to {max} characters")));
    }
    Ok(n)
}

#[utoipa::path(get, path = "/api/v1/projects/{id}/categories", tag = "projects", summary = "Categories of a project", params(("id" = Uuid, Path, description = "Project id")), responses((status = 200, description = "OK", body = Vec<life_finance::projects::CategoryRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn categories(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<Vec<repo::CategoryRow>>> {
    let ws = authz::require(&st.db, &p, repo::READ).await?;
    Ok(Json(repo::category_list(&st.db, ws, id).await?))
}

#[utoipa::path(post, path = "/api/v1/projects/{id}/categories", tag = "projects", summary = "Add a category", params(("id" = Uuid, Path, description = "Project id")), request_body = CategoryBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn category_create(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<CategoryBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    let cat = repo::category_create(&st.db, ws, id, check_name(&b.name, 100)?, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("category_created");
    Ok(Json(json!({ "id": cat })))
}

#[utoipa::path(put, path = "/api/v1/categories/{id}", tag = "projects", summary = "Rename a category", params(("id" = Uuid, Path, description = "Category id")), request_body = CategoryBody, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn category_update(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<CategoryBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    repo::category_update(&st.db, ws, id, check_name(&b.name, 100)?, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("category_updated");
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/api/v1/categories/{id}", tag = "projects", summary = "Delete a category (its lines become uncategorised)", params(("id" = Uuid, Path, description = "Category id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn category_delete(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    repo::category_delete(&st.db, ws, id, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("category_deleted");
    Ok(StatusCode::NO_CONTENT)
}

// Products, supplies, expenses ---------------------------------------------------------------------------------
#[derive(Deserialize, utoipa::ToSchema)]
pub struct ItemBody {
    /// Only on create: `product`, `supply` or `expense`.
    kind: Option<String>,
    name: String,
    notes: Option<String>,
    category_id: Option<Uuid>,
    /// Default 1; must be above 0.
    quantity: Option<f64>,
    /// For example `pcs`, `kg`.
    unit: Option<String>,
    /// Estimated cost of the whole line, minor units (default 0).
    cost_minor: Option<i64>,
    /// Real cost of the whole line, minor units, once known.
    price_minor: Option<i64>,
}

impl ItemBody {
    fn input(&self) -> Result<ItemInput<'_>, AppError> {
        check_money(self.cost_minor, self.price_minor)?;
        let quantity = self.quantity.unwrap_or(1.0);
        if !quantity.is_finite() || quantity <= 0.0 || quantity > 1e9 {
            return Err(AppError::BadRequest("quantity must be above 0".into()));
        }
        if self.unit.as_deref().is_some_and(|u| u.trim().len() > 20) {
            return Err(AppError::BadRequest("unit is at most 20 characters".into()));
        }
        Ok(ItemInput {
            category_id: self.category_id, name: check_name(&self.name, 300)?, notes: blank_none(&self.notes), quantity,
            unit: blank_none(&self.unit), cost_minor: self.cost_minor.unwrap_or(0), price_minor: self.price_minor,
        })
    }
}

#[utoipa::path(get, path = "/api/v1/projects/{id}/items", tag = "projects", summary = "Products, supplies and expenses of a project", params(("id" = Uuid, Path, description = "Project id")), responses((status = 200, description = "OK", body = Vec<life_finance::projects::ItemRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn items(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<Vec<repo::ItemRow>>> {
    let ws = authz::require(&st.db, &p, repo::READ).await?;
    Ok(Json(repo::item_list(&st.db, ws, id).await?))
}

#[utoipa::path(post, path = "/api/v1/projects/{id}/items", tag = "projects", summary = "Add a product, supply or expense", params(("id" = Uuid, Path, description = "Project id")), request_body = ItemBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn item_create(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<ItemBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    let kind = b.kind.as_deref().unwrap_or("");
    if !["product", "supply", "expense"].contains(&kind) {
        return Err(AppError::BadRequest("kind must be product, supply or expense".into()).into());
    }
    let item = repo::item_create(&st.db, ws, id, kind, &b.input()?, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("item_created");
    Ok(Json(json!({ "id": item })))
}

#[utoipa::path(put, path = "/api/v1/items/{id}", tag = "projects", summary = "Replace a line's fields (the kind cannot change)", params(("id" = Uuid, Path, description = "Item id")), request_body = ItemBody, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn item_update(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<ItemBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    repo::item_update(&st.db, ws, id, &b.input()?, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("item_updated");
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/api/v1/items/{id}", tag = "projects", summary = "Delete a line", params(("id" = Uuid, Path, description = "Item id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn item_delete(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    repo::item_delete(&st.db, ws, id, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("item_deleted");
    Ok(StatusCode::NO_CONTENT)
}

// People --------------------------------------------------------------------------------------------------------
#[utoipa::path(get, path = "/api/v1/projects/{id}/people", tag = "projects", summary = "People (contacts) involved in a project", params(("id" = Uuid, Path, description = "Project id")), responses((status = 200, description = "OK", body = Vec<life_finance::projects::PersonRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn people(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<Vec<repo::PersonRow>>> {
    let ws = authz::require(&st.db, &p, repo::READ).await?;
    Ok(Json(repo::person_list(&st.db, ws, id).await?))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct PersonBody {
    /// What they do in this project, for example `Driver`.
    role: Option<String>,
}

#[utoipa::path(put, path = "/api/v1/projects/{id}/people/{contact_id}", tag = "projects", summary = "Add a contact to the project or change their role", params(("id" = Uuid, Path, description = "Project id"), ("contact_id" = Uuid, Path, description = "Contact id")), request_body = PersonBody, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn person_set(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path((id, contact)): Path<(Uuid, Uuid)>, Json(b): Json<PersonBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    if b.role.as_deref().is_some_and(|r| r.trim().len() > 100) {
        return Err(AppError::BadRequest("role is at most 100 characters".into()).into());
    }
    repo::person_set(&st.db, ws, id, contact, blank_none(&b.role), audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("project_person_set");
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/api/v1/projects/{id}/people/{contact_id}", tag = "projects", summary = "Remove a contact from the project", params(("id" = Uuid, Path, description = "Project id"), ("contact_id" = Uuid, Path, description = "Contact id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn person_remove(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path((id, contact)): Path<(Uuid, Uuid)>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, repo::WRITE).await?;
    repo::person_remove(&st.db, ws, id, contact, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("project_person_removed");
    Ok(StatusCode::NO_CONTENT)
}

// Dashboard -----------------------------------------------------------------------------------------------------
#[utoipa::path(get, path = "/api/v1/projects/{id}/dashboard", tag = "projects", summary = "Dashboard: budget, estimate, actual, progress, effort, per kind and per category", params(("id" = Uuid, Path, description = "Project id")), responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn dashboard(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, repo::READ).await?;
    Ok(Json(repo::dashboard(&st.db, ws, id).await?))
}
