mod audit_log;
mod auth;
mod ai;
mod attachments;
mod budgets;
mod projects;
mod contacts;
mod error;
mod extract;
mod files;
mod finance;
mod imports;
mod me;
pub mod openapi;
mod tokens;
mod workspaces;

use crate::state::AppState;
use axum::{
    extract::Request,
    http::{header::AUTHORIZATION, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post, put},
    Json, Router,
};
use error::ApiError;
use life_core::AppError;
use tower_http::trace::{DefaultOnResponse, TraceLayer};
use tracing::Level;
use utoipa::OpenApi;
use utoipa_swagger_ui::SwaggerUi;

pub fn router(state: AppState) -> Router {
    let v1 = Router::new()
        .route("/health", get(health))
        .route("/readyz", get(ready))
        .route("/setup", get(auth::setup))
        // auth
        .route("/auth/register", post(auth::register))
        .route("/auth/login", post(auth::login))
        .route("/auth/mfa/verify", post(auth::mfa_verify))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/step-up", post(auth::step_up))
        .route("/auth/sessions", get(auth::sessions))
        .route("/auth/sessions/{id}", delete(auth::revoke_session))
        .route("/auth/totp/begin", post(auth::totp_begin))
        .route("/auth/totp/confirm", post(auth::totp_confirm))
        .route("/auth/totp", delete(auth::totp_disable))
        // identity
        .route("/me", get(me::me))
        .route("/me/workspace", put(me::set_workspace))
        // workspaces
        .route("/workspaces", get(workspaces::list).post(workspaces::create))
        .route("/workspaces/members", get(workspaces::members).post(workspaces::add_member))
        .route("/workspaces/members/{user_id}", patch(workspaces::set_role).delete(workspaces::remove_member))
        // tokens
        .route("/tokens", get(tokens::list).post(tokens::create))
        .route("/tokens/{id}", delete(tokens::revoke))
        // files
        .route("/files", get(files::list))
        .route("/files/upload-url", post(files::upload_url))
        .route("/files/{id}/complete", post(files::complete))
        .route("/files/{id}/download-url", get(files::download_url))
        // contacts
        .route("/contacts", get(contacts::list).post(contacts::create))
        .route("/contacts/{id}", patch(contacts::update).delete(contacts::archive))
        .route("/contacts/{id}/restore", post(contacts::restore))
        // finance: accounts
        .route("/finance/accounts", get(finance::accounts).post(finance::create_account))
        .route("/finance/accounts/seed-defaults", post(finance::seed_defaults))
        .route("/finance/accounts/{id}", patch(finance::update_account))
        .route("/finance/accounts/{id}/register", get(finance::register))
        .route("/finance/balances", get(finance::balances))
        // finance: payees, tags, transactions
        .route("/finance/payees", get(finance::payees).post(finance::create_payee))
        .route("/finance/payees/{id}", patch(finance::update_payee))
        .route("/finance/tags", get(finance::tags))
        .route("/finance/transactions", get(finance::list_transactions).post(finance::create_transaction))
        .route("/finance/transactions/{id}", get(finance::get_transaction).put(finance::update_transaction))
        .route("/finance/transactions/{id}/void", post(finance::void_transaction))
        .route("/finance/transactions/{id}/attachments", get(attachments::list).post(attachments::attach))
        .route("/finance/transactions/{id}/attachments/{file_id}", delete(attachments::detach))
        // finance: statement import and categorisation rules
        .route("/finance/imports", get(imports::list).post(imports::start))
        .route("/finance/imports/{id}", get(imports::get).delete(imports::discard))
        .route("/finance/imports/{id}/rows", get(imports::rows))
        .route("/finance/imports/{id}/rows/bulk", post(imports::bulk))
        .route("/finance/imports/{id}/rows/{row_id}", patch(imports::update_row))
        .route("/finance/imports/{id}/reapply", post(imports::reapply))
        .route("/finance/imports/{id}/commit", post(imports::commit))
        .route("/finance/imports/{id}/rollback", post(imports::rollback))
        .route("/finance/rules", get(imports::rules).post(imports::create_rule))
        .route("/finance/rules/{id}", patch(imports::update_rule).delete(imports::delete_rule))
        // finance: reports
        .route("/finance/reports/monthly-summary", get(finance::monthly_summary))
        .route("/finance/reports/spending", get(finance::spending))
        .route("/finance/reports/by-contact", get(finance::by_contact))
        .route("/finance/reports/net-worth", get(finance::net_worth))
        .route("/finance/reports/category-monthly", get(finance::category_monthly))
        .route("/finance/reports/category-trend", get(finance::category_trend))
        .route("/finance/reports/category-breakdown", get(finance::category_breakdown))
        .route("/finance/reports/contact-trend", get(finance::contact_trend))
        // AI
        .route("/ai/providers", get(ai::providers).post(ai::provider_create))
        .route("/ai/providers/{id}", put(ai::provider_update).delete(ai::provider_delete))
        .route("/ai/providers/{id}/default", post(ai::provider_default))
        .route("/ai/providers/{id}/test", post(ai::provider_test))
        .route("/ai/chat", post(ai::chat))
        .route("/ai/imports/{id}/suggest", post(ai::import_suggest))
        .route("/ai/receipt", post(ai::receipt))
        .route("/ai/project-plan", post(ai::project_plan))
        // projects (fixed paths come before the id routes)
        .route("/projects", get(projects::list).post(projects::create))
        .route("/projects/{id}", get(projects::get).put(projects::update).delete(projects::delete))
        .route("/projects/{id}/tasks", get(projects::tasks).post(projects::task_create))
        .route("/projects/{id}/transactions", get(projects::transactions))
        .route("/projects/{id}/transactions/{tx_id}", put(projects::link).delete(projects::unlink))
        .route("/projects/{id}/dashboard", get(projects::dashboard))
        .route("/projects/{id}/categories", get(projects::categories).post(projects::category_create))
        .route("/projects/{id}/items", get(projects::items).post(projects::item_create))
        .route("/projects/{id}/people", get(projects::people))
        .route("/projects/{id}/people/{contact_id}", put(projects::person_set).delete(projects::person_remove))
        .route("/categories/{id}", put(projects::category_update).delete(projects::category_delete))
        .route("/items/{id}", put(projects::item_update).delete(projects::item_delete))
        .route("/tasks/upcoming", get(projects::upcoming))
        .route("/tasks/{id}", put(projects::task_update).delete(projects::task_delete))
        // finance: budgets (the fixed path comes before the id route)
        .route("/finance/budgets", get(budgets::list).post(budgets::create))
        .route("/finance/budgets/status", get(budgets::status))
        .route("/finance/budgets/{id}", patch(budgets::update).delete(budgets::archive))
        .route("/finance/budgets/{id}/history", get(budgets::history))
        // audit
        .route("/audit-events", get(audit_log::list));

    let v1 = v1.route_layer(middleware::from_fn(crate::telemetry::track));
    let mut app = Router::new().nest("/api/v1", v1);
    if state.cfg.enable_api_docs {
        // Swagger UI runs on this origin, so its requests carry `Sec-Fetch-Site: same-origin`, which the CSRF check accepts.
        let docs = SwaggerUi::new("/api/docs").url("/api/openapi.json", openapi::ApiDoc::openapi());
        app = app.merge(Router::<AppState>::from(docs));
    }
    let trace = TraceLayer::new_for_http()
        .make_span_with(|req: &Request| {
            let request_id = req.headers().get("x-request-id").and_then(|v| v.to_str().ok()).unwrap_or("-");
            tracing::info_span!("http", method = %req.method(), path = %req.uri().path(), request_id = %request_id)
        })
        .on_response(DefaultOnResponse::new().level(Level::INFO));
    app.layer(middleware::from_fn(require_csrf_header)).layer(trace).with_state(state)
}

/// Liveness plus a database round trip.
#[utoipa::path(get, path = "/api/v1/health", tag = "system", summary = "Liveness (database reachable)",
    responses((status = 200, description = "OK", body = Object), (status = 500, description = "Database unreachable", body = openapi::ProblemDetails)))]
pub async fn health(axum::extract::State(st): axum::extract::State<AppState>) -> Result<Json<serde_json::Value>, ApiError> {
    life_core::repo::auth::health(&st.db).await?;
    Ok(Json(serde_json::json!({ "status": "ok" })))
}

/// CSRF defence on top of SameSite=Lax: state-changing requests authenticated by cookie must either carry a custom
/// header (which cross-site forms cannot set) or be marked `Sec-Fetch-Site: same-origin` by the browser. Bearer-token requests are exempt (no ambient credentials).
async fn require_csrf_header(req: Request, next: Next) -> Response {
    let unsafe_method = matches!(*req.method(), Method::POST | Method::PUT | Method::PATCH | Method::DELETE);
    let has_bearer = req.headers().contains_key(AUTHORIZATION);
    let has_header = req.headers().get("x-requested-with").map(|v| v.as_bytes() == b"life").unwrap_or(false);
    // Fetch Metadata: the browser sets `Sec-Fetch-Site` and page scripts cannot forge or change it.
    // `same-origin` means a page of this very origin (the web app, Swagger UI) started the request; requests started by
    // another site say `cross-site`, and sibling subdomains say `same-site`, so neither passes this test.
    let same_origin = req.headers().get("sec-fetch-site").map(|v| v.as_bytes() == b"same-origin").unwrap_or(false);
    if unsafe_method && !has_bearer && !has_header && !same_origin {
        return ApiError(AppError::Forbidden("missing X-Requested-With header".into())).into_response();
    }
    next.run(req).await
}

/// Readiness: database and object storage both reachable. Returns 503 with the failing part otherwise.
#[utoipa::path(get, path = "/api/v1/readyz", tag = "system", summary = "Readiness (database and object storage)",
    responses((status = 200, description = "Ready", body = Object), (status = 503, description = "Not ready", body = Object)))]
pub async fn ready(axum::extract::State(st): axum::extract::State<AppState>) -> (StatusCode, Json<serde_json::Value>) {
    let db = life_core::repo::auth::health(&st.db).await.is_ok();
    let storage = st.storage.ping().await.is_ok();
    let code = if db && storage { StatusCode::OK } else { StatusCode::SERVICE_UNAVAILABLE };
    (code, Json(serde_json::json!({ "status": if db && storage { "ready" } else { "not_ready" }, "database": db, "storage": storage })))
}
