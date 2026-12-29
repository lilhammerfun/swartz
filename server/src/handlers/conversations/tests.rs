//! Exercise the authenticated HTTP routes, worker, Rig protocol and SQL migrations
//! together. Only GitHub login and the external provider are replaced with fixtures.
mod account_merge;
mod annotations;
mod drafting;
mod durability;
mod search;
mod textbooks;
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

/// Refresh an existing connection, then use its new tools and reasoning settings in a real run.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn refreshed_model_in_chat(pool: PgPool) {
    let event = json!({"type":"response.completed","sequence_number":1,"response":{
        "id":"resp_1","object":"response","created_at":0,"status":"completed","model":"gpt-fixture","tools":[],
        "usage":{"input_tokens":240,"output_tokens":10,"total_tokens":250},
        "output":[{"type":"message","id":"msg_1","role":"assistant","status":"completed",
        "content":[{"type":"output_text","text":"Hi","annotations":[]}]}]
    }});
    let model = SequencedHttpClient::new([MockHttpResponse::success_typed(
        format!("event: response.completed\ndata: {event}\n\n"),
        "text/event-stream",
    )]);
    let (server, user, _, state) = server_with_state(&pool, &model, None, None).await;
    let catalog = state.catalog;
    let id = user
        .create(
            "/model-connections",
            json!({"providerId":"openai","apiKey":"fixture"}),
        )
        .await;
    let path = format!("/model-connections/{id}/capabilities");
    let before = user.get(&path).await;
    assert!(
        !before["models"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["id"] == "gpt-fixture")
    );
    catalog.send_replace(
        crate::clients::catalog::merge(
            r#"{"openai":{"models":{"gpt-fixture":{
        "name":"Test model","tool_call":true,"reasoning":true,
        "reasoning_options":[{"type":"effort","values":["low","high"]}],
        "limit":{"input":922000,"context":1050000},"modalities":{"input":["text"],"output":["text"]}
    }}}}"#,
        )
        .unwrap(),
    );
    let after = user.get(&path).await;
    let choice = after["models"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == "gpt-fixture")
        .unwrap();
    assert_eq!(choice["tools"], true);
    assert_eq!(choice["efforts"], json!(["low", "high"]));
    let project = user
        .create("/projects", json!({"title":"Study","background":""}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{thread}/runs");
    let mut input = question(&id, "Hi");
    input["modelId"] = choice["id"].clone();
    input["options"] = json!({"effort":"high","notebook":true});
    let run = user
        .request(Method::POST, &runs, input, StatusCode::ACCEPTED)
        .await;
    let saved = user
        .completed(&format!("{runs}/{}", run["id"].as_str().unwrap()))
        .await;
    assert_eq!(saved["context"], json!({"used":240,"limit":922000}));
    let body: Value = serde_json::from_slice(&model.requests()[0].body).unwrap();
    assert_eq!(body["model"], "gpt-fixture");
    assert_eq!(body["reasoning"]["effort"], "high");
    assert!(
        !body["tools"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["name"] == "note_read")
    );
    server.abort();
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

/// Exercise saved destinations through Rig without sending credentials outside the test.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn gateway_connection(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("OK"),
        answer("Hello"),
        MockHttpResponse::ErrorResponse(StatusCode::UNAUTHORIZED, "private upstream body".into()),
    ]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    enable_model_search(&user).await;
    let base = "https://gateway.example.com/infer/v1";
    let id = user
        .create(
            "/model-connections",
            json!({
                "providerId":"deepseek","baseUrl":format!("{base}/"),"apiKey":"gateway-fixture"
            }),
        )
        .await;
    let path = format!("/model-connections/{id}");
    let test = format!("{path}/test");
    let request = json!({"modelId":"company/deepseek"});
    let saved = user.get("/model-connections").await;
    assert_eq!(saved["items"][0]["baseUrl"], base);
    assert!(saved["defaultModel"].is_null());
    let default_path = format!("{path}/default-model");
    other
        .request(
            Method::PUT,
            &default_path,
            request.clone(),
            StatusCode::NOT_FOUND,
        )
        .await;
    user.request(
        Method::PUT,
        &default_path,
        request.clone(),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert_eq!(
        user.get("/model-connections").await["defaultModel"],
        json!({"connectionId":id,"modelId":"company/deepseek"})
    );
    assert!(other.get("/model-connections").await["defaultModel"].is_null());
    let visibility = format!("{path}/visible-models");
    other
        .request(
            Method::PUT,
            &visibility,
            json!({"modelIds":[]}),
            StatusCode::NOT_FOUND,
        )
        .await;
    for ids in [json!(["deepseek-v4-pro"]), json!([]), Value::Null] {
        user.request(
            Method::PUT,
            &visibility,
            json!({"modelIds":ids}),
            StatusCode::NO_CONTENT,
        )
        .await;
        assert_eq!(
            user.get("/model-connections").await["items"][0]["visibleModelIds"],
            ids
        );
    }
    assert!(!saved.to_string().contains("gateway-fixture"));
    assert!(user.get(&format!("{path}/capabilities")).await["webConnection"].is_null());
    user.request(
        Method::PUT,
        "/web-settings",
        json!({"provider":"deepseek","connectionId":id}),
        StatusCode::NOT_FOUND,
    )
    .await;
    other
        .request(Method::POST, &test, request.clone(), StatusCode::NOT_FOUND)
        .await;
    user.request(
        Method::PATCH,
        &path,
        json!({"baseUrl":""}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    user.request(
        Method::PATCH,
        &path,
        json!({"label":"Work"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.request(Method::POST, &test, request.clone(), StatusCode::NO_CONTENT)
        .await;
    let project = user
        .create("/projects", json!({"title":"Study","background":""}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{thread}/runs");
    let run = user
        .request(
            Method::POST,
            &runs,
            json!({"requestKey":Uuid::new_v4(),
        "text":"Hi","connectionId":id,"modelId":request["modelId"]}),
            StatusCode::ACCEPTED,
        )
        .await;
    user.completed(&format!("{runs}/{}", run["id"].as_str().unwrap()))
        .await;
    let error = user
        .request(
            Method::POST,
            &test,
            request,
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(error["error"]["code"], "provider_auth");
    assert!(!error.to_string().contains("private upstream body"));
    let requests = model.requests();
    assert_eq!(requests.len(), 3);
    for sent in requests {
        assert_eq!(sent.uri, format!("{base}/chat/completions"));
        assert_eq!(sent.headers["authorization"], "Bearer gateway-fixture");
        let body: Value = serde_json::from_slice(&sent.body).unwrap();
        assert_eq!(body["model"], "company/deepseek");
        assert!(tool_names(&body).is_empty());
        assert_eq!(body["stream"], true);
    }
    user.request(
        Method::PATCH,
        &path,
        json!({"baseUrl":"","apiKey":"direct-fixture"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert_eq!(
        user.get(&format!("{path}/capabilities")).await["webConnection"]["connectionId"],
        id
    );
    user.delete(&path).await;
    assert!(user.get("/model-connections").await["defaultModel"].is_null());
    server.abort();
}

/// Ordinary questions get the configured tools every turn. An accepted send keeps its
/// original identity when settings change, while a new question uses the new provider.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn automatic_chat_tools(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("Hello"), answer("Next"), answer("Ready")]);
    let (server, user, _) = test_server(&pool, &model, Some("sandbox-fixture")).await;
    let id = user.create("/model-connections",
        json!({"providerId":"deepseek","baseUrl":"https://gateway.example.com/v1","apiKey":"fixture"})).await;
    let ds = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"direct-fixture"}),
        )
        .await;
    let project = user
        .create("/projects", json!({"title":"Study","background":""}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{thread}/runs");
    let first = json!({"requestKey":Uuid::new_v4(), "connectionId":id,
        "modelId":rig::providers::deepseek::DEEPSEEK_V4_PRO, "text":"Hi"});
    let run = user
        .request(Method::POST, &runs, first.clone(), StatusCode::ACCEPTED)
        .await;
    let saved = user
        .completed(&format!("{runs}/{}", run["id"].as_str().unwrap()))
        .await;
    assert!(saved["tools"].as_array().unwrap().is_empty());
    user.request(
        Method::PUT,
        "/web-settings",
        json!({"provider":"deepseek","connectionId":ds}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let replay = user
        .request(Method::POST, &runs, first.clone(), StatusCode::ACCEPTED)
        .await;
    assert_eq!(run["id"], replay["id"]);

    for options in [
        json!({"effort":"high"}),
        json!({"web":false,"terminal":false}),
    ] {
        let mut follow_up = first.clone();
        follow_up["requestKey"] = json!(Uuid::new_v4());
        follow_up["options"] = options;
        let accepted = user
            .request(Method::POST, &runs, follow_up, StatusCode::ACCEPTED)
            .await;
        user.completed(&format!("{runs}/{}", accepted["id"].as_str().unwrap()))
            .await;
    }
    let requests = model.requests();
    assert_eq!(requests.len(), 3);
    let body = |i: usize| serde_json::from_slice::<Value>(&requests[i].body).unwrap();
    assert_eq!(
        tool_names(&body(0)),
        [
            "ask_user",
            "bash",
            "list_jobs",
            "record_learning",
            "subagent",
            "update_learner_profile"
        ]
    );
    assert_eq!(
        tool_names(&body(1)),
        [
            "ask_user",
            "bash",
            "list_jobs",
            "record_learning",
            "subagent",
            "update_learner_profile",
            "web_fetch",
            "web_search"
        ]
    );
    assert_eq!(body(1)["reasoning_effort"], "high");
    assert_eq!(
        tool_names(&body(2)),
        [
            "ask_user",
            "list_jobs",
            "record_learning",
            "subagent",
            "update_learner_profile"
        ]
    );
    server.abort();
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

/// Inspect actual provider payloads without making a paid search request.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn hosted_search(pool: PgPool) {
    let model = SequencedHttpClient::new(
        (0..2).map(|_| MockHttpResponse::ErrorResponse(StatusCode::UNAUTHORIZED, "fixture".into())),
    );
    let (server, user, _) = test_server(&pool, &model, None).await;
    enable_model_search(&user).await;
    let project = user
        .create("/projects", json!({"title":"Search","background":""}))
        .await;
    for (provider, kind) in [
        ("openai", "web_search"),
        ("anthropic", "web_search_20250305"),
    ] {
        let id = user
            .create(
                "/model-connections",
                json!({"providerId":provider,"apiKey":"fixture"}),
            )
            .await;
        let caps = user
            .get(&format!("/model-connections/{id}/capabilities"))
            .await;
        assert_eq!(caps["webConnection"]["provider"], "native");
        assert!(
            !caps["tools"]
                .as_array()
                .unwrap()
                .contains(&json!("web_fetch"))
        );
        let model_id = &caps["models"]
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["tools"] == true)
            .unwrap()["id"];
        let thread = user.create("/threads", json!({"projectId":project})).await;
        let runs = format!("/threads/{thread}/runs");
        let run = user.request(Method::POST,&runs,json!({"requestKey":Uuid::new_v4(),"connectionId":id,"modelId":model_id,"text":"Research this"}),StatusCode::ACCEPTED).await;
        user.events(&format!("{runs}/{}", run["id"].as_str().unwrap()))
            .await
            .text()
            .await
            .unwrap();
        let body: Value = serde_json::from_slice(&model.requests().last().unwrap().body).unwrap();
        let tools = body["tools"].as_array().unwrap();
        assert!(
            tools.iter().any(|tool| tool["type"] == kind),
            "{provider} {tools:?}"
        );
        assert!(!tools.iter().any(|tool| tool["name"] == "note_read"));
    }
    server.abort();
}

/// Web access is account scoped and an explicitly pinned connection cannot be silently replaced.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn personal_web_settings(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("Ready")]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let key = "fixture-search-1234";
    let deepseek = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"model-one"}),
        )
        .await;
    let second = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"model-two"}),
        )
        .await;
    let groq = user
        .create(
            "/model-connections",
            json!({"providerId":"groq","apiKey":"other-model"}),
        )
        .await;
    let settings = "/web-settings";
    let model_caps = format!("/model-connections/{groq}/capabilities");
    let ds_caps = format!("/model-connections/{deepseek}/capabilities");
    assert!(user.get(&ds_caps).await["webConnection"].is_null());
    enable_model_search(&user).await;
    assert_eq!(
        user.get(settings).await["selected"],
        json!({"provider":"model"})
    );
    assert_eq!(
        user.get(&ds_caps).await["webConnection"],
        json!({"provider":"deepseek","connectionId":deepseek})
    );
    let caps = user.get(&model_caps).await;
    assert!(caps["webConnection"].is_null());
    let model_id = caps["models"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["tools"] == true)
        .unwrap()["id"]
        .clone();
    let project = user
        .create("/projects", json!({"title":"Study","background":""}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{thread}/runs");
    let mut input = json!({"requestKey":Uuid::new_v4(),"connectionId":groq,"modelId":model_id,
        "text":"Research this topic","options":{"web":true}});
    let error = user
        .request(
            Method::POST,
            &runs,
            input.clone(),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(error["error"]["code"], "web_unavailable");
    let pick = json!({"provider":"deepseek","connectionId":second});
    other
        .request(Method::PUT, settings, pick.clone(), StatusCode::NOT_FOUND)
        .await;
    user.request(
        Method::PUT,
        settings,
        json!({"provider":"deepseek","connectionId":groq}),
        StatusCode::NOT_FOUND,
    )
    .await;
    user.request(
        Method::PUT,
        settings,
        json!({"provider":"tavily"}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    user.request(
        Method::PUT,
        settings,
        json!({"provider":"tavily","apiKey":key}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let saved = user.get(settings).await;
    assert_eq!(saved["tavilyKeySuffix"], "1234");
    assert_eq!(saved["selected"]["provider"], "tavily");
    assert!(!saved.to_string().contains(key));
    assert_eq!(
        other.get(settings).await,
        json!({"selected":null,"tavilyKeySuffix":null})
    );
    assert_eq!(
        user.get(&model_caps).await["webConnection"],
        saved["selected"]
    );
    assert_eq!(user.get(&ds_caps).await["webConnection"], saved["selected"]);
    let encrypted: Vec<u8> =
        sqlx::query_scalar("SELECT encrypted_tavily_key FROM swartz.web_settings")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(
        !encrypted
            .windows(key.len())
            .any(|bytes| bytes == key.as_bytes())
    );
    input["options"]["webConnection"] = saved["selected"].clone();
    user.request(Method::PUT, settings, pick.clone(), StatusCode::NO_CONTENT)
        .await;
    assert_eq!(user.get(&model_caps).await["webConnection"], pick);
    assert_eq!(user.get(&ds_caps).await["webConnection"], pick);
    let stale = user
        .request(
            Method::POST,
            &runs,
            input.clone(),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(stale["error"]["code"], "web_unavailable");
    user.request(
        Method::PUT,
        settings,
        json!({"provider":"tavily"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let accepted = user
        .request(Method::POST, &runs, input, StatusCode::ACCEPTED)
        .await;
    let result = user
        .completed(&format!("{runs}/{}", accepted["id"].as_str().unwrap()))
        .await;
    assert!(!result.to_string().contains(key));
    let snapshot: Value = sqlx::query_scalar("SELECT request_snapshot FROM swartz.runs")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(snapshot["options"]["webConnection"], saved["selected"]);
    assert!(!snapshot.to_string().contains(key));
    user.request(
        Method::PUT,
        settings,
        json!({"provider":"none"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert!(user.get(&ds_caps).await["webConnection"].is_null());
    assert!(user.get(&model_caps).await["webConnection"].is_null());
    user.request(Method::PUT, settings, pick.clone(), StatusCode::NO_CONTENT)
        .await;
    user.delete("/web-settings/tavily").await;
    assert_eq!(
        user.get(settings).await,
        json!({"selected":pick,"tavilyKeySuffix":null})
    );
    user.delete(&format!("/model-connections/{second}")).await;
    assert!(user.get(&model_caps).await["webConnection"].is_null());
    server.abort();
}

/// Account notes are searchable by the owner but never automatically exposed to a model.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn account_library(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("Please mention a note.")]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let (connection, project, thread) = {
        let connection = user
            .create(
                "/model-connections",
                json!({"providerId":"deepseek","apiKey":"fixture-only"}),
            )
            .await;
        let project = user.create("/projects", json!({"title":"Geometry"})).await;
        let thread = user.create("/threads", json!({"projectId":project})).await;
        (connection, project, thread)
    };
    let id = user
        .create(
            "/notes",
            json!({"title":"Formula","markdown":format!("{}PrivateNeedle", "a".repeat(300))}),
        )
        .await;
    let path = format!("/notes/{id}");
    let target = json!({"noteId":id});
    other
        .request(
            Method::PUT,
            "/favorites",
            target.clone(),
            StatusCode::NOT_FOUND,
        )
        .await;
    for _ in 0..2 {
        user.request(
            Method::PUT,
            "/favorites",
            target.clone(),
            StatusCode::NO_CONTENT,
        )
        .await;
    }
    assert_eq!(other.get("/favorites").await["items"], json!([]));
    let query = "/notes?q=privateneedle";
    let hits = user.get(query).await;
    assert_eq!(hits["items"][0]["id"], id);
    assert!(hits["items"][0].get("projectId").is_none());
    assert_eq!(other.get(query).await["items"], json!([]));
    other.assert_missing(&path).await;
    user.ask(&thread, &connection, "Find my notes").await;
    let request: Value = serde_json::from_slice(&model.requests()[0].body).unwrap();
    assert!(
        !tool_names(&request)
            .iter()
            .any(|name| name.starts_with("note_"))
    );
    assert!(!request.to_string().contains("PrivateNeedle"));
    user.request(
        Method::PUT,
        &path,
        json!({"expectedVersion":1,"title":"Updated","markdown":"Saved"}),
        StatusCode::OK,
    )
    .await;
    user.delete(&format!("/projects/{project}")).await;
    let saved = user.get("/favorites").await;
    assert_eq!(saved["items"].as_array().unwrap().len(), 1);
    assert_eq!(saved["items"][0]["title"], "Updated");
    let shortcut = format!("/favorites/{}", saved["items"][0]["id"].as_str().unwrap());
    other
        .request(
            Method::DELETE,
            &shortcut,
            Value::Null,
            StatusCode::NOT_FOUND,
        )
        .await;
    user.delete(&shortcut).await;
    assert_eq!(user.get("/favorites").await["items"], json!([]));
    assert_eq!(user.get(&path).await["markdown"], "Saved");
    server.abort();
}

/// The newest successful turn wins even within a single chat. Home never calls the model.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn home_resume(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("First answer."), answer("Last answer.")]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    assert_eq!(user.get("/projects").await["items"], json!([]));
    let ensure = || {
        user.request(
            Method::PUT,
            "/projects/default",
            json!({"title":"My learning project"}),
            StatusCode::OK,
        )
    };
    let (first, second) = tokio::join!(ensure(), ensure());
    assert_eq!(first, second);
    assert_eq!(first["items"].as_array().unwrap().len(), 1);
    assert_eq!(first["items"][0]["title"], "My learning project");
    assert_eq!(first["items"][0]["autoName"], true);
    assert_eq!(user.get("/projects").await, first);
    assert_eq!(other.get("/projects").await["items"], json!([]));
    assert_eq!(user.get("/threads").await["items"], json!([]));
    assert!(model.requests().is_empty());
    let project = first["items"][0]["id"].as_str().unwrap();
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let path = format!("/projects/{project}/resume");
    other.assert_missing(&path).await;
    let empty = user.get(&path).await;
    assert_eq!(empty["hasPlan"], false);
    assert!(empty["last"].is_null());
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture-only"}),
        )
        .await;
    for question in ["Diameter?", "Radius?"] {
        user.ask(&thread, &connection, question).await;
        let home = user.get(&path).await;
        assert_eq!(home["last"]["question"], question);
        assert_eq!(home["last"]["thread"], thread);
    }
    assert_eq!(model.requests().len(), 2);
    user.delete(&format!("/threads/{thread}")).await;
    assert_eq!(user.get(&path).await, empty);
    server.abort();
}

/// Creating a project manually or editing a placeholder prevents automatic naming.
/// Deleting the last project must not restore any of its content on the next visit.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn home_existing_project(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("A reply.")]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let title = json!({"title":"My learning project"});
    let project = user.create("/projects", title.clone()).await;
    let ensure = || {
        user.request(
            Method::PUT,
            "/projects/default",
            title.clone(),
            StatusCode::OK,
        )
    };
    let existing = ensure().await;
    assert_eq!(existing["items"][0]["id"], project);
    assert_eq!(existing["items"][0]["autoName"], false);
    user.delete(&format!("/projects/{project}")).await;
    let next = ensure().await;
    let current = next["items"][0]["id"].as_str().unwrap();
    assert_ne!(current, project);
    let saved = user
        .request(
            Method::PATCH,
            &format!("/projects/{current}"),
            json!({"title":"My topic"}),
            StatusCode::OK,
        )
        .await;
    assert_eq!(saved["autoName"], false);
    assert_eq!(ensure().await["items"], json!([saved]));
    assert!(model.requests().is_empty());
    server.abort();
}

/// A separate naming request uses the first accepted turn and never overrides a manual rename.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn home_naming(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("Use GROUP BY."),MockHttpResponse::success(
        json!({"id":"fixture","object":"chat.completion","created":1,"model":"fixture",
        "choices":[{"index":0,"message":{"role":"assistant","content":"SQL aggregation"},"finish_reason":"stop"}],
        "usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}).to_string())]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let text = "How can I count orders by product?";
    let start = user
        .request(
            Method::PUT,
            "/projects/default",
            json!({"title":"My learning project"}),
            StatusCode::OK,
        )
        .await;
    let project = start["items"][0]["id"].as_str().unwrap();
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"groq","apiKey":"fixture-only"}),
        )
        .await;
    let path = user.submit(&thread, &connection, text).await;
    user.completed(&path).await;
    let run = path.rsplit('/').next().unwrap();
    let naming = format!("/projects/{project}/name-from/{run}");
    for account in [&other, &user, &user] {
        account
            .request(Method::POST, &naming, Value::Null, StatusCode::NO_CONTENT)
            .await;
    }
    assert_eq!(
        user.get("/projects").await["items"][0]["title"],
        "SQL aggregation"
    );
    user.request(
        Method::PATCH,
        &format!("/projects/{project}"),
        json!({"title":"My own name"}),
        StatusCode::OK,
    )
    .await;
    storage::projects::name_if_unchanged(
        &pool,
        user.id,
        project.parse().unwrap(),
        run.parse().unwrap(),
        "Too late",
    )
    .await
    .unwrap();
    assert_eq!(
        user.get("/projects").await["items"][0]["title"],
        "My own name"
    );
    assert_eq!(model.requests().len(), 2);
    server.abort();
}

/// Verify the calendar against real prompts and notes, including both sides of its UTC cutoff.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn project_study_activity(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("A chord through the center.")]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let project = user
        .create("/projects", json!({"title":"Geometry","background":""}))
        .await;
    let path = format!("/projects/{project}/study/activity");
    other.assert_missing(&path).await;
    let empty = user.get(&path).await;
    assert_eq!(empty["days"], json!([]));
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture-only"}),
        )
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    user.ask(&thread, &connection, "Diameter?").await;
    user.create("/notes", json!({"markdown":"Account note"}))
        .await;
    let today = empty["end"]
        .as_str()
        .unwrap()
        .parse::<chrono::NaiveDate>()
        .unwrap();
    let start = today - chrono::Duration::days(364);
    assert_eq!(empty["start"], json!(start));
    // Simulate notes created before the Library became account-wide.
    for offset in [0, -1] {
        let note = user.create("/notes", json!({"markdown":"Past note"})).await;
        sqlx::query("UPDATE swartz.notes SET created_at=$2,project_id=$3 WHERE id=$1")
            .bind(note.parse::<Uuid>().unwrap())
            .bind(
                start.and_time(chrono::NaiveTime::MIN).and_utc()
                    + chrono::Duration::seconds(offset),
            )
            .bind(project.parse::<Uuid>().unwrap())
            .execute(&pool)
            .await
            .unwrap();
    }
    assert_eq!(
        user.get(&path).await["days"],
        json!([
            {"date":start,"questions":0,"notes":1},
            {"date":today,"questions":1,"notes":0}
        ])
    );
    user.delete(&format!("/threads/{thread}")).await;
    assert_eq!(user.get(&path).await["days"].as_array().unwrap().len(), 1);
    server.abort();
}

/// Apply project membership before the cursor so other projects never consume a sidebar page.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn project_chat_pages(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("unused")]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let project = user
        .create("/projects", json!({"title":"Geometry","background":""}))
        .await;
    let second_project = user
        .create("/projects", json!({"title":"Physics","background":""}))
        .await;
    let first = user.create("/threads", json!({"projectId":project})).await;
    let second = user.create("/threads", json!({"projectId":project})).await;
    let separate = user
        .create("/threads", json!({"projectId":second_project}))
        .await;
    let missing_project = user
        .request(
            Method::POST,
            "/threads",
            json!({}),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(missing_project["error"]["code"], "project_required");
    let invalid_move = user
        .request(
            Method::PUT,
            &format!("/threads/{first}/project"),
            json!({"projectId":null}),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(invalid_move["error"]["code"], "project_required");
    let path = format!("/threads?projectId={project}&limit=1");
    let page = user.get(&path).await;
    assert_eq!(page["items"][0]["id"], second);
    let cursor = page["nextCursor"].as_str().unwrap();
    let older = user.get(&format!("{path}&cursor={cursor}")).await;
    assert_eq!(older["items"][0]["id"], first);
    assert!(older["nextCursor"].is_null());
    assert_eq!(other.get(&path).await["items"], json!([]));
    let other_page = user
        .get(&format!("/threads?projectId={second_project}"))
        .await;
    assert_eq!(other_page["items"].as_array().unwrap().len(), 1);
    assert_eq!(other_page["items"][0]["id"], separate);
    assert_eq!(
        user.get("/threads").await["items"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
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
    let (server, user, other) = test_server(&pool, &model, None).await;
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
    let other_project = user
        .create("/projects", json!({"title":"Other","background":""}))
        .await;
    let note = user
        .create(
            "/notes",
            json!({"title":"Circles", "markdown":"## Radius\n\nDefinition"}),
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
    let mut input = json!({"connectionId":connection, "modelId":llm::models(rig::catalog::Catalog::builtin(), "groq")[0]["id"],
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
    assert_eq!(chosen["noteId"], note.as_str().min(unrelated.as_str()));
    let mut position = json!({"connectionId":connection, "modelId":input["modelId"],"excerpt":input["excerpt"],
        "projectId":project, "step":"position", "blocks":["## Radius","Draft definition","## Area"]});
    {
        let id = &foreign;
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
    let missing_suggest_project = user
        .request(
            Method::POST,
            path,
            input.clone(),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(missing_suggest_project["error"]["code"], "project_required");
    input["projectId"] = json!(other_project);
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
    assert!(first.contains("Hidden draft") && !first.contains("Private") && !first.contains(&note));
    let second_project_prompt = String::from_utf8_lossy(&requests[2].body);
    assert!(
        second_project_prompt.contains("Hidden body")
            && second_project_prompt.contains("Circles")
            && !second_project_prompt.contains("Private note")
    );
    server.abort();
}

/// Verify the settings seen when switching projects and reopening the workspace.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn project_answer_previews(pool: PgPool) {
    let model = SequencedHttpClient::new([]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let id = user.create("/projects", json!({"title":"Study"})).await;
    let other = user.create("/projects", json!({"title":"Other"})).await;
    let path = format!("/projects/{id}");
    let saved = user
        .request(
            Method::PATCH,
            &path,
            json!({"title":"Study","showAnswerPreview":false,"answerPreviewLines":2}),
            StatusCode::OK,
        )
        .await;
    assert_eq!(saved["showAnswerPreview"], false);
    assert_eq!(saved["answerPreviewLines"], 2);
    user.request(
        Method::PATCH,
        &path,
        json!({"title":"Study","answerPreviewLines":0}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    user.request(
        Method::PATCH,
        &path,
        json!({"title":"Renamed"}),
        StatusCode::OK,
    )
    .await;
    let projects = user.get("/projects").await;
    let items = projects["items"].as_array().unwrap();
    let updated = items.iter().find(|p| p["id"] == id).unwrap();
    let unchanged = items.iter().find(|p| p["id"] == other).unwrap();
    assert_eq!(updated["showAnswerPreview"], false);
    assert_eq!(updated["answerPreviewLines"], 2);
    assert_eq!(unchanged["showAnswerPreview"], true);
    assert_eq!(unchanged["answerPreviewLines"], 8);
    let enabled = user
        .request(
            Method::PATCH,
            &path,
            json!({"title":"Renamed","showAnswerPreview":true}),
            StatusCode::OK,
        )
        .await;
    assert_eq!(enabled["showAnswerPreview"], true);
    assert_eq!(enabled["answerPreviewLines"], 2);
    server.abort();
}

/// A branch uses its source for history, its root for project context and its
/// own identity for questions. Reading, moving and deleting must not regenerate.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn subthread_lifecycle(pool: PgPool) {
    let ratio_reply = format!(
        "The diameter is twice the radius.\n\n{}",
        "Diameter. ".repeat(24)
    );
    let model = SequencedHttpClient::new([
        answer("A circle has a radius and a diameter."),
        answer("Later root answer"),
        answer(&ratio_reply),
        answer("Nested answer"),
        answer("After deletion"),
    ]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    enable_model_search(&user).await;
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
        .create("/notes", json!({"markdown":"Independent note"}))
        .await;
    assert!(user.get("/notes").await["items"][0]["lastOpenedAt"].is_null());
    user.request(
        Method::POST,
        &format!("/notes/{note}/open"),
        json!({}),
        StatusCode::OK,
    )
    .await;
    assert!(user.get("/notes").await["items"][0]["lastOpenedAt"].is_string());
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
    for invalid_text in ["A circle has a radius and a diameter.", "Later root answer"] {
        let rejected = user
            .request(
                Method::POST,
                &branch_path,
                json!({"sourceMessageId": first["resultMessageId"], "selectedText": invalid_text}),
                StatusCode::UNPROCESSABLE_ENTITY,
            )
            .await;
        assert_eq!(rejected["error"]["code"], "invalid_passage");
    }
    for parts in [
        json!(["a diameter", "a radius"]),
        json!(["A circle has a radius", "and a diameter."]),
        json!(["a radius", "Later root answer"]),
    ] {
        let rejected = user
            .request(
                Method::POST,
                &branch_path,
                json!({"sourceMessageId":first["resultMessageId"], "selectedPassages":parts}),
                StatusCode::UNPROCESSABLE_ENTITY,
            )
            .await;
        assert_eq!(rejected["error"]["code"], "invalid_passage");
    }
    // Even a real phrase cannot be attributed to a different part of the source.
    user.request(
        Method::POST,
        &branch_path,
        json!({"sourceMessageId": first["resultMessageId"], "selectedText":"a radius",
               "sourceRanges":[{"start":11,"end":18}]}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    let child = user.create(&branch_path, source).await;
    let sibling = user
        .create(
            &branch_path,
            json!({
                "sourceMessageId": first["resultMessageId"],
                "selectedPassages":["a radius", "a diameter"],
                "sourceRanges":[{"start":10,"end":17},{"start":20,"end":29}]
            }),
        )
        .await;
    assert_ne!(child, sibling);
    let quoted = user.get(&format!("/threads/{sibling}")).await;
    assert_eq!(quoted["selectedText"], "a radius\n\na diameter");
    assert_eq!(
        quoted["sourceRanges"],
        json!([{"start":10,"end":17},{"start":20,"end":29}])
    );
    assert!(quoted["questionPreview"].is_null());
    let child_path = format!("/threads/{child}");
    other.assert_missing(&child_path).await;
    let visit = format!("{child_path}/open");
    let before = user.get(&child_path).await;
    assert!(before["lastOpenedAt"].is_null());
    other
        .request(Method::POST, &visit, json!({}), StatusCode::NOT_FOUND)
        .await;
    user.request(Method::POST, &visit, json!({}), StatusCode::NO_CONTENT)
        .await;
    let opened = user.get(&child_path).await;
    assert!(opened["lastOpenedAt"].is_string());
    assert_eq!(opened["updatedAt"], before["updatedAt"]);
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
    assert_eq!(active_child["questionPreview"], "What is the ratio?");
    assert!(active_child["answerPreview"].is_null());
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
    let first_turn = root_view["branches"]
        .as_array()
        .unwrap()
        .iter()
        .find(|branch| branch["id"] == child)
        .unwrap();
    assert_eq!(first_turn["questionPreview"], "What is the ratio?");
    assert_eq!(
        first_turn["answerPreview"],
        ratio_reply.trim().replace("\n\n", "\n")
    );
    assert_eq!(first_turn["sourceRanges"], json!([{"start":10,"end":17}]));
    let empty_sibling = root_view["branches"]
        .as_array()
        .unwrap()
        .iter()
        .find(|branch| branch["id"] == sibling)
        .unwrap();
    assert!(empty_sibling["questionPreview"].is_null());
    assert!(empty_sibling["answerPreview"].is_null());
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
    assert!(
        user.get(&format!("/notes/{note}"))
            .await
            .get("projectId")
            .is_none()
    );
    user.ask(&nested, &connection, "Explain the factor.").await;
    let library_note = user.create("/notes", json!({"title":"Radius"})).await;
    assert_eq!(
        user.get("/notes?q=Radius").await["items"][0]["id"],
        library_note
    );
    user.request(
        Method::PATCH,
        &format!("/projects/{destination}"),
        json!({"title":"Math","background":""}),
        StatusCode::OK,
    )
    .await;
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
    assert_eq!(
        tool_names(&bodies[2]),
        [
            "ask_user",
            "list_jobs",
            "record_learning",
            "subagent",
            "update_learner_profile",
            "web_fetch",
            "web_search"
        ]
    );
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
    let active_sibling = user
        .submit(&sibling, &connection, "Delete project during generation")
        .await;
    let events = user.events(&active_nested).await;
    user.delete(&child_path).await;
    let removed = events.text().await.unwrap();
    assert!(removed.contains("event: thread.deleted"), "{removed}");
    assert_eq!(user.get(&active_sibling).await["status"], "running");
    user.delete(&child_path).await;
    user.assert_missing(&nested_path).await;
    user.assert_missing(&active_nested).await;
    let remaining = user.get(&related).await;
    assert_eq!(remaining["items"].as_array().unwrap().len(), 1);
    assert_eq!(remaining["items"][0]["id"], sibling);

    // Deleting a project stops active runs and soft-deletes all of its chats,
    // subthreads while keeping account notes intact.
    let project_events = user.events(&active_sibling).await;
    user.delete(&format!("/projects/{destination}")).await;
    let deleted_project_stream = project_events.text().await.unwrap();
    assert!(
        deleted_project_stream.contains("event: thread.deleted"),
        "{deleted_project_stream}"
    );
    paused.rollback().await.unwrap();
    user.delete(&format!("/projects/{destination}")).await;
    user.assert_missing(&format!("/threads/{root}")).await;
    user.assert_missing(&format!("/threads/{sibling}")).await;
    user.assert_missing(&active_sibling).await;
    assert_eq!(
        user.get(&format!("/notes/{library_note}")).await["title"],
        "Radius"
    );
    assert_eq!(
        user.get(&format!("/notes/{note}")).await["markdown"],
        "Independent note"
    );
    assert_eq!(model.requests().len(), 5);
    server.abort();
}

/// Delegate through Rig's actual agent tool, then rate only the saved final answer.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn delegated_answer_and_feedback(pool: PgPool) {
    let task = "Independently compute 6 times 7.";
    let model = SequencedHttpClient::new([
        notebook_turn(
            json!({"role":"assistant","reasoning_content":"Check with a second opinion.","tool_calls":[{
                "id":"review","index":0,"type":"function",
                "function":{"name":"subagent","arguments":json!({"prompt":task}).to_string()}
            }]}),
            "tool_calls",
            50,
        ),
        MockHttpResponse::success(
            json!({
                "id":"child", "object":"chat.completion", "created":1,
                "model":"deepseek-flash", "choices":[{"index":0,"message":{
                    "role":"assistant","reasoning_content":"private fixture","content":"The product is 42."},"finish_reason":"stop"}],
                "usage":{"prompt_tokens":7,"completion_tokens":3,"total_tokens":10}
            })
            .to_string(),
        ),
        notebook_turn(
            json!({"role":"assistant","content":"Six sevens make 42."}),
            "stop",
            80,
        ),
    ]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    enable_model_search(&user).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture-only"}),
        )
        .await;
    let project = user
        .create("/projects", json!({"title":"Study","background":""}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{thread}/runs");
    let mut request = json!({
        "requestKey": Uuid::new_v4(), "text":"Check my answer using a second opinion.",
        "connectionId":connection, "modelId":rig::providers::deepseek::DEEPSEEK_FLASH,
        "options":{"terminal":true}
    });
    let rejected = user
        .request(
            Method::POST,
            &runs,
            request.clone(),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(rejected["error"]["code"], "terminal_unavailable");
    request.as_object_mut().unwrap().remove("options");
    let accepted = user
        .request(Method::POST, &runs, request.clone(), StatusCode::ACCEPTED)
        .await;
    let saved = user
        .completed(&format!("{runs}/{}", accepted["id"].as_str().unwrap()))
        .await;
    let report = "/token-usage?start=2000-01-01T00:00:00Z&end=2100-01-01T00:00:00Z";
    let rows = user.get(report).await;
    let totals = rows.as_array().unwrap();
    assert_eq!(totals.len(), 2, "{rows}");
    for (purpose, calls, total) in [("chat", 2, 150), ("subagent", 1, 10)] {
        let row = totals.iter().find(|r| r["purpose"] == purpose).unwrap();
        assert_eq!(row["task"], accepted["id"]);
        assert_eq!(row["project"], project);
        assert_eq!(row["calls"], calls);
        assert_eq!(row["total"], total);
        assert_eq!(row["partial"], 0);
    }
    assert_eq!(other.get(report).await, json!([]));
    assert_eq!(
        user.get("/model-limits").await,
        json!({"chat":50,"textbook":100})
    );
    user.request(
        Method::PUT,
        "/model-limits",
        json!({"chat":0,"textbook":10}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    user.request(
        Method::PUT,
        "/model-limits",
        json!({"chat":27,"textbook":45}),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert_eq!(
        user.get("/model-limits").await,
        json!({"chat":27,"textbook":45})
    );
    assert_eq!(
        other.get("/model-limits").await,
        json!({"chat":50,"textbook":100})
    );
    assert_eq!(saved["tools"][0]["input"], task);
    assert_eq!(saved["tools"][0]["output"], "The product is 42.", "{saved}");
    assert_eq!(saved["tools"][0]["status"], "completed");
    assert_eq!(saved["usage"], json!({"input":137,"output":23,"total":160}));
    assert!(saved.get("leadIns").is_none());
    assert!(saved.get("reasoningSummary").is_none());
    assert!(saved["reasoningBeforeMs"]["0"].is_u64());
    assert_eq!(
        saved["reasoningBefore"],
        json!({"0":"Check with a second opinion."})
    );
    assert!(!saved.to_string().contains("private fixture"));
    let requests = model.requests();
    assert_eq!(requests.len(), 3);
    let body = |index: usize| serde_json::from_slice::<Value>(&requests[index].body).unwrap();
    assert_eq!(
        tool_names(&body(0)),
        [
            "ask_user",
            "list_jobs",
            "record_learning",
            "subagent",
            "update_learner_profile",
            "web_fetch",
            "web_search"
        ]
    );
    assert_eq!(tool_names(&body(2)), tool_names(&body(0)));
    // Automatic effort leaves both settings up to the provider.
    assert!(body(0).get("thinking").is_none());
    assert!(body(0).get("reasoning_effort").is_none());
    let child = body(1);
    assert!(child["tools"].as_array().is_none_or(Vec::is_empty));
    assert!(child["messages"].to_string().contains(task));
    assert!(!child["messages"].to_string().contains("a second opinion"));
    assert!(
        body(2)["messages"]
            .to_string()
            .contains("The product is 42.")
    );
    request["options"] = json!({"subagent":false});
    user.request(Method::POST, &runs, request, StatusCode::CONFLICT)
        .await;

    let path = format!("/threads/{thread}/messages");
    let messages = user.get(&path).await;
    assert_eq!(messages["items"].as_array().unwrap().len(), 2);
    assert_eq!(
        messages["runs"][0]["reasoningBefore"],
        saved["reasoningBefore"]
    );
    assert_eq!(
        messages["runs"][0]["reasoningBeforeMs"],
        saved["reasoningBeforeMs"]
    );
    assert!(!messages.to_string().contains("private fixture"));
    let feedback = |index: usize| {
        format!(
            "{path}/{}/feedback",
            messages["items"][index]["id"].as_str().unwrap()
        )
    };
    let up = json!({"helpful":true});
    other
        .request(Method::PUT, &feedback(1), up.clone(), StatusCode::NOT_FOUND)
        .await;
    user.request(Method::PUT, &feedback(0), up, StatusCode::NOT_FOUND)
        .await;
    for helpful in [true, true, false] {
        user.request(
            Method::PUT,
            &feedback(1),
            json!({"helpful":helpful}),
            StatusCode::NO_CONTENT,
        )
        .await;
        assert_eq!(user.get(&path).await["items"][1]["helpful"], helpful);
    }
    other
        .request(
            Method::DELETE,
            &feedback(1),
            Value::Null,
            StatusCode::NOT_FOUND,
        )
        .await;
    assert_eq!(user.get(&path).await["items"][1]["helpful"], false);
    user.delete(&feedback(1)).await;
    assert!(user.get(&path).await["items"][1]["helpful"].is_null());
    assert_eq!(model.requests().len(), 3);
    server.abort();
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

/// A single answer can teach both profiles. Only account facts may follow the
/// learner across projects, and clearing them must affect the very next turn.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn personal_learner_profile(pool: PgPool) {
    let model = SequencedHttpClient::new([
        learning_call(
            "personal",
            "update_learner_profile",
            json!({"scope":"personal","profile":"Familiar with Rust."}),
        ),
        learning_call(
            "project",
            "update_learner_profile",
            json!({"scope":"project","profile":"Practicing worker replay."}),
        ),
        answer("Saved."),
        answer("New course."),
        answer("No shared background."),
    ]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let first = user.create("/projects", json!({"title":"Workflows"})).await;
    let second = user.create("/projects", json!({"title":"Queues"})).await;
    let thread = user.create("/threads", json!({"projectId":first})).await;
    let turn = start_turn(
        &user,
        &thread,
        &connection,
        "I know Rust and am practicing replay here.",
    )
    .await;
    user.completed(&turn).await;
    assert_eq!(
        user.get("/learner-profile").await["profile"],
        "Familiar with Rust."
    );
    assert_eq!(other.get("/learner-profile").await["profile"], "");
    assert_eq!(
        user.context(&pool, &first).await["audience"],
        "Practicing worker replay."
    );
    let new_thread = user.create("/threads", json!({"projectId":second})).await;
    let turn = start_turn(&user, &new_thread, &connection, "Teach queues.").await;
    user.completed(&turn).await;
    let requests = model.requests();
    let prompt = String::from_utf8_lossy(&requests[3].body);
    assert!(prompt.contains("Familiar with Rust."));
    assert!(!prompt.contains("Practicing worker replay."));
    user.request(
        Method::PUT,
        "/learner-profile",
        json!({"profile":""}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let turn = start_turn(&user, &new_thread, &connection, "Another example.").await;
    user.completed(&turn).await;
    assert!(!String::from_utf8_lossy(&model.requests()[4].body).contains("Familiar with Rust."));
    assert_eq!(
        user.context(&pool, &first).await["audience"],
        "Practicing worker replay."
    );
    server.abort();
}

/// A new goal chat should use prior project discussions and wait for approval before saving.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn goal_from_project_chats(pool: PgPool) {
    let goal = "Trace software dependencies";
    let model = SequencedHttpClient::new([
        answer("Unrelated response"),
        answer("Start with edges."),
        answer("One"),
        answer("Two"),
        answer("Three"),
        answer("Four"),
        answer("Five"),
        learning_call(
            "goal",
            "ask_user",
            json!({"question":"Based on the dependency example, is this useful?","draft":{"goal":goal}}),
        ),
        answer("Saved."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture-only"}),
        )
        .await;
    let project = user.create("/projects", json!({"title":"Design"})).await;
    let other = user
        .create("/projects", json!({"title":"Another project"}))
        .await;
    for (id, questions) in [
        (&other, vec!["Private biology question"]),
        (
            &project,
            vec![
                "Trace dependencies between modules",
                "How about A?",
                "And B?",
                "And C?",
                "And D?",
                "What about cycles?",
            ],
        ),
    ] {
        let thread = user.create("/threads", json!({"projectId":id})).await;
        for text in questions {
            let run = start_turn(&user, &thread, &connection, text).await;
            user.completed(&run).await;
        }
    }
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let path = format!("/threads/{thread}/runs");
    let run=user.request(Method::POST,&path,json!({"requestKey":Uuid::new_v4(),"connectionId":connection,"modelId":rig::providers::deepseek::DEEPSEEK_FLASH,"text":"Suggest a goal","options":{"learningRequest":"goal"}}),StatusCode::ACCEPTED).await;
    let path = format!("{path}/{}", run["id"].as_str().unwrap());
    let (url, preview) = pending_question(&user, &path).await;
    let input: Value = serde_json::from_slice(&model.requests().last().unwrap().body).unwrap();
    let messages = input["messages"].to_string();
    assert!(
        messages.contains("Trace dependencies between modules")
            && messages.contains("What about cycles?")
    );
    assert!(!messages.contains("Private biology question"));
    assert_eq!(preview["draft"]["goal"], goal);
    assert!(user.context(&pool, &project).await["goal"].is_null());
    user.request(
        Method::POST,
        &url,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&path).await;
    let saved = user.context(&pool, &project).await;
    assert_eq!(saved["goal"]["markdown"], goal);
    assert!(saved["plan"].is_null());
    server.abort();
}

/// An affirmative option can guide a proposed goal-only edit but cannot save it.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn learning_feedback_is_not_approval(pool: PgPool) {
    let goal = "Build a line-counting CLI";
    let plan = json!({"overview":"Command line basics","nodes":[{"depth":0,"title":"Input","markdown":"Read a file."}]});
    let proposal = json!({"question":"Replace only the goal?","draft":{"goal":goal}});
    let model = SequencedHttpClient::new([
        learning_call(
            "initial",
            "ask_user",
            json!({"question":"Start?","draft":{"goal":"Build a grep CLI","plan":plan}}),
        ),
        answer("Ready."),
        learning_call(
            "option",
            "ask_user",
            json!({"question":"Switch to counting lines?","options":["确认","Discuss"]}),
        ),
        learning_call("edit", "ask_user", proposal.clone()),
        answer("Saved the goal."),
        learning_call("same", "ask_user", proposal),
        answer("Already current."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture-only"}),
        )
        .await;
    let project = user.create("/projects", json!({"title":"CLI"})).await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let submit = async |text: &str| {
        let runs = format!("/threads/{thread}/runs");
        let request = json!({"requestKey":Uuid::new_v4(),"connectionId":connection,"modelId":rig::providers::deepseek::DEEPSEEK_FLASH,"text":text});
        let run = user
            .request(Method::POST, &runs, request, StatusCode::ACCEPTED)
            .await;
        format!("{runs}/{}", run["id"].as_str().unwrap())
    };
    let approve = async |question: &str| {
        user.request(
            Method::POST,
            question,
            json!({"decision":"approve","confirmGoal":true}),
            StatusCode::NO_CONTENT,
        )
        .await;
    };
    let run = submit("Start with grep").await;
    approve(&pending_question(&user, &run).await.0).await;
    user.completed(&run).await;
    let before = user.context(&pool, &project).await;
    assert_eq!(before["goal"]["markdown"], "Build a grep CLI");

    let run = submit("Change the goal to a line-counting CLI. Keep the plan.").await;
    let (option, question) = pending_question(&user, &run).await;
    assert!(question["draft"].is_null());
    user.request(
        Method::POST,
        &option,
        json!({"decision":"answer","feedback":question["options"][0]}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let (edit, preview) = pending_question(&user, &run).await;
    assert_eq!(user.context(&pool, &project).await, before);
    assert_eq!(preview["draft"]["goal"], goal);
    assert!(preview["draft"]["plan"].is_null());
    assert_eq!(preview["options"], json!([]));
    let request: Value = serde_json::from_slice(&model.requests()[3].body).unwrap();
    let feedback: Value = serde_json::from_str(
        request["messages"].as_array().unwrap().last().unwrap()["content"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(feedback["feedback"], "确认");
    assert_eq!(feedback["status"], "not_saved");
    assert!(feedback.get("saved").is_none());
    user.request(
        Method::POST,
        &edit,
        json!({"decision":"approve"}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    assert_eq!(user.context(&pool, &project).await, before);
    approve(&edit).await;
    let saved = user.completed(&run).await;
    let result: Value =
        serde_json::from_str(saved["tools"][1]["output"].as_str().unwrap()).unwrap();
    assert_eq!(result["status"], "saved");
    assert_eq!(result["saved"]["goalVersion"], 2);
    assert!(result["saved"]["planVersion"].is_null());
    let after = user.context(&pool, &project).await;
    assert_eq!(after["goal"]["markdown"], goal);
    assert_eq!(after["plan"], before["plan"]);
    assert_eq!(after["planVersion"], before["planVersion"]);

    let run = submit("Use that same goal").await;
    approve(&pending_question(&user, &run).await.0).await;
    let same = user.completed(&run).await;
    let result: Value = serde_json::from_str(same["tools"][0]["output"].as_str().unwrap()).unwrap();
    assert_eq!(result["status"], "unchanged");
    assert!(result.get("saved").is_none());
    assert_eq!(user.context(&pool, &project).await, after);
    server.abort();
}

/// Exercise actual streamed Rig calls, ownership checks, atomic approval, time and linked answers.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn learning_collaboration(pool: PgPool) {
    let call = learning_call;
    let plan = json!({"overview":"Geometry","nodes":[{"depth":0,"title":"Circle","markdown":"Radius"},{"depth":1,"title":"Area","markdown":"Derive area."}]});
    let model = SequencedHttpClient::new([
        call(
            "choose",
            "ask_user",
            json!({"question":"Which?","options":["Area","Volume"]}),
        ),
        call(
            "batch",
            "ask_user",
            json!({"question":"Save both?","draft":{"goal":"# Area","plan":plan}}),
        ),
        answer("Saved both."),
        call(
            "reject",
            "ask_user",
            json!({"question":"Replace?","draft":{"goal":"Volume"}}),
        ),
        answer("Kept the goal."),
    ]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Geometry","background":"Keep this."}),
        )
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let root = format!("/projects/{project}");
    let study = format!("{root}/study");
    let runs = format!("/threads/{thread}/runs");
    let request = || json!({"requestKey":Uuid::new_v4(),"connectionId":connection,"modelId":rig::providers::deepseek::DEEPSEEK_FLASH,"text":"Teach me."});
    other.assert_missing(&study).await;
    assert_eq!(user.get(&study).await["active"], false);
    let input = request();
    let run = user
        .request(Method::POST, &runs, input.clone(), StatusCode::ACCEPTED)
        .await;
    let path = format!("{runs}/{}", run["id"].as_str().unwrap());
    let (first, choice) = pending_question(&user, &path).await;
    assert_eq!(choice["options"][0], "Area");
    let approve = json!({"decision":"approve"});
    user.request(
        Method::POST,
        &first,
        approve.clone(),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    user.request(
        Method::POST,
        &first,
        json!({"decision":"answer","feedback":"Area with examples"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let (batch, preview) = pending_question(&user, &path).await;
    let exchanges: i64 =
        sqlx::query_scalar("SELECT count(*) FROM swartz.study_events WHERE kind='talk'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(exchanges, 2);
    let node = preview["draft"]["plan"]["nodes"][1]["id"].as_str().unwrap();
    assert_eq!(preview["draft"]["goal"], "# Area");
    assert!(user.context(&pool, &project).await["goal"].is_null());
    other
        .request(Method::POST, &batch, approve.clone(), StatusCode::NOT_FOUND)
        .await;
    user.request(
        Method::POST,
        &batch,
        approve.clone(),
        StatusCode::NO_CONTENT,
    )
    .await;
    let result = user.completed(&path).await;
    let decision: Value =
        serde_json::from_str(result["tools"][1]["output"].as_str().unwrap()).unwrap();
    assert_eq!(decision["status"], "saved");
    assert_eq!(decision["saved"]["goalVersion"], 1);
    assert_eq!(decision["saved"]["planVersion"], 1);
    user.request(Method::POST, &batch, approve, StatusCode::CONFLICT)
        .await;
    let current = user.context(&pool, &project).await;
    assert_eq!(current["plan"], preview["draft"]["plan"]);
    assert_eq!(current["goal"]["version"], 1);
    let sent = model.requests();
    assert!(String::from_utf8_lossy(&sent[1].body).contains("Area with examples"));
    // Existing projects can still have a saved focus and linked explanations.
    sqlx::query("UPDATE swartz.projects SET focus_id=$2 WHERE id=$1")
        .bind(project.parse::<Uuid>().unwrap())
        .bind(node.parse::<Uuid>().unwrap())
        .execute(&pool)
        .await
        .unwrap();
    user.request(
        Method::PUT,
        &study,
        json!({"dailyMinutes":90,"pauseDays":2}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.request(
        Method::POST,
        &format!("{study}/pause"),
        Value::Null,
        StatusCode::NO_CONTENT,
    )
    .await;
    user.request(Method::POST, &runs, input, StatusCode::ACCEPTED)
        .await;
    assert_eq!(user.get(&study).await["active"], false);
    assert_eq!(user.context(&pool, &project).await["focus"], node);
    let settings = user.get(&study).await;
    assert_eq!(
        settings["settings"],
        json!({"dailyMinutes":90,"pauseDays":2})
    );
    assert_eq!(settings["minutes"], user.get(&study).await["minutes"]);
    let run = user
        .request(Method::POST, &runs, request(), StatusCode::ACCEPTED)
        .await;
    let path = format!("{runs}/{}", run["id"].as_str().unwrap());
    let (decline, _) = pending_question(&user, &path).await;
    user.request(
        Method::POST,
        &decline,
        json!({"decision":"decline"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&path).await;
    assert_eq!(user.context(&pool, &project).await["goal"]["version"], 1);
    assert_eq!(user.get(&study).await["active"], true);
    server.abort();

    // The learner's attempt is separate from which parts the tutor actually explains.
    let circle = preview["draft"]["plan"]["nodes"][0]["id"].as_str().unwrap();
    let work =
        json!({"work":"Rearranged sectors into a near rectangle","support":"Sector diagram"});
    let model = SequencedHttpClient::new([
        notebook_turn(
            json!({"role":"assistant","content":"Compare the original circle with its sectors.",
                "tool_calls":[{"id":"lesson","type":"function","index":0,
                 "function":{"name":"record_learning","arguments":json!({"items":[
                     {"id":circle, "evidence":{"work":"Identified the radius"}},
                     {"id":node,"progress":"explained","evidence":work,
                      "nextQuestion":"Can I derive the area from sectors?"}
                 ]}).to_string()}}]}),
            "tool_calls",
            100,
        ),
        answer("Area is pi times radius squared."),
        call(
            "revise",
            "ask_user",
            json!({"question":"Move and rename?","draft":{"goal":"Areas","plan":{
            "overview":"Reordered","nodes":[{"id":node,"depth":0,"title":"Circle area","markdown":"Proof."},
            {"depth":1,"title":"Sector","markdown":"Angles."}]}}}),
        ),
        answer("Updated."),
        call(
            "restore",
            "ask_user",
            json!({"question":"Restore?","draft":{"restoreGoal":1,"restorePlan":1}}),
        ),
        answer("Restored."),
        call(
            "defer",
            "ask_user",
            json!({"question":"Later?","draft":{"goal":"Deferred"}}),
        ),
        answer("Deferred."),
        call(
            "discard",
            "ask_user",
            json!({"question":"Still there?","draft":{"goal":"Cancelled"}}),
        ),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let second = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{second}/runs");
    let mut resume = request();
    resume["text"] = json!(
        "I used the sector diagram to make a near rectangle of height r, the radius. What is its width?"
    );
    resume["options"] = json!({"learningRequest":"continue"});
    let run = user
        .request(Method::POST, &runs, resume, StatusCode::ACCEPTED)
        .await;
    let saved = user
        .completed(&format!("{runs}/{}", run["id"].as_str().unwrap()))
        .await;
    assert_eq!(
        saved["tools"][0]["output"],
        json!({"status":"linked"}).to_string()
    );
    let state = user.context(&pool, &project).await;
    assert_eq!(state["states"][node]["progress"], "explained");
    assert_eq!(state["states"][circle]["progress"], "not_started");
    assert_eq!(state["lastDiscussion"]["evidence"], work);
    let resume_path = format!("{root}/resume");
    let home = user.get(&resume_path).await;
    assert_eq!(home["goal"], "Area");
    assert_eq!(home["explained"], 1);
    assert_eq!(home["total"], 2);
    assert_eq!(home["next"], "Circle");
    assert_eq!(home["last"]["thread"], second);
    assert_eq!(
        home["last"]["suggestion"],
        "Can I derive the area from sectors?"
    );
    assert_eq!(home, user.get(&resume_path).await);
    // Skipping the recorded node must also retire its practice question.
    for skipped in [true, false] {
        sqlx::query("UPDATE swartz.learning_nodes SET skipped=$2 WHERE id=$1")
            .bind(node.parse::<Uuid>().unwrap())
            .bind(skipped)
            .execute(&pool)
            .await
            .unwrap();
        let updated = user.get(&resume_path).await;
        if skipped {
            assert_eq!(updated["total"], 1);
            assert_eq!(updated["explained"], 0);
            assert!(updated["last"]["suggestion"].is_null());
        } else {
            assert_eq!(updated, home);
        }
    }
    assert_eq!(model.requests().len(), 2);
    assert!(
        state["lastDiscussion"]["answer"]
            .as_str()
            .unwrap()
            .contains("original circle")
    );
    assert!(
        state["lastDiscussion"]["answer"]
            .as_str()
            .unwrap()
            .contains("radius squared")
    );
    assert_eq!(state["planVersion"], 1);
    let messages = String::from_utf8_lossy(&model.requests()[0].body).into_owned();
    assert!(messages.contains("Kept the goal."));
    assert!(
        messages.contains("Keep this.") && messages.contains("# Area") && messages.contains(node)
    );
    for (version, decision) in [(2, "approve"), (3, "approve"), (3, "defer")] {
        let mut input = request();
        let restoring = version == 3 && decision == "approve";
        if restoring {
            input["text"] = json!("Review my plan saved on Monday.");
            input["options"] = json!({"learningRequest":"plan","restoreVersion":1});
        }
        let run = user
            .request(Method::POST, &runs, input, StatusCode::ACCEPTED)
            .await;
        let path = format!("{runs}/{}", run["id"].as_str().unwrap());
        let (question, preview) = pending_question(&user, &path).await;
        if restoring {
            let requests = model.requests();
            let prompt = String::from_utf8_lossy(&requests.last().unwrap().body);
            assert!(prompt.contains("selected revision 1 for restoration"));
            assert!(prompt.contains("evidenceByTopic"));
            assert!(prompt.contains("Identified the radius"));
            assert_eq!(preview["restorePlan"], 1);
            assert!(preview["restorePlanAt"].is_string());
            assert_eq!(preview["restoreGoalAt"], current["goal"]["createdAt"]);
            assert_eq!(preview["draft"]["plan"], current["plan"]);
            assert_eq!(preview["draft"]["goal"], "# Area");
        }
        user.request(
            Method::POST,
            &question,
            json!({"decision":decision,"confirmGoal":true}),
            StatusCode::NO_CONTENT,
        )
        .await;
        user.completed(&path).await;
        let updated = user.context(&pool, &project).await;
        assert_eq!(updated["goal"]["version"], version);
        assert_eq!(updated["planVersion"], version);
        assert_eq!(updated["focus"], node);
        assert_eq!(updated["states"][node]["progress"], "explained");
        if version == 2 {
            let fresh = updated["plan"]["nodes"][1]["id"].as_str().unwrap();
            assert_eq!(updated["states"][fresh]["progress"], "not_started");
        } else {
            assert_eq!(updated["plan"], current["plan"]);
            assert_eq!(updated["goal"]["markdown"], "# Area");
        }
    }
    // A stale plan must roll back the goal append in the same approval transaction.
    let owner = sqlx::query_scalar("SELECT owner_id FROM swartz.projects WHERE id=$1")
        .bind(project.parse::<Uuid>().unwrap())
        .fetch_one(&pool)
        .await
        .unwrap();
    let stale = crate::models::learning::Draft {
        revisions: vec![],
        book_title: None,
        previous_book_title: None,
        release: None,
        goal: Some("Stale".into()),
        goal_version: Some(3),
        plan_version: Some(2),
        plan: Some(serde_json::from_value(current["plan"].clone()).unwrap()),
    };
    let mut tx = pool.begin().await.unwrap();
    assert!(matches!(
        storage::learning::approve(
            &mut tx,
            owner,
            project.parse().unwrap(),
            second.parse().unwrap(),
            &stale
        )
        .await,
        Err(crate::models::Error::VersionConflict(_))
    ));
    tx.rollback().await.unwrap();
    assert_eq!(user.context(&pool, &project).await["goal"]["version"], 3);

    // Deleting the chat invalidates its outstanding approval without applying the draft.
    let run = user
        .request(Method::POST, &runs, request(), StatusCode::ACCEPTED)
        .await;
    let path = format!("{runs}/{}", run["id"].as_str().unwrap());
    let (question, _) = pending_question(&user, &path).await;
    user.delete(&format!("/threads/{second}")).await;
    user.request(
        Method::POST,
        &question,
        json!({"decision":"approve"}),
        StatusCode::NOT_FOUND,
    )
    .await;
    assert_eq!(user.context(&pool, &project).await["goal"]["version"], 3);
    server.abort();
}

/// Two sessions share one reader's setting; another account retains the default.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn reading_preferences_follow_the_account(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("unused")]);
    let (server, reader, other) = test_server(&pool, &model, None).await;
    let origin = reader.api.strip_suffix("/api/v1").unwrap();
    let device = Account::new(&pool, origin, 1).await;
    let path = "/reading-settings";
    assert_eq!(
        reader.get("/session").await["reading"]["themedDiagrams"],
        false
    );
    reader
        .request(
            Method::PUT,
            path,
            json!({"themedDiagrams":true}),
            StatusCode::NO_CONTENT,
        )
        .await;
    assert_eq!(
        device.get("/session").await["reading"]["themedDiagrams"],
        true
    );
    // Axum rejects unknown fields before the handler and returns a plain-text error.
    let invalid = reader
        .client
        .put(format!("{}{path}", reader.api))
        .json(&json!({"themedDiagrams":true,"userId":other.id}))
        .send()
        .await
        .unwrap();
    assert_eq!(invalid.status(), StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        other.get("/session").await["reading"]["themedDiagrams"],
        false
    );
    device
        .request(
            Method::PUT,
            path,
            json!({"themedDiagrams":false}),
            StatusCode::NO_CONTENT,
        )
        .await;
    assert_eq!(
        reader.get("/session").await["reading"]["themedDiagrams"],
        false
    );
    server.abort();
}
