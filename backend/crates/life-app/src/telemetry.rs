//! Prometheus metrics. The recorder collects everything emitted through the `metrics` crate
//! (HTTP middleware, database routine timings, business counters); a small server on a separate,
//! internal port (METRICS_ADDR, never proxied by nginx) exposes it at /metrics.
use axum::{
    extract::{MatchedPath, Request},
    middleware::Next,
    response::Response,
    routing::get,
    Router,
};
use metrics_exporter_prometheus::{Matcher, PrometheusBuilder, PrometheusHandle};
use std::time::Instant;

pub fn install() -> anyhow::Result<PrometheusHandle> {
    const BUCKETS: &[f64] = &[0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0];
    Ok(PrometheusBuilder::new()
        .set_buckets_for_metric(Matcher::Suffix("_seconds".into()), BUCKETS)?
        .install_recorder()?)
}

pub async fn serve(addr: String, handle: PrometheusHandle) -> anyhow::Result<()> {
    let app = Router::new().route("/metrics", get(move || {
        let h = handle.clone();
        async move { h.render() }
    }));
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    tracing::info!(%addr, "metrics listening");
    axum::serve(listener, app).await?;
    Ok(())
}

/// Request count, latency and in-flight gauge, labelled by method, route template and status.
/// Must be applied with `route_layer` so the matched route template (low cardinality) is known.
pub async fn track(req: Request, next: Next) -> Response {
    let start = Instant::now();
    let method = req.method().to_string();
    let path = req.extensions().get::<MatchedPath>().map(|p| p.as_str().to_owned()).unwrap_or_else(|| "unmatched".into());
    metrics::gauge!("http_requests_in_flight").increment(1.0);
    let res = next.run(req).await;
    metrics::gauge!("http_requests_in_flight").decrement(1.0);
    let status = res.status().as_u16().to_string();
    metrics::counter!("http_requests_total", "method" => method.clone(), "path" => path.clone(), "status" => status.clone()).increment(1);
    metrics::histogram!("http_request_duration_seconds", "method" => method, "path" => path, "status" => status).record(start.elapsed().as_secs_f64());
    res
}

/// Security-relevant events: event = login | mfa | step_up | register, result = ok | failed | locked | ...
pub fn auth_event(event: &'static str, result: &'static str) {
    metrics::counter!("auth_events_total", "event" => event, "result" => result).increment(1);
}

pub fn finance_write(action: &'static str) {
    metrics::counter!("finance_writes_total", "action" => action).increment(1);
}

pub fn audit_failure() {
    metrics::counter!("audit_write_failures_total").increment(1);
}

pub fn spawn_pool_gauges(db: life_core::db::Db) {
    tokio::spawn(async move {
        loop {
            let (open, idle) = db.pool_stats();
            metrics::gauge!("db_pool_connections", "state" => "open").set(f64::from(open));
            metrics::gauge!("db_pool_connections", "state" => "idle").set(idle as f64);
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
        }
    });
}
