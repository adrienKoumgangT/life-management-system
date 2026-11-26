use crate::config::Config;
use life_core::{crypto::Cipher, db::Db, storage::Storage};
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
    pub db: Db,
    pub cipher: Arc<Cipher>,
    pub storage: Arc<Storage>,
    pub cfg: Arc<Config>,
    /// Hash verified when the email is unknown, so response time does not reveal which accounts exist.
    pub dummy_hash: Arc<String>,
}
