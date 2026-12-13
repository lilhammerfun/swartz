//! Admit a question or explicit retry from the HTTP API. A replay returns the previously
//! accepted run without dispatching another worker. Spawn only after the admission commits.
use crate::{
    AppState,
    models::{
        Error, Result,
        conversation::{RunInput, can_retry, passage_prefix},
        nonempty,
    },
    storage::{connections, conversations as store},
    workers,
};
use rig::message::Message;
use serde_json::{Value, json};
use uuid::Uuid;
/// Admit input once, snapshot context, then dispatch outside the transaction and request lifetime.
pub(super) async fn send(
    state: &AppState,
    user: Uuid,
    thread: Uuid,
    key: Uuid,
    text: &str,
    connection: Uuid,
    model: &str,
) -> Result<Uuid> {
    nonempty(text)?;
    nonempty(model)?;
    let fingerprint = json!({"text":text,"connectionId":connection,"modelId":model}).to_string();
    let mut tx = state.pool.begin().await?;
    let row = store::thread(&mut tx, user, thread, true, false).await?;
    if let Some((id, prior)) = store::duplicate(&mut tx, thread, key).await? {
        if prior != fingerprint {
            return Err(Error::Conflict("request_key_conflict"));
        }
        return Ok(id);
    }
    if store::busy(&mut tx, thread, None).await? {
        return Err(Error::Conflict("thread_busy"));
    }
    let c = connections::credential(&mut *tx, user, connection).await?;
    crate::clients::llm::validate_provider(&c.provider_id)?;
    let mut history: Vec<Value> =
        serde_json::from_value(row.inherited_messages).map_err(anyhow::Error::from)?;
    history.extend(store::history(&mut tx, thread, row.next_seq - 1).await?);
    let question = if row.next_seq == 1 {
        row.selected_text
            .map(|quote| passage_prefix(&quote) + text)
            .unwrap_or(text.to_owned())
    } else {
        text.to_owned()
    };
    let prompt = serde_json::to_value(Message::user(question)).map_err(anyhow::Error::from)?;
    let input = RunInput {
        connection_id: connection,
        provider_id: c.provider_id,
        model_id: model.to_owned(),
        history,
        prompt: prompt.clone(),
    };
    let run = Uuid::new_v4();
    let message = Uuid::new_v4();
    store::append(&mut tx, thread, message, row.next_seq, "user", prompt, None).await?;
    store::advance(
        &mut tx,
        thread,
        row.next_seq + 1,
        Some(&text.trim().chars().take(40).collect::<String>()),
    )
    .await?;
    store::admit(
        &mut tx,
        &store::Admission {
            thread,
            id: run,
            question: message,
            key,
            fingerprint: &fingerprint,
            retry: None,
            input: json!(input),
        },
    )
    .await?;
    tx.commit().await?;
    workers::conversations::spawn(state.clone(), user, thread, run, input).await;
    Ok(run)
}
/// Reuse the original question and history after a definite unanswered failure.
/// Project background is resolved afresh by the worker, as on a normal send.
pub(super) async fn retry(
    state: &AppState,
    user: Uuid,
    thread: Uuid,
    old: Uuid,
    key: Uuid,
) -> Result<Uuid> {
    let fingerprint = format!("retry:{old}");
    let mut tx = state.pool.begin().await?;
    store::thread(&mut tx, user, thread, true, false).await?;
    if let Some((id, prior)) = store::duplicate(&mut tx, thread, key).await? {
        if prior != fingerprint {
            return Err(Error::Conflict("request_key_conflict"));
        }
        return Ok(id);
    }
    let original = store::run(&mut tx, thread, old).await?;
    if !can_retry(
        &original.status,
        original.answer_generated,
        store::busy(&mut tx, thread, Some(original.user_message_id)).await?,
    ) {
        return Err(Error::Conflict("retry_not_allowed"));
    }
    let input: RunInput =
        serde_json::from_value(original.request_snapshot.clone()).map_err(anyhow::Error::from)?;
    connections::credential(&mut *tx, user, input.connection_id).await?;
    let id = Uuid::new_v4();
    store::admit(
        &mut tx,
        &store::Admission {
            thread,
            id,
            question: original.user_message_id,
            key,
            fingerprint: &fingerprint,
            retry: Some(old),
            input: original.request_snapshot,
        },
    )
    .await?;
    tx.commit().await?;
    workers::conversations::spawn(state.clone(), user, thread, id, input).await;
    Ok(id)
}
