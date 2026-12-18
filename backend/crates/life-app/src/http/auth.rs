use super::{
    error::ApiResult,
    extract::{audit, clear_cookie, session_cookie, Authed, ClientInfo, Pending},
};
use crate::state::AppState;
use axum::{extract::{Path, State}, http::StatusCode, Json};
use axum_extra::extract::cookie::CookieJar;
use chrono::{Duration, Utc};
use life_core::{crypto, repo, totp, AppError};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

const SESSION_TTL_SECS: i32 = 90 * 24 * 3600;
const STEP_UP_MAX_AGE_MIN: i64 = 10;

fn valid_password(pw: &str) -> Result<(), AppError> {
    let n = pw.chars().count();
    if !(12..=256).contains(&n) {
        return Err(AppError::BadRequest("password must be 12 to 256 characters".into()));
    }
    Ok(())
}

async fn hash_blocking(password: String) -> Result<String, AppError> {
    tokio::task::spawn_blocking(move || crypto::hash_password(&password))
        .await
        .map_err(|e| AppError::Internal(e.into()))?
}

async fn verify_blocking(hash: String, password: String) -> Result<bool, AppError> {
    tokio::task::spawn_blocking(move || crypto::verify_password(&hash, &password))
        .await
        .map_err(|e| AppError::Internal(e.into()))
}

/// Creates a session and returns the cookie jar with it set.
async fn start_session(st: &AppState, ci: &ClientInfo, jar: CookieJar, user_id: Uuid, mfa_pending: bool) -> Result<CookieJar, AppError> {
    let raw = crypto::random_token(32);
    let hash = crypto::sha256(raw.as_bytes());
    repo::auth::session_create(&st.db, user_id, hash, ci.ip.clone(), ci.user_agent.clone(), SESSION_TTL_SECS, mfa_pending).await?;
    Ok(jar.add(session_cookie(&st.cfg, raw)))
}

#[utoipa::path(get, path = "/api/v1/setup", tag = "system", summary = "Is first-run registration open", responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)))]
pub async fn setup(State(st): State<AppState>) -> ApiResult<Json<Value>> {
    let needs_setup = repo::auth::setup_needed(&st.db).await?;
    Ok(Json(json!({ "needs_setup": needs_setup, "registration_open": needs_setup || st.cfg.allow_registration })))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct RegisterReq {
    email: String,
    display_name: String,
    password: String,
}

#[utoipa::path(post, path = "/api/v1/auth/register", tag = "auth", summary = "Register (first user, or when enabled)", request_body = RegisterReq, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)))]
pub async fn register(State(st): State<AppState>, ci: ClientInfo, jar: CookieJar, Json(req): Json<RegisterReq>) -> ApiResult<(CookieJar, Json<Value>)> {
    valid_password(&req.password)?;
    let hash = hash_blocking(req.password).await?;
    let r = repo::auth::register(&st.db, &req.email, &req.display_name, &hash, st.cfg.allow_registration).await?;
    let jar = start_session(&st, &ci, jar, r.user_id, false).await?;
    crate::telemetry::auth_event("register", "ok");
    audit(&st, &ci, None, Some(r.workspace_id), "auth.register", Some(("user", r.user_id)), json!({})).await;
    Ok((jar, Json(json!({ "user_id": r.user_id }))))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct LoginReq {
    email: String,
    password: String,
}

#[utoipa::path(post, path = "/api/v1/auth/login", tag = "auth", summary = "Sign in with email and password", request_body = LoginReq, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)))]
pub async fn login(State(st): State<AppState>, ci: ClientInfo, jar: CookieJar, Json(req): Json<LoginReq>) -> ApiResult<(CookieJar, Json<Value>)> {
    let found = repo::auth::user_auth_get(&st.db, &req.email).await?.filter(|u| u.status == "active");
    let Some(user) = found else {
        // Burn comparable CPU so unknown accounts are not distinguishable by timing.
        let _ = verify_blocking((*st.dummy_hash).clone(), req.password).await;
        crate::telemetry::auth_event("login", "unknown_user");
        audit(&st, &ci, None, None, "auth.login_failed", None, json!({ "reason": "unknown_user" })).await;
        return Err(AppError::InvalidCredentials.into());
    };
    if user.locked_until.map(|t| t > Utc::now()).unwrap_or(false) {
        crate::telemetry::auth_event("login", "locked");
        return Err(AppError::Locked.into());
    }
    // Count the attempt before the slow hash check, so parallel guesses cannot all slip in ahead of the first recorded failure.
    if repo::auth::login_attempt(&st.db, user.id).await?.is_some() {
        crate::telemetry::auth_event("login", "locked");
        return Err(AppError::Locked.into());
    }
    let ok = verify_blocking(user.password_hash.clone().unwrap_or_default(), req.password).await?;
    if !ok {
        crate::telemetry::auth_event("login", "bad_password");
        let actor_meta = json!({ "user_id": user.id });
        audit(&st, &ci, None, None, "auth.login_failed", Some(("user", user.id)), actor_meta).await;
        return Err(AppError::InvalidCredentials.into());
    }
    // With a second factor the failure counter is only reset after MFA succeeds, so an attacker who knows the
    // password cannot reset the lockout between TOTP guesses.
    if !user.totp_enabled {
        repo::auth::login_succeeded(&st.db, user.id).await?;
    }
    let jar = start_session(&st, &ci, jar, user.id, user.totp_enabled).await?;
    crate::telemetry::auth_event("login", if user.totp_enabled { "mfa_required" } else { "ok" });
    let action = if user.totp_enabled { "auth.login_password_ok" } else { "auth.login" };
    audit(&st, &ci, None, None, action, Some(("user", user.id)), json!({})).await;
    Ok((jar, Json(json!({ "mfa_required": user.totp_enabled }))))
}

/// TOTP code (6 digits) or a recovery code. TOTP steps and recovery codes are single use.
async fn verify_second_factor(st: &AppState, user_id: Uuid, code: &str) -> Result<bool, AppError> {
    let code = code.trim();
    if code.len() == 6 && code.chars().all(|c| c.is_ascii_digit()) {
        let Some(row) = repo::auth::totp_get(&st.db, user_id).await? else { return Ok(false) };
        if !row.verified {
            return Ok(false);
        }
        let secret = st.cipher.decrypt(&row.secret)?;
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        match totp::verify(&secret, code, now) {
            Some(step) => {
                if repo::auth::totp_use_step(&st.db, user_id, step).await? {
                    Ok(true)
                } else {
                    // A correct code that was already used (e.g. at sign-in) is not a guess, so it must not count towards the lockout.
                    Err(AppError::BadRequest("that code was already used; wait for the next one".into()))
                }
            }
            None => Ok(false),
        }
    } else {
        let normalized: String = code.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_lowercase();
        if normalized.is_empty() {
            return Ok(false);
        }
        repo::auth::recovery_consume(&st.db, user_id, crypto::sha256(normalized.as_bytes())).await
    }
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct CodeReq {
    code: String,
}

#[utoipa::path(post, path = "/api/v1/auth/mfa/verify", tag = "auth", summary = "Complete sign-in with a TOTP or recovery code", request_body = CodeReq, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = [])))]
pub async fn mfa_verify(State(st): State<AppState>, ci: ClientInfo, Pending(p): Pending, Json(req): Json<CodeReq>) -> ApiResult<Json<Value>> {
    if !p.mfa_pending {
        return Ok(Json(json!({ "ok": true })));
    }
    let profile = repo::auth::user_get(&st.db, p.user_id).await?.ok_or(AppError::Unauthorized)?;
    if profile.locked_until.map(|t| t > Utc::now()).unwrap_or(false) {
        return Err(AppError::Locked.into());
    }
    if !verify_second_factor(&st, p.user_id, &req.code).await? {
        repo::auth::login_failed(&st.db, p.user_id).await?;
        crate::telemetry::auth_event("mfa", "failed");
        audit(&st, &ci, Some(&p), None, "auth.mfa_failed", None, json!({})).await;
        return Err(AppError::InvalidCredentials.into());
    }
    let hash = p.session_hash.as_deref().ok_or(AppError::Unauthorized)?;
    repo::auth::session_mfa_complete(&st.db, hash).await?;
    repo::auth::login_succeeded(&st.db, p.user_id).await?;
    crate::telemetry::auth_event("mfa", "ok");
    audit(&st, &ci, Some(&p), None, "auth.login", Some(("user", p.user_id)), json!({ "mfa": true })).await;
    Ok(Json(json!({ "ok": true })))
}

#[utoipa::path(post, path = "/api/v1/auth/logout", tag = "auth", summary = "Sign out", responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = [])))]
pub async fn logout(State(st): State<AppState>, ci: ClientInfo, jar: CookieJar, Pending(p): Pending) -> ApiResult<(CookieJar, StatusCode)> {
    if let Some(hash) = p.session_hash.as_deref() {
        repo::auth::session_revoke_by_hash(&st.db, hash).await?;
    }
    audit(&st, &ci, Some(&p), None, "auth.logout", None, json!({})).await;
    Ok((jar.remove(clear_cookie(&st.cfg)), StatusCode::NO_CONTENT))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct StepUpReq {
    password: String,
    code: Option<String>,
}

/// Re-authenticate (password, plus TOTP/recovery code if enabled) to unlock sensitive actions for 10 minutes.
#[utoipa::path(post, path = "/api/v1/auth/step-up", tag = "auth", summary = "Re-authenticate for sensitive actions (10 minutes)", request_body = StepUpReq, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = [])))]
pub async fn step_up(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(req): Json<StepUpReq>) -> ApiResult<StatusCode> {
    p.require_session()?;
    let profile = repo::auth::user_get(&st.db, p.user_id).await?.ok_or(AppError::Unauthorized)?;
    if profile.locked_until.map(|t| t > Utc::now()).unwrap_or(false) {
        return Err(AppError::Locked.into());
    }
    let hash = repo::auth::user_password_hash(&st.db, p.user_id).await?.unwrap_or_default();
    let mut ok = verify_blocking(hash, req.password).await?;
    if ok && profile.totp_enabled {
        ok = match req.code.as_deref() {
            Some(code) => verify_second_factor(&st, p.user_id, code).await?,
            None => return Err(AppError::BadRequest("second factor code required".into()).into()),
        };
    }
    if !ok {
        repo::auth::login_failed(&st.db, p.user_id).await?;
        crate::telemetry::auth_event("step_up", "failed");
        audit(&st, &ci, Some(&p), None, "auth.step_up_failed", None, json!({})).await;
        return Err(AppError::InvalidCredentials.into());
    }
    repo::auth::session_mark_strong(&st.db, p.session_hash.as_deref().ok_or(AppError::Unauthorized)?).await?;
    crate::telemetry::auth_event("step_up", "ok");
    audit(&st, &ci, Some(&p), None, "auth.step_up", None, json!({})).await;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(get, path = "/api/v1/auth/sessions", tag = "auth", summary = "List signed-in devices", responses((status = 200, description = "OK", body = Vec<life_core::repo::auth::SessionRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = [])))]
pub async fn sessions(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::auth::SessionRow>>> {
    p.require_session()?;
    let current = p.session_hash.as_deref().unwrap_or_default();
    Ok(Json(repo::auth::session_list(&st.db, p.user_id, current).await?))
}

#[utoipa::path(delete, path = "/api/v1/auth/sessions/{id}", tag = "auth", summary = "Revoke a device", params(("id" = Uuid, Path, description = "Session id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = [])))]
pub async fn revoke_session(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    p.require_session()?;
    repo::auth::session_revoke(&st.db, p.user_id, id).await?;
    audit(&st, &ci, Some(&p), None, "auth.session_revoked", Some(("session", id)), json!({})).await;
    Ok(StatusCode::NO_CONTENT)
}

// TOTP ------------------------------------------------------------------------------------------------
#[utoipa::path(post, path = "/api/v1/auth/totp/begin", tag = "auth", summary = "Start TOTP setup (needs step-up)", responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = [])))]
pub async fn totp_begin(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed) -> ApiResult<Json<Value>> {
    p.require_session()?;
    p.require_step_up(Duration::minutes(STEP_UP_MAX_AGE_MIN))?;
    let secret = totp::new_secret();
    let encrypted = st.cipher.encrypt(&secret)?;
    repo::auth::totp_begin(&st.db, p.user_id, encrypted).await?;
    let b32 = totp::to_base32(&secret);
    audit(&st, &ci, Some(&p), None, "auth.totp_begin", None, json!({})).await;
    Ok(Json(json!({ "secret": b32, "otpauth_url": totp::otpauth_url(&b32, &p.email, "Life") })))
}

fn new_recovery_codes() -> Vec<String> {
    (0..10)
        .map(|_| {
            let raw = totp::to_base32(&crypto::random_bytes(8)).to_lowercase();
            format!("{}-{}", &raw[..5], &raw[5..10])
        })
        .collect()
}

#[utoipa::path(post, path = "/api/v1/auth/totp/confirm", tag = "auth", summary = "Confirm TOTP setup; returns recovery codes once", request_body = CodeReq, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = [])))]
pub async fn totp_confirm(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(req): Json<CodeReq>) -> ApiResult<Json<Value>> {
    p.require_session()?;
    p.require_step_up(Duration::minutes(STEP_UP_MAX_AGE_MIN))?;
    let row = repo::auth::totp_get(&st.db, p.user_id).await?.ok_or(AppError::NotFound)?;
    if row.verified {
        return Err(AppError::Conflict("totp already enabled".into()).into());
    }
    let secret = st.cipher.decrypt(&row.secret)?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let step = totp::verify(&secret, req.code.trim(), now).ok_or(AppError::InvalidCredentials)?;
    let codes = new_recovery_codes();
    let hashes = codes.iter().map(|c| crypto::sha256(c.replace('-', "").as_bytes())).collect();
    repo::auth::totp_confirm(&st.db, p.user_id, step, hashes).await?;
    audit(&st, &ci, Some(&p), None, "auth.totp_enabled", None, json!({})).await;
    Ok(Json(json!({ "recovery_codes": codes })))
}

#[utoipa::path(delete, path = "/api/v1/auth/totp", tag = "auth", summary = "Turn TOTP off (needs step-up)", responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = [])))]
pub async fn totp_disable(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed) -> ApiResult<StatusCode> {
    p.require_session()?;
    p.require_step_up(Duration::minutes(STEP_UP_MAX_AGE_MIN))?;
    repo::auth::totp_disable(&st.db, p.user_id).await?;
    audit(&st, &ci, Some(&p), None, "auth.totp_disabled", None, json!({})).await;
    Ok(StatusCode::NO_CONTENT)
}
