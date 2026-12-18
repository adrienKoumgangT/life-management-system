//! AI features on top of a switchable model provider (Claude, OpenAI, Gemini, DeepSeek, a local model, ...).
//!
//! Privacy rules: nothing is sent to a model unless a user starts one of the actions below; each action sends only what it
//! needs (listed per action); every call is written to the audit log (feature, provider, model, token counts, never the content);
//! the chat assistant reads data through the same permission checks as the user, and no AI action writes data by itself:
//! it returns suggestions that the user reviews and applies.
//! Using the AI needs `core:ai:use`, managing providers `core:ai:manage`.
mod llm;
mod repo;
mod tools;

use super::{
    error::ApiResult,
    extract::{audit, audit_ctx, Authed, ClientInfo},
};
use crate::state::AppState;
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use life_core::{authz, AppError};
use life_finance::{import_repo as irepo, repo as frepo};
use llm::{extract_json, Attachment, Msg, ProviderCfg};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

pub const USE: &str = "core:ai:use";
pub const MANAGE: &str = "core:ai:manage";
const MAX_ATTACHMENT: usize = 8 * 1024 * 1024;

/// A provider's address must be an http(s) URL without embedded credentials.
fn check_url(url: &str) -> Result<String, AppError> {
    let u = url.trim().trim_end_matches('/');
    let rest = u.strip_prefix("https://").or_else(|| u.strip_prefix("http://")).ok_or_else(|| AppError::BadRequest("base_url must start with http:// or https://".into()))?;
    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() || host.contains('@') || u.len() > 300 || u.contains(char::is_whitespace) {
        return Err(AppError::BadRequest("base_url is not a valid address".into()));
    }
    Ok(u.to_owned())
}

fn check_kind(kind: &str) -> Result<(), AppError> {
    if ["anthropic", "openai_compat"].contains(&kind) { Ok(()) } else { Err(AppError::BadRequest("kind must be anthropic or openai_compat".into())) }
}

fn check_text<'a>(v: &'a str, what: &str, max: usize) -> Result<&'a str, AppError> {
    let v = v.trim();
    if v.is_empty() || v.len() > max {
        return Err(AppError::BadRequest(format!("{what} must be 1 to {max} characters")));
    }
    Ok(v)
}

// Providers ---------------------------------------------------------------------------------------------------------
#[utoipa::path(get, path = "/api/v1/ai/providers", tag = "ai", summary = "List the AI providers (keys are never returned)", responses((status = 200, description = "OK", body = Vec<repo::ProviderRow>), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn providers(State(st): State<AppState>, Authed(p): Authed) -> ApiResult<Json<Vec<repo::ProviderRow>>> {
    let ws = authz::require(&st.db, &p, USE).await?;
    Ok(Json(repo::list(&st.db, ws).await?))
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct ProviderBody {
    name: String,
    /// Only on create: `anthropic` (Claude) or `openai_compat` (OpenAI, Gemini, DeepSeek, Ollama, LM Studio, vLLM, ...).
    kind: Option<String>,
    /// For example https://api.anthropic.com, https://api.openai.com/v1, https://api.deepseek.com,
    /// https://generativelanguage.googleapis.com/v1beta/openai, http://host.docker.internal:11434/v1
    base_url: String,
    /// For example claude-sonnet-5-5, gpt-4o, gemini-2.0-flash, deepseek-chat, llama3.1.
    model: String,
    /// The secret key. On update: omit to keep the stored key.
    api_key: Option<String>,
    /// On update: remove the stored key (for a local model that needs none).
    #[serde(default)]
    clear_key: bool,
    /// On update: switch the provider off without deleting it (default true).
    enabled: Option<bool>,
}

#[utoipa::path(post, path = "/api/v1/ai/providers", tag = "ai", summary = "Add an AI provider", request_body = ProviderBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn provider_create(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(b): Json<ProviderBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, MANAGE).await?;
    let kind = b.kind.as_deref().unwrap_or("");
    check_kind(kind)?;
    let key = b.api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()).map(|k| st.cipher.encrypt(k.as_bytes())).transpose()?;
    let id = repo::create(&st.db, ws, check_text(&b.name, "name", 100)?, kind, &check_url(&b.base_url)?, check_text(&b.model, "model", 200)?, key, audit_ctx(&p, &ci)).await?;
    Ok(Json(json!({ "id": id })))
}

#[utoipa::path(put, path = "/api/v1/ai/providers/{id}", tag = "ai", summary = "Change an AI provider", params(("id" = Uuid, Path, description = "Provider id")), request_body = ProviderBody, responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn provider_update(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<ProviderBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, MANAGE).await?;
    let key = b.api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()).map(|k| st.cipher.encrypt(k.as_bytes())).transpose()?;
    repo::update(&st.db, ws, id, check_text(&b.name, "name", 100)?, &check_url(&b.base_url)?, check_text(&b.model, "model", 200)?, key, b.clear_key, b.enabled.unwrap_or(true), audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(post, path = "/api/v1/ai/providers/{id}/default", tag = "ai", summary = "Make this the default provider", params(("id" = Uuid, Path, description = "Provider id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn provider_default(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, MANAGE).await?;
    repo::set_default(&st.db, ws, id, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(delete, path = "/api/v1/ai/providers/{id}", tag = "ai", summary = "Delete an AI provider", params(("id" = Uuid, Path, description = "Provider id")), responses((status = 204, description = "Done"), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn provider_delete(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, MANAGE).await?;
    repo::delete(&st.db, ws, id, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The provider to use: the one asked for, else the workspace default.
async fn resolve(st: &AppState, ws: Uuid, id: Option<Uuid>) -> Result<(Uuid, ProviderCfg), AppError> {
    let row = repo::get(&st.db, ws, id).await?.ok_or_else(|| {
        if id.is_some() { AppError::NotFound } else { AppError::BadRequest("no AI provider is set up yet; an administrator can add one under Settings, AI".into()) }
    })?;
    if !row.enabled {
        return Err(AppError::BadRequest(format!("the provider {} is switched off", row.name)));
    }
    let api_key = row.api_key_enc.as_deref().map(|e| st.cipher.decrypt(e)).transpose()?.map(|b| String::from_utf8_lossy(&b).into_owned());
    Ok((row.id, ProviderCfg { kind: row.kind, base_url: row.base_url, model: row.model, api_key }))
}

async fn record(st: &AppState, ci: &ClientInfo, p: &authz::Principal, ws: Uuid, provider: Uuid, cfg: &ProviderCfg, feature: &str, r: &llm::Reply) {
    audit(st, ci, Some(p), Some(ws), "ai.request", Some(("ai_provider", provider)),
        json!({ "feature": feature, "model": cfg.model, "input_tokens": r.input_tokens, "output_tokens": r.output_tokens })).await;
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct TestBody {}

#[utoipa::path(post, path = "/api/v1/ai/providers/{id}/test", tag = "ai", summary = "Send a tiny test message to the provider", params(("id" = Uuid, Path, description = "Provider id")), request_body = TestBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn provider_test(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(_): Json<TestBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, MANAGE).await?;
    let (pid, cfg) = resolve(&st, ws, Some(id)).await?;
    let r = llm::complete(&cfg, "You are a connection test.", &[Msg::user("Reply with the single word: ok")], &[], 20).await?;
    record(&st, &ci, &p, ws, pid, &cfg, "test", &r).await;
    Ok(Json(json!({ "ok": true, "model": cfg.model, "reply": r.text.trim() })))
}

// Chat ----------------------------------------------------------------------------------------------------------------
#[derive(Deserialize, utoipa::ToSchema)]
pub struct ChatMessage {
    /// `user` or `assistant`.
    role: String,
    content: String,
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct ChatBody {
    /// The conversation so far; the last message must be from the user. Send at most 20.
    messages: Vec<ChatMessage>,
    provider_id: Option<Uuid>,
    /// Where the user is in the app. Only this label (and an id) is sent to the model, never the page's contents.
    context: Option<PageContext>,
}

#[derive(Deserialize, utoipa::ToSchema)]
pub struct PageContext {
    /// overview, transactions, accounts, account, budgets, projects, project, import, category, person, trends, reports or other.
    kind: String,
    /// A short name for the page, for example the project's name.
    label: String,
    /// The id of what the page shows, if any (a project id lets the assistant look the project up).
    id: Option<Uuid>,
}

const PAGE_KINDS: [&str; 12] = ["overview", "transactions", "accounts", "account", "budgets", "projects", "project", "import", "category", "person", "trends", "reports"];

/// The model may end its answer with a fenced block named `suggestions`, one short reply per line. They become buttons; the block is removed from the text.
fn split_suggestions(answer: &str) -> (String, Vec<String>) {
    let Some(start) = answer.find("```suggestions") else { return (answer.trim().to_owned(), vec![]) };
    let after = &answer[start + "```suggestions".len()..];
    let (block, rest) = match after.find("```") {
        Some(end) => (&after[..end], &after[end + 3..]),
        None => (after, ""),
    };
    let suggestions: Vec<String> = block.lines()
        .map(|l| l.trim().trim_start_matches(['-', '*', '•']).trim().trim_start_matches(|c: char| c.is_ascii_digit()).trim_start_matches(['.', ')']).trim())
        .filter(|l| !l.is_empty())
        .map(|l| l.chars().take(80).collect::<String>())
        .take(4)
        .collect();
    (format!("{}{}", &answer[..start], rest).trim().to_owned(), suggestions)
}

fn page_line(c: &PageContext) -> Result<String, AppError> {
    let kind = if PAGE_KINDS.contains(&c.kind.as_str()) { c.kind.as_str() } else { "other" };
    let label: String = c.label.chars().filter(|ch| !ch.is_control()).take(100).collect();
    Ok(match c.id {
        Some(id) => format!("The user is looking at the {kind} page “{label}” (id {id})."),
        None => format!("The user is looking at the {kind} page “{label}”."),
    })
}

#[utoipa::path(post, path = "/api/v1/ai/chat", tag = "ai", summary = "Ask a question about your data", description = "Answers are Markdown; `suggestions` are up to 4 short follow-up replies to show as buttons. The assistant looks numbers up with read-only tools. It can also prepare changes as `actions` (method, path, body); nothing is saved until the client sends one to the normal endpoint after the user confirms. Sends: your messages, a page label and the tool results it asks for.", request_body = ChatBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn chat(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(b): Json<ChatBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, USE).await?;
    if b.messages.is_empty() || b.messages.len() > 20 || b.messages.last().map(|m| m.role.as_str()) != Some("user") {
        return Err(AppError::BadRequest("send 1 to 20 messages, the last one from the user".into()).into());
    }
    let mut msgs: Vec<Msg> = vec![];
    for m in &b.messages {
        if m.content.trim().is_empty() || m.content.len() > 4000 {
            return Err(AppError::BadRequest("each message must be 1 to 4000 characters".into()).into());
        }
        msgs.push(match m.role.as_str() {
            "user" => Msg::user(m.content.trim()),
            "assistant" => Msg::assistant(m.content.trim(), vec![]),
            _ => return Err(AppError::BadRequest("role must be user or assistant".into()).into()),
        });
    }
    let (pid, cfg) = resolve(&st, ws, b.provider_id).await?;
    let system = format!(
        "You are the assistant of a personal finance and project management app. Today is {}. \
         Use the tools to look up real numbers; never invent figures. Amounts from tools are integers in minor units \
         (divide by 100 for EUR, USD, GBP; JPY has no decimals). Dates are YYYY-MM-DD. Positive posting amounts are debits. \
         Answer briefly, in the language of the question, and say which period and currency you used. If a tool reports an error or \
         the data cannot answer the question, say so. {} \
         You can prepare changes with the propose_* tools (a transaction, a project activity, a project line). They save NOTHING: the user sees a card and \
         must press Confirm. After proposing, say what you prepared and that it waits for confirmation; never say it is saved. Ask the user when a detail is \
         missing or ambiguous (which account, which project) instead of guessing, and find ids with the read tools first. Lines like \"[action: ... confirmed]\" in \
         earlier assistant messages tell you what the user decided. \
         Format answers in Markdown: short paragraphs, lists, **bold** for key figures and tables for comparisons. Link to pages of the app with \
         Markdown links using these paths: /projects/<id>, /accounts/<id>, /categories/<id>, /contacts/<id>, /transactions, /budgets, /projects, \
         /trends, /reports, /import (use ids from tool results, never invent one). Do not write raw HTML. When you ask the user to choose, or one \
         or two follow-up questions are likely, end the reply with a block of at most 4 short options, one per line, written exactly like this:\n\
         ```suggestions\nFirst option\nSecond option\n```\nEach line is sent back as the user's next message when they click it.",
        chrono::Utc::now().date_naive(),
        b.context.as_ref().map(page_line).transpose()?.unwrap_or_default()
    );
    let specs = tools::specs();
    let (mut used, mut total_in, mut total_out) = (vec![], 0, 0);
    let mut actions: Vec<Value> = vec![];
    let mut answer = String::new();
    for _ in 0..8 {
        let r = llm::complete(&cfg, &system, &msgs, &specs, 1500).await?;
        total_in += r.input_tokens;
        total_out += r.output_tokens;
        if r.tool_calls.is_empty() {
            answer = r.text;
            break;
        }
        msgs.push(Msg::assistant(r.text, r.tool_calls.clone()));
        for c in r.tool_calls {
            let out = tools::run(&st, &p, &c.name, &c.args).await;
            used.push(json!({ "name": c.name, "args": c.args }));
            if let Some(a) = out.action {
                if actions.len() < 5 {
                    actions.push(a);
                }
            }
            msgs.push(Msg::tool(c.id, out.text));
        }
    }
    if answer.trim().is_empty() {
        answer = "I could not finish looking that up; try a narrower question.".into();
    }
    let (answer, suggestions) = split_suggestions(&answer);
    audit(&st, &ci, Some(&p), Some(ws), "ai.request", Some(("ai_provider", pid)),
        json!({ "feature": "chat", "model": cfg.model, "input_tokens": total_in, "output_tokens": total_out, "tools": used.len() })).await;
    Ok(Json(json!({ "answer": answer, "suggestions": suggestions, "tools_used": used, "actions": actions, "model": cfg.model })))
}

// Import categorisation -----------------------------------------------------------------------------------------------
#[derive(Deserialize, utoipa::ToSchema)]
pub struct ImportSuggestBody {
    /// Rows to look at; default: every row of the import without a category.
    row_ids: Option<Vec<Uuid>>,
    provider_id: Option<Uuid>,
}

#[utoipa::path(post, path = "/api/v1/ai/imports/{id}/suggest", tag = "ai", summary = "Suggest a category for imported rows", description = "Sends: the description, date and amount of up to 80 rows and the names of your income and expense categories. Nothing is saved; apply the suggestions with the import row endpoints.", params(("id" = Uuid, Path, description = "Import id")), request_body = ImportSuggestBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn import_suggest(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<ImportSuggestBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, USE).await?;
    authz::require(&st.db, &p, life_finance::perm::IMPORT_RUN).await?;
    let all = irepo::rows(&st.db, ws, id).await?;
    let wanted: Option<std::collections::HashSet<Uuid>> = b.row_ids.map(|v| v.into_iter().collect());
    let rows: Vec<_> = all.iter()
        .filter(|r| r.decision.as_deref() != Some("skip") && r.dup_kind.as_deref() != Some("exact") && r.proposal.0.category_account_id.is_none())
        .filter(|r| wanted.as_ref().is_none_or(|w| w.contains(&r.id)))
        .take(80).collect();
    if rows.is_empty() {
        return Ok(Json(json!({ "suggestions": [], "model": null })));
    }
    let accounts: Vec<_> = frepo::account_list(&st.db, ws).await?.into_iter()
        .filter(|a| !a.is_placeholder && a.closed_on.is_none() && (a.kind == "expense" || a.kind == "income")).collect();
    if accounts.is_empty() {
        return Err(AppError::BadRequest("create your income and expense categories first".into()).into());
    }
    let (pid, cfg) = resolve(&st, ws, b.provider_id).await?;
    let cats: Vec<Value> = accounts.iter().map(|a| json!({ "id": a.id, "path": a.full_path, "kind": a.kind })).collect();
    let items: Vec<Value> = rows.iter().map(|r| json!({ "row_id": r.id, "date": r.booking_date, "description": r.description, "amount_minor": r.amount_minor, "currency": r.currency })).collect();
    let system = "You categorise bank statement rows for a personal finance app. For each row choose the single best category id from the \
                  given list. Negative amounts are money out (use an expense category), positive amounts money in (use an income category; \
                  use an expense category only for a refund). Skip a row when you are not reasonably sure. \
                  Reply with JSON only: {\"suggestions\":[{\"row_id\":\"...\",\"category_id\":\"...\",\"confidence\":0.0-1.0,\"reason\":\"a few words\"}]}.";
    let prompt = format!("Categories: {}\n\nRows: {}", Value::Array(cats), Value::Array(items));
    let r = llm::complete(&cfg, system, &[Msg::user(prompt)], &[], 4000).await?;
    record(&st, &ci, &p, ws, pid, &cfg, "import_suggest", &r).await;
    let parsed = extract_json(&r.text)?;
    let list = parsed.get("suggestions").cloned().unwrap_or(parsed);
    let row_ids: std::collections::HashSet<Uuid> = rows.iter().map(|r| r.id).collect();
    let paths: std::collections::HashMap<Uuid, &str> = accounts.iter().map(|a| (a.id, a.full_path.as_str())).collect();
    let mut out = vec![];
    for s in list.as_array().into_iter().flatten() {
        let (Some(rid), Some(cid)) = (s["row_id"].as_str().and_then(|x| x.parse::<Uuid>().ok()), s["category_id"].as_str().and_then(|x| x.parse::<Uuid>().ok())) else { continue };
        if !row_ids.contains(&rid) || !paths.contains_key(&cid) {
            continue; // the model made up an id: ignore it
        }
        out.push(json!({
            "row_id": rid, "category_id": cid, "category_path": paths[&cid],
            "confidence": s["confidence"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0),
            "reason": s["reason"].as_str().unwrap_or("").chars().take(120).collect::<String>(),
        }));
    }
    Ok(Json(json!({ "suggestions": out, "model": cfg.model })))
}

// Receipts ---------------------------------------------------------------------------------------------------------------
#[derive(Deserialize, utoipa::ToSchema)]
pub struct ReceiptBody {
    /// A ready file (image, or PDF with Claude) uploaded with the normal file flow.
    file_id: Uuid,
    provider_id: Option<Uuid>,
}

#[utoipa::path(post, path = "/api/v1/ai/receipt", tag = "ai", summary = "Read a receipt or invoice", description = "Sends: the file itself and the names of your expense categories. Nothing is saved; use the result to pre-fill a transaction.", request_body = ReceiptBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn receipt(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(b): Json<ReceiptBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, USE).await?;
    authz::require(&st.db, &p, life_core::authz::perm::FILE_READ).await?;
    let file = life_core::repo::file::get(&st.db, ws, b.file_id).await?.ok_or(AppError::NotFound)?;
    if file.status != "ready" {
        return Err(AppError::NotFound.into());
    }
    let mime = file.mime_type.to_lowercase();
    if !(mime.starts_with("image/") || mime == "application/pdf") {
        return Err(AppError::BadRequest("only images and PDFs can be read".into()).into());
    }
    let (pid, cfg) = resolve(&st, ws, b.provider_id).await?;
    let bytes = st.storage.get_bytes(&file.storage_key, MAX_ATTACHMENT).await?;
    let accounts: Vec<_> = frepo::account_list(&st.db, ws).await?.into_iter().filter(|a| !a.is_placeholder && a.closed_on.is_none() && a.kind == "expense").collect();
    let cats: Vec<Value> = accounts.iter().map(|a| json!({ "id": a.id, "path": a.full_path })).collect();
    let system = "You read receipts and invoices for a personal finance app. Reply with JSON only: \
                  {\"merchant\":string|null,\"date\":\"YYYY-MM-DD\"|null,\"total\":\"decimal with a dot, e.g. 38.76\"|null,\"currency\":\"ISO code\"|null,\
                  \"description\":\"short, e.g. Groceries at Albert Heijn\",\"category_id\":id from the list|null,\"notes\":string|null}. \
                  `total` is the final amount paid including tax. Use null for anything you cannot read; never guess.";
    let mut msg = Msg::user(format!("Expense categories: {}\n\nRead the attached document.", Value::Array(cats)));
    msg.attachments.push(Attachment { mime, bytes });
    let r = llm::complete(&cfg, system, &[msg], &[], 1000).await?;
    record(&st, &ci, &p, ws, pid, &cfg, "receipt", &r).await;
    let v = extract_json(&r.text)?;
    let cur = v["currency"].as_str().map(|c| c.trim().to_uppercase()).filter(|c| c.len() == 3 && c.chars().all(|x| x.is_ascii_alphabetic()));
    let digits = life_finance::import::amount::currency_digits(cur.as_deref().unwrap_or("EUR"));
    let total_minor = v["total"].as_str().map(str::to_owned).or_else(|| v["total"].as_f64().map(|f| f.to_string()))
        .and_then(|t| life_finance::import::amount::parse_amount(&t, life_finance::import::amount::Decimal::Dot, digits)).filter(|m| *m > 0);
    let date = v["date"].as_str().filter(|d| chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok());
    let category = v["category_id"].as_str().and_then(|x| x.parse::<Uuid>().ok()).filter(|c| accounts.iter().any(|a| a.id == *c));
    let clip = |k: &str, n: usize| v[k].as_str().map(|s| s.trim().chars().take(n).collect::<String>()).filter(|s| !s.is_empty());
    Ok(Json(json!({
        "merchant": clip("merchant", 120), "date": date, "total_minor": total_minor, "currency": cur,
        "description": clip("description", 200), "category_id": category, "notes": clip("notes", 500), "model": cfg.model,
    })))
}

// Project planning ------------------------------------------------------------------------------------------------------
#[derive(Deserialize, utoipa::ToSchema)]
pub struct PlanBody {
    name: String,
    description: Option<String>,
    /// Three-letter currency of the amounts.
    currency: String,
    /// The total budget in minor units, if there is one; the suggestion tries to fit it.
    budget_minor: Option<i64>,
    provider_id: Option<Uuid>,
}

#[utoipa::path(post, path = "/api/v1/ai/project-plan", tag = "ai", summary = "Suggest categories, activities and costs for a project", description = "Sends: the project name, description, currency and budget. Nothing is saved; add the suggested lines with the project endpoints.", request_body = PlanBody, responses((status = 200, description = "OK", body = Object), (status = "default", description = "Problem details", body = crate::http::openapi::ProblemDetails)), security(("session" = []), ("bearer" = [])))]
pub async fn project_plan(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(b): Json<PlanBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, USE).await?;
    authz::require(&st.db, &p, life_finance::projects::WRITE).await?;
    let name = check_text(&b.name, "name", 200)?;
    let cur = b.currency.trim().to_uppercase();
    if cur.len() != 3 || !cur.chars().all(|c| c.is_ascii_alphabetic()) {
        return Err(AppError::BadRequest("currency must be three letters".into()).into());
    }
    let digits = life_finance::import::amount::currency_digits(&cur);
    let scale = 10_i64.pow(digits);
    let desc: String = b.description.as_deref().unwrap_or("").trim().chars().take(2000).collect();
    let budget = b.budget_minor.filter(|m| *m > 0).map(|m| format!("{}", m as f64 / scale as f64)).unwrap_or_else(|| "none".into());
    let (pid, cfg) = resolve(&st, ws, b.provider_id).await?;
    let system = "You help plan personal projects (a move, a trip, a renovation, an event). Suggest a realistic plan as JSON only: \
        {\"categories\":[{\"name\":string,\"activities\":[{\"title\":string,\"effort\":number|null,\"effort_unit\":\"hours\"|\"days\",\"cost\":number}],\
        \"items\":[{\"kind\":\"product\"|\"supply\"|\"expense\",\"name\":string,\"quantity\":number,\"unit\":string|null,\"cost\":number}]}]}. \
        Activities are things to do (with the time they take), products are things to buy and keep, supplies are consumables, expenses are services and fees. \
        `cost` is your estimate of the total for that line in the given currency, as a plain number in major units (for example 12.50). \
        Use 3 to 8 categories with 2 to 6 lines each. Keep the total at or below the budget when one is given. Write in the language of the project name.";
    let prompt = format!("Project: {name}\nDescription: {desc}\nCurrency: {cur}\nTotal budget: {budget}");
    let r = llm::complete(&cfg, system, &[Msg::user(prompt)], &[], 4000).await?;
    record(&st, &ci, &p, ws, pid, &cfg, "project_plan", &r).await;
    let v = extract_json(&r.text)?;
    let money = |x: &Value| -> i64 {
        let f = x.as_f64().or_else(|| x.as_str().and_then(|s| s.replace(',', ".").parse().ok())).unwrap_or(0.0);
        if f.is_finite() && f > 0.0 { (f * scale as f64).round().min(1e13) as i64 } else { 0 }
    };
    let text = |x: &Value, n: usize| x.as_str().map(|s| s.trim().chars().take(n).collect::<String>()).filter(|s| !s.is_empty());
    let mut categories = vec![];
    for c in v["categories"].as_array().into_iter().flatten().take(12) {
        let Some(cname) = text(&c["name"], 100) else { continue };
        let activities: Vec<Value> = c["activities"].as_array().into_iter().flatten().take(15).filter_map(|a| {
            let title = text(&a["title"], 300)?;
            let unit = if a["effort_unit"] == "days" { "days" } else { "hours" };
            let effort = a["effort"].as_f64().filter(|e| e.is_finite() && *e >= 0.0 && *e <= 100_000.0);
            Some(json!({ "title": title, "effort": effort, "effort_unit": unit, "cost_minor": money(&a["cost"]) }))
        }).collect();
        let items: Vec<Value> = c["items"].as_array().into_iter().flatten().take(15).filter_map(|i| {
            let iname = text(&i["name"], 300)?;
            let kind = i["kind"].as_str().filter(|k| ["product", "supply", "expense"].contains(k))?;
            let qty = i["quantity"].as_f64().filter(|q| q.is_finite() && *q > 0.0 && *q < 1e9).unwrap_or(1.0);
            Some(json!({ "kind": kind, "name": iname, "quantity": qty, "unit": text(&i["unit"], 20), "cost_minor": money(&i["cost"]) }))
        }).collect();
        if !activities.is_empty() || !items.is_empty() {
            categories.push(json!({ "name": cname, "activities": activities, "items": items }));
        }
    }
    if categories.is_empty() {
        return Err(AppError::Upstream("the model returned no usable plan; try again with a longer description or a stronger model".into()).into());
    }
    Ok(Json(json!({ "categories": categories, "model": cfg.model })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suggestions_are_split_from_the_answer() {
        let (text, s) = split_suggestions("Which account?\n\n```suggestions\n- Checking\n2. Savings account\n\n* Credit card\n```\n");
        assert_eq!(text, "Which account?");
        assert_eq!(s, ["Checking", "Savings account", "Credit card"]);
        let (text, s) = split_suggestions("No options here.");
        assert_eq!((text.as_str(), s.len()), ("No options here.", 0));
        let (text, s) = split_suggestions("Hi\n```suggestions\nA\nB\nC\nD\nE\nF");
        assert_eq!((text.as_str(), s.len()), ("Hi", 4));
        let long = "x".repeat(200);
        assert_eq!(split_suggestions(&format!("```suggestions\n{long}\n```")).1[0].chars().count(), 80);
    }

    #[test]
    fn page_context_is_cleaned_before_it_reaches_the_model() {
        let c = PageContext { kind: "evil\nkind".into(), label: "Moving\nhouse ".repeat(20), id: None };
        let line = page_line(&c).unwrap();
        assert!(line.contains("other page"));
        assert!(!line.contains('\n'));
        assert!(line.chars().count() < 200);
        let c = PageContext { kind: "project".into(), label: "House".into(), id: Some(Uuid::nil()) };
        assert!(page_line(&c).unwrap().contains("project page “House” (id 00000000"));
    }
}
