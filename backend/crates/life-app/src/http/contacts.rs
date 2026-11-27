use super::{
    error::ApiResult,
    extract::{audit_ctx, Authed, ClientInfo},
};
use crate::state::AppState;
use axum::{extract::{Path, Query, State}, http::StatusCode, Json};
use life_core::{authz::{self, perm}, repo::contact};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

#[derive(Deserialize)]
pub struct ListQuery {
    include_archived: Option<bool>,
}

pub async fn list(State(st): State<AppState>, Authed(p): Authed, Query(q): Query<ListQuery>) -> ApiResult<Json<Vec<contact::ContactRow>>> {
    let ws = authz::require(&st.db, &p, perm::CONTACT_READ).await?;
    Ok(Json(contact::list(&st.db, ws, q.include_archived.unwrap_or(false)).await?))
}

#[derive(Deserialize)]
pub struct ContactBody {
    name: String,
    kind: Option<String>,
    email: Option<String>,
    phone: Option<String>,
    notes: Option<String>,
}

impl ContactBody {
    fn input(&self) -> contact::ContactInput<'_> {
        contact::ContactInput {
            name: &self.name,
            kind: self.kind.as_deref().unwrap_or("person"),
            email: self.email.as_deref(),
            phone: self.phone.as_deref(),
            notes: self.notes.as_deref(),
        }
    }
}

pub async fn create(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Json(b): Json<ContactBody>) -> ApiResult<Json<Value>> {
    let ws = authz::require(&st.db, &p, perm::CONTACT_WRITE).await?;
    let id = contact::create(&st.db, ws, &b.input(), audit_ctx(&p, &ci)).await?;
    Ok(Json(json!({ "id": id })))
}

pub async fn update(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, Json(b): Json<ContactBody>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::CONTACT_WRITE).await?;
    contact::update(&st.db, ws, id, &b.input(), audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct ArchiveBody {
    archived: bool,
}

pub async fn archive(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>, body: Option<Json<ArchiveBody>>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::CONTACT_WRITE).await?;
    let archived = body.map(|b| b.0.archived).unwrap_or(true);
    contact::set_archived(&st.db, ws, id, archived, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn restore(State(st): State<AppState>, ci: ClientInfo, Authed(p): Authed, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let ws = authz::require(&st.db, &p, perm::CONTACT_WRITE).await?;
    contact::set_archived(&st.db, ws, id, false, audit_ctx(&p, &ci)).await?;
    Ok(StatusCode::NO_CONTENT)
}
