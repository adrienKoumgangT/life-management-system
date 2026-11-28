use crate::{db::Db, Result};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::FromRow;
use uuid::Uuid;

pub async fn create(db: &Db, user_id: Uuid, workspace_id: Uuid, name: &str, secret_hash: Vec<u8>,
                    scopes: Vec<String>, expires_at: Option<DateTime<Utc>>) -> Result<Uuid> {
    db.function("api.token_create")
        .arg(user_id)
        .arg(workspace_id)
        .arg(name)
        .arg(secret_hash)
        .arg(scopes)
        .arg(expires_at)
        .scalar()
        .await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct TokenRow {
    pub id: Uuid,
    pub name: String,
    pub workspace_id: Option<Uuid>,
    pub scopes: Vec<String>,
    pub expires_at: Option<DateTime<Utc>>,
    pub last_used_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

pub async fn list(db: &Db, user_id: Uuid) -> Result<Vec<TokenRow>> {
    db.function("api.token_list")
        .arg(user_id)
        .rows()
        .await
}

pub async fn revoke(db: &Db, user_id: Uuid, token_id: Uuid) -> Result<()> {
    db.procedure("api.token_revoke")
        .arg(user_id)
        .arg(token_id)
        .exec()
        .await
}

#[derive(Debug, FromRow)]
pub struct TokenInfo {
    pub token_id: Uuid,
    pub user_id: Uuid,
    pub workspace_id: Option<Uuid>,
    pub scopes: Vec<String>,
    pub email: String,
    pub display_name: String,
}

pub async fn resolve(db: &Db, token_id: Uuid, secret_hash: Vec<u8>) -> Result<Option<TokenInfo>> {
    db.function("api.token_resolve")
        .arg(token_id)
        .arg(secret_hash)
        .opt()
        .await
}
