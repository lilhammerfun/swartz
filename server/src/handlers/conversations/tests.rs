//! Exercise the authenticated HTTP routes, worker, Rig protocol and SQL migrations
//! together. Only GitHub login and the external provider are replaced with fixtures.
use crate::{
    clients::{github::Identity, llm},
    config::Config,
    services::auth,
    storage,
};
use reqwest::{Client, Method, StatusCode, header};
use rig::{
    providers::registry::ConnectOptions,
    test_utils::{MockHttpResponse, SequencedHttpClient},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::time::Duration;
use uuid::Uuid;

/// A private session pointing at the test's loopback listener.
struct Account {
    /// Requests carry this account's session and the application's origin.
    client: Client,
    /// Versioned base URL of the test server.
    api: String,
}

impl Account {
    /// Seed a session without relying on a GitHub credential or browser.
    async fn new(pool: &PgPool, origin: &str, id: i64) -> Self {
        let owner = storage::auth::upsert(
            pool,
            &Identity {
                id,
                login: format!("student-{id}"),
                name: None,
            },
        )
        .await
        .unwrap();
        let token = auth::token();
        storage::auth::create_session(pool, owner, &auth::digest(&token))
            .await
            .unwrap();
        let mut headers = header::HeaderMap::new();
        headers.insert(header::ORIGIN, origin.parse().unwrap());
        headers.insert(
            header::COOKIE,
            format!("swartz_session={token}").parse().unwrap(),
        );
        let client = Client::builder()
            .no_proxy()
            .default_headers(headers)
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap();
        Self {
            client,
            api: format!("{origin}/api/v1"),
        }
    }

    /// Check the public status as well as the payload, including business failures.
    async fn request(
        &self,
        method: Method,
        path: &str,
        body: Value,
        expected: StatusCode,
    ) -> Value {
        let mut request = self.client.request(method, format!("{}{path}", self.api));
        if !body.is_null() {
            request = request.json(&body);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        let text = response.text().await.unwrap();
        assert_eq!(status, expected, "{path} returned {text}");
        if text.is_empty() {
            Value::Null
        } else {
            serde_json::from_str(&text).unwrap()
        }
    }

    /// Read a persisted resource or one of its projections.
    async fn get(&self, path: &str) -> Value {
        self.request(Method::GET, path, Value::Null, StatusCode::OK)
            .await
    }

    /// Check that removal succeeds without echoing a deleted resource.
    async fn delete(&self, path: &str) {
        self.request(Method::DELETE, path, Value::Null, StatusCode::NO_CONTENT)
            .await;
    }

    /// Read other accounts' resources and tombstones through the same public path.
    async fn assert_missing(&self, path: &str) {
        self.request(Method::GET, path, Value::Null, StatusCode::NOT_FOUND)
            .await;
    }

    /// Create a domain object and return its public identity.
    async fn create(&self, path: &str, body: Value) -> String {
        self.request(Method::POST, path, body, StatusCode::CREATED)
            .await["id"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    /// Admit a new question without waiting for its background execution.
    async fn submit(&self, thread: &str, connection: &str, text: &str) -> String {
        let path = format!("/threads/{thread}/runs");
        let run = self
            .request(
                Method::POST,
                &path,
                question(connection, text),
                StatusCode::ACCEPTED,
            )
            .await;
        format!("{path}/{}", run["id"].as_str().unwrap())
    }

    /// Submit a question through the real worker and wait for its terminal SSE snapshot.
    async fn ask(&self, thread: &str, connection: &str, text: &str) -> Value {
        let path = self.submit(thread, connection, text).await;
        self.completed(&path).await
    }

    /// Open the event stream independently of the request that admitted the run.
    async fn events(&self, run_path: &str) -> reqwest::Response {
        self.client
            .get(format!("{}{run_path}/events", self.api))
            .send()
            .await
            .unwrap()
            .error_for_status()
            .unwrap()
    }

    /// Verify that both a subscriber and a later read observe a saved response.
    async fn completed(&self, run_path: &str) -> Value {
        let events = self.events(run_path).await.text().await.unwrap();
        assert!(events.contains("event: run.snapshot"), "{events}");
        let result = self.get(run_path).await;
        assert_eq!(result["status"], "succeeded", "{result}");
        assert!(events.contains("\"status\":\"succeeded\""), "{events}");
        result
    }
}

/// Hold up model execution at the project-background read in this disposable
/// database. Releasing the transaction allows generation without a timing race.
async fn pause_execution(pool: &PgPool) -> sqlx::Transaction<'static, sqlx::Postgres> {
    let mut paused = pool.begin().await.unwrap();
    sqlx::query("LOCK TABLE swartz.projects IN ACCESS EXCLUSIVE MODE")
        .execute(&mut *paused)
        .await
        .unwrap();
    paused
}

/// Allocate one admission key per new submission, independently of subscriptions.
fn question(connection: &str, text: &str) -> Value {
    json!({
        "requestKey": Uuid::new_v4(), "text": text,
        "connectionId": connection, "modelId": llm::models("groq")[0]["id"]
    })
}

/// Supply deterministic chat-completion events at Rig's own transport boundary.
fn answer(text: &str) -> MockHttpResponse {
    let chunk = json!({"id":"fixture","object":"chat.completion.chunk","created":1,
        "model":"fixture","choices":[{"index":0,"delta":{"role":"assistant","content":text},"finish_reason":null}]});
    let end = json!({"id":"fixture","object":"chat.completion.chunk","created":1,
        "model":"fixture","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]});
    MockHttpResponse::success_typed(
        format!("data: {chunk}\n\ndata: {end}\n\ndata: [DONE]\n\n"),
        "text/event-stream",
    )
}

/// Run the authenticated API on a private port with only provider HTTP replaced.
async fn test_server(
    pool: &PgPool,
    model: &SequencedHttpClient,
) -> (tokio::task::JoinHandle<()>, Account, Account) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let config = Config {
        database_url: String::new(),
        listen_addr: listener.local_addr().unwrap().to_string(),
        public_origin: origin.clone(),
        github_client_id: String::new(),
        github_client_secret: String::new(),
        github_redirect_uri: String::new(),
        encryption_key: [7; 32],
        web_dir: String::new(),
    };
    let mut state = crate::state(config, pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(model.clone());
    let server = tokio::spawn(async move {
        axum::serve(listener, crate::router(state)).await.unwrap();
    });
    let user = Account::new(pool, &origin, 1).await;
    let other = Account::new(pool, &origin, 2).await;
    (server, user, other)
}

/// Apply project membership before the cursor so other projects never consume a sidebar page.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn project_chat_pages(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("unused")]);
    let (server, user, other) = test_server(&pool, &model).await;
    let project = user
        .create("/projects", json!({"title":"Geometry","background":""}))
        .await;
    let first = user.create("/threads", json!({"projectId":project})).await;
    let second = user.create("/threads", json!({"projectId":project})).await;
    let ungrouped = user.create("/threads", json!({})).await;
    let path = format!("/threads?projectId={project}&limit=1");
    let page = user.get(&path).await;
    assert_eq!(page["items"][0]["id"], second);
    let cursor = page["nextCursor"].as_str().unwrap();
    let older = user.get(&format!("{path}&cursor={cursor}")).await;
    assert_eq!(older["items"][0]["id"], first);
    assert!(older["nextCursor"].is_null());
    assert_eq!(other.get(&path).await["items"], json!([]));
    let default = user.get("/threads?root=true").await;
    assert_eq!(default["items"].as_array().unwrap().len(), 1);
    assert_eq!(default["items"][0]["id"], ungrouped);
    assert_eq!(
        user.get("/threads").await["items"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    user.request(
        Method::GET,
        &format!("{path}&root=true"),
        Value::Null,
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    server.abort();
}

/// Exercise excerpt suggestions through real account and project boundaries before writing a note.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn excerpt_placement(pool: PgPool) {
    let model = SequencedHttpClient::new([1, 2, 0, 99].map(|index| {
        MockHttpResponse::success(
            json!({"id":"fixture", "object":"chat.completion", "created":1,
            "model":"fixture","choices":[{"index":0,"message":{"role":"assistant",
            "content":json!({"index":index}).to_string()},"finish_reason":"stop"}],
            "usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}})
            .to_string(),
        )
    }));
    let (server, user, other) = test_server(&pool, &model).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"groq","apiKey":"fixture-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Geometry","background":"Private background"}),
        )
        .await;
    let note = user
        .create(
            "/notes",
            json!({"title":"Circles", "projectId":project, "markdown":"## Radius\n\nDefinition"}),
        )
        .await;
    let unrelated = user
        .create(
            "/notes",
            json!({"title":"Outside", "markdown":"Hidden body"}),
        )
        .await;
    let foreign = other
        .create("/notes", json!({"title":"Private note"}))
        .await;
    let mut input = json!({"connectionId":connection, "modelId":llm::models("groq")[0]["id"],
        "projectId":project,"step":"note","excerpt":"Diameter is twice the radius.",
        "drafts":{&note:{"title":"Unsaved title","preview":"Draft","headings":["## Radius"]},
                  &unrelated:{"title":"Outside","preview":"Hidden draft","headings":[]}}});
    let path = "/notes/suggest";
    let original = user.get(&format!("/notes/{note}")).await;
    other
        .request(Method::POST, path, input.clone(), StatusCode::NOT_FOUND)
        .await;
    let chosen = user
        .request(Method::POST, path, input.clone(), StatusCode::OK)
        .await;
    assert_eq!(chosen["noteId"], note);
    let mut position = json!({"connectionId":connection, "modelId":input["modelId"],"excerpt":input["excerpt"],
        "projectId":project, "step":"position", "blocks":["## Radius","Draft definition","## Area"]});
    for id in [&foreign, &unrelated] {
        position["noteId"] = json!(id);
        user.request(Method::POST, path, position.clone(), StatusCode::NOT_FOUND)
            .await;
    }
    position["noteId"] = json!(note);
    let location = user
        .request(Method::POST, path, position.clone(), StatusCode::OK)
        .await;
    assert_eq!(location["index"], 2);
    input["projectId"] = Value::Null;
    input["drafts"] = json!({});
    assert_eq!(
        user.request(Method::POST, path, input, StatusCode::OK)
            .await,
        json!({"noteId":null})
    );
    let invalid = user
        .request(
            Method::POST,
            path,
            position,
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(invalid["error"]["code"], "invalid_suggestion");
    assert_eq!(original, user.get(&format!("/notes/{note}")).await);
    let requests = model.requests();
    assert_eq!(requests.len(), 4);
    let first = String::from_utf8_lossy(&requests[0].body);
    assert!(first.contains("Unsaved title") && first.contains("Radius"));
    assert!(!first.contains("Hidden") && !first.contains("Private") && !first.contains(&note));
    let default = String::from_utf8_lossy(&requests[2].body);
    assert!(
        default.contains("Hidden body")
            && !default.contains("Circles")
            && !default.contains("Private note")
    );
    server.abort();
}

/// A branch uses its source for history, its root for project context and its
/// own identity for questions. Reading, moving and deleting must not regenerate.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn subthread_lifecycle(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("A circle has a radius and a diameter."),
        answer("Later root answer"),
        answer("The diameter is twice the radius."),
        answer("Nested answer"),
        answer("After deletion"),
    ]);
    let (server, user, other) = test_server(&pool, &model).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"groq","apiKey":"fixture-only"}),
        )
        .await;
    let child_connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","label":"Research","apiKey":"branch-fixture"}),
        )
        .await;
    let capabilities = format!("/model-connections/{child_connection}/capabilities");
    other.assert_missing(&capabilities).await;
    let models = user.get(&capabilities).await;
    let flash = rig::providers::deepseek::DEEPSEEK_FLASH;
    assert!(
        models["models"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["id"] == flash)
    );
    assert!(
        !user
            .get("/model-connections")
            .await
            .to_string()
            .contains("branch-fixture")
    );
    let project = user
        .create(
            "/projects",
            json!({"title":"Geometry","background":"Initial background"}),
        )
        .await;
    let root = user.create("/threads", json!({"projectId":project})).await;
    let note = user
        .create(
            "/notes",
            json!({"projectId":project,"markdown":"Independent note"}),
        )
        .await;
    let first = user.ask(&root, &connection, "Describe a circle.").await;
    let later = user.ask(&root, &connection, "Later root question").await;
    let branch_path = format!("/threads/{root}/branches");
    let source = json!({"sourceMessageId":first["resultMessageId"],"selectedText":"a radius"});
    let invalid = user
        .request(
            Method::POST,
            &branch_path,
            json!({"sourceMessageId":first["userMessageId"], "selectedText":"Describe"}),
            StatusCode::CONFLICT,
        )
        .await;
    assert_eq!(invalid["error"]["code"], "source_not_completed");
    other
        .request(
            Method::POST,
            &branch_path,
            source.clone(),
            StatusCode::NOT_FOUND,
        )
        .await;
    let child = user.create(&branch_path, source).await;
    let sibling = user
        .create(
            &branch_path,
            json!({
                "sourceMessageId": first["resultMessageId"],
                "selectedText":"A circle has a radius and a diameter."
            }),
        )
        .await;
    assert_ne!(child, sibling);
    let child_path = format!("/threads/{child}");
    other.assert_missing(&child_path).await;
    let empty = user.get(&format!("{child_path}/messages")).await;
    assert_eq!(empty["items"], json!([]));
    assert_eq!(empty["runs"], json!([]));
    assert_eq!(model.requests().len(), 2);
    let related = format!("/threads/{root}/related-threads");
    let paused = pause_execution(&pool).await;
    let runs = format!("{child_path}/runs");
    let body = json!({
        "text":"What is the ratio?", "requestKey":Uuid::new_v4(),
        "connectionId":child_connection, "modelId":flash
    });
    let run = user
        .request(Method::POST, &runs, body.clone(), StatusCode::ACCEPTED)
        .await;
    let run_path = format!("{runs}/{}", run["id"].as_str().unwrap());
    let mut events = user.events(&run_path).await;
    let snapshot = events.chunk().await.unwrap().unwrap();
    assert!(String::from_utf8_lossy(&snapshot).contains("\"running\""));
    drop(events);
    let active = user.get(&related).await;
    let active_child = active["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == child)
        .unwrap();
    assert_eq!(active_child["activeRunId"], run["id"]);
    assert_eq!(active_child["activeRunStatus"], "running");
    let recovered = user
        .request(Method::POST, &runs, body, StatusCode::ACCEPTED)
        .await;
    assert_eq!(recovered["id"], run["id"]);
    let busy = user
        .request(
            Method::POST,
            &runs,
            question(&connection, "Another question"),
            StatusCode::CONFLICT,
        )
        .await;
    assert_eq!(busy["error"]["code"], "thread_busy");
    let pending = user.get(&format!("{child_path}/messages")).await;
    assert_eq!(pending["items"].as_array().unwrap().len(), 1);
    assert_eq!(pending["items"][0]["canBranch"], false);
    assert_eq!(pending["runs"][0]["id"], run["id"]);

    // Siblings can run concurrently. Stopping one leaves the other subscribed
    // to its own execution and does not publish an answer for the stopped turn.
    let parallel = user
        .submit(&sibling, &connection, "Cancel this question")
        .await;
    user.request(
        Method::POST,
        &format!("{parallel}/stop"),
        Value::Null,
        StatusCode::OK,
    )
    .await;
    let stopped = user.events(&parallel).await.text().await.unwrap();
    assert!(stopped.contains("\"status\":\"cancelled\""), "{stopped}");
    assert!(user.get(&parallel).await["resultMessageId"].is_null());
    assert_eq!(user.get(&run_path).await["status"], "running");
    paused.rollback().await.unwrap();
    let response = user.completed(&run_path).await;
    assert!(user.get(&child_path).await["activeRunId"].is_null());
    let nested = user
        .create(
            &format!("{child_path}/branches"),
            json!({
                "sourceMessageId":response["resultMessageId"], "selectedText":"twice the radius"
            }),
        )
        .await;
    let root_view = user.get(&format!("/threads/{root}/messages")).await;
    assert_eq!(root_view["items"].as_array().unwrap().len(), 4);
    assert_eq!(root_view["branches"].as_array().unwrap().len(), 2);
    let direct = format!(
        "{branch_path}?sourceMessageId={}&limit=1",
        first["resultMessageId"].as_str().unwrap()
    );
    let page = user.get(&direct).await;
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    let next = format!("{direct}&cursor={}", page["nextCursor"].as_str().unwrap());
    let second = user.get(&next).await;
    assert_eq!(second["items"].as_array().unwrap().len(), 1);
    assert!(second["nextCursor"].is_null());
    assert_ne!(page["items"][0]["id"], second["items"][0]["id"]);
    assert_eq!(page["items"][0]["sourceThreadId"], root);
    assert_eq!(second["items"][0]["sourceThreadId"], root);
    other.assert_missing(&next).await;
    let unrelated = format!(
        "{branch_path}?sourceMessageId={}",
        later["resultMessageId"].as_str().unwrap()
    );
    assert_eq!(user.get(&unrelated).await["items"], json!([]));
    let rejected = user
        .request(
            Method::GET,
            &format!("{related}?cursor=invalid"),
            Value::Null,
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(rejected["error"]["code"], "invalid_cursor");
    let reopened = user.get(&format!("{child_path}/messages")).await;
    assert_eq!(reopened["runs"][0]["connectionId"], child_connection);
    assert_eq!(reopened["runs"][0]["modelId"], flash);
    assert_eq!(first["connectionId"], connection);
    assert!(reopened["runs"][0].get("requestSnapshot").is_none());
    assert_eq!(reopened["items"].as_array().unwrap().len(), 2);
    assert_eq!(reopened["items"][0]["text"], "What is the ratio?");
    assert_eq!(reopened["items"][1]["canBranch"], true);
    assert_eq!(reopened["branches"][0]["id"], nested);
    assert_eq!(reopened["branches"][0]["sourceThreadId"], child);
    let renamed = user
        .request(
            Method::PATCH,
            &child_path,
            json!({"title":"Diameter ratio"}),
            StatusCode::OK,
        )
        .await;
    assert_eq!(renamed["title"], "Diameter ratio");
    assert_eq!(renamed["sourceMessageId"], first["resultMessageId"]);
    assert_eq!(
        user.get(&related).await["items"].as_array().unwrap().len(),
        3
    );
    assert_eq!(
        user.get("/threads").await["items"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(model.requests().len(), 3);

    let destination = user
        .create(
            "/projects",
            json!({"title":"Math","background":"New background"}),
        )
        .await;
    let membership = json!({"projectId":destination});
    user.request(
        Method::PUT,
        &format!("{child_path}/project"),
        membership.clone(),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    user.request(
        Method::PUT,
        &format!("/threads/{root}/project"),
        membership,
        StatusCode::OK,
    )
    .await;
    let nested_path = format!("/threads/{nested}");
    let moved = user.get(&nested_path).await;
    assert_eq!(moved["rootThreadId"], root);
    assert_eq!(moved["projectId"], destination);
    assert_eq!(
        user.get(&format!("/notes/{note}")).await["projectId"],
        project
    );
    user.ask(&nested, &connection, "Explain the factor.").await;
    let moved_note = user
        .create("/notes", json!({"projectId":destination, "title":"Radius"}))
        .await;
    assert_eq!(user.get("/notes?q=Radius").await["items"], json!([]));
    assert_eq!(
        user.get(&format!("/notes?projectId={destination}&q=Radius"))
            .await["items"][0]["id"],
        moved_note
    );
    user.delete(&format!("/projects/{destination}")).await;
    assert_eq!(
        user.get("/notes?q=Radius").await["items"][0]["id"],
        moved_note
    );
    assert!(user.get(&nested_path).await["projectId"].is_null());
    user.ask(&nested, &connection, "Give an example.").await;

    // Inspect what Rig actually sent, including the frozen source cutoff and the new project.
    let requests = model.requests();
    assert_eq!(requests.len(), 5);
    let bodies: Vec<Value> = requests
        .iter()
        .map(|request| serde_json::from_slice(&request.body).unwrap())
        .collect();
    let child_input = bodies[2]["messages"].to_string();
    assert_eq!(requests[0].headers["authorization"], "Bearer fixture-only");
    assert_eq!(
        requests[2].headers["authorization"],
        "Bearer branch-fixture"
    );
    assert_eq!(bodies[2]["model"], flash);
    assert_eq!(requests[3].headers["authorization"], "Bearer fixture-only");
    assert!(child_input.contains("Describe a circle.") && child_input.contains("a diameter."));
    assert!(child_input.contains("Initial background") && !child_input.contains("Later root"));
    assert_eq!(child_input.matches("Selected passage:").count(), 1);
    let nested_input = bodies[3]["messages"].to_string();
    assert!(
        nested_input.contains("Describe a circle.") && nested_input.contains("What is the ratio?")
    );
    assert!(nested_input.contains("The diameter is twice the radius."));
    assert!(!nested_input.contains("Later root") && !nested_input.contains("Initial background"));
    assert!(nested_input.contains("New background"));
    let follow_up = bodies[4]["messages"].to_string();
    assert!(!follow_up.contains("New background") && !follow_up.contains("Initial background"));
    assert_eq!(follow_up.matches("Selected passage:").count(), 2);

    // Removing a branch during a nested turn closes that stream and makes the
    // subtree unavailable. Repeating removal cannot affect a sibling.
    let paused = pause_execution(&pool).await;
    let active_nested = user
        .submit(&nested, &connection, "Remove during generation")
        .await;
    let events = user.events(&active_nested).await;
    user.delete(&child_path).await;
    let removed = events.text().await.unwrap();
    assert!(removed.contains("event: thread.deleted"), "{removed}");
    paused.rollback().await.unwrap();
    user.delete(&child_path).await;
    user.assert_missing(&nested_path).await;
    user.assert_missing(&active_nested).await;
    let remaining = user.get(&related).await;
    assert_eq!(remaining["items"].as_array().unwrap().len(), 1);
    assert_eq!(remaining["items"][0]["id"], sibling);
    user.delete(&format!("/threads/{root}")).await;
    user.assert_missing(&format!("/threads/{sibling}")).await;
    assert_eq!(
        user.get(&format!("/notes/{note}")).await["markdown"],
        "Independent note"
    );
    assert_eq!(model.requests().len(), 5);
    server.abort();
}
