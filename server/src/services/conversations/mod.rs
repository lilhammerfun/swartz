//! Coordinate conversation transactions, immutable branching and one active run per thread.
mod activity;
mod generation;
mod learning;
mod notes;
use crate::{
    AppState,
    models::{
        Error, Result,
        conversation::{Outcome, require_passages},
        nonempty,
    },
    storage::{conversations as store, projects},
};
pub(crate) use generation::{Progress, generate};
pub(crate) use learning::answer;
use rig::message::Message;
use serde_json::json;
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
    passages: &[String],
    source_block_start: Option<i32>,
) -> Result<Uuid> {
    let mut tx = state.pool.begin().await?;
    store::lock_root(&mut tx, user, source).await?;
    let source_row = store::thread(&mut tx, user, source, true, false).await?;
    let seq = store::source_seq(&mut tx, source, message).await?;
    let history = store::history(&mut tx, &source_row, seq).await?;
    // The committed source is the last message in this exact history prefix.
    let last = history
        .last()
        .ok_or(Error::Conflict("source_not_completed"))?;
    let Message::Assistant(answer) = last.as_ref() else {
        return Err(Error::Conflict("source_not_completed"));
    };
    let source_text = answer.text();
    require_passages(&source_text, passages)?;
    // The optional display anchor never supplies the quotation or determines inherited history.
    if source_block_start
        .is_some_and(|offset| offset < 0 || offset as usize >= source_text.encode_utf16().count())
    {
        return Err(Error::Invalid("invalid_passage"));
    }
    let text = passages.join("\n\n");
    let id = Uuid::new_v4();
    let title: String = text.trim().chars().take(40).collect();
    store::insert(
        &mut tx,
        user,
        id,
        &title,
        Some((&source_row, message, &text, source_block_start)),
        json!(history),
    )
    .await?;
    tx.commit().await?;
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
    let error = outcome.error.as_deref();
    let generated = outcome.generated;
    let mut queued = false;
    let mut tx = state.pool.begin().await?;
    let row = store::thread(&mut tx, user, thread, true, true).await?;
    let record = store::run(&mut tx, thread, run).await?;
    if !matches!(record.status.as_str(), "running" | "cancelling") {
        return Ok(());
    }
    if row.deleted_at.is_some() || record.status == "cancelling" || error == Some("cancelled") {
        store::finish(&mut tx, run, "cancelled", generated, None, outcome, None).await?;
    } else if error == Some("interrupted") {
        store::finish(&mut tx, run, "interrupted", generated, None, outcome, error).await?;
    } else if let Some(error) = error {
        store::finish(
            &mut tx,
            run,
            "failed",
            generated,
            None,
            outcome,
            Some(error),
        )
        .await?;
    } else {
        let result = store::append_turn(&mut tx, &row, run, messages, None)
            .await?
            .ok_or(Error::Conflict("missing_final_answer"))?;
        if let Some(project) = outcome.book_project {
            queued = crate::storage::textbooks::jobs::enqueue(&mut tx, project, run).await?;
        }
        store::finish(
            &mut tx,
            run,
            "succeeded",
            Some(true),
            Some(result),
            outcome,
            None,
        )
        .await?;
    }
    tx.commit().await?;
    if queued {
        state.editor.notify_one();
    }
    Ok(())
}
