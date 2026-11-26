use super::{
    error::ApiResult,
    extract::{audit, Authed, ClientInfo},
};
use crate::state::AppState;
use axum::{extract::State, http::StatusCode, Json};
use life_core::{repo, AppError};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

pub async fn me(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Value>> {
    let user = repo::auth::user_get(&st.db, p.user_id).await?.ok_or(AppError::Unauthorized)?;
    let workspaces = repo::workspace::list(&st.db, p.user_id).await?;
    let permissions = match p.workspace_id {
        Some(ws) => repo::workspace::permissions(&st.db, p.user_id, ws).await?,
        None => vec![],
    };
    let recovery_remaining = if user.totp_enabled { Some(repo::auth::recovery_remaining(&st.db, p.user_id).await?) } else { None };
    Ok(Json(json!({
        "user": user,
        "workspaces": workspaces,
        "current_workspace_id": p.workspace_id,
        "permissions": permissions,
        "recovery_codes_remaining": recovery_remaining,
        "auth": if p.token_id.is_some() { "token" } else { "session" },
        "last_strong_auth_at": p.last_strong_auth_at,
    })))
}

#[derive(Deserialize)]
pub struct SetWorkspaceReq {
    workspace_id: Uuid,
}

pub async fn set_workspace(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(req): Json<SetWorkspaceReq>) -> ApiResult<StatusCode> {
    p.require_session()?;
    let hash = p.session_hash.as_deref().ok_or(AppError::Unauthorized)?;
    repo::auth::session_set_workspace(&st.db, hash, p.user_id, req.workspace_id).await?;
    audit(&st, &ci, Some(&p), Some(req.workspace_id), "workspace.switched", Some(("workspace", req.workspace_id)), json!({})).await;
    Ok(StatusCode::NO_CONTENT)
}
