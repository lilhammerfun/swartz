//! Resolve web access from the active model and the account's own connections.
use crate::{
    AppState,
    clients::{
        llm,
        web::{WebFetch, WebKey, WebSearch},
    },
    models::{Error, Result, conversation::RunInput, web::WebConnection},
    services::connections,
    storage::{connections::Credential, web},
};
use rig::{AgentBuilder, completion::ProviderToolDefinition};
use sqlx::PgExecutor;
use uuid::Uuid;

/// Provider-hosted tools run inside the model request, without a separate credential.
fn hosted(provider: &str) -> Option<ProviderToolDefinition> {
    match provider {
        "openai" => Some(ProviderToolDefinition::new("web_search")),
        "anthropic" => Some(
            ProviderToolDefinition::new("web_search_20250305")
                .with_config("name", serde_json::json!("web_search")),
        ),
        _ => None,
    }
}

/// Both admission and execution honor the same source. A gateway cannot use
/// its key on the original provider's endpoints.
fn source(
    settings: web::Settings,
    provider: &str,
    direct: bool,
    id: Uuid,
) -> Option<WebConnection> {
    if !settings.model_search {
        return settings.selected();
    }
    if !direct {
        return None;
    }
    if provider == "deepseek" {
        return Some(WebConnection::DeepSeek(id));
    }
    hosted(provider).map(|_| WebConnection::Native(id))
}

/// Resolve the account preference within the caller's transaction.
pub(crate) async fn resolve(
    db: impl PgExecutor<'_>,
    user: Uuid,
    model: &Credential,
    connection: Uuid,
) -> Result<Option<WebConnection>> {
    Ok(source(
        web::settings(db, user).await?,
        &model.provider_id,
        model.base_url.is_none(),
        connection,
    ))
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

/// A run uses exactly one search implementation.
pub(crate) enum Access {
    /// The model service executes the search itself.
    Hosted(ProviderToolDefinition),
    /// Swartz calls a search and page-reading API.
    Tools(WebKey),
}

impl Access {
    /// Keep chat and textbook tool registration identical.
    pub fn attach(self, builder: AgentBuilder, state: &AppState) -> AgentBuilder {
        match self {
            Self::Hosted(tool) => builder.provider_tool(tool),
            Self::Tools(key) => builder
                .tool(WebSearch::new(state.http.clone(), key.clone()))
                .tool(WebFetch::new(state, key)),
        }
    }
}

/// Resolve secrets only for runs with web tools. Never switch providers when replaying an older run.
pub(crate) async fn access(
    state: &AppState,
    user: Uuid,
    input: &RunInput,
    model: &llm::Connection,
) -> Result<Option<Access>> {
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
) -> Result<Option<Access>> {
    if !options.web {
        return Ok(None);
    }
    let connection = options
        .web_connection
        .ok_or(Error::Invalid("web_unavailable"))?;
    if source(
        web::settings(&state.pool, user).await?,
        &model.provider_id,
        model.base_url.is_none(),
        connection_id,
    ) != Some(connection)
    {
        return Err(Error::Invalid("web_unavailable"));
    }
    let key = match connection {
        WebConnection::Native(_) => {
            return hosted(&model.provider_id)
                .map(|tool| Some(Access::Hosted(tool)))
                .ok_or(Error::Invalid("web_unavailable"));
        }
        WebConnection::DeepSeek(id) => {
            let separate;
            let search = if connection_id == id {
                model
            } else {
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
    Ok(Some(Access::Tools(key)))
}
