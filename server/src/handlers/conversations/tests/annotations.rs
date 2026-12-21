//! Check the visible source at the model boundary independently of the session origin.
use super::*;

/// Switching the primary surface updates the very next turn without reusing stale reading material.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn workspace_annotations(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("History marker"),
        answer("First reply"),
        answer("Second reply"),
        answer("Third reply"),
    ]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let project = user.create("/projects", json!({"title":"Study"})).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture-only"}),
        )
        .await;
    let root = user.create("/threads", json!({"projectId":project})).await;
    user.ask(&root, &connection, "Initial question").await;
    let chat = json!({"kind":"chat","threadId":root});
    let session = user
        .create("/threads", json!({"projectId":project,"origin":chat}))
        .await;
    other.assert_missing(&format!("/threads/{session}")).await;
    let related = user.get(&format!("/threads/{root}/related-threads")).await;
    assert_eq!(related["items"][0]["annotation"]["kind"], "history");
    let note = user
        .create(
            "/notes",
            json!({"projectId":project,"title":"Details","markdown":"Note marker"}),
        )
        .await;
    let mut reading = json!({"kind":"note","noteId":note,"version":1});
    let mut excerpt = reading.clone();
    excerpt["quote"] = json!("Note");
    excerpt["sourceRanges"] = json!([{"start":0,"end":4}]);
    let quoted = user
        .create("/threads", json!({"projectId":project,"origin":excerpt}))
        .await;
    let listed = user
        .get(&format!("/threads?projectId={project}&noteId={note}"))
        .await;
    assert_eq!(listed["items"][0]["id"], quoted);
    assert_eq!(listed["items"][0]["selectedText"], "Note");
    let runs = format!("/threads/{session}/runs");
    for primary in [chat, reading.clone(), json!({"kind":"none"})] {
        let mut request = question(&connection, "Explain this");
        request["primary"] = primary;
        let accepted = user
            .request(Method::POST, &runs, request, StatusCode::ACCEPTED)
            .await;
        user.completed(&format!("{runs}/{}", accepted["id"].as_str().unwrap()))
            .await;
    }
    let requests = model.requests();
    assert_eq!(requests.len(), 4);
    let payload = |i: usize| String::from_utf8_lossy(&requests[i].body);
    assert!(payload(1).contains("Initial question") && payload(1).contains("History marker"));
    assert!(payload(2).contains("Note marker") && !payload(2).contains("History marker"));
    assert!(payload(3).contains("Second reply") && !payload(3).contains("Note marker"));
    reading["version"] = json!(2);
    let mut stale = question(&connection, "Stale note");
    stale["primary"] = reading;
    user.request(Method::POST, &runs, stale, StatusCode::UNPROCESSABLE_ENTITY)
        .await;
    let different = user.create("/projects", json!({"title":"Other"})).await;
    user.request(
        Method::POST,
        "/threads",
        json!({"projectId":different,"origin":excerpt}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    server.abort();
}
