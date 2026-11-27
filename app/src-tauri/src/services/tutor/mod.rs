//! Load existing model and project dependencies and submit teaching operations to the in-process ECS thread.
//! Tauri holds only a thread handle; Rig owns execution, retries, stopping and session logs.

use crate::agents::{AgentHost, WindowLifetime, profiles::tutor::context};
pub(crate) use crate::agents::{EventSink, TutorEvent, TutorResult};
use crate::{
    clients::llm::ModelConnection, config::ContextConfig, models::conversations::*,
    services::model::ModelService, storage::projects::ProjectStore,
};
use std::{path::PathBuf, sync::Arc};

pub(crate) use crate::models::conversations::TutorRequest;

/// Desktop business service containing dependencies and a shareable handle, never a shared Bevy App.
pub(crate) struct TutorService {
    /// Existing entry point for user settings and system credentials.
    model: Arc<ModelService>,
    /// Storage of the current project, goal, plan and textbook.
    projects: Arc<ProjectStore>,
    /// Message handle for the thread that owns ECS.
    agent_host: AgentHost,
}

impl TutorService {
    /// Start one in-process thread during desktop setup using the host-provided session directory.
    pub(crate) fn new(
        model: Arc<ModelService>,
        projects: Arc<ProjectStore>,
        root: PathBuf,
        context_config: ContextConfig,
    ) -> Result<Self, String> {
        Ok(Self {
            model,
            projects,
            agent_host: AgentHost::new(root, context_config)?,
        })
    }

    /// Load business dependencies and submit only this input; IPC never supplies history.
    pub(crate) async fn run(
        &self,
        owner: &str,
        request: TutorRequest,
        events: EventSink,
    ) -> Result<TutorResult, String> {
        request.validate()?;
        let owner = self.agent_host.window_lifetime(owner)?;
        let connection = self.model.connection().await?;
        self.run_with(owner, request, events, connection).await
    }

    /// Execute using a fixed configuration snapshot; tests and normal callers share the same ECS path.
    async fn run_with(
        &self,
        owner: WindowLifetime,
        request: TutorRequest,
        events: EventSink,
        connection: Arc<ModelConnection>,
    ) -> Result<TutorResult, String> {
        let project = match &request.target {
            ConversationTarget::Project { project_id } => {
                let store = self.projects.clone();
                let id = project_id.clone();
                Some(
                    tokio::task::spawn_blocking(move || store.get(&id))
                        .await
                        .map_err(|_| "Could not read project context.")??,
                )
            }
            ConversationTarget::Unassigned { .. } => None,
        };
        let input = context::prepare_input(&request, project.as_ref())?;
        let model = connection.ecs_connection(&request.options)?;
        let options = connection.additional_params(&request.options);
        self.agent_host
            .run(owner, request, input, model, options, events)
            .await
    }

    /// Restore native chats and optionally import legacy records, skipping identities already present.
    pub(crate) async fn conversations(
        &self,
        legacy: Option<ChatSnapshot>,
    ) -> Result<Vec<ChatSession>, String> {
        self.agent_host.conversations(legacy).await
    }

    /// Create an empty project chat or return its existing record.
    pub(crate) async fn create(&self, input: CreateChat) -> Result<ChatSession, String> {
        self.agent_host.create(input).await
    }

    /// Stop the specified attempt from its submitting window without cancelling another window's work.
    pub(crate) async fn cancel(&self, owner: &str, request_id: &str) -> Result<bool, String> {
        self.agent_host
            .cancel(owner.to_owned(), request_id.to_owned())
            .await
    }

    /// Stop a reloaded or destroyed WebView's work while preserving native chat records.
    pub(crate) fn cancel_owner(&self, owner: &str) {
        self.agent_host.cancel_owner(owner.to_owned());
    }

    /// On application exit, wait for the kernel to stop and flush its final frame.
    pub(crate) fn shutdown(&self) {
        self.agent_host.shutdown();
    }
}

impl TutorRequest {
    /// Validate identity, user role and quoted-project ownership at the input's business boundary.
    pub(crate) fn validate(&self) -> Result<(), String> {
        crate::storage::conversations::validate_id(&self.session_id)?;
        if self.request_id.trim().is_empty() {
            return Err("The attempt must have an identity.".into());
        }
        match &self.target {
            ConversationTarget::Unassigned { conversation_id }
                if *conversation_id != self.session_id =>
            {
                return Err("The conversation target does not match its ID.".into());
            }
            ConversationTarget::Project { project_id } if project_id.trim().is_empty() => {
                return Err("The project must have an identity.".into());
            }
            _ => {}
        }
        if matches!(self.input, TutorInput::StartLearning)
            && !matches!(self.target, ConversationTarget::Project { .. })
        {
            return Err("Start learning requires a project.".into());
        }
        if let TutorInput::Question { message } = &self.input {
            if message.id.is_empty() {
                return Err("The question must have an identity.".into());
            }
            message.validate_question()?;
            if let Some(passage) = &message.passage
                && (!matches!(&self.target, ConversationTarget::Project { project_id } if *project_id == passage.book_id)
                    || passage.version == 0
                    || passage.quote.trim().is_empty())
            {
                return Err(
                    "The quoted passage belongs to a different project or has no original text."
                        .into(),
                );
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
