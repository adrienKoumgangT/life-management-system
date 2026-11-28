mod config;
mod http;
mod state;
mod telemetry;

use anyhow::Context;
use life_core::{crypto, crypto::Cipher, db::Db, storage::Storage};
use state::AppState;
use std::sync::Arc;
use std::time::Duration;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    init_logging();

    match std::env::args().nth(1).as_deref().unwrap_or("serve") {
        "migrate" => migrate().await,
        "serve" => serve().await,
        "healthcheck" => healthcheck().await,
        other => anyhow::bail!("unknown command {other:?} (expected `serve`, `migrate` or `healthcheck`)"),
    }
}

/// LOG_FORMAT=json emits one JSON object per line (for Loki); anything else is human-readable.
fn init_logging() {
    let filter = tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into());
    if std::env::var("LOG_FORMAT").as_deref() == Ok("json") {
        tracing_subscriber::fmt().json().with_env_filter(filter).init();
    } else {
        tracing_subscriber::fmt().with_env_filter(filter).init();
    }
}

/// Used by the container healthcheck (the runtime image has no curl): GET /api/v1/health on localhost.
async fn healthcheck() -> anyhow::Result<()> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let addr = std::env::var("BIND_ADDR").unwrap_or_else(|_| "0.0.0.0:8080".into());
    let port = addr.rsplit(':').next().unwrap_or("8080");
    let mut stream = tokio::net::TcpStream::connect(format!("127.0.0.1:{port}")).await?;
    stream.write_all(b"GET /api/v1/health HTTP/1.0\r\nHost: localhost\r\n\r\n").await?;
    let mut buf = String::new();
    stream.read_to_string(&mut buf).await?;
    anyhow::ensure!(buf.starts_with("HTTP/1.1 200") || buf.starts_with("HTTP/1.0 200"), "unhealthy: {}", buf.lines().next().unwrap_or(""));
    Ok(())
}

/// Applies db/migrations as the owner role (DATABASE_ADMIN_URL), then exits.
async fn migrate() -> anyhow::Result<()> {
    let url = std::env::var("DATABASE_ADMIN_URL").context("DATABASE_ADMIN_URL is required for `migrate`")?;
    let pool = sqlx::postgres::PgPoolOptions::new().max_connections(2).connect(&url).await?;
    sqlx::migrate!("../../../db/migrations").run(&pool).await?;
    tracing::info!("migrations applied");
    Ok(())
}

async fn serve() -> anyhow::Result<()> {
    let cfg = config::Config::from_env()?;
    let metrics_handle = telemetry::install()?;
    if let Some(addr) = cfg.metrics_addr.clone() {
        tokio::spawn(async move {
            if let Err(e) = telemetry::serve(addr, metrics_handle).await {
                tracing::error!(error = ?e, "metrics server stopped");
            }
        });
    }
    let db = Db::connect(&cfg.database_url, 10).await.context("connecting to postgres as app_api")?;

    let storage = Storage::new(&cfg.storage);
    let mut attempt = 0;
    loop {
        match storage.ensure_bucket().await {
            Ok(()) => break,
            Err(e) if attempt < 15 => {
                attempt += 1;
                tracing::warn!(?e, attempt, "object storage not ready, retrying");
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
            Err(e) => return Err(anyhow::anyhow!("object storage unavailable: {e}")),
        }
    }

    let dummy_hash = tokio::task::spawn_blocking(|| crypto::hash_password("dummy-password-for-timing"))
        .await?
        .map_err(|e| anyhow::anyhow!("{e}"))?;

    let state = AppState {
        db,
        cipher: Arc::new(Cipher::from_base64_key(&cfg.encryption_key)?),
        storage: Arc::new(storage),
        dummy_hash: Arc::new(dummy_hash),
        cfg: Arc::new(cfg.clone()),
    };

    telemetry::spawn_pool_gauges(state.db.clone());
    let listener = tokio::net::TcpListener::bind(&cfg.bind_addr).await?;
    tracing::info!(addr = %cfg.bind_addr, "listening");
    axum::serve(listener, http::router(state))
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    Ok(())
}

async fn shutdown_signal() {
    use tokio::signal::unix::{signal, SignalKind};
    let mut term = signal(SignalKind::terminate()).expect("install SIGTERM handler");
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = term.recv() => {}
    }
}
