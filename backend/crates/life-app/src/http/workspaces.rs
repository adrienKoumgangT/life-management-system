use super::{
    error::ApiResult,
    extract::{audit, Authed, ClientInfo},
};
use crate::state::AppState;
use axum::{extract::{Path, State}, http::StatusCode, Json};
use life_core::{authz::{self, perm}, repo, AppError};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

pub async fn list(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::workspace::WorkspaceRow>>> {
    Ok(Json(repo::workspace::list(&st.db, p.user_id).await?))
}

#[derive(Deserialize)]
pub struct CreateReq {
    name: String,
    base_currency: Option<String>,
}

pub async fn create(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(req): Json<CreateReq>) -> ApiResult<Json<Value>> {
    p.require_session()?;
    let currency = req.base_currency.unwrap_or_else(|| "EUR".into()).to_uppercase();
    let id = repo::workspace::create(&st.db, p.user_id, &req.name, &currency).await?;
    audit(&st, &ci, Some(&p), Some(id), "workspace.created", Some(("workspace", id)), json!({ "name": req.name })).await;
    Ok(Json(json!({ "id": id })))
}

pub async fn members(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::workspace::MemberRow>>> {
    let ws = authz::require(&st.db, &p, perm::MEMBER_READ).await?;
    Ok(Json(repo::workspace::members(&st.db, ws).await?))
}

#[derive(Deserialize)]
pub struct AddMemberReq {
    email: String,
    role: String,
}

/// Only owners can hand out the owner role.
async fn guard_owner_role(st: &AppState, p: &life_core::authz::Principal, ws: Uuid, role: &str) -> Result<(), AppError> {
    if role == "owner" {
        let mine = repo::workspace::list(&st.db, p.user_id).await?;
        if !mine.iter().any(|w| w.id == ws && w.role == "owner") {
            return Err(AppError::Forbidden("only owners can assign the owner role".into()));
        }
    }
    Ok(())
}

pub async fn add_member(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(req): Json<AddMemberReq>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::MEMBER_INVITE).await?;
    p.require_step_up(chrono::Duration::minutes(10))?;
    guard_owner_role(&st, &p, ws, &req.role).await?;
    let user_id = repo::workspace::member_add(&st.db, ws, &req.email, &req.role).await?;
    audit(&st, &ci, Some(&p), Some(ws), "workspace.member_added", Some(("user", user_id)), json!({ "role": req.role })).await;
    Ok(Json(json!({ "user_id": user_id })))
}

#[derive(Deserialize)]
pub struct SetRoleReq {
    role: String,
}

pub async fn set_role(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(user_id): Path<Uuid>, Json(req): Json<SetRoleReq>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::MEMBER_MANAGE).await?;
    guard_owner_role(&st, &p, ws, &req.role).await?;
    repo::workspace::member_set_role(&st.db, ws, user_id, &req.role).await?;
    audit(&st, &ci, Some(&p), Some(ws), "workspace.member_role_changed", Some(("user", user_id)), json!({ "role": req.role })).await;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn remove_member(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(user_id): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::MEMBER_MANAGE).await?;
    repo::workspace::member_remove(&st.db, ws, user_id).await?;
    audit(&st, &ci, Some(&p), Some(ws), "workspace.member_removed", Some(("user", user_id)), json!({})).await;
    Ok(StatusCode::NO_CONTENT)
}
