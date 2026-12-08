//! Cookie authentication and browser-bound OAuth HTTP endpoints.
use crate::{
    AppState,
    models::{Error, Result},
    services::auth,
    storage,
};
use axum::{
    Json,
    extract::{FromRequestParts, Query, State},
    http::{HeaderMap, header, request::Parts},
    response::{IntoResponse, Redirect, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

/// An authenticated internal user; clients cannot supply this identity in JSON.
pub struct User(pub Uuid);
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
fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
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
/// Set a host-only HttpOnly cookie; local HTTP development deliberately omits Secure.
fn set_cookie(state: &AppState, name: &str, value: &str, age: u32) -> String {
    format!(
        "{name}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={age}{}",
        if state.config.public_origin.starts_with("https://") {
            "; Secure"
        } else {
            ""
        }
    )
}
/// Begin OAuth by redirecting to GitHub and binding this browser.
pub async fn start(State(state): State<AppState>) -> Result<Response> {
    let (url, browser) = auth::start(&state).await?;
    Ok((
        [(
            header::SET_COOKIE,
            set_cookie(&state, "swartz_oauth", &browser, 600),
        )],
        Redirect::temporary(&url),
    )
        .into_response())
}
/// Callback query is untrusted; all identity is obtained from GitHub after validation.
#[derive(Deserialize)]
pub struct Callback {
    /// One-time GitHub authorization code; never logged or persisted.
    pub code: Option<String>,
    /// Short-lived random state checked together with the initiating browser cookie.
    pub state: Option<String>,
}
/// Finish login or return a readable login-page error; never put tokens in a URL.
pub async fn callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(input): Query<Callback>,
) -> Response {
    let result = match (input.code, input.state, cookie(&headers, "swartz_oauth")) {
        (Some(code), Some(nonce), Some(browser)) => {
            auth::finish(&state, &nonce, &browser, &code).await
        }
        _ => Err(Error::Unauthorized),
    };
    let mut response = match result {
        Ok(token) => (
            [(
                header::SET_COOKIE,
                set_cookie(&state, "swartz_session", &token, 30 * 24 * 3600),
            )],
            Redirect::to("/workspace/"),
        )
            .into_response(),
        Err(_) => Redirect::to("/?error=login_failed").into_response(),
    };
    if let Ok(value) = set_cookie(&state, "swartz_oauth", "", 0).parse() {
        response.headers_mut().append(header::SET_COOKIE, value);
    }
    response
}
/// Return the current account for hydration after the static shell loads.
pub async fn session(State(state): State<AppState>, User(user): User) -> Result<Json<Value>> {
    Ok(Json(storage::auth::user(&state.pool, user).await?))
}
/// Revoke only this browser's session and clear its cookie.
pub async fn logout(
    State(state): State<AppState>,
    _user: User,
    headers: HeaderMap,
) -> Result<Response> {
    if let Some(token) = cookie(&headers, "swartz_session") {
        storage::auth::revoke(&state.pool, &auth::digest(&token)).await?;
    }
    Ok((
        [(
            header::SET_COOKIE,
            set_cookie(&state, "swartz_session", "", 0),
        )],
        Json(json!({"ok":true})),
    )
        .into_response())
}
