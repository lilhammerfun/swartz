//! Exercise workspace resumption and automatic project naming.
use super::*;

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
