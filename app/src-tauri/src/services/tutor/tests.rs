//! Exercise the desktop thread, real local Responses transport, Rig storage and UI protocol.

use super::*;
use crate::agents::TutorOutcome;
use serde_json::{Value, json};
use std::{
    fs,
    io::{Read, Write},
    net::TcpListener,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

static NEXT_FILES: AtomicU64 = AtomicU64::new(0);

/// Own isolated native files and remove them after the Tutor releases its store.
struct Files(PathBuf);
impl Files {
    /// Allocate a unique directory without touching the user's application data.
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "swartz-ecs-test-{}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos(),
            NEXT_FILES.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Files {
    /// Remove only files owned by this fixture.
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Scripted local HTTP behavior, including a stream that can be interrupted.
enum Response {
    Answer(&'static str),
    Unauthorized,
    Hold,
}

/// Build a complete provider response using the same shape as the configured Responses endpoint.
fn response(text: &str) -> Value {
    json!({"id":"response-test","object":"response","model":"test-model","status":"completed","output":[{"id":"msg-test","type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":text,"annotations":[]}]}],"usage":{"input_tokens":4,"output_tokens":4,"total_tokens":8}})
}

/// Create the nonterminal stream frames used by successful and interrupted runs.
fn delta(text: &str) -> String {
    let events = [
        json!({"type":"response.created","response":{"id":"response-test","status":"in_progress","output":[]}}),
        json!({"type":"response.output_item.added","output_index":0,"item":{"id":"msg-test","type":"message","role":"assistant","status":"in_progress","content":[]}}),
        json!({"type":"response.content_part.added","item_id":"msg-test","output_index":0,"content_index":0,"part":{"type":"output_text","text":"","annotations":[]}}),
        json!({"type":"response.output_text.delta","item_id":"msg-test","output_index":0,"content_index":0,"delta":text}),
    ];
    events.iter().map(|e| format!("data: {e}\n\n")).collect()
}

/// Capture real Rig requests and serve SSE without external credentials or network services.
fn provider(replies: Vec<Response>) -> (Arc<ModelConnection>, thread::JoinHandle<Vec<Value>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let connection = ModelConnection::for_test(format!(
        "http://{}/gateway/v1",
        listener.local_addr().unwrap()
    ));
    let server = thread::spawn(move || {
        let mut payloads = Vec::new();
        for reply in replies {
            let deadline = Instant::now() + Duration::from_secs(10);
            let mut socket = loop {
                match listener.accept() {
                    Ok((socket, _)) => break socket,
                    Err(e)
                        if e.kind() == std::io::ErrorKind::WouldBlock
                            && Instant::now() < deadline =>
                    {
                        thread::sleep(Duration::from_millis(2))
                    }
                    Err(e) => panic!("Expected a model request: {e}"),
                }
            };
            socket.set_nonblocking(false).unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut bytes = Vec::new();
            let mut buffer = [0; 4096];
            let body_start = loop {
                let count = socket.read(&mut buffer).unwrap();
                assert_ne!(count, 0);
                bytes.extend_from_slice(&buffer[..count]);
                if let Some(end) = bytes.windows(4).position(|p| p == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&bytes[..end]);
                    let size = headers
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .and_then(|v| v.trim().parse::<usize>().ok())
                        })
                        .unwrap();
                    if bytes.len() >= end + 4 + size {
                        break end + 4;
                    }
                }
            };
            let headers = String::from_utf8_lossy(&bytes[..body_start]).to_ascii_lowercase();
            assert!(headers.starts_with("post /gateway/v1/responses http/1.1"));
            assert!(headers.contains("authorization: bearer test-key"));
            payloads.push(serde_json::from_slice(&bytes[body_start..]).unwrap());
            match reply {
                Response::Unauthorized => {
                    let body = json!({"error":{"message":"private-provider-detail"}}).to_string();
                    write!(socket,"HTTP/1.1 401 Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
                }
                Response::Answer(text) => {
                    let body = format!(
                        "{}data: {}\n\n",
                        delta(text),
                        json!({"type":"response.completed","response":response(text)})
                    );
                    write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
                }
                Response::Hold => {
                    write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n{}",delta("Partial answer")).unwrap();
                    socket.flush().unwrap();
                    thread::sleep(Duration::from_millis(300));
                }
            }
        }
        payloads
    });
    (connection, server)
}

/// Create a native service using isolated files and an explicit model configuration snapshot.
fn service(files: &Files, connection: Arc<ModelConnection>) -> TutorService {
    service_with_context(files, connection, ContextConfig::default())
}

/// Inject application context limits into the same host used by normal desktop startup.
fn service_with_context(
    files: &Files,
    connection: Arc<ModelConnection>,
    config: ContextConfig,
) -> TutorService {
    TutorService::new(
        Arc::new(ModelService::for_test(connection)),
        Arc::new(ProjectStore::new(files.0.join("projects.json"))),
        files.0.join("conversations"),
        config,
    )
    .unwrap()
}

/// Make one business input with stable conversation and question identities.
fn request(chat: &str, question: &str) -> TutorRequest {
    serde_json::from_value(json!({"sessionId":format!("chat-{chat}"),"target":{"kind":"unassigned","conversationId":format!("chat-{chat}")},"requestId":format!("attempt-{question}"),"input":{"kind":"question","message":{"id":format!("question-{question}"),"role":"user","text":question,"createdAt":"2026-11-16T10:00:00Z"}},"options":{}})).unwrap()
}

/// Receive native updates without depending on a Tauri window.
fn sink() -> EventSink {
    Arc::new(|_| Ok(()))
}

#[tokio::test]
async fn native_history_survives_restart_and_stays_isolated_between_chats() {
    let files = Files::new();
    let (connection, server) = provider(vec![
        Response::Answer("First answer"),
        Response::Answer("Second answer"),
        Response::Answer("Independent answer"),
    ]);
    let tutor = service(&files, connection.clone());
    let first = tutor
        .run("main", request("first", "First question"), sink())
        .await
        .unwrap();
    assert!(matches!(first.outcome, TutorOutcome::Completed { .. }));
    assert_eq!(first.session.messages.len(), 2);
    assert_eq!(first.session.messages[0].id, "question-First question");
    tutor.shutdown();
    drop(tutor);
    let tutor = service(&files, connection);
    let restored = tutor.conversations(None).await.unwrap();
    assert_eq!(
        serde_json::to_value(&restored[0]).unwrap(),
        serde_json::to_value(&first.session).unwrap()
    );
    let second = tutor
        .run("main", request("first", "Second question"), sink())
        .await
        .unwrap();
    assert_eq!(second.session.messages.len(), 4);
    tutor
        .run("main", request("other", "Independent question"), sink())
        .await
        .unwrap();
    let payloads = server.join().unwrap();
    assert!(payloads[1].to_string().contains("First answer"));
    assert_eq!(
        payloads[1].to_string().matches("Second question").count(),
        1
    );
    assert!(!payloads[2].to_string().contains("First answer"));
    for payload in payloads {
        assert_eq!(payload["stream"], true);
        assert_eq!(payload["store"], false);
    }
}

#[tokio::test]
async fn stop_saves_partial_output_and_retry_does_not_repeat_the_user_question() {
    let files = Files::new();
    let (connection, server) = provider(vec![Response::Hold, Response::Answer("Recovered answer")]);
    let tutor = Arc::new(service(&files, connection));
    let (seen, partial) = tokio::sync::oneshot::channel();
    let seen = Arc::new(Mutex::new(Some(seen)));
    let events: EventSink = Arc::new(move |event| {
        if let TutorEvent::Updated { session } = event
            && session.messages.iter().any(|m| m.text == "Partial answer")
            && let Some(seen) = seen.lock().unwrap().take()
        {
            let _ = seen.send(());
        }
        Ok(())
    });
    let worker = tutor.clone();
    let first = request("stop", "Please explain");
    let id = first.request_id.clone();
    let running = tokio::spawn(async move { worker.run("main", first, events).await });
    tokio::time::timeout(Duration::from_secs(5), partial)
        .await
        .unwrap()
        .unwrap();
    assert!(!tutor.cancel("other", &id).await.unwrap());
    assert!(tutor.cancel("main", &id).await.unwrap());
    let cancelled = running.await.unwrap().unwrap();
    assert!(matches!(cancelled.outcome, TutorOutcome::Cancelled));
    assert!(
        cancelled
            .session
            .messages
            .iter()
            .any(|m| m.text == "Partial answer")
    );
    assert_eq!(
        cancelled.session.request.as_ref().unwrap().status,
        ChatRequestStatus::Interrupted
    );
    let mut retry = request("stop", "Please explain");
    retry.request_id = "retry".into();
    let result = tutor.run("main", retry, sink()).await.unwrap();
    assert!(matches!(result.outcome, TutorOutcome::Completed { .. }));
    assert_eq!(
        result
            .session
            .messages
            .iter()
            .filter(|m| m.role == MessageRole::User)
            .count(),
        1
    );
    assert!(result.session.request.is_none());
    server.join().unwrap();
}

#[tokio::test]
async fn failed_inputs_remain_retryable_without_exposing_raw_provider_errors() {
    let files = Files::new();
    let (connection, server) = provider(vec![
        Response::Unauthorized,
        Response::Answer("Recovered answer"),
    ]);
    let tutor = service(&files, connection);
    let failed = tutor
        .run("main", request("failed", "Explain ownership"), sink())
        .await
        .unwrap();
    let TutorOutcome::Failed { error } = failed.outcome else {
        panic!("Expected failure");
    };
    assert!(!error.contains("private-provider-detail"));
    assert_eq!(failed.session.messages[0].text, "Explain ownership");
    assert_eq!(
        failed.session.request.unwrap().status,
        ChatRequestStatus::Error
    );
    let mut retry = request("failed", "Explain ownership");
    retry.request_id = "retry".into();
    let result = tutor.run("main", retry, sink()).await.unwrap();
    assert_eq!(result.session.messages.len(), 2);
    server.join().unwrap();
}

#[tokio::test]
async fn legacy_import_preserves_message_ids_quotes_and_is_idempotent() {
    let files = Files::new();
    let connection = ModelConnection::for_test("http://127.0.0.1:1/v1".into());
    let tutor = service(&files, connection);
    let mut fixture = json!({"version":1,"homeDraft":"draft","homeAttachments":[],"sessions":[{"id":"chat-imported","title":"Imported","bookId":"project","createdAt":"2026-11-16T00:00:00Z","updatedAt":"2026-11-16T00:00:00Z","draft":"unsent","draftAttachments":[],"messages":[{"id":"original-id","role":"user","text":"Explain this","createdAt":"2026-11-16T00:00:00Z","attachments":[{"id":"notes","name":"notes.md","text":"Source notes"}],"passage":{"bookId":"project","chapterId":"c","sectionId":"s","paragraphId":"p","version":1,"quote":"Original wording"}}]}]});
    fixture["sessions"][0]["request"] = json!({
        "id": "legacy-attempt",
        "status": "interrupted",
        "userMessageId": "original-id",
        "options": {},
    });
    let imported = tutor
        .conversations(Some(serde_json::from_value(fixture.clone()).unwrap()))
        .await
        .unwrap();
    assert_eq!(imported[0].messages[0].id, "original-id");
    let pending = imported[0].request.as_ref().unwrap();
    assert_eq!(pending.kind, ChatRequestKind::Question);
    assert_eq!(pending.status, ChatRequestStatus::Interrupted);
    let wire = serde_json::to_value(pending).unwrap();
    assert_eq!(wire["kind"], "question");
    assert_eq!(wire["status"], "interrupted");
    assert_eq!(
        imported[0].messages[0].passage.as_ref().unwrap().quote,
        "Original wording"
    );
    let again = tutor
        .conversations(Some(serde_json::from_value(fixture).unwrap()))
        .await
        .unwrap();
    assert_eq!(again[0].messages.len(), 1);
}

#[test]
fn ipc_rejects_frontend_history_and_mismatched_quote_ownership() {
    let mut value = serde_json::to_value(request("home", "question")).unwrap();
    value["history"] = json!([]);
    assert!(serde_json::from_value::<TutorRequest>(value).is_err());
    let mut request = request("home", "question");
    if let TutorInput::Question { message } = &mut request.input {
        message.passage = Some(serde_json::from_value(json!({"bookId":"other","chapterId":"c","sectionId":"s","paragraphId":"p","version":1,"quote":"Original"})).unwrap());
    }
    assert!(request.validate().is_err());
}

#[tokio::test]
async fn project_context_and_history_come_from_rust_while_model_choices_stay_per_run() {
    let files = Files::new();
    let (connection, server) = provider(vec![
        Response::Answer("First project answer"),
        Response::Answer("Fresh project answer"),
    ]);
    let tutor = service(&files, connection);
    let mut projects: Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/mock-data/backend-interview.json"
    )))
    .unwrap();
    let project_id = projects["projects"][0]["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    projects["projects"][0]["goal"]["content"] = json!("Understand original ownership.");
    fs::write(files.0.join("projects.json"), projects.to_string()).unwrap();
    let mut first = request("project-one", "Explain the original quote");
    first.target = ConversationTarget::Project {
        project_id: project_id.clone(),
    };
    first.options =
        serde_json::from_value(json!({"model":"alternate-model","reasoningEffort":"low"})).unwrap();
    if let TutorInput::Question { message } = &mut first.input {
        message.passage = Some(serde_json::from_value(json!({"bookId":project_id,"chapterId":"c","sectionId":"s","paragraphId":"p","version":1,"quote":"Original textbook wording"})).unwrap());
    }
    let result = tutor.run("main", first, sink()).await.unwrap();
    assert!(matches!(result.outcome, TutorOutcome::Completed { .. }));
    projects["projects"][0]["goal"]["content"] = json!("Understand revised borrowing.");
    fs::write(files.0.join("projects.json"), projects.to_string()).unwrap();
    let mut next = request("project-two", "Continue the project");
    next.target = ConversationTarget::Project { project_id };
    let result = tutor.run("main", next, sink()).await.unwrap();
    assert!(matches!(result.outcome, TutorOutcome::Completed { .. }));
    assert_eq!(result.session.messages.len(), 2);
    let payloads = server.join().unwrap();
    assert_eq!(payloads[0]["model"], "alternate-model");
    assert_eq!(payloads[0]["reasoning"]["effort"], "low");
    assert_eq!(payloads[1]["model"], "test-model");
    assert!(payloads[1].get("reasoning").is_none());
    assert!(
        payloads[0]
            .to_string()
            .contains("Original textbook wording")
    );
    assert!(payloads[1].to_string().contains("First project answer"));
    assert!(
        payloads[1]
            .to_string()
            .contains("Understand revised borrowing")
    );
    assert!(
        !payloads[1]
            .to_string()
            .contains("Understand original ownership")
    );
}

#[tokio::test]
async fn invalid_import_does_not_partially_create_conversations() {
    let files = Files::new();
    let tutor = service(
        &files,
        ModelConnection::for_test("http://127.0.0.1:1/v1".into()),
    );
    let chat = json!({"id":"chat-duplicate","title":"Imported","createdAt":"2026-11-16T00:00:00Z","updatedAt":"2026-11-16T00:00:00Z","draft":"","draftAttachments":[],"messages":[]});
    let legacy: ChatSnapshot = serde_json::from_value(
        json!({"version":1,"homeDraft":"","homeAttachments":[],"sessions":[chat.clone(),chat]}),
    )
    .unwrap();
    assert!(tutor.conversations(Some(legacy)).await.is_err());
    assert!(tutor.conversations(None).await.unwrap().is_empty());
}

/// An empty current reply must survive restart as an error and retry without an older answer.
#[tokio::test]
async fn empty_followup_stays_retryable_after_restart_instead_of_reusing_the_previous_answer() {
    let files = Files::new();
    let (connection, server) = provider(vec![
        Response::Answer("Previous answer"),
        Response::Answer(""),
        Response::Answer("Actual follow-up answer"),
    ]);
    let tutor = service(&files, connection.clone());
    let first = tutor
        .run("main", request("empty", "First question"), sink())
        .await
        .unwrap();
    assert!(matches!(first.outcome, TutorOutcome::Completed { .. }));
    let second = tutor
        .run("main", request("empty", "New question"), sink())
        .await
        .unwrap();
    let TutorOutcome::Failed { error } = second.outcome else {
        panic!("An empty new reply must not reuse an earlier answer");
    };
    assert!(error.contains("no text"));
    assert_eq!(second.session.messages.len(), 3);
    let pending = second.session.request.as_ref().unwrap();
    assert_eq!(pending.status, ChatRequestStatus::Error);
    assert_eq!(pending.error.as_deref(), Some(error.as_str()));
    tutor.shutdown();
    drop(tutor);

    let tutor = service(&files, connection);
    let restored = tutor.conversations(None).await.unwrap();
    assert_eq!(
        serde_json::to_value(&restored[0]).unwrap(),
        serde_json::to_value(&second.session).unwrap()
    );
    let mut retry = request("empty", "New question");
    retry.request_id = "retry-empty".into();
    let result = tutor.run("main", retry, sink()).await.unwrap();
    assert!(
        matches!(result.outcome, TutorOutcome::Completed { text } if text == "Actual follow-up answer")
    );
    assert!(result.session.request.is_none());
    assert_eq!(result.session.messages.len(), 4);
    let payloads = server.join().unwrap();
    assert_eq!(payloads[2].to_string().matches("New question").count(), 1);
}

/// Rejecting newly oversized context must preserve the canceled turn until an accepted retry.
#[tokio::test]
async fn rejected_retry_preserves_saved_partial_output_and_can_later_succeed() {
    let files = Files::new();
    let (connection, server) = provider(vec![
        Response::Answer("Previous complete answer"),
        Response::Hold,
        Response::Answer("Retried answer"),
    ]);
    let tutor = Arc::new(service(&files, connection.clone()));
    let original_projects = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/mock-data/backend-interview.json"
    ));
    let mut projects: Value = serde_json::from_str(original_projects).unwrap();
    let project_id = projects["projects"][0]["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    fs::write(files.0.join("projects.json"), original_projects).unwrap();
    let mut earlier = request("budget", "Earlier question");
    earlier.target = ConversationTarget::Project {
        project_id: project_id.clone(),
    };
    if let TutorInput::Question { message } = &mut earlier.input {
        message.text = "a".repeat(25000);
    }
    let result = tutor.run("main", earlier, sink()).await.unwrap();
    assert!(matches!(result.outcome, TutorOutcome::Completed { .. }));
    let (seen, partial) = tokio::sync::oneshot::channel();
    let seen = Arc::new(Mutex::new(Some(seen)));
    let events: EventSink = Arc::new(move |event| {
        if let TutorEvent::Updated { session } = event
            && session.messages.iter().any(|m| m.text == "Partial answer")
            && let Some(seen) = seen.lock().unwrap().take()
        {
            let _ = seen.send(());
        }
        Ok(())
    });
    let mut retry = request("budget", "Question that will be retried");
    retry.target = ConversationTarget::Project { project_id };
    let attempt = retry.request_id.clone();
    let worker = tutor.clone();
    let submitted = retry.clone();
    let running = tokio::spawn(async move { worker.run("main", submitted, events).await });
    tokio::time::timeout(Duration::from_secs(5), partial)
        .await
        .unwrap()
        .unwrap();
    tutor.cancel("main", &attempt).await.unwrap();
    let cancelled = running.await.unwrap().unwrap();
    assert!(matches!(cancelled.outcome, TutorOutcome::Cancelled));
    assert!(
        cancelled
            .session
            .messages
            .iter()
            .any(|m| m.text == "Partial answer")
    );

    projects["projects"][0]["goal"]["content"] = json!("b".repeat(100000));
    fs::write(files.0.join("projects.json"), projects.to_string()).unwrap();
    retry.request_id = "retry-budget".into();
    let error = tutor
        .run("main", retry.clone(), sink())
        .await
        .err()
        .expect("The expanded project context exceeds the history budget");
    assert!(error.contains("context limit"));
    let mut new = request(
        "budget-rejected-new",
        "A new conversation with the same context",
    );
    new.target = retry.target.clone();
    assert!(tutor.run("main", new, sink()).await.is_err());
    assert_eq!(tutor.conversations(None).await.unwrap().len(), 1);
    tutor.shutdown();
    drop(tutor);

    let tutor = service(&files, connection);
    let restored = tutor.conversations(None).await.unwrap();
    assert_eq!(
        serde_json::to_value(&restored[0]).unwrap(),
        serde_json::to_value(&cancelled.session).unwrap()
    );
    fs::write(files.0.join("projects.json"), original_projects).unwrap();
    let result = tutor.run("main", retry, sink()).await.unwrap();
    assert!(matches!(result.outcome, TutorOutcome::Completed { .. }));
    assert_eq!(result.session.messages.len(), 4);
    assert!(
        !result
            .session
            .messages
            .iter()
            .any(|m| m.text == "Partial answer")
    );
    server.join().unwrap();
}

/// Reloading during settings preparation must cancel the old page while allowing the new page.
#[test]
fn reloading_a_preparing_owner_cancels_only_the_old_window_lifetime() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .max_blocking_threads(1)
        .build()
        .unwrap();
    runtime.block_on(async {
        let files = Files::new();
        let (connection, server) = provider(vec![Response::Answer("New window answer")]);
        let tutor = service(&files, connection);
        let (entered, reached) = std::sync::mpsc::sync_channel(1);
        let (leave, release) = std::sync::mpsc::sync_channel(1);
        // Hold the only blocking worker so model-settings preparation cannot finish.
        let blocker = tokio::task::spawn_blocking(move || {
            entered.send(()).unwrap();
            release.recv().unwrap();
        });
        reached.recv_timeout(Duration::from_secs(5)).unwrap();
        let old = tutor.run("main", request("old-page", "Old window question"), sink());
        tokio::pin!(old);
        assert!(futures::poll!(old.as_mut()).is_pending());
        tutor.cancel_owner("main");
        // Capture the new page's scope before the queued old-page cancellation is processed.
        let new = tutor.run("main", request("new-page", "New window question"), sink());
        tokio::pin!(new);
        assert!(futures::poll!(new.as_mut()).is_pending());
        assert!(tutor.conversations(None).await.unwrap().is_empty());
        leave.send(()).unwrap();
        blocker.await.unwrap();
        let error = tokio::time::timeout(Duration::from_secs(5), old)
            .await
            .unwrap()
            .err()
            .expect("Preparation from the old window must not reach the model");
        assert!(error.contains("reloaded or closed"));
        let result = tokio::time::timeout(Duration::from_secs(5), new)
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(result.outcome, TutorOutcome::Completed { text } if text == "New window answer"));
        let sessions = tutor.conversations(None).await.unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, "chat-new-page");
        let payloads = server.join().unwrap();
        assert_eq!(payloads.len(), 1);
        assert!(!payloads[0].to_string().contains("Old window question"));
    });
}

/// Project facts consume the same message budget as system instructions and the new question.
#[tokio::test]
async fn application_context_limits_are_used_before_any_chat_is_saved() {
    let files = Files::new();
    let (connection, server) = provider(vec![Response::Answer("Independent answer")]);
    let config = ContextConfig {
        max_messages: 2,
        ..ContextConfig::default()
    };
    let tutor = service_with_context(&files, connection, config);
    let projects = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/mock-data/backend-interview.json"
    ));
    let data: Value = serde_json::from_str(projects).unwrap();
    let project_id = data["projects"][0]["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    fs::write(files.0.join("projects.json"), projects).unwrap();
    let mut project = request("limited-project", "Explain the project");
    project.target = ConversationTarget::Project { project_id };
    let error = tutor
        .run("main", project, sink())
        .await
        .err()
        .expect("System, project and question exceed two messages");
    assert!(error.contains("configured context limit"));
    assert!(tutor.conversations(None).await.unwrap().is_empty());
    let independent = tutor
        .run(
            "main",
            request("limited-chat", "Explain independently"),
            sink(),
        )
        .await
        .unwrap();
    assert!(matches!(
        independent.outcome,
        TutorOutcome::Completed { .. }
    ));
    assert_eq!(tutor.conversations(None).await.unwrap().len(), 1);
    assert_eq!(server.join().unwrap().len(), 1);
}

/// Native project history includes business events hidden by the chat presentation.
#[tokio::test]
async fn project_history_preserves_hidden_start_learning_input() {
    let files = Files::new();
    let (connection, server) = provider(vec![
        Response::Answer("Introduction"),
        Response::Answer("Next explanation"),
    ]);
    let tutor = service(&files, connection);
    let projects = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/mock-data/backend-interview.json"
    ));
    let data: Value = serde_json::from_str(projects).unwrap();
    let project_id = data["projects"][0]["project"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    fs::write(files.0.join("projects.json"), projects).unwrap();
    let mut start = request("introduction", "unused");
    start.target = ConversationTarget::Project {
        project_id: project_id.clone(),
    };
    start.input = TutorInput::StartLearning;
    let introduction = tutor.run("main", start, sink()).await.unwrap();
    assert_eq!(introduction.session.messages.len(), 1);
    assert!(
        introduction
            .session
            .messages
            .iter()
            .all(|message| message.role == MessageRole::Assistant)
    );
    let mut next = request("continuation", "Continue with the next topic");
    next.target = ConversationTarget::Project { project_id };
    tutor.run("main", next, sink()).await.unwrap();
    let payloads = server.join().unwrap();
    assert!(payloads[1].to_string().contains("start_learning"));
    assert!(payloads[1].to_string().contains("Introduction"));
    assert_eq!(
        payloads[1]
            .to_string()
            .matches("Continue with the next topic")
            .count(),
        1
    );
}
