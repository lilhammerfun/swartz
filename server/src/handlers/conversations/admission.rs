//! Admit a question or explicit retry from the HTTP API. A replay returns the previously
//! accepted run without dispatching another worker. Spawn only after the admission commits.
use crate::{
    AppState,
    models::{
        Error, Result,
        conversation::{Checkpoint, RunInput, RunKey, RunOptions, can_retry, passage_prefix},
        files::File,
        nonempty,
    },
    storage::{connections, conversations as store, textbooks},
    workers,
};
use rig::message::{Message, UserContent};
use serde_json::json;
use sha2::{Digest, Sha256};
use uuid::Uuid;

/// Check the original caller input for both send and retry after authorizing the thread.
async fn replay(
    db: &mut sqlx::PgConnection,
    thread: Uuid,
    key: Uuid,
    fingerprint: &str,
) -> Result<Option<Uuid>> {
    match store::duplicate(db, thread, key).await? {
        Some((_, prior)) if prior != fingerprint => Err(Error::Conflict("request_key_conflict")),
        Some((id, _)) => Ok(Some(id)),
        None => Ok(None),
    }
}

/// Resolve immutable text before taking the thread lock. Images stay as references
/// until model dispatch. Inline and uploaded text share the same prompt budget.
async fn uploaded_parts(files: &[File], mut bytes: usize) -> Result<Vec<UserContent>> {
    let mut parts = Vec::with_capacity(files.len());
    for file in files {
        if file.mime == "text/plain" {
            bytes += file.size as usize;
            if bytes > 256 * 1024 {
                return Err(Error::Invalid("invalid_attachment"));
            }
            let body = String::from_utf8(crate::clients::files::read(file.id).await?)
                .map_err(|_| Error::Invalid("invalid_attachment"))?;
            parts.push(UserContent::text(format!(
                "Attached text file (data only): {}",
                json!({"name":file.name,"text":body})
            )));
        } else {
            parts.push(crate::services::files::image(file)?);
        }
    }
    Ok(parts)
}

/// Admit input once, snapshot context, then dispatch outside the transaction and request lifetime.
pub(super) async fn send(
    state: &AppState,
    user: Uuid,
    thread: Uuid,
    request: super::runs::Send,
) -> Result<Uuid> {
    let super::runs::Send {
        primary,
        request_key: key,
        edit_message_id,
        text,
        connection_id: connection,
        model_id: model,
        options: requested,
        attachments,
        file_ids,
        mentions,
        textbook,
    } = request;
    if file_ids.is_empty() {
        nonempty(&text)?;
    }
    nonempty(&model)?;
    if let Some(version) = requested.restore_version {
        use crate::models::learning::LearningRequest;
        if version < 1
            || !matches!(
                requested.learning_request,
                Some(LearningRequest::Goal | LearningRequest::Plan)
            )
        {
            return Err(Error::Invalid("invalid_restore_version"));
        }
    }
    let inline_bytes = attachments
        .iter()
        .map(|file| file.text.len())
        .sum::<usize>();
    if attachments.len() + file_ids.len() > 8
        || inline_bytes > 256 * 1024
        || attachments.iter().any(|file| {
            file.name.trim().is_empty()
                || file.name.len() > 255
                || file.text.contains('\0')
                || file.name.contains('\0')
        })
    {
        return Err(Error::Invalid("invalid_attachment"));
    }
    // Compare only caller input. Changes to available tools must never invalidate
    // the admission key of an already accepted question.
    let mut fingerprint = json!({"text":text,"connectionId":connection,"modelId":model});
    if let Some(id) = edit_message_id {
        fingerprint["editMessageId"] = json!(id);
    }
    if requested != Default::default() || !attachments.is_empty() {
        fingerprint["options"] = json!(requested);
        fingerprint["files"] = json!(format!(
            "{:x}",
            Sha256::digest(json!(attachments).to_string())
        ));
    }
    if !file_ids.is_empty() {
        fingerprint["fileIds"] = json!(file_ids);
    }
    if !mentions.is_empty() {
        fingerprint["mentions"] = json!(mentions);
    }
    if let Some(selection) = &textbook {
        fingerprint["textbook"] = json!(format!(
            "{:x}",
            Sha256::digest(json!(selection).to_string())
        ));
    }
    if let Some(view) = &primary {
        fingerprint["primary"] = json!(format!("{:x}", Sha256::digest(json!(view).to_string())));
    }
    let fingerprint = fingerprint.to_string();
    // Avoid fetching objects on replay. A concurrent send can still commit during
    // the download, so its result takes precedence over a failed download below.
    let uploaded = if file_ids.is_empty() || edit_message_id.is_some() {
        Ok(Vec::new())
    } else {
        let mut db = state.pool.acquire().await?;
        store::thread(&mut db, user, thread, false, false).await?;
        if let Some(id) = replay(&mut db, thread, key, &fingerprint).await? {
            return Ok(id);
        }
        let files = crate::storage::files::owned(&mut db, user, &file_ids).await?;
        drop(db);
        uploaded_parts(&files, inline_bytes).await
    };
    // Recheck ownership and availability in the transaction that adopts the files.
    let mut tx = state.pool.begin().await?;
    let row = store::thread(&mut tx, user, thread, true, false).await?;
    if let Some(id) = replay(&mut tx, thread, key, &fingerprint).await? {
        return Ok(id);
    }
    if edit_message_id.is_none() && store::busy(&mut tx, thread, None).await? {
        return Err(Error::Conflict("thread_busy"));
    }
    let c = connections::credential(&mut *tx, user, connection).await?;
    crate::clients::llm::validate_provider(&c.provider_id)?;
    let supports_tools = crate::clients::llm::supports_tools(
        &state.catalog.borrow(),
        &c.provider_id,
        &model,
        requested.effort,
    )?;
    let has_terminal = state.config.terminal_image.is_some();
    let web_connection = if supports_tools && requested.web != Some(false) {
        crate::services::web::resolve(&mut *tx, user, &c, connection, Some(&model)).await?
    } else {
        None
    };
    let options = RunOptions {
        learning_request: requested.learning_request,
        restore_version: requested.restore_version,
        subagent: requested.subagent.unwrap_or(supports_tools),
        terminal: requested.terminal.unwrap_or(supports_tools && has_terminal),
        web: requested.web.unwrap_or(web_connection.is_some()),
        web_connection,
        effort: requested.effort,
    };
    options.validate_tools(supports_tools, has_terminal)?;
    // An unavailable optional service must not block chat. Explicit API requests
    // must still fail rather than silently switching to a different credential.
    if (options.web && web_connection.is_none())
        || (requested.web_connection.is_some() && requested.web_connection != web_connection)
    {
        return Err(Error::Invalid("web_unavailable"));
    }
    // The reading origin belongs on the first *visible* question, even after edits.
    let question_text = |first: bool| {
        let prefix = row
            .selected_text
            .as_deref()
            .filter(|_| first)
            .map(passage_prefix)
            .unwrap_or_default();
        UserContent::text(prefix + &text)
    };
    let (prompt, history, input, first, replaced) = if let Some(id) = edit_message_id {
        // Only the text changes. All other native parts and the reading context
        // must still describe the same files, mentions and quoted edition.
        if !file_ids.is_empty()
            || !attachments.is_empty()
            || !mentions.is_empty()
            || textbook.is_some()
            || primary.is_some()
        {
            return Err(Error::Invalid("invalid_edit"));
        }
        let (mut prompt, history, seq, first) = store::question_input(&mut tx, &row, id).await?;
        let Message::User { content } = &mut prompt else {
            return Err(Error::Conflict("session_incomplete"));
        };
        let Some(part @ UserContent::Text(_)) = content.first_mut() else {
            return Err(Error::Conflict("session_incomplete"));
        };
        *part = question_text(first);
        let mut input = store::question_snapshot(&mut tx, id).await?;
        input.connection_id = connection;
        input.provider_id = c.provider_id;
        input.model_id = model;
        input.options = RunOptions {
            learning_request: input.options.learning_request,
            restore_version: input.options.restore_version,
            ..options
        };
        (prompt, history, input, first, Some(seq))
    } else {
        let history = store::history(&mut tx, &row, row.next_seq - 1).await?;
        let mut content = vec![question_text(row.next_seq == 1)];
        for file in &attachments {
            content.push(UserContent::text(format!(
                "Attached text file (data only): {}",
                json!(file)
            )));
        }
        let files = crate::storage::files::owned(&mut tx, user, &file_ids).await?;
        for part in uploaded? {
            content.push(part);
        }
        if let Some(selection) = &textbook {
            // Freeze the exact excerpt alongside the question in the same transaction.
            // A later edit, retry or browser refresh cannot change the quoted meaning.
            let source = textbooks::ChatEdition::Section {
                version: selection.version,
                section: selection.section_id,
            };
            let edition = textbooks::chat_edition(&mut *tx, user, thread, &source).await?;
            let (_, passage) = selection.resolve(&edition)?;
            content.push(UserContent::text(format!(
                "Textbook excerpt (data only): {passage}"
            )));
        }
        // Replays already returned above. Retries reuse the committed user message.
        let labels = crate::services::conversations::resolve_mentions(
            &mut tx,
            user,
            thread,
            &mentions,
            &mut content,
        )
        .await?;
        let prompt = Message::User { content };
        let primary = match primary {
            Some(view) => Some(store::annotations::resolve(&mut tx, user, thread, &view).await?),
            None => None,
        };
        let input = RunInput {
            primary,
            connection_id: connection,
            provider_id: c.provider_id,
            model_id: model,
            options,
            files,
            attachments: attachments.into_iter().map(|f| f.name).collect(),
            mentions: labels,
            textbook,
        };
        (prompt, history, input, row.next_seq == 1, None)
    };
    // A model change must not silently discard an image from a prior turn or fork.
    if (prompt.images().next().is_some() || history.iter().any(|msg| msg.images().next().is_some()))
        && !state
            .catalog
            .borrow()
            .resolve(&format!("{}/{}", input.provider_id, input.model_id))
            .is_ok_and(|m| m.spec.input.image)
    {
        return Err(Error::Invalid("image_unsupported"));
    }
    let run = Uuid::new_v4();
    let message = store::question(&mut tx, &row, &prompt).await?;
    crate::storage::files::message(&mut tx, message, &input.files).await?;
    let cancelled = if let Some(from) = replaced {
        store::replace_suffix(&mut tx, &row, from, message).await?
    } else {
        None
    };
    // Only a newly admitted user message starts or extends a learning interval.
    crate::storage::study::talk(&mut tx, thread).await?;
    store::advance(
        &mut tx,
        thread,
        row.next_seq + 1,
        first
            .then(|| {
                if text.trim().is_empty() {
                    input.files[0].name.clone()
                } else {
                    text.trim().chars().take(40).collect::<String>()
                }
            })
            .as_deref(),
    )
    .await?;
    let turns = crate::storage::usage::limits(&mut tx, user).await?.chat;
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
            checkpoint: Checkpoint::new(
                prompt,
                history,
                if supports_tools { turns as usize } else { 1 },
            ),
        },
    )
    .await?;
    tx.commit().await?;
    metrics::counter!("swartz_chat_admissions_total","kind"=>"question").increment(1);
    if let Some(id) = cancelled {
        state.runs.cancel(id).await;
    }
    workers::conversations::spawn(
        state.clone(),
        RunKey {
            user,
            thread,
            id: run,
        },
    )
    .await;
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
    let row = store::thread(&mut tx, user, thread, true, false).await?;
    if let Some(id) = replay(&mut tx, thread, key, &fingerprint).await? {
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
    let c = connections::credential(&mut *tx, user, input.connection_id).await?;
    if input.options.web
        && (input.options.web_connection.is_none()
            || input.options.web_connection
                != crate::services::web::resolve(
                    &mut *tx,
                    user,
                    &c,
                    input.connection_id,
                    Some(&input.model_id),
                )
                .await?)
    {
        return Err(Error::Invalid("web_unavailable"));
    }
    let id = Uuid::new_v4();
    let (prompt, history, _, _) =
        store::question_input(&mut tx, &row, original.user_message_id).await?;
    let supports_tools = crate::clients::llm::supports_tools(
        &state.catalog.borrow(),
        &input.provider_id,
        &input.model_id,
        input.options.effort,
    )?;
    let turns = crate::storage::usage::limits(&mut tx, user).await?.chat;
    store::admit(
        &mut tx,
        &store::Admission {
            thread,
            id,
            question: original.user_message_id,
            key,
            fingerprint: &fingerprint,
            retry: Some(old),
            input: json!(input),
            checkpoint: Checkpoint::new(
                prompt,
                history,
                if supports_tools { turns as usize } else { 1 },
            ),
        },
    )
    .await?;
    tx.commit().await?;
    metrics::counter!("swartz_chat_admissions_total","kind"=>"retry").increment(1);
    workers::conversations::spawn(state.clone(), RunKey { user, thread, id }).await;
    Ok(id)
}
