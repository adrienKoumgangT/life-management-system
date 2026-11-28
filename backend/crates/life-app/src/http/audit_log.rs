use super::{error::ApiResult, extract::Authed};
use crate::state::AppState;
use axum::{extract::{Query, State}, Json};
use life_core::{authz::{self, perm}, repo};
use serde::Deserialize;

#[derive(Deserialize, utoipa::IntoParams)]
#[into_params(parameter_in = Query)]
pub struct AuditListQuery {
    limit: Option<i32>,
    before: Option<i64>,
}

#[utoipa::path(get, path = "/api/v1/audit-events", tag = "audit", summary = "Audit log of the active workspace", params(AuditListQuery), responses((status = 200, description = "OK", body = Vec<life_core::repo::audit::AuditRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn list(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<AuditListQuery>) -> ApiResult<Json<Vec<repo::audit::AuditRow>>> {
    let ws = authz::require(&st.db, &p, perm::AUDIT_READ).await?;
    Ok(Json(repo::audit::list(&st.db, ws, q.limit.unwrap_or(50), q.before).await?))
}
