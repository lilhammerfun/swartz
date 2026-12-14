//! Public projections and write-only inputs for account-level web access.
use crate::{AppState, middleware::User, models::Result, services, storage::web};
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{delete, get},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

/// Select a personal credential for models other than DeepSeek.
#[derive(Deserialize)]
#[serde(
    tag = "provider",
    rename_all = "lowercase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Selection {
    /// Disable use by other models without deleting any saved credential.
    None,
    /// Refer to an existing, owned connection. Never copy the model key.
    DeepSeek { connection_id: Uuid },
    /// An omitted key reselects the previously saved Tavily credential.
    Tavily { api_key: Option<String> },
}

/// Report the current selection and a masked hint even if the saved key is inactive.
async fn read(State(state): State<AppState>, User(user): User) -> Result<Json<Value>> {
    let settings = web::settings(&state.pool, user).await?;
    Ok(Json(
        json!({"selected": settings.selected(), "tavilyKeySuffix":settings.tavily_key_suffix}),
    ))
}

/// Save the selected provider with no secret in the response.
async fn save(
    State(state): State<AppState>,
    User(user): User,
    Json(input): Json<Selection>,
) -> Result<StatusCode> {
    match input {
        Selection::None => web::disable(&state.pool, user).await?,
        Selection::DeepSeek { connection_id } => {
            web::select_deepseek(&state.pool, user, connection_id).await?
        }
        Selection::Tavily { api_key: Some(key) } => {
            services::web::save_tavily(&state, user, &key).await?
        }
        Selection::Tavily { api_key: None } => web::select_tavily(&state.pool, user).await?,
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Remove the encrypted personal key, including its use by pending web requests.
async fn forget(State(state): State<AppState>, User(user): User) -> Result<StatusCode> {
    web::delete_tavily(&state.pool, user).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Register authenticated, same-origin preferences separately from model-provider credentials.
pub(crate) fn router() -> Router<AppState> {
    Router::new()
        .route("/web-settings", get(read).put(save))
        .route("/web-settings/tavily", delete(forget))
}
