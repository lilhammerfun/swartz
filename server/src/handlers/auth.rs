//! Passwordless email, browser OAuth and desktop pairing issue host-only sessions.
//! Linking is a separate same-origin POST and cannot be requested via callback parameters.
use crate::{
    AppState,
    middleware::{User, cookie},
    models::{Error, Result, identity::Provider},
    services::{
        account_merge,
        auth::{self, Completion},
        desktop_login, email,
    },
    storage,
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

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

/// Never expose bearer credentials to the redirect target or the JavaScript client.
fn session_hash(headers: &HeaderMap) -> Option<Vec<u8>> {
    cookie(headers, "swartz_session").map(|token| auth::digest(&token))
}

/// Keep the proof of possession in the WebView's cookie jar, outside the browser link.
fn desktop_hash(headers: &HeaderMap) -> Option<Vec<u8>> {
    cookie(headers, "swartz_desktop").map(|token| auth::digest(&token))
}

/// Start one sign-in per desktop profile. A public UUID identifies the pending request.
async fn start_desktop(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let token = auth::token();
    let id = state
        .desktop_logins
        .lock()
        .await
        .start(desktop_hash(&headers).as_deref(), auth::digest(&token));
    (
        [(
            header::SET_COOKIE,
            set_cookie(
                &state,
                "swartz_desktop",
                &token,
                desktop_login::LIFETIME_SECONDS,
            ),
        )],
        Json(json!({"id":id, "code":desktop_login::comparison_code(id)})),
    )
        .into_response()
}

/// Only present the confirmation for a live request to a signed-in account.
async fn preview_desktop(
    State(state): State<AppState>,
    _user: User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    let code = state.desktop_logins.lock().await.preview(id)?;
    Ok(Json(json!({"code":code})))
}

/// The browser must still hold the account displayed when the user made their decision.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DesktopDecision {
    /// Compare with the authenticated user to catch account changes in other tabs.
    account_id: Uuid,
    /// Only an explicit approval may create a desktop session.
    approve: bool,
}

/// Record one browser decision without disclosing the browser session to the desktop.
async fn decide_desktop(
    State(state): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(decision): Json<DesktopDecision>,
) -> Result<axum::http::StatusCode> {
    if user != decision.account_id {
        return Err(Error::Conflict("desktop_account_changed"));
    }
    let browser = if decision.approve {
        Some(session_hash(&headers).ok_or(Error::Unauthorized)?)
    } else {
        None
    };
    state.desktop_logins.lock().await.decide(id, browser)?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

/// Stop the originating desktop's pending sign-in without affecting a browser login.
async fn cancel_desktop(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Response> {
    let desktop = desktop_hash(&headers).ok_or(Error::Unauthorized)?;
    state.desktop_logins.lock().await.cancel(id, &desktop)?;
    let mut response = axum::http::StatusCode::NO_CONTENT.into_response();
    clear_cookie(&state, &mut response, "swartz_desktop");
    Ok(response)
}

/// The desktop polls with its HttpOnly proof. Only the successful exchange sets a session.
async fn exchange_desktop(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Response> {
    let desktop = desktop_hash(&headers).ok_or(Error::Unauthorized)?;
    let Some(token) = desktop_login::exchange(&state, id, &desktop).await? else {
        return Ok(Json(json!({"signedIn":false})).into_response());
    };
    let mut response = (
        [(
            header::SET_COOKIE,
            set_cookie(&state, "swartz_session", &token, 30 * 24 * 3600),
        )],
        Json(json!({"signedIn":true})),
    )
        .into_response();
    clear_cookie(&state, &mut response, "swartz_desktop");
    Ok(response)
}

/// Both link transports require the same recently authenticated browser session.
async fn link_session(state: &AppState, headers: &HeaderMap) -> Result<Vec<u8>> {
    let hash = session_hash(headers).ok_or(Error::Unauthorized)?;
    storage::auth::authorize_link(&state.pool, &hash).await?;
    Ok(hash)
}

/// Drop consumed short-lived cookies alongside any newly issued application cookie.
fn clear_cookie(state: &AppState, response: &mut Response, name: &str) {
    if let Ok(value) = set_cookie(state, name, "", 0).parse() {
        response.headers_mut().append(header::SET_COOKIE, value);
    }
}

/// Return available methods without revealing any provider configuration or account data.
async fn methods(State(state): State<AppState>) -> Json<Value> {
    Json(
        json!({"github":state.config.github.is_some(),"google":state.config.google.is_some(),"email":state.config.resend.is_some()}),
    )
}

/// An anonymous sign-in uses a top-level redirect with no account association.
async fn start(State(state): State<AppState>, Path(provider): Path<Provider>) -> Result<Response> {
    let (url, browser) = auth::start(&state, provider, None).await?;
    Ok((
        [(
            header::SET_COOKIE,
            set_cookie(&state, "swartz_oauth", &browser, 600),
        )],
        Redirect::temporary(&url),
    )
        .into_response())
}

/// The settings page navigates only after a successful, same-origin link request.
async fn link(
    State(state): State<AppState>,
    Path(provider): Path<Provider>,
    headers: HeaderMap,
) -> Result<Response> {
    let session = link_session(&state, &headers).await?;
    let (url, browser) = auth::start(&state, provider, Some(session)).await?;
    Ok((
        [(
            header::SET_COOKIE,
            set_cookie(&state, "swartz_oauth", &browser, 600),
        )],
        Json(json!({"url":url})),
    )
        .into_response())
}

/// OAuth query values are never trusted as identity or logged.
#[derive(Deserialize)]
struct Callback {
    /// Omitted on cancellation; the matching attempt is consumed either way.
    code: Option<String>,
    /// Random nonce checked together with the browser binding and issuer.
    state: Option<String>,
}

/// Finish sign-in or linking, returning only fixed local destinations and safe error codes.
async fn callback(
    State(state): State<AppState>,
    Path(provider): Path<Provider>,
    headers: HeaderMap,
    Query(input): Query<Callback>,
) -> Response {
    let attempt = match (input.state, cookie(&headers, "swartz_oauth")) {
        (Some(nonce), Some(browser)) => {
            auth::consume(&state, provider, &nonce, &browser).await.ok()
        }
        _ => None,
    };
    let linking = attempt.as_ref().is_some_and(|a| a.link.is_some());
    let result = match (attempt, input.code) {
        (Some(attempt), Some(code)) => {
            auth::finish(&state, attempt, &code, session_hash(&headers)).await
        }
        _ => Err(Error::Unauthorized),
    };
    let mut response = match result {
        Ok(Completion::SignedIn(token)) => (
            [(
                header::SET_COOKIE,
                set_cookie(&state, "swartz_session", &token, 30 * 24 * 3600),
            )],
            Redirect::to("/chat/"),
        )
            .into_response(),
        Ok(Completion::Linked) => Redirect::to("/settings/?link=success").into_response(),
        Ok(Completion::MergeRequired) => Redirect::to("/settings/?link=merge").into_response(),
        Err(_) if linking => Redirect::to("/settings/?link=failed").into_response(),
        Err(_) => Redirect::to("/?error=login_failed").into_response(),
    };
    clear_cookie(&state, &mut response, "swartz_oauth");
    response
}

/// Request one code without testing whether the mailbox belongs to an existing account.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Mailbox {
    /// One bare mailbox; delivery names and lists are rejected.
    email: String,
}

/// The response gives only a browser cookie and no indication of any matching account.
async fn send_code(state: &AppState, address: &str, link: Option<Vec<u8>>) -> Result<Response> {
    let browser = email::request(state, address, link).await?;
    Ok((
        [(
            header::SET_COOKIE,
            set_cookie(state, "swartz_code", &browser, 600),
        )],
        Json(json!({"ok":true})),
    )
        .into_response())
}

/// Start a registration or login through the same address verification flow.
async fn request_code(
    State(state): State<AppState>,
    Json(body): Json<Mailbox>,
) -> Result<Response> {
    send_code(&state, &body.email, None).await
}

/// Start an explicit mailbox link bound to the current sign-in session.
async fn link_email(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Mailbox>,
) -> Result<Response> {
    let hash = link_session(&state, &headers).await?;
    send_code(&state, &body.email, Some(hash)).await
}

/// A code is valid only for its address and the initiating browser.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Proof {
    /// Same mailbox the code was sent to.
    email: String,
    /// Six digits as a string to preserve leading zeroes; never logged.
    code: String,
    /// The form submitting this proof must match the stored intent, even across tabs.
    linking: bool,
}

/// Complete the stored action. A link never changes the browser's active account.
async fn verify(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Proof>,
) -> Result<Response> {
    let browser = cookie(&headers, "swartz_code").ok_or(Error::Invalid("invalid_code"))?;
    let result = email::confirm(
        &state,
        &body.email,
        &browser,
        body.code.trim(),
        body.linking,
        session_hash(&headers),
    )
    .await?;
    let mut response = match result {
        Completion::SignedIn(token) => (
            [(
                header::SET_COOKIE,
                set_cookie(&state, "swartz_session", &token, 30 * 24 * 3600),
            )],
            Json(json!({"linked":false})),
        )
            .into_response(),
        Completion::Linked => Json(json!({"linked":true})).into_response(),
        Completion::MergeRequired => Json(json!({"linked":false,"merge":true})).into_response(),
    };
    clear_cookie(&state, &mut response, "swartz_code");
    Ok(response)
}

/// The redirect carries no account, grant or decision. Fetch the review from the live session.
async fn merge_preview(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>> {
    let hash = link_session(&state, &headers).await?;
    Ok(Json(
        storage::account_merge::preview(&state.pool, &hash).await?,
    ))
}

/// A browser can only act on the exact review it saw, never name either user.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MergeDecision {
    /// An opaque, single-use ID scoped to the initiating session.
    id: Uuid,
}

/// Only an explicit same-origin POST commits the reviewed transfer.
async fn merge(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<MergeDecision>,
) -> Result<Json<Value>> {
    let hash = session_hash(&headers).ok_or(Error::Unauthorized)?;
    account_merge::confirm(&state.pool, &state.config.encryption_key, &hash, body.id).await?;
    Ok(Json(json!({"merged":true})))
}

/// Dismiss the pending transfer without changing either account or its login methods.
async fn cancel_merge(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<MergeDecision>,
) -> Result<axum::http::StatusCode> {
    let hash = session_hash(&headers).ok_or(Error::Unauthorized)?;
    storage::account_merge::cancel(&state.pool, &hash, body.id).await?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

/// Return the current account for hydration after the static shell loads.
async fn session(State(state): State<AppState>, User(user): User) -> Result<Json<Value>> {
    Ok(Json(storage::auth::user(&state.pool, user).await?))
}

/// Revoke only this browser's session and discard its pending challenges.
async fn logout(
    State(state): State<AppState>,
    _user: User,
    headers: HeaderMap,
) -> Result<Response> {
    if let Some(hash) = session_hash(&headers) {
        storage::auth::revoke(&state.pool, &hash).await?;
    }
    let mut response = Json(json!({"ok":true})).into_response();
    for name in [
        "swartz_session",
        "swartz_oauth",
        "swartz_code",
        "swartz_desktop",
    ] {
        clear_cookie(&state, &mut response, name);
    }
    Ok(response)
}

/// Preserve existing GitHub URLs; no callback accepts a client-controlled redirect or owner ID.
pub(super) fn router(config: &crate::config::Config) -> Router<AppState> {
    let routes = Router::new()
        .route("/auth/methods", get(methods))
        .route("/session", get(session));
    // There is no external identity to pair, merge, link or log out in local mode.
    if config.single_user {
        return routes;
    }
    routes
        .route("/auth/desktop/start", post(start_desktop))
        .route(
            "/auth/desktop/{id}",
            get(preview_desktop)
                .post(decide_desktop)
                .delete(cancel_desktop),
        )
        .route("/auth/desktop/{id}/exchange", post(exchange_desktop))
        .route("/auth/email/start", post(request_code))
        .route("/auth/email/link", post(link_email))
        .route("/auth/email/verify", post(verify))
        .route(
            "/auth/merge",
            get(merge_preview).post(merge).delete(cancel_merge),
        )
        .route("/auth/{provider}/start", get(start))
        .route("/auth/{provider}/link", post(link))
        .route("/auth/{provider}/callback", get(callback))
        .route("/auth/logout", post(logout))
        .layer(axum::extract::DefaultBodyLimit::max(4096))
}
