use super::{
    error::ApiResult,
    extract::{audit, Authed, ClientInfo},
};
use crate::state::AppState;
use axum::{extract::{Path, State}, Json};
use life_core::{authz::{self, perm}, repo, AppError};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;
use uuid::Uuid;

const UPLOAD_URL_TTL: Duration = Duration::from_secs(600);
const DOWNLOAD_URL_TTL: Duration = Duration::from_secs(300);

#[utoipa::path(get, path = "/api/v1/files", tag = "files", summary = "List files", responses((status = 200, description = "OK", body = Vec<life_core::repo::file::FileRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn list(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::file::FileRow>>> {
    let ws = authz::require(&st.db, &p, perm::FILE_READ).await?;
    Ok(Json(repo::file::list(&st.db, ws, 100).await?))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct UploadReq {
    name: String,
    mime_type: String,
}

/// Step 1: register the file and hand the browser a presigned PUT URL. Bytes never touch the API.
#[utoipa::path(post, path = "/api/v1/files/upload-url", tag = "files", summary = "Get a presigned upload URL", request_body = UploadReq, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn upload_url(State(st): State<AppState>, Authed(p): Authed, Json(req): Json<UploadReq>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::FILE_WRITE).await?;
    let name = req.name.trim();
    if name.is_empty() || name.len() > 255 || req.mime_type.is_empty() || req.mime_type.len() > 100 || req.mime_type.contains(['\r', '\n']) {
        return Err(AppError::BadRequest("invalid file name or content type".into()).into());
    }
    let key = format!("{ws}/{}", Uuid::new_v4());
    let id = repo::file::create_pending(&st.db, ws, p.user_id, &key, &req.mime_type, name).await?;
    let url = st.storage.presign_put(&key, &req.mime_type, UPLOAD_URL_TTL).await?;
    Ok(Json(json!({
        "file_id": id,
        "upload_url": url,
        "method": "PUT",
        "headers": { "Content-Type": req.mime_type },
        "expires_in": UPLOAD_URL_TTL.as_secs(),
    })))
}

/// Step 2: after the browser finished the PUT, verify the object exists and is within limits.
#[utoipa::path(post, path = "/api/v1/files/{id}/complete", tag = "files", summary = "Confirm an upload finished", params(("id" = Uuid, Path, description = "File id")), responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn complete(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::FILE_WRITE).await?;
    let file = repo::file::get(&st.db, ws, id).await?.ok_or(AppError::NotFound)?;
    if file.status == "ready" {
        return Ok(Json(json!({ "file_id": id, "size_bytes": file.size_bytes })));
    }
    let size = st.storage.head_size(&file.storage_key).await?.ok_or_else(|| AppError::BadRequest("upload not found in storage".into()))?;
    if size > st.cfg.max_upload_bytes {
        st.storage.delete(&file.storage_key).await?;
        repo::file::delete(&st.db, ws, id).await?;
        return Err(AppError::BadRequest(format!("file exceeds the {} byte limit", st.cfg.max_upload_bytes)).into());
    }
    repo::file::mark_ready(&st.db, ws, id, size).await?;
    audit(&st, &ci, Some(&p), Some(ws), "file.uploaded", Some(("file", id)), json!({ "size_bytes": size })).await;
    Ok(Json(json!({ "file_id": id, "size_bytes": size })))
}

#[utoipa::path(get, path = "/api/v1/files/{id}/download-url", tag = "files", summary = "Get a presigned download URL", params(("id" = Uuid, Path, description = "File id")), responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn download_url(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let ws = authz::require_on(&st.db, &p, perm::FILE_READ, "file", id).await?;
    let file = repo::file::get(&st.db, ws, id).await?.ok_or(AppError::NotFound)?;
    if file.status != "ready" {
        return Err(AppError::NotFound.into());
    }
    let name = file.original_name.clone().unwrap_or_else(|| "download".into());
    let url = st.storage.presign_get(&file.storage_key, &name, DOWNLOAD_URL_TTL).await?;
    audit(&st, &ci, Some(&p), Some(ws), "file.download_url_issued", Some(("file", id)), json!({})).await;
    Ok(Json(json!({ "url": url, "expires_in": DOWNLOAD_URL_TTL.as_secs() })))
}
