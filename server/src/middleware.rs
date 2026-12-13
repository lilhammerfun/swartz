//! Authenticate incoming requests and prevent caching of private API responses.
use crate::{
    AppState,
    models::{Error, Result},
    services::auth,
    storage,
};
use axum::{
    extract::{FromRequestParts, Request},
    http::{HeaderMap, HeaderValue, header, request::Parts},
    middleware::Next,
    response::Response,
};
use uuid::Uuid;

/// An authenticated internal user; clients cannot supply this identity in JSON.
pub(crate) struct User(pub Uuid);
impl FromRequestParts<AppState> for User {
    type Rejection = Error;
    /// Authenticate every operation and check same-origin writes before body handling.
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self> {
        if !matches!(
            parts.method,
            axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
        ) && parts
            .headers
            .get(header::ORIGIN)
            .and_then(|v| v.to_str().ok())
            != Some(state.config.public_origin.as_str())
        {
            return Err(Error::Unauthorized);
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
/// Mark all private API responses uncacheable, including authentication failures.
pub(crate) async fn private_response(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}
