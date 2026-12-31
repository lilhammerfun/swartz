//! Authenticate incoming requests and prevent caching of private API responses.
use crate::{
    AppState,
    models::{Error, Result},
    services::auth,
    storage,
};
use axum::{
    extract::{FromRequestParts, Request, State},
    http::{HeaderMap, HeaderValue, header, request::Parts},
    middleware::Next,
    response::{IntoResponse, Response},
};
use uuid::Uuid;

/// An authenticated internal user; clients cannot supply this identity in JSON.
pub(crate) struct User(pub Uuid);
impl FromRequestParts<AppState> for User {
    type Rejection = Error;
    /// Local mode ignores cookies, including old sessions from a multi-user installation.
    /// Both modes supply the same owner ID to the existing resource authorization checks.
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self> {
        if state.config.single_user {
            let owner = state
                .local_owner
                .get_or_try_init(|| {
                    storage::auth::upsert(&state.pool, &crate::models::identity::Identity::Local)
                })
                .await?;
            return Ok(Self(*owner));
        }
        let token = cookie(&parts.headers, "swartz_session").ok_or(Error::Unauthorized)?;
        Ok(Self(
            storage::auth::resolve(&state.pool, &auth::digest(&token)).await?,
        ))
    }
}
/// Read one named cookie without exposing other browser credentials.
pub(crate) fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .find_map(|item| {
            let (key, value) = item.trim().split_once('=')?;
            (key == name).then(|| value.to_string())
        })
}
/// Use the static Axum template, including for invalid identifiers. An unmatched
/// path may contain arbitrary private data and must never be used as a label.
fn route(request: &Request) -> &str {
    request
        .extensions()
        .get::<axum::extract::MatchedPath>()
        .map_or("unmatched", axum::extract::MatchedPath::as_str)
}

/// Validate the origin before reading any write body, including anonymous code requests.
/// Keep authentication errors and provider callback parameters out of caches and referrers.
#[tracing::instrument(target="swartz.telemetry", name="api.request", skip_all,
    fields(http.route=route(&request), http.response.status_code=tracing::field::Empty))]
pub(crate) async fn private_response(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    let start = std::time::Instant::now();
    let path = route(&request).to_owned();
    let safe = matches!(
        *request.method(),
        axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
    );
    // Host validation protects an unauthenticated local workspace from DNS rebinding.
    // Probes use the container port even when the host publishes a different port.
    let wrong_host = state.config.single_user
        && !matches!(request.uri().path(), "/v1/health/live" | "/v1/health/ready")
        && request
            .headers()
            .get(header::HOST)
            .and_then(|v| v.to_str().ok())
            != state
                .config
                .public_origin
                .split_once("://")
                .map(|(_, authority)| authority);
    let mut response = if wrong_host
        || !safe
            && request
                .headers()
                .get(header::ORIGIN)
                .and_then(|v| v.to_str().ok())
                != Some(&state.config.public_origin)
    {
        Error::Unauthorized.into_response()
    } else {
        next.run(request).await
    };
    let status = response.status().as_u16();
    tracing::Span::current().record("http.response.status_code", status);
    if response.status().is_server_error() {
        use tracing_opentelemetry::OpenTelemetrySpanExt;
        tracing::Span::current().set_status(opentelemetry::trace::Status::error("server_error"));
    }
    tracing::info!(target:"swartz.telemetry", event="http", route=path, status,
        elapsed_ms=start.elapsed().as_millis() as u64, trace_id=%crate::initializers::observability::trace_id());
    response.headers_mut().insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    // Prevent intermediaries from accumulating small SSE frames for compression.
    let cache = if response
        .headers()
        .get(header::CONTENT_TYPE)
        .is_some_and(|value| value.as_bytes().starts_with(b"text/event-stream"))
    {
        "no-store, no-transform"
    } else {
        "no-store"
    };
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    response
}
