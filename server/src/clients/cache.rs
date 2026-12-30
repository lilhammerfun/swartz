//! Small, optional Redis cache for derived reads. Callers own authorization,
//! key scope and expiry. An unavailable cache can never reject a business request.
use redis::{
    AsyncCommands, Client,
    aio::{ConnectionManager, ConnectionManagerConfig},
};
use serde::{Serialize, de::DeserializeOwned};
use std::time::{Duration, Instant};
use tokio::time::timeout;

/// The local cache must fail quickly even during connection setup or reconnection.
const BUDGET: Duration = Duration::from_millis(30);

/// Connect lazily, reusing the driver's multiplexing and reconnection support.
/// Do not propagate Redis errors containing connection information into diagnostics.
pub(crate) fn connect() -> Option<ConnectionManager> {
    let url = std::env::var("SWARTZ_REDIS_URL").ok()?;
    let config = ConnectionManagerConfig::new()
        .set_response_timeout(Some(BUDGET))
        .set_connection_timeout(Some(BUDGET))
        .set_number_of_retries(0);
    match Client::open(url).and_then(|c| ConnectionManager::new_lazy_with_config(c, config)) {
        Ok(conn) => {
            // Establish a baseline before the first lookup. Otherwise a rare
            // fallback first scraped at one is invisible to increase(). Leave
            // these series absent when the application runs without a cache.
            for cache in ["activity", "edition"] {
                for outcome in ["hit", "miss", "invalid", "error"] {
                    metrics::counter!("swartz_cache_reads_total", "cache" => cache, "outcome" => outcome)
                        .increment(0);
                }
                for outcome in ["ok", "error"] {
                    metrics::counter!("swartz_cache_writes_total", "cache" => cache, "outcome" => outcome)
                        .increment(0);
                }
            }
            Some(conn)
        }
        Err(_) => {
            tracing::warn!("Redis configuration unavailable, reading from PostgreSQL");
            None
        }
    }
}

/// Read an authorized entry. Missing, expired and undecodable entries all fall
/// back to the database. Never log keys, values or account IDs.
#[tracing::instrument(target="swartz.telemetry",name="cache.get",skip_all,fields(cache=kind))]
pub(crate) async fn get<T: DeserializeOwned>(
    cache: &ConnectionManager,
    kind: &'static str,
    key: &str,
) -> Option<T> {
    let start = Instant::now();
    let mut conn = cache.clone();
    let (outcome, value) = match timeout(BUDGET, conn.get::<_, Option<Vec<u8>>>(key)).await {
        Ok(Ok(Some(bytes))) => match serde_json::from_slice(&bytes) {
            Ok(v) => ("hit", Some(v)),
            Err(_) => ("invalid", None),
        },
        Ok(Ok(None)) => ("miss", None),
        _ => ("error", None),
    };
    metrics::counter!("swartz_cache_reads_total","cache"=>kind,"outcome"=>outcome).increment(1);
    metrics::histogram!("swartz_cache_operation_seconds","cache"=>kind,"operation"=>"get")
        .record(start.elapsed());
    value
}

/// Fill the cache only after releasing the database connection. Size bounds
/// keep one unusually large book from evicting the working set.
#[tracing::instrument(target="swartz.telemetry",name="cache.set",skip_all,fields(cache=kind))]
pub(crate) async fn set(
    cache: &ConnectionManager,
    kind: &'static str,
    key: &str,
    value: &impl Serialize,
    ttl_seconds: u64,
) {
    let Ok(data) = serde_json::to_vec(value) else {
        return;
    };
    if data.len() > 2 * 1024 * 1024 {
        return;
    }
    let start = Instant::now();
    let mut conn = cache.clone();
    let ok = matches!(
        timeout(BUDGET, conn.set_ex::<_, _, ()>(key, data, ttl_seconds)).await,
        Ok(Ok(()))
    );
    metrics::counter!("swartz_cache_writes_total","cache"=>kind,"outcome"=>if ok {"ok"}else{"error"}).increment(1);
    metrics::histogram!("swartz_cache_operation_seconds","cache"=>kind,"operation"=>"set")
        .record(start.elapsed());
}
