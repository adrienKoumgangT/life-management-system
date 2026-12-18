//! Typed wrappers around the `api.ai_provider_*` routines.
use life_core::{db::Db, Result};
use serde::Serialize;
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct ProviderRow {
    pub id: Uuid,
    pub name: String,
    /// `anthropic` or `openai_compat`.
    pub kind: String,
    pub base_url: String,
    pub model: String,
    /// Whether an API key is stored (it is never returned).
    pub has_key: bool,
    pub is_default: bool,
    pub enabled: bool,
}

#[derive(Debug, FromRow)]
pub struct ProviderSecret {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
    pub base_url: String,
    pub model: String,
    pub api_key_enc: Option<Vec<u8>>,
    pub enabled: bool,
}

pub async fn list(db: &Db, ws: Uuid) -> Result<Vec<ProviderRow>> {
    db.function("api.ai_provider_list").arg(ws).rows().await
}

pub async fn get(db: &Db, ws: Uuid, id: Option<Uuid>) -> Result<Option<ProviderSecret>> {
    db.function("api.ai_provider_get").arg(ws).arg(id).opt().await
}

pub async fn create(db: &Db, ws: Uuid, name: &str, kind: &str, base_url: &str, model: &str, key: Option<Vec<u8>>, ctx: Value) -> Result<Uuid> {
    db.function("api.ai_provider_create").arg(ws).arg(name).arg(kind).arg(base_url).arg(model).arg(key).arg(ctx).scalar().await
}

#[allow(clippy::too_many_arguments)]
pub async fn update(db: &Db, ws: Uuid, id: Uuid, name: &str, base_url: &str, model: &str, key: Option<Vec<u8>>, clear_key: bool, enabled: bool, ctx: Value) -> Result<()> {
    db.procedure("api.ai_provider_update").arg(ws).arg(id).arg(name).arg(base_url).arg(model).arg(key).arg(clear_key).arg(enabled).arg(ctx).exec().await
}

pub async fn set_default(db: &Db, ws: Uuid, id: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.ai_provider_set_default").arg(ws).arg(id).arg(ctx).exec().await
}

pub async fn delete(db: &Db, ws: Uuid, id: Uuid, ctx: Value) -> Result<()> {
    db.procedure("api.ai_provider_delete").arg(ws).arg(id).arg(ctx).exec().await
}
