mod audit_log;
mod auth;
mod error;
mod extract;
mod files;
mod me;
mod tokens;
mod workspaces;

use crate::state::AppState;
use axum::{
    extract::Request,
    http::{header::AUTHORIZATION, Method},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post, put},
    Json, Router,
};
use error::ApiError;
use life_core::AppError;
use tower_http::trace::TraceLayer;

pub fn router(state: AppState) -> Router {
    let v1 = Router::new()
        .route("/health", get(health))
        .route("/setup", get(auth::setup))
        // auth
        .route("/auth/register", post(auth::register))
        .route("/auth/login", post(auth::login))
        .route("/auth/mfa/verify", post(auth::mfa_verify))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/step-up", post(auth::step_up))
        .route("/auth/sessions", get(auth::sessions))
        .route("/auth/sessions/:id", delete(auth::revoke_session))
        .route("/auth/totp/begin", post(auth::totp_begin))
        .route("/auth/totp/confirm", post(auth::totp_confirm))
        .route("/auth/totp", delete(auth::totp_disable))
        // identity
        .route("/me", get(me::me))
        .route("/me/workspace", put(me::set_workspace))
        // workspaces
        .route("/workspaces", get(workspaces::list).post(workspaces::create))
        .route("/workspaces/members", get(workspaces::members).post(workspaces::add_member))
        .route("/workspaces/members/:user_id", patch(workspaces::set_role).delete(workspaces::remove_member))
        // tokens
        .route("/tokens", get(tokens::list).post(tokens::create))
        .route("/tokens/:id", delete(tokens::revoke))
        // files
        .route("/files", get(files::list))
        .route("/files/upload-url", post(files::upload_url))
        .route("/files/:id/complete", post(files::complete))
        .route("/files/:id/download-url", get(files::download_url))
        // audit
        .route("/audit-events", get(audit_log::list));

    Router::new()
        .nest("/api/v1", v1)
        .layer(middleware::from_fn(require_csrf_header))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}

async fn health(axum::extract::State(st): axum::extract::State<AppState>) -> Result<Json<serde_json::Value>, ApiError> {
    life_core::repo::auth::health(&st.db).await?;
    Ok(Json(serde_json::json!({ "status": "ok" })))
}

/// CSRF defence on top of SameSite=Lax: state-changing requests authenticated by cookie must carry a custom
/// header, which cross-site forms cannot set. Bearer-token requests are exempt (no ambient credentials).
async fn require_csrf_header(req: Request, next: Next) -> Response {
    let unsafe_method = matches!(*req.method(), Method::POST | Method::PUT | Method::PATCH | Method::DELETE);
    let has_bearer = req.headers().contains_key(AUTHORIZATION);
    let has_header = req.headers().get("x-requested-with").map(|v| v.as_bytes() == b"life").unwrap_or(false);
    if unsafe_method && !has_bearer && !has_header {
        return ApiError(AppError::Forbidden("missing X-Requested-With header".into())).into_response();
    }
    next.run(req).await
}
