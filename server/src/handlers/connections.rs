//! Model catalog and connection management HTTP endpoints with write-only API keys.
use crate::middleware::User;
use crate::{
    AppState,
    clients::llm,
    models::{Error, Result},
    services::connections,
    storage,
};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// Create a credential connection with a write-only secret and an optional display label.
struct Create {
    /// Rig catalog provider ID supporting API-key authentication.
    pub provider_id: String,
    /// Display label; omission uses the provider name.
    pub label: Option<String>,
    /// Optional HTTPS API root, including any path prefix required by a gateway.
    pub base_url: Option<String>,
    /// Write-only API key, encrypted at rest and excluded from responses and logs.
    pub api_key: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
/// Update only supplied fields; an omitted secret preserves the saved credential.
struct Update {
    /// Display label; omission preserves the saved value.
    pub label: Option<String>,
    /// Omit to keep the destination or send an empty string to restore the provider default.
    pub base_url: Option<String>,
    /// Write-only API key, encrypted at rest and excluded from responses and logs.
    pub api_key: Option<String>,
}
/// Return registered API-key providers from Rig's catalog, not an application-maintained model list.
async fn providers(State(s): State<AppState>, _user: User) -> Json<Value> {
    Json(json!({"items":llm::providers(&s.catalog.borrow())}))
}
/// Return only masked connection summaries.
async fn list(State(s): State<AppState>, User(u): User) -> Result<Json<Value>> {
    Ok(Json(
        json!({"items":storage::connections::list(&s.pool,u).await?,
            "defaultModel":storage::connections::default_model(&s.pool,u).await?}),
    ))
}
/// Persist a new user-owned key and return its public identity.
async fn create(
    State(s): State<AppState>,
    User(u): User,
    Json(input): Json<Create>,
) -> Result<(StatusCode, Json<Value>)> {
    let id = connections::create(
        &s,
        u,
        &input.provider_id,
        input.label.as_deref(),
        input.base_url.as_deref(),
        &input.api_key,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({"id":id}))))
}
/// Replace credentials without returning them in the response.
async fn update(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(input): Json<Update>,
) -> Result<StatusCode> {
    connections::update(
        &s,
        u,
        id,
        input.label.as_deref(),
        input.base_url.as_deref(),
        input.api_key.as_deref(),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
/// Display preferences do not change which models may execute.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Visibility {
    /// Null follows catalog updates, while [] hides all models.
    model_ids: Option<Vec<String>>,
}

/// Replace the owner's picker selection independently of credential edits.
async fn visible_models(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(input): Json<Visibility>,
) -> Result<StatusCode> {
    storage::connections::set_visible_models(&s.pool, u, id, input.model_ids.as_deref()).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Remove a connection; saved learning content remains accessible.
async fn delete(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<StatusCode> {
    storage::connections::delete(&s.pool, u, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
/// Return catalog choices for the owned connection, without claiming account entitlement.
async fn capabilities(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    let c = storage::connections::credential(&s.pool, u, id).await?;
    llm::validate_provider(&c.provider_id).map_err(|_| Error::Invalid("unsupported_provider"))?;
    let mut tools = vec!["note_search", "note_read", "subagent"];
    if s.config.terminal_image.is_some() {
        tools.push("bash");
    }
    let web = crate::services::web::resolve(&s.pool, u, &c, id).await?;
    if matches!(web, Some(crate::models::web::WebConnection::Native(_))) {
        tools.push("web_search");
    } else if web.is_some() {
        tools.extend(["web_search", "web_fetch"]);
    }
    Ok(Json(
        json!({"models":llm::models(&s.catalog.borrow(), &c.provider_id),"tools":tools,"webConnection":web}),
    ))
}

/// A user-selected chat model, including IDs only known to their gateway.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelId {
    /// Native ID on the connection identified by the request path.
    model_id: String,
}

/// Set the account's route for new chats without changing existing threads.
async fn default_model(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(input): Json<ModelId>,
) -> Result<StatusCode> {
    let model = input.model_id.trim();
    crate::models::nonempty(model)?;
    storage::connections::set_default_model(&s.pool, u, id, model).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// An explicit test uses the saved endpoint and key only. It never creates a thread.
async fn test_connection(
    State(s): State<AppState>,
    User(u): User,
    Path(id): Path<Uuid>,
    Json(input): Json<ModelId>,
) -> Result<StatusCode> {
    let model = input.model_id.trim();
    crate::models::nonempty(model)?;
    let connection = connections::load(&s, u, id).await?;
    let meter = crate::storage::usage::Meter::new(
        &s.pool,
        u,
        None,
        Uuid::new_v4(),
        "probe",
        &connection.provider_id,
        model,
    );
    llm::test_connection(connection, model, s.model_transport, meter).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Register the connections endpoints before the application adds shared API middleware.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/model-providers", axum::routing::get(providers))
        .route("/model-connections", axum::routing::get(list).post(create))
        .route(
            "/model-connections/{id}/default-model",
            axum::routing::put(default_model),
        )
        .route(
            "/model-connections/{id}/visible-models",
            axum::routing::put(visible_models),
        )
        .route(
            "/model-connections/{id}/test",
            axum::routing::post(test_connection),
        )
        .route(
            "/model-connections/{id}",
            axum::routing::patch(update).delete(delete),
        )
        .route(
            "/model-connections/{id}/capabilities",
            axum::routing::get(capabilities),
        )
}
