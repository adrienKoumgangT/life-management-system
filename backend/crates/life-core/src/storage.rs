//! S3-compatible object storage (RustFS). The API never streams file bytes: it presigns URLs.
//! Two clients: `internal` (docker network, used for bucket/HEAD/DELETE) and `public`
//! (signs URLs for the host the browser can reach; signing is local and needs no network).
use crate::{AppError, Result};
use aws_sdk_s3::{
    config::{BehaviorVersion, Credentials, Region, RequestChecksumCalculation},
    presigning::PresigningConfig,
    Client,
};
use std::time::Duration;

#[derive(Clone, Debug)]
pub struct StorageConfig {
    pub endpoint: String,
    pub public_endpoint: String,
    pub access_key: String,
    pub secret_key: String,
    pub bucket: String,
    pub region: String,
}

pub struct Storage {
    internal: Client,
    public: Client,
    bucket: String,
}

fn client(cfg: &StorageConfig, endpoint: &str) -> Client {
    let creds = Credentials::new(cfg.access_key.clone(), cfg.secret_key.clone(), None, None, "static");
    let conf = aws_sdk_s3::Config::builder()
        .behavior_version(BehaviorVersion::latest())
        .region(Region::new(cfg.region.clone()))
        .endpoint_url(endpoint)
        .credentials_provider(creds)
        .force_path_style(true)
        // Avoid default CRC32 checksum headers that S3-compatible servers may reject on presigned requests.
        .request_checksum_calculation(RequestChecksumCalculation::WhenRequired)
        .build();
    Client::from_conf(conf)
}

fn err(what: &str, e: impl std::fmt::Debug) -> AppError {
    AppError::internal(format!("storage {what}: {e:?}"))
}

impl Storage {
    pub fn new(cfg: &StorageConfig) -> Self {
        Self {
            internal: client(cfg, &cfg.endpoint),
            public: client(cfg, &cfg.public_endpoint),
            bucket: cfg.bucket.clone(),
        }
    }

    pub async fn ensure_bucket(&self) -> Result<()> {
        match self.internal.create_bucket().bucket(&self.bucket).send().await {
            Ok(_) => Ok(()),
            Err(e) => {
                let already = e
                    .as_service_error()
                    .map(|s| s.is_bucket_already_owned_by_you() || s.is_bucket_already_exists())
                    .unwrap_or(false);
                if already { Ok(()) } else { Err(err("create_bucket", e)) }
            }
        }
    }

    /// Readiness check: the bucket is reachable.
    pub async fn ping(&self) -> Result<()> {
        self.internal.head_bucket().bucket(&self.bucket).send().await.map(|_| ()).map_err(|e| err("head_bucket", e))
    }

    /// The browser must send `Content-Type: <mime>` exactly, because it is part of the signature.
    pub async fn presign_put(&self, key: &str, mime: &str, ttl: Duration) -> Result<String> {
        let cfg = PresigningConfig::expires_in(ttl).map_err(|e| err("presign config", e))?;
        let req = self
            .public
            .put_object()
            .bucket(&self.bucket)
            .key(key)
            .content_type(mime)
            .presigned(cfg)
            .await
            .map_err(|e| err("presign put", e))?;
        Ok(req.uri().to_string())
    }

    pub async fn presign_get(&self, key: &str, filename: &str, ttl: Duration) -> Result<String> {
        let safe: String = filename.chars().filter(|c| !c.is_control() && *c != '"' && *c != '\\').collect();
        let cfg = PresigningConfig::expires_in(ttl).map_err(|e| err("presign config", e))?;
        let req = self
            .public
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .response_content_disposition(format!("attachment; filename=\"{safe}\""))
            .presigned(cfg)
            .await
            .map_err(|e| err("presign get", e))?;
        Ok(req.uri().to_string())
    }

    /// Size of the stored object, or None if it does not exist.
    pub async fn head_size(&self, key: &str) -> Result<Option<i64>> {
        match self.internal.head_object().bucket(&self.bucket).key(key).send().await {
            Ok(out) => Ok(out.content_length()),
            Err(e) => {
                if e.as_service_error().map(|s| s.is_not_found()).unwrap_or(false) {
                    Ok(None)
                } else {
                    Err(err("head_object", e))
                }
            }
        }
    }

    /// Reads a (small) object into memory, e.g. a bank statement to parse. Refuses anything larger than `max` bytes.
    pub async fn get_bytes(&self, key: &str, max: usize) -> Result<Vec<u8>> {
        let out = self.internal.get_object().bucket(&self.bucket).key(key).send().await.map_err(|e| err("get_object", e))?;
        if out.content_length().map(|l| l as usize > max).unwrap_or(false) {
            return Err(AppError::BadRequest(format!("the file is larger than {} MB", max / 1024 / 1024)));
        }
        let data = out.body.collect().await.map_err(|e| err("read body", e))?.into_bytes();
        if data.len() > max {
            return Err(AppError::BadRequest(format!("the file is larger than {} MB", max / 1024 / 1024)));
        }
        Ok(data.to_vec())
    }

    pub async fn delete(&self, key: &str) -> Result<()> {
        self.internal.delete_object().bucket(&self.bucket).key(key).send().await.map_err(|e| err("delete_object", e))?;
        Ok(())
    }
}
