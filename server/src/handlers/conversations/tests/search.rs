//! Exercise project search using authenticated clients and persisted conversations.
use super::*;

/// A hit belongs to its exact public resource and never crosses a project or account.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn project_search(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("A circle has a radius."),
        answer("Measure from the **center**."),
    ]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"groq","apiKey":"fixture-only"}),
        )
        .await;
    let project = user.create("/projects", json!({"title":"Geometry"})).await;
    let second = user.create("/projects", json!({"title":"Other"})).await;
    let path = format!("/projects/{project}/search");
    other.assert_missing(&path).await;
    let root = user.create("/threads", json!({"projectId":project})).await;
    let first = user.ask(&root, &connection, "What is a circle?").await;
    let child = user
        .create(
            &format!("/threads/{root}/branches"),
            json!({"sourceMessageId":first["resultMessageId"],"selectedText":"a radius"}),
        )
        .await;
    let reply = user.ask(&child, &connection, "Where do I start?").await;
    let note=user.create("/notes",json!({"projectId":project,"title":"Units","markdown":format!("{}跨午夜 50%_off", "段落".repeat(200))})).await;
    user.create("/notes", json!({"projectId":second,"markdown":"50%_off"}))
        .await;
    assert_eq!(user.get(&path).await["items"], json!([]));
    for thread in [&root, &child] {
        user.request(
            Method::POST,
            &format!("/threads/{thread}/open"),
            json!({}),
            StatusCode::NO_CONTENT,
        )
        .await;
    }
    let recent = user.get(&path).await;
    assert_eq!(recent["items"][0]["id"], child);
    assert_eq!(recent["items"][1]["id"], root);
    let hits = user.get(&format!("{path}?q=radius&kind=chat")).await;
    assert_eq!(hits["items"][0]["messageId"], first["resultMessageId"]);
    let hits = user.get(&format!("{path}?q=radius&kind=annotation")).await;
    assert_eq!(hits["items"][0]["id"], child);
    let hits = user.get(&format!("{path}?q=CENTER")).await;
    assert_eq!(hits["items"][0]["kind"], "annotation");
    assert_eq!(hits["items"][0]["messageId"], reply["resultMessageId"]);
    assert_eq!(hits["items"][0]["snippet"], "Measure from the center.");
    user.request(
        Method::PATCH,
        &format!("/threads/{child}"),
        json!({"title":"Where do I start?"}),
        StatusCode::OK,
    )
    .await;
    let hits = user.get(&format!("{path}?q=where&kind=annotation")).await;
    assert_eq!(hits["items"].as_array().unwrap().len(), 1);
    let hits = user.get(&format!("{path}?q=%25_")).await;
    assert_eq!(hits["items"].as_array().unwrap().len(), 1);
    assert_eq!(hits["items"][0]["id"], note);
    assert!(
        hits["items"][0]["snippet"]
            .as_str()
            .unwrap()
            .contains("跨午夜")
    );
    user.delete(&format!("/threads/{root}")).await;
    assert_eq!(
        user.get(&format!("{path}?q=radius")).await["items"],
        json!([])
    );
    server.abort();
}
