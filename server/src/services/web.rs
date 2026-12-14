//! Resolve opt-in web access from the active model and the account's own connections.
use crate::{
    AppState,
    clients::web::WebKey,
    models::{Error, Result, conversation::RunInput, web::WebConnection},
    services::connections,
    storage::web,
};
use sqlx::PgExecutor;
use uuid::Uuid;

/// DeepSeek always uses the actual chat connection, even if another provider is set for other models.
pub(crate) async fn resolve(
    db: impl PgExecutor<'_>,
    user: Uuid,
    provider: &str,
    connection: Uuid,
) -> Result<Option<WebConnection>> {
    if provider == "deepseek" {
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

/// Resolve secrets only for opted-in turns. Never switch providers when replaying an older run.
pub(crate) async fn key(
    state: &AppState,
    user: Uuid,
    input: &RunInput,
    model_key: &str,
) -> Result<Option<WebKey>> {
    if !input.options.web {
        return Ok(None);
    }
    let connection = input
        .options
        .web_connection
        .ok_or(Error::Invalid("web_unavailable"))?;
    let key = match connection {
        WebConnection::DeepSeek(id)
            if input.provider_id == "deepseek" && input.connection_id == id =>
        {
            WebKey::DeepSeek(model_key.to_owned())
        }
        WebConnection::DeepSeek(id) => {
            if web::settings(&state.pool, user).await?.selected() != Some(connection) {
                return Err(Error::Invalid("web_unavailable"));
            }
            WebKey::DeepSeek(connections::key(state, user, id, "deepseek").await?)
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
