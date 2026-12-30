//! Exercise the authenticated HTTP routes, worker, Rig protocol and SQL migrations
//! together. Only GitHub login and the external provider are replaced with fixtures.
mod account_merge;
mod annotations;
mod authentication;
mod community;
mod connections;
mod conversations;
mod drafting;
mod durability;
mod home;
mod learning;
mod notes;
mod projects;
mod reading;
mod search;
mod textbooks;
mod web;
use crate::{clients::llm, config::Config, models::identity::Identity, services::auth, storage};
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
    /// Identity used to inspect the same internal context supplied to the chat model.
    id: Uuid,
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
            &Identity::GitHub {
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
            id: owner,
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

    /// Observe the agent context after driving user actions through the normal HTTP routes.
    async fn context(&self, pool: &PgPool, project: &str) -> Value {
        json!(
            storage::learning::current(pool, self.id, project.parse().unwrap())
                .await
                .unwrap()
                .0
        )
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

/// Block a generation-only read after `learning::current` releases its project lock,
/// so both thread deletion and project deletion can proceed while a run is active.
async fn pause_execution(pool: &PgPool) -> sqlx::Transaction<'static, sqlx::Postgres> {
    let mut paused = pool.begin().await.unwrap();
    sqlx::query("LOCK TABLE swartz.textbook_revisions IN ACCESS EXCLUSIVE MODE")
        .execute(&mut *paused)
        .await
        .unwrap();
    paused
}

/// Allocate one admission key per new submission, independently of subscriptions.
fn question(connection: &str, text: &str) -> Value {
    json!({
        "requestKey": Uuid::new_v4(), "text": text,
        "connectionId": connection, "modelId": llm::models(rig::catalog::Catalog::builtin(), "groq")[0]["id"]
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

/// Run the authenticated API with a mock model and optional sandbox configuration.
/// The sandbox starts only when the model actually requests Bash.
async fn test_server(
    pool: &PgPool,
    model: &(impl rig::http_client::HttpClientExt + Clone + 'static),
    terminal_image: Option<&str>,
) -> (tokio::task::JoinHandle<()>, Account, Account) {
    let (server, user, other, _) = server_with_state(pool, model, terminal_image, None).await;
    (server, user, other)
}

/// Expose the running state for catalog refreshes and an isolated authoring worker.
async fn server_with_state(
    pool: &PgPool,
    model: &(impl rig::http_client::HttpClientExt + Clone + 'static),
    terminal_image: Option<&str>,
    temporal: Option<crate::config::Temporal>,
) -> (
    tokio::task::JoinHandle<()>,
    Account,
    Account,
    crate::AppState,
) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let mut config = Config::test(&origin);
    config.terminal_image = terminal_image.map(str::to_owned);
    config.temporal = temporal;
    let mut state = crate::state(config, pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(model.clone());
    crate::workers::conversations::recover(&state)
        .await
        .unwrap();
    let handle = state.clone();
    let server = tokio::spawn(async move {
        axum::serve(listener, crate::router(state)).await.unwrap();
    });
    let user = Account::new(pool, &origin, 1).await;
    let other = Account::new(pool, &origin, 2).await;
    (server, user, other, handle)
}

/// Admit a tool-capable learner question and return its actual run path.
async fn start_turn(reader: &Account, thread: &str, connection: &str, text: &str) -> String {
    let path = format!("/threads/{thread}/runs");
    let run = reader
        .request(
            Method::POST,
            &path,
            json!({"text":text,"connectionId":connection,
        "modelId":rig::providers::deepseek::DEEPSEEK_FLASH,"requestKey":Uuid::new_v4()}),
            StatusCode::ACCEPTED,
        )
        .await;
    format!("{path}/{}", run["id"].as_str().unwrap())
}

/// Inspect the tool definitions that reached the provider, independent of registration order.
fn tool_names(body: &Value) -> Vec<&str> {
    let mut names: Vec<_> = body["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|tool| tool["function"]["name"].as_str().unwrap())
        .collect();
    names.sort_unstable();
    names
}

/// Script one model round with real provider event framing and separately reported token counts.
fn notebook_turn(delta: Value, finish: &str, input: u64) -> MockHttpResponse {
    let chunk = json!({"id":"fixture","object":"chat.completion.chunk","created":1,
        "model":"deepseek-flash","choices":[{"index":0,"delta":delta,"finish_reason":null}]});
    let end = json!({"id":"fixture","object":"chat.completion.chunk","created":1,
        "model":"deepseek-flash","choices":[{"index":0,"delta":{},"finish_reason":finish}],
        "usage":{"prompt_tokens":input,"completion_tokens":10,"total_tokens":input+10}});
    MockHttpResponse::success_typed(
        format!("data: {chunk}\n\ndata: {end}\n\ndata: [DONE]\n\n"),
        "text/event-stream",
    )
}

/// Opt in before exercising search in chat and textbook workflows.
async fn enable_model_search(user: &Account) {
    user.request(
        Method::PUT,
        "/web-settings",
        json!({"provider":"model"}),
        StatusCode::NO_CONTENT,
    )
    .await;
}

/// Read a pending question after the live stream has published the frozen preview.
async fn pending_question(user: &Account, path: &str) -> (String, Value) {
    tokio::time::timeout(Duration::from_secs(8), async {
        loop {
            let run = user.get(path).await;
            assert_eq!(run["status"], "running", "{run}");
            if let Some((id, preview)) = run["questions"].as_object().and_then(|m| m.iter().next())
            {
                return (format!("{path}/questions/{id}"), preview.clone());
            }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    })
    .await
    .unwrap()
}

/// Emit one provider tool request through Rig's normal streaming transport.
fn learning_call(id: &str, name: &str, args: Value) -> MockHttpResponse {
    notebook_turn(
        json!({"role":"assistant","tool_calls":[{
            "id":id,"type":"function","index":0,"function":{"name":name,"arguments":args.to_string()}
        }]}),
        "tool_calls",
        100,
    )
}
