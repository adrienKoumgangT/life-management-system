use super::error::ApiError;
use crate::{config::Config, state::AppState};
use axum::{
    // async_trait,
    extract::FromRequestParts,
    http::{header::{AUTHORIZATION, USER_AGENT}, request::Parts},
};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use life_core::{authz::Principal, crypto, repo, AppError};
use serde_json::Value;
use uuid::Uuid;

/// Fully authenticated principal (session past MFA, or a valid API token).
pub struct Authed(pub Principal);
/// Principal that may still owe a second factor; only for the MFA and logout endpoints.
pub struct Pending(pub Principal);

async fn resolve(parts: &Parts, st: &AppState) -> Result<Principal, AppError> {
    if let Some(h) = parts.headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(token) = h.strip_prefix("Bearer ") {
            return resolve_token(st, token.trim()).await;
        }
    }
    let jar = CookieJar::from_headers(&parts.headers);
    let cookie = jar.get(st.cfg.cookie_name()).ok_or(AppError::Unauthorized)?;
    let hash = crypto::sha256(cookie.value().as_bytes());
    let s = repo::auth::session_resolve(&st.db, &hash).await?.ok_or(AppError::Unauthorized)?;
    Ok(Principal {
        user_id: s.user_id,
        email: s.email,
        display_name: s.display_name,
        workspace_id: s.workspace_id,
        session_id: Some(s.session_id),
        session_hash: Some(hash),
        token_id: None,
        token_scopes: None,
        last_strong_auth_at: s.last_strong_auth_at,
        mfa_pending: s.mfa_pending,
    })
}

/// Token format: `lpat_<token uuid>_<secret>`. Only sha256(secret) is stored.
async fn resolve_token(st: &AppState, token: &str) -> Result<Principal, AppError> {
    let rest = token.strip_prefix("lpat_").ok_or(AppError::Unauthorized)?;
    let (id, secret) = rest.split_once('_').ok_or(AppError::Unauthorized)?;
    let id = Uuid::parse_str(id).map_err(|_| AppError::Unauthorized)?;
    let t = repo::token::resolve(&st.db, id, crypto::sha256(secret.as_bytes())).await?.ok_or(AppError::Unauthorized)?;
    Ok(Principal {
        user_id: t.user_id,
        email: t.email,
        display_name: t.display_name,
        workspace_id: t.workspace_id,
        session_id: None,
        session_hash: None,
        token_id: Some(t.token_id),
        token_scopes: Some(t.scopes),
        last_strong_auth_at: None,
        mfa_pending: false,
    })
}

// #[async_trait]
impl FromRequestParts<AppState> for Authed {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, st: &AppState) -> Result<Self, Self::Rejection> {
        let p = resolve(parts, st).await?;
        if p.mfa_pending {
            return Err(AppError::Unauthorized.into());
        }
        Ok(Authed(p))
    }
}

// #[async_trait]
impl FromRequestParts<AppState> for Pending {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, st: &AppState) -> Result<Self, Self::Rejection> {
        Ok(Pending(resolve(parts, st).await?))
    }
}

/// Request metadata set by the nginx proxy (`X-Real-IP`, `X-Request-Id`).
#[derive(Clone, Default)]
pub struct ClientInfo {
    pub ip: Option<String>,
    pub user_agent: Option<String>,
    pub request_id: Option<String>,
}

// #[async_trait]
impl<S: Send + Sync> FromRequestParts<S> for ClientInfo {
    type Rejection = std::convert::Infallible;
    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Self::Rejection> {
        let h = |name: &str| parts.headers.get(name).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
        Ok(ClientInfo {
            ip: h("x-real-ip"),
            user_agent: parts.headers.get(USER_AGENT).and_then(|v| v.to_str().ok()).map(|s| s.chars().take(300).collect()),
            request_id: h("x-request-id"),
        })
    }
}

pub fn session_cookie(cfg: &Config, raw: String) -> Cookie<'static> {
    Cookie::build((cfg.cookie_name(), raw))
        .path("/")
        .http_only(true)
        .secure(cfg.cookie_secure)
        .same_site(SameSite::Lax)
        .max_age(time::Duration::days(90))
        .build()
}

pub fn clear_cookie(cfg: &Config) -> Cookie<'static> {
    // Browsers ignore a `__Host-` cookie that is not Secure, so the clearing cookie needs the same attributes as the original.
    Cookie::build((cfg.cookie_name(), ""))
        .path("/")
        .http_only(true)
        .secure(cfg.cookie_secure)
        .same_site(SameSite::Lax)
        .max_age(time::Duration::ZERO)
        .build()
}

/// Best-effort audit write: a failure is logged, not surfaced to the caller.
pub async fn audit(
    st: &AppState,
    ci: &ClientInfo,
    actor: Option<&Principal>,
    workspace_id: Option<Uuid>,
    action: &str,
    resource: Option<(&str, Uuid)>,
    metadata: Value,
) {
    let entry = repo::audit::AuditEntry {
        workspace_id: workspace_id.or_else(|| actor.and_then(|p| p.workspace_id)),
        actor_user_id: actor.map(|p| p.user_id),
        actor_token_id: actor.and_then(|p| p.token_id),
        action,
        resource_type: resource.map(|r| r.0),
        resource_id: resource.map(|r| r.1),
        ip: ci.ip.as_deref(),
        request_id: ci.request_id.as_deref(),
        metadata,
    };
    if let Err(e) = repo::audit::record(&st.db, &entry).await {
        tracing::error!(error = ?e, action, "audit write failed");
        crate::telemetry::audit_failure();
    }
}

/// Context passed to routines that audit inside their own transaction.
pub fn audit_ctx(p: &Principal, ci: &ClientInfo) -> Value {
    serde_json::json!({
        "actor_user_id": p.user_id,
        "actor_token_id": p.token_id,
        "ip": ci.ip,
        "request_id": ci.request_id,
    })
}
