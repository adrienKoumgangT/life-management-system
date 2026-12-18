use life_core::storage::StorageConfig;

#[derive(Clone, Debug)]
pub struct Config {
    pub database_url: String,
    pub bind_addr: String,
    pub encryption_key: String,
    pub cookie_secure: bool,
    pub allow_registration: bool,
    pub max_upload_bytes: i64,
    pub metrics_addr: Option<String>,
    pub enable_api_docs: bool,
    /// Address of the PDF reading service (for example http://pdf:8090). Without it PDF statements cannot be imported.
    pub pdf_service_url: Option<String>,
    pub storage: StorageConfig,
}

fn var(name: &str) -> anyhow::Result<String> {
    std::env::var(name).map_err(|_| anyhow::anyhow!("missing environment variable {name}"))
}

fn flag(name: &str, default: bool) -> bool {
    std::env::var(name).map(|v| matches!(v.to_lowercase().as_str(), "1" | "true" | "yes")).unwrap_or(default)
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        Ok(Self {
            database_url: var("DATABASE_URL")?,
            bind_addr: std::env::var("BIND_ADDR").unwrap_or_else(|_| "0.0.0.0:8080".into()),
            encryption_key: var("APP_ENCRYPTION_KEY")?,
            cookie_secure: flag("COOKIE_SECURE", true),
            allow_registration: flag("ALLOW_REGISTRATION", false),
            max_upload_bytes: std::env::var("MAX_UPLOAD_BYTES").ok().and_then(|v| v.parse().ok()).unwrap_or(50 * 1024 * 1024),
            metrics_addr: std::env::var("METRICS_ADDR").ok().filter(|v| !v.is_empty()),
            enable_api_docs: flag("ENABLE_API_DOCS", false),
            pdf_service_url: std::env::var("PDF_SERVICE_URL").ok().map(|v| v.trim().trim_end_matches('/').to_owned()).filter(|v| !v.is_empty()),
            storage: StorageConfig {
                endpoint: var("S3_ENDPOINT")?,
                public_endpoint: var("S3_PUBLIC_ENDPOINT")?,
                access_key: var("S3_ACCESS_KEY")?,
                secret_key: var("S3_SECRET_KEY")?,
                bucket: var("S3_BUCKET")?,
                region: std::env::var("S3_REGION").unwrap_or_else(|_| "us-east-1".into()),
            },
        })
    }

    /// `__Host-` cookies must be Secure, so the prefix is only used when COOKIE_SECURE is on.
    pub fn cookie_name(&self) -> &'static str {
        if self.cookie_secure { "__Host-life_session" } else { "life_session" }
    }
}
