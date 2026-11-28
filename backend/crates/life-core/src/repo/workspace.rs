use crate::{db::Db, Result};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct WorkspaceRow {
    pub id: Uuid,
    pub name: String,
    pub base_currency: String,
    pub role: String,
}

pub async fn create(db: &Db, user_id: Uuid, name: &str, currency: &str) -> Result<Uuid> {
    db.function("api.workspace_create")
        .arg(user_id)
        .arg(name)
        .arg(currency)
        .scalar()
        .await
}

pub async fn list(db: &Db, user_id: Uuid) -> Result<Vec<WorkspaceRow>> {
    db.function("api.workspace_list")
        .arg(user_id)
        .rows()
        .await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct MemberRow {
    pub user_id: Uuid,
    pub email: String,
    pub display_name: String,
    pub role: String,
    pub joined_at: DateTime<Utc>,
}

pub async fn members(db: &Db, workspace_id: Uuid) -> Result<Vec<MemberRow>> {
    db.function("api.member_list")
        .arg(workspace_id)
        .rows()
        .await
}

pub async fn member_add(db: &Db, workspace_id: Uuid, email: &str, role: &str) -> Result<Uuid> {
    db.function("api.member_add")
        .arg(workspace_id)
        .arg(email)
        .arg(role)
        .scalar()
        .await
}

pub async fn member_set_role(db: &Db, workspace_id: Uuid, user_id: Uuid, role: &str) -> Result<()> {
    db.procedure("api.member_set_role")
        .arg(workspace_id)
        .arg(user_id)
        .arg(role)
        .exec()
        .await
}

pub async fn member_remove(db: &Db, workspace_id: Uuid, user_id: Uuid) -> Result<()> {
    db.procedure("api.member_remove")
        .arg(workspace_id)
        .arg(user_id)
        .exec()
        .await
}

pub async fn permissions(db: &Db, user_id: Uuid, workspace_id: Uuid) -> Result<Vec<String>> {
    db.function("api.authz_permissions")
        .arg(user_id)
        .arg(workspace_id)
        .scalars()
        .await
}

pub async fn grant_exists(db: &Db, workspace_id: Uuid, user_id: Uuid, resource_type: &str, resource_id: Uuid, permission: &str) -> Result<bool> {
    db.function("api.authz_grant_exists")
        .arg(workspace_id)
        .arg(user_id)
        .arg(resource_type)
        .arg(resource_id)
        .arg(permission)
        .scalar()
        .await
}

pub async fn grant_add(db: &Db, workspace_id: Uuid, user_id: Uuid, resource_type: &str, resource_id: Uuid, permission: &str) -> Result<()> {
    db.procedure("api.grant_add")
        .arg(workspace_id)
        .arg(user_id)
        .arg(resource_type)
        .arg(resource_id)
        .arg(permission)
        .exec()
        .await
}

pub async fn grant_remove(db: &Db, workspace_id: Uuid, user_id: Uuid, resource_type: &str, resource_id: Uuid, permission: &str) -> Result<()> {
    db.procedure("api.grant_remove")
        .arg(workspace_id)
        .arg(user_id)
        .arg(resource_type)
        .arg(resource_id)
        .arg(permission)
        .exec()
        .await
}
