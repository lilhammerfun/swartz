//! Verify private library access and placement suggestions across project boundaries.
use super::*;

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
