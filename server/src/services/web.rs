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
use serde_json::json;
use sqlx::PgExecutor;
use uuid::Uuid;

/// Provider-side search must coexist with the agent's local functions.
/// A missing model ID means the caller is listing connection capabilities.
fn hosted(provider: &str, model: Option<&str>) -> Option<Access> {
    match provider {
        "openai"
            if model.is_none_or(|m| {
                !m.starts_with("gpt-4.1-nano")
                    && !m.starts_with("gpt-5-nano")
                    && !m.starts_with("o1")
                    && !m.starts_with("o3-mini")
            }) =>
        {
            Some(Access::OpenAi)
        }
        "anthropic" => Some(Access::Claude),
        "gcp.gemini"
            if model.is_none_or(|m| m.starts_with("gemini-3") || m.starts_with("gemini-4")) =>
        {
            Some(Access::Gemini)
        }
        "xai" if model.is_none_or(|m| m.starts_with("grok-4")) => Some(Access::Grok),
        _ => None,
    }
}

/// Both admission and execution honor the same source. A gateway cannot use
/// its key on the original provider's endpoints.
fn source(
    settings: web::Settings,
    provider: &str,
    model: Option<&str>,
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
    hosted(provider, model).map(|_| WebConnection::Native(id))
}

/// Resolve the account preference within the caller's transaction.
pub(crate) async fn resolve(
    db: impl PgExecutor<'_>,
    user: Uuid,
    model: &Credential,
    connection: Uuid,
    model_id: Option<&str>,
) -> Result<Option<WebConnection>> {
    Ok(source(
        web::settings(db, user).await?,
        &model.provider_id,
        model_id,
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
    /// Responses API with structured web search results.
    OpenAi,
    /// Anthropic Messages with a versioned server tool.
    Claude,
    /// Google Search grounding in GenerateContent.
    Gemini,
    /// xAI Responses with web search.
    Grok,
    /// Swartz calls the current DeepSeek provider or the chosen Tavily service.
    Tools(WebKey),
}

impl Access {
    /// Register exactly one search path. All paths can inspect a public source
    /// page without provisioning a second search service.
    pub fn attach(self, builder: AgentBuilder, state: &AppState, textbook: bool) -> AgentBuilder {
        let search = ProviderToolDefinition::new("web_search");
        let builder = match self {
            Self::OpenAi if textbook => {
                use rig::providers::openai::extension::{Include, OpenAiOptions};
                let search = search
                    .with_config("search_content_types", json!(["image", "text"]))
                    .with_config("image_settings", json!({"caption":true,"max_results":3}));
                // Tool arguments have no output_text annotations. A saved
                // lesson must remain readable outside the Responses session.
                builder.provider_tool(search)
                    .provider_option(OpenAiOptions::default().include([Include::WebSearchCallResults]))
                    .append_preamble(
                        "The reader sees only the Markdown in final_result. Cite a consulted page directly beside the claim as [descriptive title](https://...) using its actual URL. Internal search references and citation tokens do not work in a book."
                    )
            }
            Self::OpenAi => builder.provider_tool(search),
            Self::Claude => builder.provider_tool(
                ProviderToolDefinition::new("web_search_20250305")
                    .with_config("name", json!("web_search")),
            ),
            // GenerateContent uses a keyed object instead of a type tag.
            Self::Gemini => builder.additional_params(json!({
                "tools": [{"googleSearch": {}}],
                "toolConfig": {"includeServerSideToolInvocations": true}
            })),
            Self::Grok => {
                builder.provider_tool(search.with_config("enable_image_search", json!(textbook)))
            }
            Self::Tools(key) => {
                return builder
                    .tool(WebSearch::new(state.http.clone(), key.clone()))
                    .tool(WebFetch::new(state, Some(key)));
            }
        };
        builder.tool(WebFetch::new(state, None))
    }
}

/// Resolve secrets only for runs with web tools. Never switch providers when replaying an older run.
pub(crate) async fn access(
    state: &AppState,
    user: Uuid,
    input: &RunInput,
    model: &llm::Connection,
) -> Result<Option<Access>> {
    for_model(
        state,
        user,
        input.connection_id,
        &input.options,
        model,
        &input.model_id,
    )
    .await
}

/// Reuse the source turn's granted web capability for an editor without
/// constructing a fictitious conversation or copying its private transcript.
pub(crate) async fn for_model(
    state: &AppState,
    user: Uuid,
    connection_id: Uuid,
    options: &crate::models::conversation::RunOptions,
    model: &llm::Connection,
    model_id: &str,
) -> Result<Option<Access>> {
    if !options.web {
        return Ok(None);
    }
    let connection = options
        .web_connection
        .ok_or(Error::Invalid("web_unavailable"))?;
    let model_id = Some(model_id);
    if source(
        web::settings(&state.pool, user).await?,
        &model.provider_id,
        model_id,
        model.base_url.is_none(),
        connection_id,
    ) != Some(connection)
    {
        return Err(Error::Invalid("web_unavailable"));
    }
    let key = match connection {
        WebConnection::Native(_) => {
            return hosted(&model.provider_id, model_id)
                .map(Some)
                .ok_or(Error::Invalid("web_unavailable"));
        }
        // The source check above binds both provider and ID to this direct connection.
        WebConnection::DeepSeek(_) => WebKey::DeepSeek(model.key.clone()),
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
