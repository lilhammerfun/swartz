//! Opt-in private metrics and distributed tracing. Keep local diagnostics separate
//! from the deliberately small set of fields sent to shared monitoring services.
use crate::storage;
use metrics_exporter_prometheus::{Matcher, PrometheusBuilder};
use opentelemetry::trace::{TraceContextExt, TracerProvider};
use opentelemetry_sdk::{Resource, trace::SdkTracerProvider};
use sqlx::PgPool;
use std::{net::SocketAddr, time::Duration};
use tracing_opentelemetry::OpenTelemetrySpanExt;
use tracing_subscriber::{
    EnvFilter, Layer, filter::filter_fn, layer::SubscriberExt, util::SubscriberInitExt,
};

/// Only explicitly annotated spans and structured telemetry events may leave the process. In particular, never
/// export the provider SDK's events, request bodies, error details or credentials.
pub fn logging() -> Option<SdkTracerProvider> {
    let enabled = std::env::var("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT").is_ok_and(|s| !s.is_empty());
    let provider = enabled
        .then(|| {
            let exporter = opentelemetry_otlp::SpanExporter::builder()
                .with_http()
                .build()
                .ok()?;
            Some(
                SdkTracerProvider::builder()
                    .with_resource(
                        Resource::builder_empty()
                            .with_service_name("swartz")
                            .build(),
                    )
                    .with_batch_exporter(exporter)
                    .build(),
            )
        })
        .flatten();
    let otel = provider.as_ref().map(|provider| {
        tracing_opentelemetry::layer()
            .with_tracer(provider.tracer("swartz-server"))
            .with_context_activation(true)
            .with_threads(false)
            .with_location(false)
            .with_filter(filter_fn(|m| m.target() == "swartz.telemetry"))
    });
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| "swartz_server=info,tower_http=info".into())
        .add_directive("swartz.telemetry=info".parse().unwrap());
    tracing_subscriber::registry()
        .with(otel)
        .with(
            tracing_subscriber::fmt::layer()
                .json()
                .with_current_span(false)
                .with_span_list(false),
        )
        .with(filter)
        .init();
    if enabled && provider.is_none() {
        tracing::warn!("Trace exporter unavailable");
    }
    provider
}

/// Correlate structured log lines with Tempo without generating a second identifier.
pub(crate) fn trace_id() -> String {
    let context = tracing::Span::current().context();
    let span = context.span();
    if span.span_context().is_valid() {
        span.span_context().trace_id().to_string()
    } else {
        String::new()
    }
}

/// The public router serves static pages and the API. Expose metrics on a
/// separate loopback or private bridge address, never on a wildcard listener.
fn private_addr(value: &str) -> Option<SocketAddr> {
    let addr = value.parse::<SocketAddr>().ok()?;
    (addr.ip().is_loopback() || matches!(addr.ip(), std::net::IpAddr::V4(ip) if ip.is_private()))
        .then_some(addr)
}

/// Keep response times, long-running jobs, layout shifts and byte sizes in
/// different distributions so Prometheus can aggregate observations across time.
fn install(addr: SocketAddr) -> anyhow::Result<()> {
    PrometheusBuilder::new()
        .with_http_listener(addr)
        .set_buckets(&[
            0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1., 2.5, 5., 10., 30., 60., 120., 300.,
        ])?
        .set_buckets_for_metric(
            Matcher::Suffix("_wall_seconds".into()),
            &[
                1., 5., 10., 20., 30., 60., 120., 300., 600., 1200., 1800., 3600., 7200., 21600.,
                86400.,
            ],
        )?
        .set_buckets_for_metric(
            Matcher::Suffix("_bytes".into()),
            &[
                1024., 16384., 65536., 262144., 1048576., 4194304., 16777216., 67108864.,
            ],
        )?
        .set_buckets_for_metric(
            Matcher::Full("swartz_web_cls".into()),
            &[0., 0.025, 0.05, 0.1, 0.15, 0.25, 0.5, 1., 2., 5.],
        )?
        .install()?;
    Ok(())
}

/// Telemetry is optional and must not prevent the application from serving.
/// Use only a spare pool connection and bound the work even when the DB stalls.
pub async fn metrics(pool: &PgPool) {
    let Ok(value) = std::env::var("SWARTZ_METRICS_ADDR") else {
        return;
    };
    let Some(addr) = private_addr(&value) else {
        tracing::warn!("Ignoring non-private metrics address");
        return;
    };
    if install(addr).is_err() {
        tracing::warn!("Could not start private metrics listener");
        return;
    }
    // Low-volume services can go hours between events. Publish a zero
    // baseline for fixed counters so the first event is observable as a change.
    for outcome in ["succeeded", "failed", "interrupted", "cancelled"] {
        metrics::counter!("swartz_chat_runs_total", "outcome" => outcome).increment(0);
    }
    for kind in ["question", "retry"] {
        metrics::counter!("swartz_chat_admissions_total", "kind" => kind).increment(0);
    }
    metrics::counter!("swartz_chat_storage_failures_total").increment(0);
    metrics::counter!("swartz_textbook_chapters_created_total").increment(0);
    let pool = pool.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(15));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            metrics::gauge!("swartz_db_pool_connections").set(pool.size());
            metrics::gauge!("swartz_db_pool_idle").set(pool.num_idle() as f64);
            metrics::gauge!("swartz_db_pool_limit").set(pool.options().get_max_connections());
            let success = if let Some(mut conn) = pool.try_acquire() {
                matches!(
                    tokio::time::timeout(
                        Duration::from_secs(2),
                        storage::observability::sample(&mut conn)
                    )
                    .await,
                    Ok(Ok(()))
                )
            } else {
                false
            };
            metrics::gauge!("swartz_db_sample_success").set(u32::from(success));
        }
    });
}

#[cfg(test)]
mod tests {
    //! Exercise address validation without opening a listener.
    use super::*;

    /// The application can opt into private address ranges only.
    #[test]
    fn listener_rejects_public_and_wildcard_addresses() {
        for value in ["0.0.0.0:80", "[::]:80", "8.8.8.8:80", "localhost:80"] {
            assert!(private_addr(value).is_none());
        }
        for value in ["127.0.0.1:80", "[::1]:80", "172.19.0.1:17424"] {
            assert!(private_addr(value).is_some());
        }
    }
}
