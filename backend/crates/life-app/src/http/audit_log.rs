use super::{error::ApiResult, extract::Authed};
use crate::state::AppState;
use axum::{extract::{Query, State}, Json};
use life_core::{authz::{self, perm}, repo};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct ListQuery {
    limit: Option<i32>,
    before: Option<i64>,
}

pub async fn list(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<ListQuery>) -> ApiResult<Json<Vec<repo::audit::AuditRow>>> {
    let ws = authz::require(&st.db, &p, perm::AUDIT_READ).await?;
    Ok(Json(repo::audit::list(&st.db, ws, q.limit.unwrap_or(50), q.before).await?))
}
