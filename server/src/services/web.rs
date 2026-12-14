//! Resolve web access from the active model and the account's own connections.
use crate::{
    AppState,
    clients::{llm, web::WebKey},
    models::{Error, Result, conversation::RunInput, web::WebConnection},
    services::connections,
    storage::{connections::Credential, web},
};
use sqlx::PgExecutor;
use uuid::Uuid;

/// Only direct DeepSeek credentials belong on the official search and fetch endpoints.
pub(crate) async fn resolve(
    db: impl PgExecutor<'_>,
    user: Uuid,
    model: &Credential,
    connection: Uuid,
) -> Result<Option<WebConnection>> {
    if model.provider_id == "deepseek" && model.base_url.is_none() {
        return Ok(Some(WebConnection::DeepSeek(connection)));
    }
    Ok(web::settings(db, user).await?.selected())
}

/// Encrypt the secret for this owner and this key version; only the suffix is shown later.
pub(crate) async fn save_tavily(state: &AppState, owner: Uuid, key: &str) -> Result<()> {
    let key = key.trim();
    if key.is_empty() || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(Error::Invalid("tavily_key_required"));
    }
    let id = Uuid::new_v4();
    let encrypted = connections::seal(&state.config.encryption_key, owner, id, key)?;
    web::save_tavily(
        &state.pool,
        owner,
        id,
        &encrypted,
        &connections::suffix(key),
    )
    .await
}

/// Resolve secrets only for runs with web tools. Never switch providers when replaying an older run.
pub(crate) async fn key(
    state: &AppState,
    user: Uuid,
    input: &RunInput,
    model: &llm::Connection,
) -> Result<Option<WebKey>> {
    for_model(state, user, input.connection_id, &input.options, model).await
}

/// Reuse the source turn's granted web capability for an editor without
/// constructing a fictitious conversation or copying its private transcript.
pub(crate) async fn for_model(
    state: &AppState,
    user: Uuid,
    connection_id: Uuid,
    options: &crate::models::conversation::RunOptions,
    model: &llm::Connection,
) -> Result<Option<WebKey>> {
    if !options.web {
        return Ok(None);
    }
    let connection = options
        .web_connection
        .ok_or(Error::Invalid("web_unavailable"))?;
    let key = match connection {
        WebConnection::DeepSeek(id) => {
            let separate;
            let search = if connection_id == id {
                model
            } else {
                if web::settings(&state.pool, user).await?.selected() != Some(connection) {
                    return Err(Error::Invalid("web_unavailable"));
                }
                separate = connections::load(state, user, id).await?;
                &separate
            };
            // Recheck the exact credential we will send, even if the URL changed after admission.
            if search.provider_id != "deepseek" || search.base_url.is_some() {
                return Err(Error::Invalid("web_unavailable"));
            }
            WebKey::DeepSeek(search.key.clone())
        }
        WebConnection::Tavily(id) => {
            let sealed = web::tavily_key(&state.pool, user, id).await?;
            WebKey::Tavily(connections::open(
                &state.config.encryption_key,
                user,
                id,
                &sealed,
            )?)
        }
    };
    Ok(Some(key))
}
