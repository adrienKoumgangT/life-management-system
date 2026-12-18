//! One small interface over the model providers. Two wire formats cover them all:
//!  * `anthropic`: Claude's Messages API.
//!  * `openai_compat`: OpenAI's chat completions API, also spoken by Gemini, DeepSeek, Ollama, LM Studio, vLLM and more.
//! The caller builds provider-neutral messages; each adapter translates them (text, images, PDFs, tool calls).
use base64::Engine;
use life_core::AppError;
use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Clone, Debug)]
pub struct ProviderCfg {
    pub kind: String,
    pub base_url: String,
    pub model: String,
    pub api_key: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Role {
    User,
    Assistant,
    /// The result of a tool call, answering `tool_call_id`.
    Tool,
}

/// A file the model should look at: an image, or a PDF (Claude only).
#[derive(Clone, Debug)]
pub struct Attachment {
    pub mime: String,
    pub bytes: Vec<u8>,
}

#[derive(Clone, Debug)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub args: Value,
    /// Provider-specific data that must travel back with the call. Gemini's thinking models attach a signed
    /// `thought_signature` (as `extra_content`) and reject the next request if it is missing.
    pub extra: Option<Value>,
}

#[derive(Clone, Debug)]
pub struct Msg {
    pub role: Role,
    pub text: String,
    pub attachments: Vec<Attachment>,
    pub tool_calls: Vec<ToolCall>,
    pub tool_call_id: Option<String>,
}

impl Msg {
    pub fn user(text: impl Into<String>) -> Self {
        Self { role: Role::User, text: text.into(), attachments: vec![], tool_calls: vec![], tool_call_id: None }
    }
    pub fn assistant(text: impl Into<String>, tool_calls: Vec<ToolCall>) -> Self {
        Self { role: Role::Assistant, text: text.into(), attachments: vec![], tool_calls, tool_call_id: None }
    }
    pub fn tool(id: impl Into<String>, text: impl Into<String>) -> Self {
        Self { role: Role::Tool, text: text.into(), attachments: vec![], tool_calls: vec![], tool_call_id: Some(id.into()) }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct ToolSpec {
    pub name: &'static str,
    pub description: &'static str,
    /// JSON Schema of the arguments.
    pub schema: Value,
}

#[derive(Debug, Default)]
pub struct Reply {
    pub text: String,
    pub tool_calls: Vec<ToolCall>,
    pub input_tokens: u64,
    pub output_tokens: u64,
}

fn http() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder().timeout(Duration::from_secs(180)).connect_timeout(Duration::from_secs(10)).build().map_err(AppError::internal)
}

/// Provider error text for the user, without ever echoing the key.
fn upstream(status: reqwest::StatusCode, body: &str, key: Option<&str>) -> AppError {
    let mut detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.pointer("/error/message").or_else(|| v.get("message")).and_then(|m| m.as_str().map(str::to_owned)))
        .unwrap_or_else(|| body.chars().take(300).collect());
    if let Some(k) = key.filter(|k| k.len() > 6) {
        detail = detail.replace(k, "***");
    }
    AppError::Upstream(format!("the model provider answered {status}: {}", detail.trim()))
}

fn reach(e: reqwest::Error) -> AppError {
    if e.is_timeout() {
        AppError::Upstream("the model provider did not answer in time".into())
    } else if e.is_connect() {
        AppError::Upstream("could not connect to the model provider; check the base URL".into())
    } else {
        AppError::Upstream("the request to the model provider failed".into())
    }
}

pub async fn complete(cfg: &ProviderCfg, system: &str, msgs: &[Msg], tools: &[ToolSpec], max_tokens: u32) -> Result<Reply, AppError> {
    match cfg.kind.as_str() {
        "anthropic" => anthropic(cfg, system, msgs, tools, max_tokens).await,
        "openai_compat" => openai(cfg, system, msgs, tools).await,
        other => Err(AppError::BadRequest(format!("unknown provider kind {other}"))),
    }
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

// Claude ------------------------------------------------------------------------------------------------------
async fn anthropic(cfg: &ProviderCfg, system: &str, msgs: &[Msg], tools: &[ToolSpec], max_tokens: u32) -> Result<Reply, AppError> {
    let mut out: Vec<Value> = vec![];
    for m in msgs {
        match m.role {
            Role::User => {
                let mut blocks: Vec<Value> = vec![];
                for a in &m.attachments {
                    let kind = if a.mime == "application/pdf" { "document" } else { "image" };
                    blocks.push(json!({ "type": kind, "source": { "type": "base64", "media_type": a.mime, "data": b64(&a.bytes) } }));
                }
                blocks.push(json!({ "type": "text", "text": m.text }));
                out.push(json!({ "role": "user", "content": blocks }));
            }
            Role::Assistant => {
                let mut blocks: Vec<Value> = vec![];
                if !m.text.is_empty() {
                    blocks.push(json!({ "type": "text", "text": m.text }));
                }
                for c in &m.tool_calls {
                    blocks.push(json!({ "type": "tool_use", "id": c.id, "name": c.name, "input": c.args }));
                }
                out.push(json!({ "role": "assistant", "content": blocks }));
            }
            Role::Tool => {
                let block = json!({ "type": "tool_result", "tool_use_id": m.tool_call_id, "content": m.text });
                // All results of one turn go into a single user message.
                let merged = out.last_mut().and_then(|l| {
                    let is_results = l["role"] == "user" && l["content"].as_array().is_some_and(|c| c.iter().all(|b| b["type"] == "tool_result"));
                    if is_results { l["content"].as_array_mut() } else { None }
                });
                match merged {
                    Some(arr) => arr.push(block),
                    None => out.push(json!({ "role": "user", "content": [block] })),
                }
            }
        }
    }
    let mut body = json!({ "model": cfg.model, "max_tokens": max_tokens, "system": system, "messages": out });
    if !tools.is_empty() {
        body["tools"] = tools.iter().map(|t| json!({ "name": t.name, "description": t.description, "input_schema": t.schema })).collect();
    }
    let mut req = http()?.post(format!("{}/v1/messages", cfg.base_url)).header("anthropic-version", "2023-06-01").json(&body);
    if let Some(k) = &cfg.api_key {
        req = req.header("x-api-key", k);
    }
    let res = req.send().await.map_err(reach)?;
    let status = res.status();
    let text = res.text().await.map_err(reach)?;
    if !status.is_success() {
        return Err(upstream(status, &text, cfg.api_key.as_deref()));
    }
    let v: Value = serde_json::from_str(&text).map_err(|_| AppError::Upstream("the model provider sent an unreadable answer".into()))?;
    let mut reply = Reply {
        input_tokens: v.pointer("/usage/input_tokens").and_then(Value::as_u64).unwrap_or(0),
        output_tokens: v.pointer("/usage/output_tokens").and_then(Value::as_u64).unwrap_or(0),
        ..Default::default()
    };
    for b in v["content"].as_array().into_iter().flatten() {
        match b["type"].as_str() {
            Some("text") => reply.text.push_str(b["text"].as_str().unwrap_or("")),
            Some("tool_use") => reply.tool_calls.push(ToolCall {
                id: b["id"].as_str().unwrap_or_default().to_owned(),
                name: b["name"].as_str().unwrap_or_default().to_owned(),
                args: b["input"].clone(),
                extra: None,
            }),
            _ => {}
        }
    }
    Ok(reply)
}

// OpenAI-compatible -------------------------------------------------------------------------------------------
fn openai_messages(system: &str, msgs: &[Msg]) -> Result<Vec<Value>, AppError> {
    let mut out: Vec<Value> = vec![json!({ "role": "system", "content": system })];
    for m in msgs {
        match m.role {
            Role::User => {
                if m.attachments.is_empty() {
                    out.push(json!({ "role": "user", "content": m.text }));
                } else {
                    let mut parts: Vec<Value> = vec![json!({ "type": "text", "text": m.text })];
                    for a in &m.attachments {
                        if !a.mime.starts_with("image/") {
                            return Err(AppError::BadRequest("this provider reads images only; upload a photo or screenshot, or use a provider that reads PDFs (Claude)".into()));
                        }
                        parts.push(json!({ "type": "image_url", "image_url": { "url": format!("data:{};base64,{}", a.mime, b64(&a.bytes)) } }));
                    }
                    out.push(json!({ "role": "user", "content": parts }));
                }
            }
            Role::Assistant => {
                let mut v = json!({ "role": "assistant", "content": if m.text.is_empty() { Value::Null } else { json!(m.text) } });
                if !m.tool_calls.is_empty() {
                    v["tool_calls"] = m.tool_calls.iter().map(|c| {
                        let mut call = json!({ "id": c.id, "type": "function", "function": { "name": c.name, "arguments": c.args.to_string() } });
                        if let Some(extra) = &c.extra {
                            call["extra_content"] = extra.clone();
                        }
                        call
                    }).collect();
                }
                out.push(v);
            }
            Role::Tool => out.push(json!({ "role": "tool", "tool_call_id": m.tool_call_id, "content": m.text })),
        }
    }
    Ok(out)
}

async fn openai(cfg: &ProviderCfg, system: &str, msgs: &[Msg], tools: &[ToolSpec]) -> Result<Reply, AppError> {
    let out = openai_messages(system, msgs)?;
    let mut body = json!({ "model": cfg.model, "messages": out });
    if !tools.is_empty() {
        body["tools"] = tools.iter().map(|t| json!({ "type": "function", "function": { "name": t.name, "description": t.description, "parameters": t.schema } })).collect();
    }
    let mut req = http()?.post(format!("{}/chat/completions", cfg.base_url)).json(&body);
    if let Some(k) = &cfg.api_key {
        req = req.bearer_auth(k);
    }
    let res = req.send().await.map_err(reach)?;
    let status = res.status();
    let text = res.text().await.map_err(reach)?;
    if !status.is_success() {
        return Err(upstream(status, &text, cfg.api_key.as_deref()));
    }
    let v: Value = serde_json::from_str(&text).map_err(|_| AppError::Upstream("the model provider sent an unreadable answer".into()))?;
    let reply = parse_openai(&v);
    Ok(reply)
}

fn parse_openai(v: &Value) -> Reply {
    let msg = &v["choices"][0]["message"];
    let mut reply = Reply {
        text: msg["content"].as_str().unwrap_or("").to_owned(),
        input_tokens: v.pointer("/usage/prompt_tokens").and_then(Value::as_u64).unwrap_or(0),
        output_tokens: v.pointer("/usage/completion_tokens").and_then(Value::as_u64).unwrap_or(0),
        ..Default::default()
    };
    for c in msg["tool_calls"].as_array().into_iter().flatten() {
        let args = c.pointer("/function/arguments").and_then(Value::as_str).and_then(|s| serde_json::from_str(s).ok()).unwrap_or_else(|| json!({}));
        reply.tool_calls.push(ToolCall {
            id: c["id"].as_str().unwrap_or_default().to_owned(),
            name: c.pointer("/function/name").and_then(Value::as_str).unwrap_or_default().to_owned(),
            args,
            extra: c.get("extra_content").filter(|v| !v.is_null()).cloned(),
        });
    }
    reply
}

/// The first JSON value in a model answer (models like to wrap it in prose or a code fence).
pub fn extract_json(text: &str) -> Result<Value, AppError> {
    let t = text.trim();
    for (open, close) in [('{', '}'), ('[', ']')] {
        if let (Some(a), Some(b)) = (t.find(open), t.rfind(close)) {
            if a < b {
                if let Ok(v) = serde_json::from_str::<Value>(&t[a..=b]) {
                    return Ok(v);
                }
            }
        }
    }
    Err(AppError::Upstream("the model did not answer with the expected JSON; try again or use a stronger model".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Gemini's thinking models sign each tool call and reject the next request when the signature is missing.
    #[test]
    fn gemini_thought_signature_is_kept_and_sent_back() {
        let answer = json!({ "choices": [{ "message": { "content": null, "tool_calls": [
            { "id": "c1", "type": "function", "function": { "name": "get_spending_by_category", "arguments": "{\"depth\":1}" },
              "extra_content": { "google": { "thought_signature": "sig-123" } } },
            { "id": "c2", "type": "function", "function": { "name": "list_projects", "arguments": "{}" } } ] } }],
            "usage": { "prompt_tokens": 5, "completion_tokens": 3 } });
        let reply = parse_openai(&answer);
        assert_eq!(reply.tool_calls.len(), 2);
        assert_eq!(reply.tool_calls[0].args["depth"], 1);
        assert_eq!(reply.tool_calls[0].extra.as_ref().unwrap()["google"]["thought_signature"], "sig-123");
        assert!(reply.tool_calls[1].extra.is_none());
        assert_eq!((reply.input_tokens, reply.output_tokens), (5, 3));

        let sent = openai_messages("sys", &[Msg::user("q"), Msg::assistant("", reply.tool_calls.clone()), Msg::tool("c1", "{}"), Msg::tool("c2", "[]")]).unwrap();
        let calls = &sent[2]["tool_calls"];
        assert_eq!(calls[0]["extra_content"]["google"]["thought_signature"], "sig-123");
        assert!(calls[1].get("extra_content").is_none());
        assert_eq!(sent[3]["role"], "tool");
    }

    #[test]
    fn finds_json_in_prose_and_fences() {
        assert_eq!(extract_json("Sure!\n```json\n{\"a\": 1}\n```").unwrap()["a"], 1);
        assert_eq!(extract_json("[1, 2]").unwrap()[1], 2);
        assert!(extract_json("no json here").is_err());
        assert!(extract_json("{broken").is_err());
    }
}
