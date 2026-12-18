//! Receipts and invoices attached to transactions. The file itself is uploaded with the normal file flow
//! (`/files/upload-url`, then `/files/{id}/complete`); this links a ready file to a transaction.
//! Reading needs `finance:transaction:read`, changing `finance:transaction:write`. Downloading uses `/files/{id}/download-url`.
use super::{
    error::ApiResult,
    extract::{audit_ctx, Authed, ClientInfo},
};
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use life_core::authz;
use life_finance::{perm, repo};
use serde::Deserialize;
use uuid::Uuid;

#[utoipa::path(get, path = "/api/v1/finance/transactions/{id}/attachments", tag = "attachments", summary = "List a transaction's attachments", params(("id" = Uuid, Path, description = "Transaction id")), responses((status = 200, description = "OK", body = Vec<life_finance::repo::AttachmentRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn list(State(st): State<AppState>, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<Vec<repo::AttachmentRow>>> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_READ).await?;
    Ok(Json(repo::attachment_list(&st.db, ws, id).await?))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct AttachBody {
    /// A file that finished uploading.
    file_id: Uuid,
    /// `receipt` (default), `invoice` or `other`.
    kind: Option<String>,
}

#[utoipa::path(post, path = "/api/v1/finance/transactions/{id}/attachments", tag = "attachments", summary = "Attach an uploaded file", params(("id" = Uuid, Path, description = "Transaction id")), request_body = AttachBody, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn attach(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<AttachBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    let kind = b.kind.as_deref().unwrap_or("receipt");
    repo::attachment_add(&st.db, ws, id, b.file_id, kind, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("attachment_added");
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/api/v1/finance/transactions/{id}/attachments/{file_id}", tag = "attachments", summary = "Detach a file (the file itself is kept)", params(("id" = Uuid, Path, description = "Transaction id"), ("file_id" = Uuid, Path, description = "File id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn detach(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path((id, file_id)): Path<(Uuid, Uuid)>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::TRANSACTION_WRITE).await?;
    repo::attachment_remove(&st.db, ws, id, file_id, audit_ctx(&p, &ci)).await?;
    crate::telemetry::finance_write("attachment_removed");
    Ok(StatusCode::NO_CONTENT)
}
