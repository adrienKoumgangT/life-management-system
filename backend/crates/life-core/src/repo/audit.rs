use crate::{db::Db, Result};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::FromRow;
use uuid::Uuid;

pub struct AuditEntry<'a> {
    pub workspace_id: Option<Uuid>,
    pub actor_user_id: Option<Uuid>,
    pub actor_token_id: Option<Uuid>,
    pub action: &'a str,
    pub resource_type: Option<&'a str>,
    pub resource_id: Option<Uuid>,
    pub ip: Option<&'a str>,
    pub request_id: Option<&'a str>,
    pub metadata: serde_json::Value,
}

pub async fn record(db: &Db, e: &AuditEntry<'_>) -> Result<i64> {
    db.function("api.audit_record")
        .arg(e.workspace_id)
        .arg(e.actor_user_id)
        .arg(e.actor_token_id)
        .arg(e.action)
        .arg(e.resource_type)
        .arg(e.resource_id)
        .arg(e.ip)
        .arg(e.request_id)
        .arg(e.metadata.clone())
        .scalar()
        .await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct AuditRow {
    pub id: i64,
    pub occurred_at: DateTime<Utc>,
    pub actor_email: Option<String>,
    pub action: String,
    pub resource_type: Option<String>,
    pub resource_id: Option<Uuid>,
    pub ip: Option<String>,
    #[schema(value_type = Option<Object>)]
    pub metadata: Option<serde_json::Value>,
}

pub async fn list(db: &Db, workspace_id: Uuid, limit: i32, before: Option<i64>) -> Result<Vec<AuditRow>> {
    db.function("api.audit_list")
        .arg(workspace_id)
        .arg(limit)
        .arg(before)
        .rows()
        .await
}

pub async fn verify_chain(db: &Db) -> Result<bool> {
    db.function("api.audit_verify_chain")
        .scalar()
        .await
}
