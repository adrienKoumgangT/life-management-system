//! Central authorization. Handlers call `require`; they never look at roles directly.
use crate::{db::Db, repo, AppError, Result};
use chrono::{DateTime, Duration, Utc};
use uuid::Uuid;

pub mod perm {
    pub const WORKSPACE_READ: &str = "core:workspace:read";
    pub const MEMBER_READ: &str = "core:member:read";
    pub const MEMBER_INVITE: &str = "core:member:invite";
    pub const MEMBER_MANAGE: &str = "core:member:manage";
    pub const AUDIT_READ: &str = "core:audit:read";
    pub const TOKEN_MANAGE: &str = "core:token:manage";
    pub const FILE_READ: &str = "core:file:read";
    pub const FILE_WRITE: &str = "core:file:write";
    pub const CONTACT_READ: &str = "core:contact:read";
    pub const CONTACT_WRITE: &str = "core:contact:write";
}

#[derive(Clone, Debug)]
pub struct Principal {
    pub user_id: Uuid,
    pub email: String,
    pub display_name: String,
    pub workspace_id: Option<Uuid>,
    pub session_id: Option<Uuid>,
    pub session_hash: Option<Vec<u8>>,
    pub token_id: Option<Uuid>,
    /// `Some` for personal access tokens: the token may only use these permissions.
    pub token_scopes: Option<Vec<String>>,
    pub last_strong_auth_at: Option<DateTime<Utc>>,
    pub mfa_pending: bool,
}

impl Principal {
    pub fn workspace(&self) -> Result<Uuid> {
        self.workspace_id.ok_or_else(|| AppError::Forbidden("no active workspace".into()))
    }

    /// Sensitive actions need a recent strong authentication. Tokens can never satisfy this.
    pub fn require_step_up(&self, max_age: Duration) -> Result<()> {
        match self.last_strong_auth_at {
            Some(t) if self.token_id.is_none() && Utc::now() - t < max_age => Ok(()),
            _ => Err(AppError::StepUpRequired),
        }
    }

    pub fn require_session(&self) -> Result<()> {
        if self.token_id.is_some() {
            Err(AppError::Forbidden("not available to API tokens".into()))
        } else {
            Ok(())
        }
    }
}

fn scope_allows(scopes: &[String], permission: &str) -> bool {
    scopes.iter().any(|s| {
        s == permission || s == "*" || (s.ends_with(":*") && permission.starts_with(&s[..s.len() - 1]))
    })
}

/// Deny by default. Returns the workspace id the permission was checked in.
pub async fn require(db: &Db, p: &Principal, permission: &str) -> Result<Uuid> {
    let ws = p.workspace()?;
    if let Some(scopes) = &p.token_scopes {
        if !scope_allows(scopes, permission) {
            return Err(AppError::Forbidden(format!("token lacks scope {permission}")));
        }
    }
    let perms = repo::workspace::permissions(db, p.user_id, ws).await?;
    if perms.iter().any(|x| x == permission) {
        Ok(ws)
    } else {
        Err(AppError::Forbidden(format!("missing permission {permission}")))
    }
}

/// Role permission OR an explicit grant on one resource.
pub async fn require_on(db: &Db, p: &Principal, permission: &str, resource_type: &str, resource_id: Uuid) -> Result<Uuid> {
    match require(db, p, permission).await {
        Ok(ws) => Ok(ws),
        Err(AppError::Forbidden(_)) => {
            let ws = p.workspace()?;
            if repo::workspace::grant_exists(db, ws, p.user_id, resource_type, resource_id, permission).await? {
                Ok(ws)
            } else {
                Err(AppError::Forbidden(format!("missing permission {permission}")))
            }
        }
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::scope_allows;

    #[test]
    fn scopes() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert!(scope_allows(&s(&["core:file:read"]), "core:file:read"));
        assert!(scope_allows(&s(&["core:*"]), "core:file:write"));
        assert!(!scope_allows(&s(&["core:*"]), "finance:account:read"));
        assert!(!scope_allows(&s(&["core:file:read"]), "core:file:write"));
        assert!(scope_allows(&s(&["*"]), "anything:at:all"));
    }
}
