//! Prepare model input from application settings, native Rig history and current teaching material.
//! This module owns message composition and its budget; it performs no I/O or conversation writes.

use crate::agents::profiles::tutor::preamble;
use crate::{
    config::ContextConfig,
    models::{conversations::*, projects::ProjectDetail},
    storage::conversations::user_text,
};
use rig::message::Message;
use serde_json::json;
use std::sync::Arc;

/// Current business input encoded before native history is read on the AgentHost thread.
pub(crate) struct PreparedInput {
    /// Input passed to Rig Deliver for this operation.
    pub prompt: String,
    /// Freshly loaded project facts, absent for independent chats.
    pub project_context: Option<String>,
}

/// Encode the current project and business input without loading or editing history.
pub(crate) fn prepare_input(
    request: &TutorRequest,
    project: Option<&ProjectDetail>,
) -> Result<PreparedInput, String> {
    match (&request.target, project) {
        (ConversationTarget::Unassigned { .. }, None) => {}
        (ConversationTarget::Project { project_id }, Some(project))
            if *project_id == project.project.id => {}
        _ => return Err("The project context does not match this conversation.".into()),
    }
    let project_context = project.map(|project| {
        json!({"projectContext": {
            "project": project.project,
            "goal": project.goal,
            "plan": project.plan,
            "textbook": project.textbook,
        }})
        .to_string()
    });
    let prompt = match &request.input {
        TutorInput::Question { message } => user_text(message),
        TutorInput::StartLearning => json!({
            "event": "start_learning",
            "instruction": "The learner has explicitly started learning. Offer guidance using the supplied project context and prior exchanges.",
        })
        .to_string(),
    };
    Ok(PreparedInput {
        prompt,
        project_context,
    })
}

/// Complete model input, kept only for one operation and never saved as another conversation.
pub(crate) struct PreparedContext {
    /// Agent instructions placed before all model messages.
    pub system_prompt: String,
    /// Project context override; None keeps Rig's normal history for an independent chat.
    pub history: Option<Vec<Arc<Message>>>,
    /// Current question or explicit start-learning event to deliver to Rig.
    pub prompt: String,
}

/// Compose and check the complete input before the host commits any conversation changes.
/// Byte limits count the UTF-8 JSON representation of all messages, including the system message.
pub(crate) fn prepare(
    config: &ContextConfig,
    input: PreparedInput,
    mut history: Vec<Arc<Message>>,
) -> Result<PreparedContext, String> {
    let system_prompt = preamble();
    let has_project_context = input.project_context.is_some();
    if let Some(project) = input.project_context {
        history.insert(0, Arc::new(Message::user(project)));
    }
    let messages = std::iter::once(Arc::new(Message::system(system_prompt.clone())))
        .chain(history.iter().cloned())
        .chain(std::iter::once(Arc::new(Message::user(
            input.prompt.clone(),
        ))))
        .collect::<Vec<_>>();
    let bytes = serde_json::to_vec(&messages)
        .map_err(|error| format!("Could not prepare the model context: {error}"))?
        .len();
    if messages.len() > config.max_messages || bytes > config.max_input_bytes {
        return Err(
            "This conversation exceeds the configured context limit. Your messages were kept."
                .into(),
        );
    }
    Ok(PreparedContext {
        system_prompt,
        history: has_project_context.then_some(history),
        prompt: input.prompt,
    })
}
