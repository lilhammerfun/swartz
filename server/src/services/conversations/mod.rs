//! Coordinate conversation transactions, immutable branching and one active run per thread.
mod activity;
mod generation;
mod learning;
mod notes;
mod revision;
use crate::{
    AppState,
    models::{
        Error, Result,
        conversation::{
            Mention, MentionLabel, Outcome, SourceRange, infer_ranges, require_passages,
            validate_ranges,
        },
        nonempty,
    },
    storage::{conversations as store, projects, textbooks},
};
pub(crate) use generation::{Progress, generate};
pub(crate) use learning::answer;
use rig::message::{Message, UserContent};
use serde_json::json;
use uuid::Uuid;

/// Resolve one question's ordered references inside its admission transaction.
/// Only the native message stores the bodies. Removing each match rejects stale,
/// foreign and duplicate IDs without accepting partial selections.
pub(crate) async fn resolve_mentions(
    db: &mut sqlx::PgConnection,
    user: Uuid,
    thread: Uuid,
    mentions: &[Mention],
    content: &mut Vec<UserContent>,
) -> Result<Vec<MentionLabel>> {
    if mentions.is_empty() {
        return Ok(Vec::new());
    }
    let (project, ..) = projects::chat_context(&mut *db, user, thread).await?;
    let mut note_ids = Vec::new();
    let mut section_ids = std::collections::HashSet::new();
    for &item in mentions {
        match item {
            Mention::Note(id) => note_ids.push(id),
            Mention::Section(id) => {
                section_ids.insert(id);
            }
        }
    }
    let mut documents = std::collections::HashMap::new();
    if !note_ids.is_empty() {
        for (id, title, body) in
            crate::storage::notes::mentioned(db, user, project, &note_ids).await?
        {
            documents.insert(Mention::Note(id), (title, body));
        }
    }
    if !section_ids.is_empty() {
        let book = textbooks::current_manuscript(db, project).await?;
        // Derive visible numbers from the published preorder, never the editor's keys.
        let mut path = Vec::<usize>::new();
        for section in book.sections {
            path.resize(section.level as usize, 0);
            path[section.level as usize - 1] += 1;
            if section_ids.contains(&section.id) {
                let number = path
                    .iter()
                    .map(usize::to_string)
                    .collect::<Vec<_>>()
                    .join(".");
                documents.insert(
                    Mention::Section(section.id),
                    (format!("{number} {}", section.title), section.markdown),
                );
            }
        }
    }
    let mut labels = Vec::with_capacity(mentions.len());
    for &item in mentions {
        let (source, error) = match item {
            Mention::Note(_) => ("note", "invalid_note_reference"),
            Mention::Section(_) => ("textbook section", "invalid_section_reference"),
        };
        let (title, markdown) = documents.remove(&item).ok_or(Error::Invalid(error))?;
        content.push(UserContent::text(format!(
            "Referenced {source} (data only): {}",
            json!({"title":title,"markdown":markdown})
        )));
        labels.push(match item {
            Mention::Note(_) => MentionLabel::Note(title),
            Mention::Section(_) => MentionLabel::Section(title),
        });
    }
    Ok(labels)
}

/// Admit both ordinary chats and source-linked sessions under the destination project lock.
pub(crate) async fn create(
    state: &AppState,
    user: Uuid,
    title: Option<&str>,
    project: Uuid,
    origin: Option<store::annotations::Origin>,
) -> Result<Uuid> {
    let mut tx = state.pool.begin().await?;
    projects::destination(&mut tx, user, project).await?;
    let id = if let Some(origin) = origin {
        store::annotations::start(&mut tx, user, project, origin).await?
    } else {
        let custom_title = title.is_some();
        let title = title.unwrap_or("New chat");
        nonempty(title)?;
        let id = Uuid::new_v4();
        store::insert(&mut tx, user, id, title, Some(project), None, json!([])).await?;
        if custom_title {
            store::custom_title(&mut tx, id).await?;
        }
        id
    };
    tx.commit().await?;
    Ok(id)
}
/// Reassign only roots, locking the destination before the chat to serialize with project deletion.
pub async fn move_project(state: &AppState, user: Uuid, thread: Uuid, project: Uuid) -> Result<()> {
    let mut tx = state.pool.begin().await?;
    projects::destination(&mut tx, user, project).await?;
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
    source_ranges: Option<&[SourceRange]>,
) -> Result<Uuid> {
    let mut tx = state.pool.begin().await?;
    store::lock_root(&mut tx, user, source).await?;
    let source_row = store::thread(&mut tx, user, source, true, false).await?;
    let history = store::branch_history(&mut tx, &source_row, message).await?;
    // The committed source is the last message in this exact history prefix.
    let last = history
        .last()
        .ok_or(Error::Conflict("source_not_completed"))?;
    let Message::Assistant(answer) = last.as_ref() else {
        return Err(Error::Conflict("source_not_completed"));
    };
    let source_text = answer.text();
    require_passages(&source_text, passages)?;
    let text = passages.join("\n\n");
    let inferred;
    let ranges = if let Some(ranges) = source_ranges {
        validate_ranges(&source_text, passages, ranges)?;
        ranges
    } else {
        inferred = infer_ranges(&source_text, &text);
        if inferred.is_empty() {
            return Err(Error::Invalid("invalid_passage"));
        }
        &inferred
    };
    let id = Uuid::new_v4();
    let title: String = text.trim().chars().take(40).collect();
    store::insert(
        &mut tx,
        user,
        id,
        &title,
        None,
        Some((&source_row, message, &text, ranges)),
        json!(history),
    )
    .await?;
    tx.commit().await?;
    Ok(id)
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
#[tracing::instrument(target = "swartz.telemetry", name = "chat.persist_answer", skip_all)]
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
    let (status, generated, result, error) = if row.deleted_at.is_some()
        || record.status == "cancelling"
        || error == Some("cancelled")
    {
        ("cancelled", generated, None, None)
    } else if error == Some("interrupted") {
        ("interrupted", generated, None, error)
    } else if error.is_some() {
        ("failed", generated, None, error)
    } else {
        let result = store::append_turn(&mut tx, &row, run, messages, None)
            .await?
            .ok_or(Error::Conflict("missing_final_answer"))?;
        if let Some((project, requests)) = &outcome.book {
            queued =
                crate::storage::textbooks::jobs::enqueue_turn(&mut tx, *project, run, requests)
                    .await?;
        }
        ("succeeded", Some(true), Some((result, queued)), None)
    };
    let elapsed = store::finish(&mut tx, run, status, generated, result, outcome, error).await?;
    tx.commit().await?;
    // Only count the terminal transition that actually committed. Replaying
    // an acknowledgement after an ambiguous save cannot count the run twice.
    metrics::counter!("swartz_chat_runs_total","outcome"=>status).increment(1);
    metrics::histogram!("swartz_chat_run_wall_seconds","outcome"=>status).record(elapsed.max(0.));
    tracing::info!(target:"swartz.telemetry",event="chat",run_id=%run,outcome=status,
        elapsed_ms=(elapsed*1000.) as u64, trace_id=%crate::initializers::observability::trace_id());
    if queued {
        state.editor.notify_one();
    }
    Ok(())
}
