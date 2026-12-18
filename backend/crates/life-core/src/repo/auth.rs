use crate::{db::Db, Result};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::FromRow;
use uuid::Uuid;

pub async fn health(db: &Db) -> Result<i32> {
    db.function("api.health")
        .scalar()
        .await
}

pub async fn setup_needed(db: &Db) -> Result<bool> {
    db.function("api.setup_needed")
        .scalar()
        .await
}

#[derive(Debug, FromRow)]
pub struct Registered {
    pub user_id: Uuid,
    pub workspace_id: Uuid,
}

pub async fn register(db: &Db, email: &str, display_name: &str, password_hash: &str, allow_more: bool) -> Result<Registered> {
    db.function("api.user_register")
        .arg(email)
        .arg(display_name)
        .arg(password_hash)
        .arg(allow_more)
        .one()
        .await
}

#[derive(Debug, FromRow)]
pub struct UserAuth {
    pub id: Uuid,
    pub email: String,
    pub display_name: String,
    pub status: String,
    pub password_hash: Option<String>,
    pub failed_logins: i32,
    pub locked_until: Option<DateTime<Utc>>,
    pub totp_enabled: bool,
}

pub async fn user_auth_get(db: &Db, email: &str) -> Result<Option<UserAuth>> {
    db.function("api.user_auth_get")
        .arg(email)
        .opt()
        .await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct UserProfile {
    pub id: Uuid,
    pub email: String,
    pub display_name: String,
    pub locale: String,
    pub timezone: String,
    #[serde(skip)]
    pub locked_until: Option<DateTime<Utc>>,
    pub totp_enabled: bool,
}

pub async fn user_get(db: &Db, user_id: Uuid) -> Result<Option<UserProfile>> {
    db.function("api.user_get")
        .arg(user_id)
        .opt()
        .await
}

pub async fn user_password_hash(db: &Db, user_id: Uuid) -> Result<Option<String>> {
    db.function("api.user_password_hash")
        .arg(user_id)
        .scalar()
        .await
}

pub async fn login_failed(db: &Db, user_id: Uuid) -> Result<()> {
    db.procedure("api.login_failed")
        .arg(user_id)
        .exec()
        .await
}

/// Counts a password attempt and checks the lockout atomically; returns the lock expiry when the account is locked.
pub async fn login_attempt(db: &Db, user_id: Uuid) -> Result<Option<chrono::DateTime<chrono::Utc>>> {
    db.function("api.login_attempt").arg(user_id).scalar().await
}

pub async fn login_succeeded(db: &Db, user_id: Uuid) -> Result<()> {
    db.procedure("api.login_succeeded")
        .arg(user_id)
        .exec()
        .await
}

// Sessions ------------------------------------------------------------------------------------------
pub async fn session_create(db: &Db, user_id: Uuid, id_hash: Vec<u8>, ip: Option<String>,
                            user_agent: Option<String>, ttl_seconds: i32, mfa_pending: bool
) -> Result<()> {
    db.procedure("api.session_create")
        .arg(user_id)
        .arg(id_hash)
        .arg(ip)
        .arg(user_agent)
        .arg(ttl_seconds)
        .arg(mfa_pending)
        .exec().await
}

#[derive(Debug, Clone, FromRow)]
pub struct SessionInfo {
    pub session_id: Uuid,
    pub user_id: Uuid,
    pub email: String,
    pub display_name: String,
    pub workspace_id: Option<Uuid>,
    pub mfa_pending: bool,
    pub last_strong_auth_at: Option<DateTime<Utc>>,
}

pub async fn session_resolve(db: &Db, id_hash: &[u8]) -> Result<Option<SessionInfo>> {
    db.function("api.session_resolve")
        .arg(id_hash)
        .opt()
        .await
}

#[derive(Debug, FromRow, Serialize, utoipa::ToSchema)]
pub struct SessionRow {
    pub id: Uuid,
    pub ip: Option<String>,
    pub user_agent: Option<String>,
    pub created_at: DateTime<Utc>,
    pub last_seen_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub is_current: bool,
}

pub async fn session_list(db: &Db, user_id: Uuid, current_hash: &[u8]) -> Result<Vec<SessionRow>> {
    db.function("api.session_list")
        .arg(user_id)
        .arg(current_hash)
        .rows()
        .await
}

pub async fn session_revoke(db: &Db, user_id: Uuid, session_id: Uuid) -> Result<()> {
    db.procedure("api.session_revoke")
        .arg(user_id)
        .arg(session_id)
        .exec()
        .await
}

pub async fn session_revoke_by_hash(db: &Db, id_hash: &[u8]) -> Result<()> {
    db.procedure("api.session_revoke_by_hash")
        .arg(id_hash)
        .exec()
        .await
}

pub async fn session_mark_strong(db: &Db, id_hash: &[u8]) -> Result<()> {
    db.procedure("api.session_mark_strong")
        .arg(id_hash)
        .exec()
        .await
}

pub async fn session_mfa_complete(db: &Db, id_hash: &[u8]) -> Result<()> {
    db.procedure("api.session_mfa_complete")
        .arg(id_hash)
        .exec()
        .await
}

pub async fn session_set_workspace(db: &Db, id_hash: &[u8], user_id: Uuid, workspace_id: Uuid) -> Result<()> {
    db.procedure("api.session_set_workspace")
        .arg(id_hash)
        .arg(user_id)
        .arg(workspace_id)
        .exec()
        .await
}

// TOTP and recovery codes ------------------------------------------------------------------------------
#[derive(Debug, FromRow)]
pub struct TotpRow {
    pub secret: Vec<u8>,
    pub verified: bool,
    pub last_step: Option<i64>,
}

pub async fn totp_begin(db: &Db, user_id: Uuid, encrypted_secret: Vec<u8>) -> Result<()> {
    db.procedure("api.totp_begin")
        .arg(user_id)
        .arg(encrypted_secret)
        .exec()
        .await
}

pub async fn totp_get(db: &Db, user_id: Uuid) -> Result<Option<TotpRow>> {
    db.function("api.totp_get")
        .arg(user_id)
        .opt()
        .await
}

pub async fn totp_confirm(db: &Db, user_id: Uuid, step: i64, recovery_hashes: Vec<Vec<u8>>) -> Result<()> {
    db.procedure("api.totp_confirm")
        .arg(user_id)
        .arg(step)
        .arg(recovery_hashes)
        .exec()
        .await
}

pub async fn totp_use_step(db: &Db, user_id: Uuid, step: i64) -> Result<bool> {
    db.function("api.totp_use_step")
        .arg(user_id)
        .arg(step)
        .scalar()
        .await
}

pub async fn recovery_consume(db: &Db, user_id: Uuid, hash: Vec<u8>) -> Result<bool> {
    db.function("api.recovery_consume")
        .arg(user_id)
        .arg(hash)
        .scalar()
        .await
}

pub async fn recovery_remaining(db: &Db, user_id: Uuid) -> Result<i32> {
    db.function("api.recovery_remaining")
        .arg(user_id)
        .scalar()
        .await
}

pub async fn totp_disable(db: &Db, user_id: Uuid) -> Result<()> {
    db.procedure("api.totp_disable")
        .arg(user_id)
        .exec()
        .await
}
