use super::{
    error::ApiResult,
    extract::{audit, Authed, ClientInfo},
};
use crate::state::AppState;
use axum::{extract::{Path, State}, http::StatusCode, Json};
use chrono::{Duration, Utc};
use life_core::{authz::{self, perm}, crypto, repo, AppError};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

#[utoipa::path(get, path = "/api/v1/tokens", tag = "tokens", summary = "List my API tokens", responses((status = 200, description = "OK", body = Vec<life_core::repo::token::TokenRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = [])))]
pub async fn list(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::token::TokenRow>>> {
    p.require_session()?;
    authz::require(&st.db, &p, perm::TOKEN_MANAGE).await?;
    Ok(Json(repo::token::list(&st.db, p.user_id).await?))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct CreateTokenReq {
    name: String,
    scopes: Vec<String>,
    expires_in_days: Option<i64>,
}

/// The secret is shown once. Scopes can only narrow the creator's current permissions.
#[utoipa::path(post, path = "/api/v1/tokens", tag = "tokens", summary = "Create an API token; the secret is shown once (needs step-up)", request_body = CreateTokenReq, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = [])))]
pub async fn create(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(req): Json<CreateTokenReq>) -> ApiResult<Json<Value>> {
    p.require_session()?;
    let ws = authz::require(&st.db, &p, perm::TOKEN_MANAGE).await?;
    p.require_step_up(Duration::minutes(10))?;
    if req.scopes.is_empty() {
        return Err(AppError::BadRequest("choose at least one scope".into()).into());
    }
    let mine = repo::workspace::permissions(&st.db, p.user_id, ws).await?;
    if let Some(bad) = req.scopes.iter().find(|s| !mine.contains(s)) {
        return Err(AppError::Forbidden(format!("you do not hold permission {bad}")).into());
    }
    let days = req.expires_in_days.unwrap_or(90).clamp(1, 365);
    let secret = crypto::random_token(32);
    let id = repo::token::create(&st.db, p.user_id, ws, &req.name, crypto::sha256(secret.as_bytes()), req.scopes.clone(), Some(Utc::now() + Duration::days(days))).await?;
    audit(&st, &ci, Some(&p), Some(ws), "token.created", Some(("token", id)), json!({ "name": req.name, "scopes": req.scopes })).await;
    Ok(Json(json!({ "id": id, "token": format!("lpat_{id}_{secret}") })))
}

#[utoipa::path(delete, path = "/api/v1/tokens/{id}", tag = "tokens", summary = "Revoke an API token", params(("id" = Uuid, Path, description = "Token id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = [])))]
pub async fn revoke(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    p.require_session()?;
    repo::token::revoke(&st.db, p.user_id, id).await?;
    audit(&st, &ci, Some(&p), None, "token.revoked", Some(("token", id)), json!({})).await;
    Ok(StatusCode::NO_CONTENT)
}
