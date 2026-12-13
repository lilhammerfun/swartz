//! Execute one conversation turn with the account's current credential and project context.
//! The worker owns cancellation and progress delivery. Generation never schedules another attempt.
use crate::{
    AppState,
    clients::llm,
    models::conversation::{Outcome, RunInput},
    services::connections,
    storage,
};
use futures::StreamExt;
use rig::{
    agent::MultiTurnStreamItem,
    streaming::{Item, StreamEvent},
};
use std::time::Instant;
use uuid::Uuid;

/// Resolve the selected connection and drive Rig once. Partial text remains available to the
/// task owner if it cancels this future before a final transcript arrives.
pub(crate) async fn generate(
    state: &AppState,
    user: Uuid,
    thread: Uuid,
    id: Uuid,
    input: &RunInput,
    output: &mut Outcome,
    mut progress: impl FnMut(&str, i64),
) {
    let key = match connections::key(state, user, input.connection_id, &input.provider_id).await {
        Ok(key) => key,
        Err(_) => {
            output.error = Some("connection_unavailable".into());
            output.generated = Some(false);
            return;
        }
    };
    // Read at execution time, including retries; never add mutable background to saved message history.
    let background = match storage::projects::background(&state.pool, user, thread).await {
        Ok(background) => background,
        Err(_) => {
            output.error = Some("storage_unavailable".into());
            output.generated = Some(false);
            return;
        }
    };
    let mut stream = match llm::stream(
        input,
        background.as_deref(),
        key,
        state.model_transport.clone(),
    ) {
        Ok(s) => s,
        Err(_) => {
            output.error = Some("unsupported_model".into());
            output.generated = Some(false);
            return;
        }
    };

    let mut revision = 0;
    let mut saved = Instant::now();
    let mut final_seen = false;
    while let Some(item) = stream.next().await {
        match item {
            Ok(MultiTurnStreamItem::StreamAssistantItem(Item::Event(StreamEvent::Text {
                text,
                ..
            }))) => {
                output.text.push_str(&text);
                output.generated = Some(true);
                revision += 1;
                progress(&output.text, revision);
                // Persist partial text at most once per second, without delaying live updates on failure.
                if saved.elapsed().as_secs() >= 1 {
                    if storage::conversations::progress(&state.pool, id, &output.text, revision)
                        .await
                        .is_err()
                    {
                        tracing::warn!(run_id=%id, "Could not save stream progress");
                    }
                    saved = Instant::now();
                }
            }
            Ok(MultiTurnStreamItem::FinalResponse(response)) => {
                output.text = response.output();
                output.messages = response.messages;
                output.generated = Some(true);
                final_seen = true;
            }
            Err(error) => {
                // An unknown transport outcome must not be treated as a rejected prompt.
                if output.generated.is_none() && llm::definitely_rejected(&error) {
                    output.generated = Some(false);
                }
                output.error = Some("provider_error".into());
                return;
            }
            _ => {}
        }
    }
    if !final_seen {
        output.error = Some("stream_interrupted".into());
    }
}
