//! Check project activity, chat pagination and answer preferences.
use super::*;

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
