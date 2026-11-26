//! Domain and data-access layer. No HTTP types here.
pub mod authz;
pub mod crypto;
pub mod db;
pub mod error;
pub mod repo;
pub mod storage;
pub mod totp;

pub use error::AppError;
pub type Result<T> = std::result::Result<T, AppError>;
