use crate::{db::Db, Result};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct FileRow {
    pub id: Uuid,
    #[serde(skip)]
    pub storage_key: String,
    pub status: String,
    pub mime_type: String,
    pub size_bytes: Option<i64>,
    pub original_name: Option<String>,
    pub created_at: DateTime<Utc>,
}

pub async fn create_pending(db: &Db, workspace_id: Uuid, user_id: Uuid, storage_key: &str, mime: &str, name: &str) -> Result<Uuid> {
    db.function("api.file_create_pending")
        .arg(workspace_id)
        .arg(user_id)
        .arg(storage_key)
        .arg(mime)
        .arg(name)
        .scalar()
        .await
}

pub async fn get(db: &Db, workspace_id: Uuid, file_id: Uuid) -> Result<Option<FileRow>> {
    db.function("api.file_get")
        .arg(workspace_id)
        .arg(file_id)
        .opt()
        .await
}

pub async fn mark_ready(db: &Db, workspace_id: Uuid, file_id: Uuid, size: i64) -> Result<()> {
    db.procedure("api.file_mark_ready")
        .arg(workspace_id)
        .arg(file_id)
        .arg(size)
        .exec()
        .await
}

pub async fn delete(db: &Db, workspace_id: Uuid, file_id: Uuid) -> Result<()> {
    db.procedure("api.file_delete")
        .arg(workspace_id)
        .arg(file_id)
        .exec()
        .await
}

pub async fn list(db: &Db, workspace_id: Uuid, limit: i32) -> Result<Vec<FileRow>> {
    db.function("api.file_list")
        .arg(workspace_id)
        .arg(limit)
        .rows()
        .await
}
