//! The process uses one private S3 bucket. Neither configuration nor signed URLs enter messages.
use object_store::{
    ObjectStoreExt,
    aws::{AmazonS3, AmazonS3Builder},
    path::Path,
};
use std::sync::OnceLock;
use uuid::Uuid;

static BUCKET: OnceLock<AmazonS3> = OnceLock::new();

/// Bind the deployment's S3 client once. Text-only development needs no storage credentials.
pub fn configure() -> anyhow::Result<()> {
    let Ok(endpoint) = std::env::var("SWARTZ_S3_ENDPOINT") else {
        return Ok(());
    };
    let client = AmazonS3Builder::new()
        // Compose runs its private S3 service on a separate container network.
        .with_allow_http(
            endpoint.starts_with("http://127.0.0.1:")
                || std::env::var("SWARTZ_S3_ALLOW_HTTP").as_deref() == Ok("true"),
        )
        .with_endpoint(endpoint)
        .with_virtual_hosted_style_request(false)
        .with_region(std::env::var("SWARTZ_S3_REGION")?)
        .with_bucket_name(std::env::var("SWARTZ_S3_BUCKET")?)
        .with_access_key_id(std::env::var("SWARTZ_S3_ACCESS_KEY_ID")?)
        .with_secret_access_key(std::env::var("SWARTZ_S3_SECRET_ACCESS_KEY")?)
        .build()?;
    BUCKET
        .set(client)
        .map_err(|_| anyhow::anyhow!("duplicate storage configuration"))
}

/// Check whether this process can migrate or collect objects.
pub(crate) fn configured() -> bool {
    BUCKET.get().is_some()
}

/// Derive keys only from server-issued identifiers. Account transfers never move objects.
fn object(id: Uuid) -> anyhow::Result<(&'static AmazonS3, Path)> {
    Ok((
        BUCKET
            .get()
            .ok_or_else(|| anyhow::anyhow!("S3 unavailable"))?,
        Path::from(format!("files/{id}")),
    ))
}
/// Record only the outcome and byte count, never object addresses or file contents.
async fn measured<T>(
    operation: &'static str,
    request: impl Future<Output = anyhow::Result<T>>,
    bytes: impl FnOnce(&T) -> usize,
) -> anyhow::Result<T> {
    use tracing::Instrument;
    use tracing_opentelemetry::OpenTelemetrySpanExt;
    let span = tracing::info_span!(target:"swartz.telemetry","s3.request",operation);
    let start = std::time::Instant::now();
    let result = request.instrument(span.clone()).await;
    let outcome = match &result {
        Ok(value) => {
            if operation != "delete" {
                metrics::histogram!("swartz_s3_object_bytes","operation"=>operation)
                    .record(bytes(value) as f64);
            }
            "success"
        }
        Err(_) => {
            span.set_status(opentelemetry::trace::Status::error("storage_error"));
            tracing::warn!(target:"swartz.telemetry",event="storage",operation,outcome="error",trace_id=%crate::initializers::observability::trace_id());
            "error"
        }
    };
    metrics::histogram!("swartz_s3_request_seconds","operation"=>operation,"outcome"=>outcome)
        .record(start.elapsed());
    result
}

/// Store the original bytes, including any editable PNG scene.
pub(crate) async fn put(id: Uuid, data: Vec<u8>) -> anyhow::Result<()> {
    let (client, path) = object(id)?;
    let size = data.len();
    measured(
        "put",
        async {
            client.put(&path, data.into()).await?;
            Ok(())
        },
        |_| size,
    )
    .await
}
/// Fetch one object after the caller has resolved its authorization.
pub(crate) async fn read(id: Uuid) -> anyhow::Result<Vec<u8>> {
    let (client, path) = object(id)?;
    measured(
        "get",
        async { Ok(client.get(&path).await?.bytes().await?.to_vec()) },
        Vec::len,
    )
    .await
}
/// Removal can be repeated after a crash between S3 and database updates.
pub(crate) async fn delete(id: Uuid) -> anyhow::Result<()> {
    let (client, path) = object(id)?;
    measured(
        "delete",
        async {
            match client.delete(&path).await {
                Ok(()) | Err(object_store::Error::NotFound { .. }) => Ok(()),
                Err(e) => Err(e.into()),
            }
        },
        |_| 0,
    )
    .await
}
