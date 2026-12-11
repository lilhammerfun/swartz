//! Coordinate conversation transactions, immutable branching and one active run per thread.
use crate::{
    AppState,
    models::{
        Error, Result,
        conversation::{Outcome, RunInput, can_retry},
        nonempty,
    },
    storage::{connections, conversations as store, projects},
    workers,
};
use rig::message::Message;
use serde_json::{Value, json};
use uuid::Uuid;

/// Create a standalone conversation with no Tutor or notebook prerequisites.
pub async fn create(
    state: &AppState,
    user: Uuid,
    title: Option<&str>,
    project: Option<Uuid>,
) -> Result<Uuid> {
    let custom_title = title.is_some();
    let title = title.unwrap_or("New chat");
    nonempty(title)?;
    let id = Uuid::new_v4();
    let mut tx = state.pool.begin().await?;
    if let Some(project) = project {
        projects::destination(&mut tx, user, project).await?;
    }
    store::insert(&mut tx, user, id, title, None, json!([])).await?;
    if project.is_some() {
        store::set_project(&mut tx, user, id, project).await?;
    }
    if custom_title {
        store::custom_title(&mut tx, id).await?;
    }
    tx.commit().await?;
    Ok(id)
}
/// Reassign only roots, locking the destination before the chat to serialize with project deletion.
pub async fn move_project(
    state: &AppState,
    user: Uuid,
    thread: Uuid,
    project: Option<Uuid>,
) -> Result<()> {
    let mut tx = state.pool.begin().await?;
    if let Some(project) = project {
        projects::destination(&mut tx, user, project).await?;
    }
    let row = store::thread(&mut tx, user, thread, true, false).await?;
    crate::models::conversation::require_root_membership(row.id, row.root_thread_id)?;
    store::set_project(&mut tx, user, thread, project).await?;
    tx.commit().await?;
    Ok(())
}
/// Copy the actual source's immutable prefix, including its inherited history; serialize with deletion.
pub async fn branch(
    state: &AppState,
    user: Uuid,
    source: Uuid,
    message: Uuid,
    text: &str,
) -> Result<Uuid> {
    nonempty(text)?;
    let mut tx = state.pool.begin().await?;
    let source_row = store::thread(&mut tx, user, source, false, false).await?;
    store::thread(&mut tx, user, source_row.root_thread_id, true, false).await?;
    let source_row = store::thread(&mut tx, user, source, true, false).await?;
    let seq = store::source_seq(&mut tx, source, message).await?;
    let mut history: Vec<Value> = serde_json::from_value(source_row.inherited_messages.clone())
        .map_err(anyhow::Error::from)?;
    history.extend(store::history(&mut tx, source, seq).await?);
    let id = Uuid::new_v4();
    let title: String = text.chars().take(40).collect();
    store::insert(
        &mut tx,
        user,
        id,
        &title,
        Some((&source_row, message, text)),
        json!(history),
    )
    .await?;
    tx.commit().await?;
    Ok(id)
}
/// Admit input once, snapshot context, then dispatch outside the transaction and request lifetime.
pub async fn send(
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
    let c = connections::credential(&state.pool, user, connection).await?;
    crate::clients::llm::validate_provider(&c.provider_id)?;
    let mut history: Vec<Value> =
        serde_json::from_value(row.inherited_messages).map_err(anyhow::Error::from)?;
    history.extend(store::history(&mut tx, thread, row.next_seq - 1).await?);
    let question = if row.next_seq == 1 {
        row.selected_text
            .map(|quote| format!("Selected passage:\n{quote}\n\nMy question:\n{text}"))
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
        Some(&text.chars().take(40).collect::<String>()),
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
pub async fn retry(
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
    connections::credential(&state.pool, user, input.connection_id).await?;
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
/// Stop only through the task owner, keeping cancellation distinct from failed generation.
pub async fn stop(state: &AppState, user: Uuid, thread: Uuid, run: Uuid) -> Result<()> {
    let mut tx = state.pool.begin().await?;
    store::thread(&mut tx, user, thread, true, false).await?;
    store::run(&mut tx, thread, run).await?;
    store::cancelling(&mut tx, run).await?;
    tx.commit().await?;
    state.runs.cancel(run).await;
    Ok(())
}
/// Mark the provenance subtree deleted atomically, then signal affected background tasks.
pub async fn delete(state: &AppState, user: Uuid, thread: Uuid) -> Result<()> {
    let mut tx = state.pool.begin().await?;
    let row = store::thread(&mut tx, user, thread, false, true).await?;
    if row.deleted_at.is_some() {
        return Ok(());
    }
    store::thread(&mut tx, user, row.root_thread_id, true, true).await?;
    let ids = store::delete_tree(&mut tx, thread).await?;
    tx.commit().await?;
    for run in ids {
        state.runs.cancel(run).await;
    }
    Ok(())
}
/// Finalize once with complete protocol messages; concurrent deletion or cancellation wins before success.
pub async fn complete(
    state: &AppState,
    user: Uuid,
    thread: Uuid,
    run: Uuid,
    outcome: &Outcome,
) -> Result<()> {
    let messages = &outcome.messages;
    let text = &outcome.text;
    let error = outcome.error.as_deref();
    let generated = outcome.generated;
    let mut tx = state.pool.begin().await?;
    let row = store::thread(&mut tx, user, thread, true, true).await?;
    let record = store::run(&mut tx, thread, run).await?;
    if !matches!(record.status.as_str(), "running" | "cancelling") {
        return Ok(());
    }
    if row.deleted_at.is_some() || record.status == "cancelling" || error == Some("cancelled") {
        store::finish(
            &mut tx,
            run,
            "cancelled",
            generated,
            None,
            json!([text]),
            None,
        )
        .await?;
    } else if let Some(error) = error {
        store::finish(
            &mut tx,
            run,
            "failed",
            generated,
            None,
            json!([text]),
            Some(error),
        )
        .await?;
    } else {
        let mut next = row.next_seq;
        let mut final_id = None;
        // Rig's returned transcript starts with the already persisted prompt, and excludes input history.
        for message in messages.iter().skip(1) {
            let id = Uuid::new_v4();
            let kind = if matches!(message, Message::Assistant { .. }) {
                "assistant"
            } else {
                "tool"
            };
            store::append(
                &mut tx,
                thread,
                id,
                next,
                kind,
                serde_json::to_value(message).map_err(anyhow::Error::from)?,
                Some(run),
            )
            .await?;
            next += 1;
            if kind == "assistant" {
                final_id = Some(id);
            }
        }
        let result = final_id.ok_or(Error::Conflict("missing_final_answer"))?;
        store::advance(&mut tx, thread, next, None).await?;
        store::finish(
            &mut tx,
            run,
            "succeeded",
            Some(true),
            Some(result),
            json!([]),
            None,
        )
        .await?;
    }
    tx.commit().await?;
    Ok(())
}
