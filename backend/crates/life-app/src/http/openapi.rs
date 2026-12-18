//! OpenAPI 3 document for the REST API, generated from the handler annotations.
//! Served as JSON at /api/openapi.json and as Swagger UI at /api/docs (when ENABLE_API_DOCS=true).
use utoipa::{
    openapi::security::{ApiKey, ApiKeyValue, Http, HttpAuthScheme, SecurityScheme},
    Modify, OpenApi, ToSchema,
};

/// RFC 9457 problem details returned for every error.
#[derive(ToSchema)]
#[allow(dead_code)]
pub struct ProblemDetails {
    #[schema(example = "about:blank")]
    r#type: String,
    #[schema(example = "Forbidden")]
    title: String,
    #[schema(example = 403)]
    status: u16,
    /// Stable machine-readable code: bad_request, unauthorized, invalid_credentials, forbidden,
    /// step_up_required, not_found, conflict, locked, internal.
    #[schema(example = "step_up_required")]
    code: String,
    detail: String,
}

struct SecurityAddon;

impl Modify for SecurityAddon {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        let components = openapi.components.get_or_insert_with(Default::default);
        components.add_security_scheme(
            "session",
            SecurityScheme::ApiKey(ApiKey::Cookie(ApiKeyValue::new("life_session"))),
        );
        components.add_security_scheme(
            "bearer",
            SecurityScheme::Http(Http::builder().scheme(HttpAuthScheme::Bearer).bearer_format("lpat_<id>_<secret>").build()),
        );
    }
}

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Life API",
        version = "0.2.0",
        description = "Personal life management system: auth, workspaces, files, people and the finance ledger.\n\n\
            **Trying requests:** sign in at the web app first; the browser then sends your session cookie. \
            Or authorize with a personal access token (Bearer lpat_...). State-changing cookie requests are accepted \
            when the browser marks them same-origin (as it does for this page) or when they carry `X-Requested-With: life`.",
    ),
    paths(
        super::health, super::ready,
        super::auth::setup, super::auth::register, super::auth::login, super::auth::mfa_verify, super::auth::logout,
        super::auth::step_up, super::auth::sessions, super::auth::revoke_session,
        super::auth::totp_begin, super::auth::totp_confirm, super::auth::totp_disable,
        super::me::me, super::me::set_workspace,
        super::workspaces::list, super::workspaces::create, super::workspaces::members, super::workspaces::add_member,
        super::workspaces::set_role, super::workspaces::remove_member,
        super::tokens::list, super::tokens::create, super::tokens::revoke,
        super::files::list, super::files::upload_url, super::files::complete, super::files::download_url,
        super::audit_log::list,
        super::contacts::list, super::contacts::create, super::contacts::update, super::contacts::archive, super::contacts::restore,
        super::finance::accounts, super::finance::balances, super::finance::create_account, super::finance::update_account,
        super::finance::seed_defaults, super::finance::register, super::finance::payees, super::finance::create_payee,
        super::finance::update_payee, super::finance::tags, super::finance::list_transactions, super::finance::get_transaction,
        super::finance::create_transaction, super::finance::update_transaction, super::finance::void_transaction,
        super::finance::monthly_summary, super::finance::spending, super::finance::by_contact,
        super::finance::net_worth, super::finance::category_monthly, super::finance::category_trend,
        super::finance::category_breakdown, super::finance::contact_trend,
        super::attachments::list, super::attachments::attach, super::attachments::detach, super::ai::providers, super::ai::provider_create, super::ai::provider_update, super::ai::provider_default, super::ai::provider_delete, super::ai::provider_test, super::ai::chat, super::ai::import_suggest, super::ai::receipt, super::ai::project_plan, super::projects::list, super::projects::get, super::projects::create, super::projects::update, super::projects::delete, super::projects::tasks, super::projects::task_create, super::projects::task_update, super::projects::task_delete, super::projects::upcoming, super::projects::transactions, super::projects::link, super::projects::unlink, super::projects::dashboard, super::projects::categories, super::projects::category_create, super::projects::category_update, super::projects::category_delete, super::projects::items, super::projects::item_create, super::projects::item_update, super::projects::item_delete, super::projects::people, super::projects::person_set, super::projects::person_remove, super::budgets::list, super::budgets::create, super::budgets::update, super::budgets::archive, super::budgets::status, super::budgets::history,
        super::imports::start, super::imports::list, super::imports::get, super::imports::rows, super::imports::update_row,
        super::imports::bulk, super::imports::reapply, super::imports::commit, super::imports::rollback, super::imports::discard,
        super::imports::rules, super::imports::create_rule, super::imports::update_rule, super::imports::delete_rule,
    ),
    modifiers(&SecurityAddon),
    tags(
        (name = "system", description = "Health and setup"),
        (name = "auth", description = "Sign-in, second factor, sessions, step-up"),
        (name = "identity", description = "Who am I"),
        (name = "workspaces", description = "Workspaces and members"),
        (name = "tokens", description = "Personal access tokens"),
        (name = "files", description = "Presigned uploads and downloads"),
        (name = "audit", description = "Audit log"),
        (name = "people", description = "People and organisations"),
        (name = "finance", description = "Accounts, transactions, payees, tags"),
        (name = "reports", description = "Monthly and per-person reports"),
        (name = "attachments", description = "Receipts and invoices attached to transactions"),
        (name = "ai", description = "AI assistant on a switchable model provider (Claude, OpenAI, Gemini, DeepSeek, local)"),
        (name = "projects", description = "Projects with tasks and deadlines, linked to budgets, tags and transactions"),
        (name = "budgets", description = "Monthly budgets per category or tag, with rollover"),
        (name = "import", description = "Statement import: review inbox, rules, commit and rollback"),
    )
)]
pub struct ApiDoc;
