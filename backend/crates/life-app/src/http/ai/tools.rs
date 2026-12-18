//! Read-only tools the chat assistant can call. Each one checks the caller's own permission, so the assistant
//! can never see more than the user could open themselves. Results are plain JSON and capped in size.
use super::llm::ToolSpec;
use crate::state::AppState;
use chrono::NaiveDate;
use life_finance::import::amount::{currency_digits, parse_amount, Decimal};
use uuid::Uuid;
use life_core::{authz::{self, Principal}, AppError};
use life_finance::{perm, projects, repo};
use serde_json::{json, Value};

const MAX_RESULT_CHARS: usize = 20_000;

pub fn specs() -> Vec<ToolSpec> {
    let date = json!({ "type": "string", "description": "YYYY-MM-DD" });
    vec![
        ToolSpec {
            name: "get_monthly_summary",
            description: "Income, expenses and net per month and currency. Amounts are in minor units (cents).",
            schema: json!({ "type": "object", "properties": { "from": date, "to": date } }),
        },
        ToolSpec {
            name: "get_spending_by_category",
            description: "Total spent per expense category in a period, per currency, in minor units. depth 1 = top-level categories, 2 = their sub-categories.",
            schema: json!({ "type": "object", "properties": { "from": date, "to": date, "depth": { "type": "integer", "minimum": 1, "maximum": 4 } } }),
        },
        ToolSpec {
            name: "get_account_balances",
            description: "Current balance of every account (assets, liabilities, income, expenses), in minor units, with the account path.",
            schema: json!({ "type": "object", "properties": { "as_of": date } }),
        },
        ToolSpec {
            name: "search_transactions",
            description: "Find transactions by free text (description, payee, person, notes) and/or dates. Returns at most 25, newest first, with their postings (positive = debit).",
            schema: json!({ "type": "object", "properties": { "q": { "type": "string" }, "from": date, "to": date, "limit": { "type": "integer", "minimum": 1, "maximum": 25 } } }),
        },
        ToolSpec {
            name: "get_budget_status",
            description: "Budget versus actual for one month: amount, carried over, spent and remaining per budget, in minor units.",
            schema: json!({ "type": "object", "properties": { "month": { "type": "string", "description": "Any date in the month, YYYY-MM-DD" } }, "required": ["month"] }),
        },
        ToolSpec {
            name: "list_accounts",
            description: "All accounts and categories with id, path, kind (asset, liability, income, expense, equity), currency and whether they can receive postings. Use it to find account ids before proposing a transaction.",
            schema: json!({ "type": "object", "properties": {} }),
        },
        ToolSpec {
            name: "get_project_dashboard",
            description: "Details of one project: budget, estimate, actual, projected, progress, effort, per category (with category ids) and per type, ledger cost and next deadlines. Amounts in minor units of the project's currency.",
            schema: json!({ "type": "object", "properties": { "project_id": { "type": "string" } }, "required": ["project_id"] }),
        },
        ToolSpec {
            name: "propose_create_transaction",
            description: "Prepare a transaction for the user to confirm. NOTHING is saved until the user presses Confirm. from_account is credited (where the money comes from, for an expense a bank or card account), to_account is debited (where it goes, for an expense an expense category). Amount is positive, in major units like 12.50.",
            schema: json!({ "type": "object", "properties": {
                "date": date, "description": { "type": "string" }, "amount": { "type": "string", "description": "positive decimal, e.g. 12.50" },
                "from_account_id": { "type": "string" }, "to_account_id": { "type": "string" },
                "currency": { "type": "string", "description": "ISO code; only needed when the accounts accept any currency" },
                "tags": { "type": "array", "items": { "type": "string" } }, "notes": { "type": "string" } },
                "required": ["description", "amount", "from_account_id", "to_account_id"] }),
        },
        ToolSpec {
            name: "propose_add_task",
            description: "Prepare a new activity (task) in a project for the user to confirm. NOTHING is saved until the user presses Confirm. cost is the estimated cost in major units.",
            schema: json!({ "type": "object", "properties": {
                "project_id": { "type": "string" }, "title": { "type": "string" }, "due_on": date, "category_id": { "type": "string" },
                "cost": { "type": "string" }, "effort": { "type": "number" }, "effort_unit": { "type": "string", "enum": ["hours", "days"] } },
                "required": ["project_id", "title"] }),
        },
        ToolSpec {
            name: "propose_add_item",
            description: "Prepare a new product, supply or expense line in a project for the user to confirm. NOTHING is saved until the user presses Confirm. cost is the estimated cost of the whole line in major units.",
            schema: json!({ "type": "object", "properties": {
                "project_id": { "type": "string" }, "kind": { "type": "string", "enum": ["product", "supply", "expense"] }, "name": { "type": "string" },
                "category_id": { "type": "string" }, "quantity": { "type": "number" }, "unit": { "type": "string" }, "cost": { "type": "string" } },
                "required": ["project_id", "kind", "name"] }),
        },
        ToolSpec {
            name: "list_projects",
            description: "All projects with status, dates, progress, total budget, estimate, actual and projected cost (minor units, in the project's currency) and overdue activities.",
            schema: json!({ "type": "object", "properties": {} }),
        },
    ]
}

fn date(args: &Value, key: &str) -> Result<Option<NaiveDate>, AppError> {
    match args.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(s) => NaiveDate::parse_from_str(s, "%Y-%m-%d").map(Some).map_err(|_| AppError::BadRequest(format!("{key} must be YYYY-MM-DD"))),
    }
}

fn cap(v: Value) -> String {
    let s = v.to_string();
    if s.len() <= MAX_RESULT_CHARS {
        return s;
    }
    let mut end = MAX_RESULT_CHARS;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    format!("{} ... (truncated, narrow the question or the dates)", &s[..end])
}

/// What a tool produced: text for the model, and for `propose_*` tools an action card for the user to confirm.
pub struct Outcome {
    pub text: String,
    pub action: Option<Value>,
}

/// Runs one tool. Any failure is returned as text so the model can explain or retry. Read tools write nothing; `propose_*`
/// tools only describe a request (method, path, body) that the browser sends, after the user confirms, to the normal endpoint.
pub async fn run(st: &AppState, p: &Principal, name: &str, args: &Value) -> Outcome {
    if name.starts_with("propose_") {
        return match propose(st, p, name, args).await {
            Ok(action) => Outcome {
                text: json!({ "status": "prepared; waiting for the user to confirm", "summary": action["summary"] }).to_string(),
                action: Some(action),
            },
            Err(e) => Outcome { text: json!({ "error": e.to_string() }).to_string(), action: None },
        };
    }
    let text = match run_inner(st, p, name, args).await {
        Ok(v) => cap(v),
        Err(e) => json!({ "error": e.to_string() }).to_string(),
    };
    Outcome { text, action: None }
}

fn uuid_arg(a: &Value, key: &str) -> Result<Uuid, AppError> {
    a.get(key).and_then(Value::as_str).and_then(|s| s.parse().ok()).ok_or_else(|| AppError::BadRequest(format!("{key} must be an id from a tool result")))
}

fn opt_uuid(a: &Value, key: &str) -> Result<Option<Uuid>, AppError> {
    match a.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(_) => uuid_arg(a, key).map(Some),
    }
}

fn money(a: &Value, key: &str, digits: u32) -> Result<Option<i64>, AppError> {
    let raw = match a.get(key) {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(s)) if s.trim().is_empty() => return Ok(None),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => return Err(AppError::BadRequest(format!("{key} must be an amount like 12.50"))),
    };
    match parse_amount(&raw, Decimal::Dot, digits) {
        Some(m) if m >= 0 => Ok(Some(m)),
        _ => Err(AppError::BadRequest(format!("{key} must be a non-negative amount like 12.50"))),
    }
}

fn text_arg(a: &Value, key: &str, max: usize) -> Result<Option<String>, AppError> {
    match a.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(s) if s.chars().count() <= max => Ok(Some(s.to_owned())),
        Some(_) => Err(AppError::BadRequest(format!("{key} is at most {max} characters"))),
    }
}

/// Builds the action card. Everything is checked here (permission, ids belong to the workspace, amounts parse), and checked again by
/// the endpoint that finally receives it.
async fn propose(st: &AppState, p: &Principal, name: &str, a: &Value) -> Result<Value, AppError> {
    let db = &st.db;
    let id = Uuid::new_v4();
    match name {
        "propose_create_transaction" => {
            let ws = authz::require(db, p, perm::TRANSACTION_WRITE).await?;
            let accounts = repo::account_list(db, ws).await?;
            let find = |key: &str| -> Result<&repo::AccountRow, AppError> {
                let id = uuid_arg(a, key)?;
                accounts.iter().find(|x| x.id == id).ok_or_else(|| AppError::BadRequest(format!("{key} is not one of your accounts")))
            };
            let (from, to) = (find("from_account_id")?, find("to_account_id")?);
            for acc in [from, to] {
                if acc.is_placeholder || acc.closed_on.is_some() {
                    return Err(AppError::BadRequest(format!("{} cannot receive postings (group or closed account)", acc.full_path)));
                }
            }
            if from.id == to.id {
                return Err(AppError::BadRequest("the two accounts must differ".into()));
            }
            let cur = a.get("currency").and_then(Value::as_str).map(|c| c.trim().to_uppercase()).filter(|c| !c.is_empty())
                .or_else(|| from.currency.clone()).or_else(|| to.currency.clone())
                .ok_or_else(|| AppError::BadRequest("currency is needed: both accounts accept any currency".into()))?;
            if [from, to].iter().any(|x| x.currency.as_deref().is_some_and(|c| c != cur)) {
                return Err(AppError::BadRequest("the accounts use different currencies; cross-currency entries are not supported here".into()));
            }
            let minor = money(a, "amount", currency_digits(&cur))?.filter(|m| *m > 0).ok_or_else(|| AppError::BadRequest("amount must be above 0".into()))?;
            let description = text_arg(a, "description", 200)?.ok_or_else(|| AppError::BadRequest("description is required".into()))?;
            let date = date(a, "date")?.unwrap_or_else(|| chrono::Utc::now().date_naive());
            let tags: Vec<String> = a.get("tags").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).take(10).map(str::to_owned).collect();
            let label = if to.kind == "expense" { "Expense" } else if from.kind == "income" { "Income" } else { "Transfer" };
            let shown = format!("{:.*}", currency_digits(&cur) as usize, minor as f64 / 10f64.powi(currency_digits(&cur) as i32));
            Ok(json!({
                "id": id, "type": "create_transaction", "title": "Create a transaction",
                "summary": format!("{label} of {shown} {cur}: {description} ({} → {}) on {date}", from.full_path, to.full_path),
                "method": "POST", "path": "/finance/transactions",
                "body": { "booking_date": date, "description": description, "status": "cleared", "notes": text_arg(a, "notes", 2000)?, "tags": tags,
                          "postings": [ { "account_id": to.id, "amount_minor": minor, "currency": cur }, { "account_id": from.id, "amount_minor": -minor, "currency": cur } ] },
                "idempotent": true, "invalidate": ["tx", "balances", "register", "reports", "budgets", "tags"],
            }))
        }
        "propose_add_task" | "propose_add_item" => {
            let ws = authz::require(db, p, projects::WRITE).await?;
            let pid = uuid_arg(a, "project_id")?;
            let project = projects::project_get(db, ws, pid).await?.ok_or_else(|| AppError::BadRequest("project not found".into()))?;
            let digits = currency_digits(&project.currency);
            let category = opt_uuid(a, "category_id")?;
            let cat_name = match category {
                None => None,
                Some(c) => Some(projects::category_list(db, ws, pid).await?.into_iter().find(|x| x.id == c).map(|x| x.name)
                    .ok_or_else(|| AppError::BadRequest("category_id is not a category of this project".into()))?),
            };
            let cost = money(a, "cost", digits)?.unwrap_or(0);
            let shown = format!("{:.*} {}", digits as usize, cost as f64 / 10f64.powi(digits as i32), project.currency);
            let where_ = format!("in {}{}", project.name, cat_name.map(|c| format!(" / {c}")).unwrap_or_default());
            if name == "propose_add_task" {
                let title = text_arg(a, "title", 300)?.ok_or_else(|| AppError::BadRequest("title is required".into()))?;
                let due = date(a, "due_on")?;
                let unit = if a.get("effort_unit").and_then(Value::as_str) == Some("days") { "days" } else { "hours" };
                let effort = a.get("effort").and_then(Value::as_f64).filter(|e| e.is_finite() && (0.0..=100_000.0).contains(e));
                Ok(json!({
                    "id": id, "type": "add_task", "title": "Add an activity",
                    "summary": format!("Activity “{title}” {where_}{}, estimated cost {shown}", due.map(|d| format!(", due {d}")).unwrap_or_default()),
                    "method": "POST", "path": format!("/projects/{pid}/tasks"),
                    "body": { "title": title, "due_on": due, "category_id": category, "cost_minor": cost, "effort": effort, "effort_unit": unit },
                    "invalidate": ["projects"],
                }))
            } else {
                let kind = a.get("kind").and_then(Value::as_str).filter(|k| ["product", "supply", "expense"].contains(k)).ok_or_else(|| AppError::BadRequest("kind must be product, supply or expense".into()))?;
                let item = text_arg(a, "name", 300)?.ok_or_else(|| AppError::BadRequest("name is required".into()))?;
                let quantity = a.get("quantity").and_then(Value::as_f64).filter(|q| q.is_finite() && *q > 0.0 && *q < 1e9).unwrap_or(1.0);
                Ok(json!({
                    "id": id, "type": "add_item", "title": format!("Add a {kind}"),
                    "summary": format!("{} “{item}” × {quantity} {where_}, estimated cost {shown}", kind[..1].to_uppercase() + &kind[1..]),
                    "method": "POST", "path": format!("/projects/{pid}/items"),
                    "body": { "kind": kind, "name": item, "category_id": category, "quantity": quantity, "unit": text_arg(a, "unit", 20)?, "cost_minor": cost },
                    "invalidate": ["projects"],
                }))
            }
        }
        other => Err(AppError::BadRequest(format!("unknown tool {other}"))),
    }
}

async fn run_inner(st: &AppState, p: &Principal, name: &str, a: &Value) -> Result<Value, AppError> {
    let db = &st.db;
    let to_json = |v: Result<Value, serde_json::Error>| v.map_err(AppError::internal);
    match name {
        "get_monthly_summary" => {
            let ws = authz::require(db, p, perm::REPORT_READ).await?;
            to_json(serde_json::to_value(repo::report_monthly_summary(db, ws, date(a, "from")?, date(a, "to")?).await?))
        }
        "get_spending_by_category" => {
            let ws = authz::require(db, p, perm::REPORT_READ).await?;
            let depth = a.get("depth").and_then(Value::as_i64).unwrap_or(1).clamp(1, 4) as i32;
            to_json(serde_json::to_value(repo::report_spending(db, ws, date(a, "from")?, date(a, "to")?, depth).await?))
        }
        "get_account_balances" => {
            let ws = authz::require(db, p, perm::ACCOUNT_READ).await?;
            let names: std::collections::HashMap<_, _> = repo::account_list(db, ws).await?.into_iter().map(|x| (x.id, (x.full_path, x.kind))).collect();
            let rows: Vec<Value> = repo::account_balances(db, ws, date(a, "as_of")?).await?.into_iter()
                .map(|b| json!({ "account": names.get(&b.account_id).map(|n| n.0.clone()), "kind": names.get(&b.account_id).map(|n| n.1.clone()),
                                 "currency": b.currency, "own_minor": b.own_minor, "total_minor_with_subaccounts": b.total_minor }))
                .collect();
            Ok(json!(rows))
        }
        "search_transactions" => {
            let ws = authz::require(db, p, perm::TRANSACTION_READ).await?;
            let f = repo::TransactionFilter {
                from: date(a, "from")?, to: date(a, "to")?, account_id: None, payee_id: None, contact_id: None, tag: None,
                q: a.get("q").and_then(Value::as_str).map(str::to_owned).filter(|s| !s.trim().is_empty()),
                include_void: false, limit: a.get("limit").and_then(Value::as_i64).unwrap_or(15).clamp(1, 25) as i32, before_date: None, before_id: None,
            };
            let rows: Vec<Value> = repo::transaction_list(db, ws, &f).await?.into_iter().map(|t| json!({
                "date": t.booking_date, "description": t.description, "payee": t.payee_name, "person": t.contact_name, "tags": t.tags,
                "postings": t.postings.0.iter().map(|x| json!({ "account": x.account_path, "amount_minor": x.amount_minor, "currency": x.currency })).collect::<Vec<_>>(),
            })).collect();
            Ok(json!(rows))
        }
        "get_budget_status" => {
            let ws = authz::require(db, p, perm::REPORT_READ).await?;
            let month = date(a, "month")?.ok_or_else(|| AppError::BadRequest("month is required".into()))?;
            to_json(serde_json::to_value(repo::budget_status(db, ws, month).await?))
        }
        "list_accounts" => {
            let ws = authz::require(db, p, perm::ACCOUNT_READ).await?;
            let rows: Vec<Value> = repo::account_list(db, ws).await?.into_iter().filter(|x| x.closed_on.is_none())
                .map(|x| json!({ "id": x.id, "path": x.full_path, "kind": x.kind, "currency": x.currency, "can_receive_postings": !x.is_placeholder })).collect();
            Ok(json!(rows))
        }
        "get_project_dashboard" => {
            let ws = authz::require(db, p, projects::READ).await?;
            projects::dashboard(db, ws, uuid_arg(a, "project_id")?).await
        }
        "list_projects" => {
            let ws = authz::require(db, p, projects::READ).await?;
            to_json(serde_json::to_value(projects::project_list(db, ws, false).await?))
        }
        other => Err(AppError::BadRequest(format!("unknown tool {other}"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn amounts_from_the_model_are_parsed_strictly() {
        assert_eq!(money(&json!({ "a": "12.50" }), "a", 2).unwrap(), Some(1250));
        assert_eq!(money(&json!({ "a": 12.5 }), "a", 2).unwrap(), Some(1250));
        assert_eq!(money(&json!({ "a": "1200" }), "a", 0).unwrap(), Some(1200));
        assert_eq!(money(&json!({}), "a", 2).unwrap(), None);
        assert_eq!(money(&json!({ "a": "" }), "a", 2).unwrap(), None);
        assert!(money(&json!({ "a": "-5" }), "a", 2).is_err());
        assert!(money(&json!({ "a": "abc" }), "a", 2).is_err());
        assert!(money(&json!({ "a": "12.345" }), "a", 2).is_err());
        assert!(money(&json!({ "a": [1] }), "a", 2).is_err());
    }

    #[test]
    fn ids_must_be_real_uuids() {
        assert!(uuid_arg(&json!({ "p": "not-an-id" }), "p").is_err());
        assert!(uuid_arg(&json!({}), "p").is_err());
        assert!(uuid_arg(&json!({ "p": "00000000-0000-0000-0000-000000000001" }), "p").is_ok());
        assert_eq!(opt_uuid(&json!({ "p": null }), "p").unwrap(), None);
    }
}
