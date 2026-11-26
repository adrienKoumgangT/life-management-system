mod config;
mod http;
mod state;

use anyhow::Context;
use life_core::{crypto, crypto::Cipher, db::Db, storage::Storage};
use state::AppState;
use std::sync::Arc;
use std::time::Duration;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();

    match std::env::args().nth(1).as_deref().unwrap_or("serve") {
        "migrate" => migrate().await,
        "serve" => serve().await,
        other => anyhow::bail!("unknown command {other:?} (expected `serve` or `migrate`)"),
    }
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
