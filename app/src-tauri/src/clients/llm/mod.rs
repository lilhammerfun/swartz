//! Connect to LLM providers and adapt their configured models to Rig ECS connections.

use reqwest::{Client, Url, redirect::Policy};
use rig::{DynModel, http_client::ReqwestClient, operation::Completion};
use serde_json::{Value, json};
use std::time::Duration;

use crate::models::model::{ApiFormat, ModelConfig, ModelRequestOptions};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(90);

pub(crate) struct ModelConnection {
    pub(crate) config: ModelConfig,
    client: ReqwestClient,
}

impl ModelConnection {
    /// Build a model using this settings snapshot and shared HTTP pool; reject invalid model IDs.
    pub(crate) fn completion_model(
        &self,
        model: Option<&str>,
    ) -> Result<DynModel<Completion>, String> {
        let model = model.unwrap_or(&self.config.model).trim();
        if model.is_empty() || model.len() > 256 {
            return Err("Enter a model ID.".into());
        }
        match self.config.api_format {
            ApiFormat::OpenaiResponses => {
                let provider =
                    rig::providers::openai::OpenAIConfig::new(self.config.api_key.clone())
                        .with_base_url(self.config.base_url.clone());
                Ok(provider
                    .connect(self.client.clone())
                    .responses(model)
                    .erase())
            }
        }
    }

    /// Translate per-run reasoning options and disable provider-side conversation storage.
    pub(crate) fn additional_params(&self, options: &ModelRequestOptions) -> Value {
        let mut params = json!({"store": false});
        if let Some(effort) = &options.reasoning_effort {
            params["reasoning"] = json!({"effort": effort, "summary": "auto"});
        }
        params
    }
    /// Adapt the existing provider connection to ECS while keeping endpoint and credential ownership here.
    pub(crate) fn ecs_connection(
        &self,
        options: &ModelRequestOptions,
    ) -> Result<rig_ecs::model::Connection, String> {
        use rig::{
            catalog::{Catalog, ModelSpec},
            providers::registry::ProviderId,
            serve::{ErasedHandler, adapters::ModelAdapter},
        };
        let id = options.model().unwrap_or(&self.config.model);
        let spec = match Catalog::builtin().resolve(&format!("openai/{id}")) {
            Ok(model) => model.shared(),
            Err(_) => std::sync::Arc::new(ModelSpec::new(
                ProviderId::resolve("openai").map_err(|e| e.to_string())?,
                id,
            )),
        };
        let model = self.completion_model(options.model())?;
        let handler = ErasedHandler::new(ModelAdapter::<Completion>::new(spec.reference(), model));
        Ok(rig_ecs::model::Connection {
            spec,
            handler: rig_ecs::effects::Handler(handler),
        })
    }

    /// Validate the endpoint and create the snapshot's HTTP pool with existing timeout and redirect rules.
    pub(crate) fn new(mut config: ModelConfig) -> Result<Self, String> {
        config.base_url = normalize_base(&config.base_url)?;
        let client = Client::builder()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(15))
            .timeout(REQUEST_TIMEOUT)
            .build()
            .map_err(|_| "Unable to initialize the model connection.".to_string())?;
        Ok(Self {
            config,
            client: ReqwestClient::from(client),
        })
    }
}

/// Normalize the endpoint, rejecting remote plain HTTP and credentials embedded in the URL.
pub(crate) fn normalize_base(base: &str) -> Result<String, String> {
    let url = Url::parse(base.trim()).map_err(|_| "Enter a valid API base URL.".to_string())?;
    let local = matches!(
        url.host_str(),
        Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
    );
    if (url.scheme() != "https" && !(url.scheme() == "http" && local))
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(
            "Use an HTTPS base URL, or HTTP for a local model. Keep credentials out of the URL."
                .into(),
        );
    }
    Ok(url.as_str().trim_end_matches('/').to_string())
}

/// Identify local endpoints where configuration permits a model without an API key.
pub(crate) fn is_local(base: &str) -> bool {
    Url::parse(base)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .is_some_and(|host| matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]" | "::1"))
}

#[cfg(test)]
impl ModelConnection {
    /// Create an explicit connection for local protocol tests without reading user credentials.
    pub(crate) fn for_test(base_url: String) -> std::sync::Arc<Self> {
        std::sync::Arc::new(
            Self::new(ModelConfig {
                api_format: ApiFormat::OpenaiResponses,
                base_url,
                model: "test-model".into(),
                api_key: "test-key".into(),
            })
            .unwrap(),
        )
    }
}

#[cfg(test)]
mod tests;
