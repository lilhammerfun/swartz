//! Cover tool selection, threaded history, delegation and feedback across turns.
use super::*;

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
