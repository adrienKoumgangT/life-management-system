use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("{0}")]
    BadRequest(String),
    #[error("authentication required")]
    Unauthorized,
    #[error("invalid credentials")]
    InvalidCredentials,
    #[error("{0}")]
    Forbidden(String),
    #[error("recent authentication required")]
    StepUpRequired,
    #[error("not found")]
    NotFound,
    #[error("{0}")]
    Conflict(String),
    #[error("account temporarily locked, try again later")]
    Locked,
    /// A model provider (or another service we call) failed or refused.
    #[error("{0}")]
    Upstream(String),
    #[error("internal error")]
    Internal(#[source] anyhow::Error),
}

impl AppError {
    pub fn status(&self) -> u16 {
        match self {
            Self::BadRequest(_) => 400,
            Self::Unauthorized | Self::InvalidCredentials => 401,
            Self::Forbidden(_) | Self::StepUpRequired => 403,
            Self::NotFound => 404,
            Self::Conflict(_) => 409,
            Self::Locked => 423,
            Self::Upstream(_) => 502,
            Self::Internal(_) => 500,
        }
    }

    /// Stable machine-readable code used by the frontend.
    pub fn code(&self) -> &'static str {
        match self {
            Self::BadRequest(_) => "bad_request",
            Self::Unauthorized => "unauthorized",
            Self::InvalidCredentials => "invalid_credentials",
            Self::Forbidden(_) => "forbidden",
            Self::StepUpRequired => "step_up_required",
            Self::NotFound => "not_found",
            Self::Conflict(_) => "conflict",
            Self::Locked => "locked",
            Self::Upstream(_) => "upstream",
            Self::Internal(_) => "internal",
        }
    }

    pub fn internal(msg: impl std::fmt::Display) -> Self {
        Self::Internal(anyhow::anyhow!(msg.to_string()))
    }
}

impl From<sqlx::Error> for AppError {
    fn from(e: sqlx::Error) -> Self {
        if let Some(db) = e.as_database_error() {
            let code = db.code().map(|c| c.into_owned());
            let msg = db.message().to_string();
            match code.as_deref() {
                Some("LF400") => return Self::BadRequest(msg),
                Some("LF403") => return Self::Forbidden(msg),
                Some("LF404") => return Self::NotFound,
                Some("LF409") => return Self::Conflict(msg),
                Some("LF423") => return Self::Locked,
                _ => {}
            }
        }
        Self::Internal(e.into())
    }
}
