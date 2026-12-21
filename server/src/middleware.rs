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
    /// Resolve the live session after the shared origin check has accepted the request.
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self> {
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
/// Validate the origin before reading any write body, including anonymous code requests.
/// Keep authentication errors and provider callback parameters out of caches and referrers.
pub(crate) async fn private_response(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    let safe = matches!(
        *request.method(),
        axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
    );
    let mut response = if !safe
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
