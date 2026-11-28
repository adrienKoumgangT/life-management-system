use crate::{db::Db, Result};
use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct ContactRow {
    pub id: Uuid,
    pub kind: String,
    pub name: String,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub notes: Option<String>,
    pub archived_at: Option<DateTime<Utc>>,
    pub tx_count: i64,
}

pub struct ContactInput<'a> {
    pub name: &'a str,
    pub kind: &'a str,
    pub email: Option<&'a str>,
    pub phone: Option<&'a str>,
    pub notes: Option<&'a str>,
}

pub async fn create(db: &Db, ws: Uuid, c: &ContactInput<'_>, ctx: Value) -> Result<Uuid> {
    db.function("api.contact_create")
        .arg(ws)
        .arg(c.name)
        .arg(c.kind)
        .arg(c.email)
        .arg(c.phone)
        .arg(c.notes)
        .arg(ctx)
        .scalar()
        .await
}

pub async fn update(db: &Db, ws: Uuid, id: Uuid, c: &ContactInput<'_>, ctx: Value) -> Result<()> {
    db.procedure("api.contact_update")
        .arg(ws)
        .arg(id)
        .arg(c.name)
        .arg(c.kind)
        .arg(c.email)
        .arg(c.phone)
        .arg(c.notes)
        .arg(ctx)
        .exec()
        .await
}

pub async fn set_archived(db: &Db, ws: Uuid, id: Uuid, archived: bool, ctx: Value) -> Result<()> {
    db.procedure("api.contact_set_archived")
        .arg(ws)
        .arg(id)
        .arg(archived)
        .arg(ctx)
        .exec()
        .await
}

pub async fn list(db: &Db, ws: Uuid, include_archived: bool) -> Result<Vec<ContactRow>> {
    db.function("api.contact_list")
        .arg(ws)
        .arg(include_archived)
        .rows()
        .await
}
