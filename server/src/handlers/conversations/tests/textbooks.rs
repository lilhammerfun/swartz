//! Follow the authenticated plan, book, quote and review path. A separate
//! scripted Rig transport lets the editor fail independently of a chat reply.
use super::*;
use crate::{services::authoring, storage::textbooks::jobs};

/// Exercise the private read tool and structured edit through the provider protocol.
async fn edit(pool: &PgPool, response: Value) {
    let job = jobs::claim(pool).await.unwrap().unwrap();
    let existing = jobs::base(pool, &job).await.unwrap().head.is_some();
    let result = learning_call("draft", "final_result", response);
    let model = if existing {
        SequencedHttpClient::new([
            learning_call("read", "read_sections", json!({"keys":["a"]})),
            result,
        ])
    } else {
        SequencedHttpClient::new([result])
    };
    let mut state = crate::state(Config::test("http://127.0.0.1"), pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(model.clone());
    authoring::write(&state, &job).await.unwrap();
    let sent = model.requests();
    let body: Value = serde_json::from_slice(&sent[0].body).unwrap();
    if existing {
        assert_eq!(
            tool_names(&body),
            ["final_result", "read_sections", "web_fetch", "web_search"]
        );
        assert!(!body["messages"].to_string().contains("Run the example."));
        let with_passage: Value = serde_json::from_slice(&sent[1].body).unwrap();
        assert!(
            with_passage["messages"]
                .to_string()
                .contains("Run the example.")
        );
    } else {
        assert_eq!(
            tool_names(&body),
            ["final_result", "web_fetch", "web_search"]
        );
    }
}

/// A parent can teach before its children are filled. Local changes preserve
/// reading identity, while switching chapters always requires a visible decision.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn textbook_lifecycle(pool: PgPool) {
    let model = SequencedHttpClient::new([
        learning_call(
            "plan",
            "ask_user",
            json!({"question":"Start?","draft":{"plan":{"overview":"Read Rust",
            "nodes":[{"depth":0,"title":"Borrowing","markdown":"Study access rules"}]}}}),
        ),
        answer("Plan saved"),
        answer("Only one exclusive borrow."),
        answer("Use a slice."),
        answer("A different path"),
        answer("Again"),
        answer("Still learning"),
        answer("More"),
    ]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"CLI","background":"I know Python."}),
        )
        .await;
    let root = format!("/projects/{project}");
    let book = format!("{root}/textbook");
    let status = format!("{book}/status");
    other.assert_missing(&book).await;
    other.assert_missing(&status).await;
    assert_eq!(user.get(&status).await, json!({"version":null,"jobs":[]}));
    assert_eq!(user.get(&book).await["hasPlan"], false);
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{thread}/runs");
    let turn = user
        .request(
            Method::POST,
            &runs,
            json!({"text":"Make a plan","connectionId":connection,
        "modelId":rig::providers::deepseek::DEEPSEEK_FLASH,"requestKey":Uuid::new_v4(),
        "options":{"learningRequest":"plan"}}),
            StatusCode::ACCEPTED,
        )
        .await;
    let run = format!("{runs}/{}", turn["id"].as_str().unwrap());
    let (approval, _) = pending_question(&user, &run).await;
    let request: Value = serde_json::from_slice(&model.requests()[0].body).unwrap();
    assert!(tool_names(&request).contains(&"ask_user"));
    assert!(!tool_names(&request).contains(&"record_learning"));
    assert!(jobs::claim(&pool).await.unwrap().is_none());
    user.request(
        Method::POST,
        &approval,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&run).await;
    let pending = user.get(&book).await;
    assert_eq!(pending["jobs"].as_array().unwrap().len(), 1);
    assert_eq!(
        user.get(&status).await,
        json!({"version":null,"jobs":[{"id":pending["jobs"][0]["id"], "status":"queued"}]})
    );
    let initial = json!({"action":"revise","title":"Using Rust","principle":"Access first","guide":"Private notes",
        "reason":"Opening","topics":[1],"outline":[{"key":"a","level":1,"title":"Ownership"},
        {"key":"b","level":2,"title":"Borrowing"},{"key":"c","level":1,"title":"Strings"}],
        "changes":[{"key":"a","markdown":"Borrow **without** moving.","evidence":"Run the example.","seeAlso":["b"]}]});
    edit(&pool, initial).await;
    let v1 = user.get(&book).await;
    assert_eq!(v1["version"], 1);
    assert_eq!(user.get(&status).await, json!({"version":1,"jobs":[]}));
    let initial_node = user.get(&format!("{root}/learning")).await["plan"]["nodes"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(
        user.get(&format!("{root}/nodes/{initial_node}/links"))
            .await,
        json!([])
    );
    assert!(!v1.to_string().contains("Private notes"));
    assert!(v1["manuscript"]["sections"][1]["markdown"] == "");
    assert_eq!(
        v1["manuscript"]["sections"][0]["seeAlso"][0],
        v1["manuscript"]["sections"][1]["id"]
    );
    assert!(jobs::claim(&pool).await.unwrap().is_none());
    let prefs = format!("{book}/settings");
    user.request(
        Method::PUT,
        &prefs,
        json!({"outlineDepth":1}),
        StatusCode::CONFLICT,
    )
    .await;
    user.request(
        Method::PUT,
        &prefs,
        json!({"outlineDepth":4,"authorConnection":Uuid::new_v4(),"authorModel":"demo"}),
        StatusCode::NOT_FOUND,
    )
    .await;
    user.request(Method::PUT,&prefs,json!({"outlineDepth":4,"authorConnection":connection,"authorModel":rig::providers::deepseek::DEEPSEEK_FLASH}),StatusCode::NO_CONTENT).await;
    let discussions = format!("{book}/discussions");
    let mut quote = json!({"version":1,"sectionId":v1["manuscript"]["sections"][0]["id"],"quote":"without moving","occurrence":1});
    user.request(
        Method::POST,
        &discussions,
        quote.clone(),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    quote["occurrence"] = json!(0);
    other
        .request(
            Method::POST,
            &discussions,
            quote.clone(),
            StatusCode::NOT_FOUND,
        )
        .await;
    let discussion = user.create(&discussions, quote).await;
    let chat = format!("/threads/{discussion}");
    let project_chats = format!("/threads?projectId={project}&limit=1");
    for path in ["/threads", project_chats.as_str()] {
        let page = user.get(path).await;
        assert_eq!(page["items"].as_array().unwrap().len(), 1);
        assert_eq!(page["items"][0]["id"], thread);
        assert!(page["nextCursor"].is_null());
    }
    let draft = user.get(&book).await;
    assert_eq!(draft["discussions"][0]["threadId"], discussion);
    assert!(draft["discussions"][0].get("questionPreview").is_none());
    assert_eq!(user.get(&chat).await["bookOrigin"]["version"], 1);
    assert_eq!(user.get(&chat).await["selectedText"], "without moving");
    let run = start_turn(&user, &discussion, &connection, "What about exclusivity?").await;
    user.completed(&run).await;
    let messages = user.get(&format!("{chat}/messages")).await;
    assert_eq!(messages["items"].as_array().unwrap().len(), 2);
    assert_eq!(messages["items"][0]["text"], "What about exclusivity?");
    let change = json!({"action":"revise","reason":"Explain exclusivity","topics":[1],
        "changes":[{"key":"b","markdown":"One exclusive reference."}]});
    edit(&pool, change).await;
    let v2 = user.get(&book).await;
    assert_eq!(v2["version"], 2);
    let preview = &v2["discussions"][0];
    assert_eq!(preview["questionPreview"], "What about exclusivity?");
    assert_eq!(preview["answerPreview"], "Only one exclusive borrow.");
    assert_eq!(preview["quote"], "without moving");
    assert!(preview["createdAt"].is_string());
    assert_eq!(user.get(&project_chats).await["items"][0]["id"], thread);
    let learning = user.get(&format!("{root}/learning")).await;
    let node = learning["plan"]["nodes"][0]["id"].as_str().unwrap();
    assert_eq!(learning["states"][node]["progress"], "not_started");
    assert_eq!(
        user.get(&format!("{root}/nodes/{node}/links")).await[0]["threadId"],
        discussion
    );
    let run = start_turn(&user, &thread, &connection, "Explain slices").await;
    user.completed(&run).await;
    edit(&pool,json!({"action":"revise","reason":"Strings","changes":[{"key":"c","markdown":"A **slice** refers to a range."}]})).await;
    user.request(
        Method::POST,
        &format!("{book}/revisions/2/undo"),
        json!(2),
        StatusCode::CONFLICT,
    )
    .await;
    user.request(
        Method::POST,
        &format!("{book}/revisions/2/undo"),
        json!(3),
        StatusCode::NO_CONTENT,
    )
    .await;
    let v4 = user.get(&book).await;
    assert_eq!(v4["version"], 4);
    assert_eq!(v4["manuscript"]["sections"][1]["markdown"], "");
    assert_eq!(
        v4["manuscript"]["sections"][2]["markdown"],
        "A **slice** refers to a range."
    );
    user.request(
        Method::POST,
        &format!("{book}/revisions/2/undo"),
        json!(4),
        StatusCode::CONFLICT,
    )
    .await;
    let restructure = json!({"action":"revise","reason":"Change route","impact":"Move strings before ownership",
        "outline":[{"key":"c","level":1,"title":"Strings"},{"key":"a","level":1,"title":"Ownership"},
        {"key":"b","level":2,"title":"Borrowing"}]});
    for decision in ["decline", "approve"] {
        let run = start_turn(
            &user,
            &thread,
            &connection,
            "Consider a different structure",
        )
        .await;
        user.completed(&run).await;
        edit(&pool, restructure.clone()).await;
        let request = user.get(&book).await;
        assert_eq!(request["version"], 4);
        let job = &request["jobs"][0];
        assert_eq!(job["status"], "proposed");
        let path = format!("{book}/jobs/{}", job["id"].as_str().unwrap());
        if decision == "approve" {
            user.request(Method::POST, &path, json!("defer"), StatusCode::NO_CONTENT)
                .await;
            let deferred = user.get(&book).await;
            assert_eq!(deferred["jobs"][0]["status"], "deferred");
            assert_eq!(deferred["jobs"][0]["proposal"], job["proposal"]);
            assert_eq!(deferred["version"], 4);
            // Reject the final job transition after both the shared decision
            // and the edition have been written inside the transaction.
            sqlx::query("ALTER TABLE swartz.textbook_jobs ADD CONSTRAINT reject_done CHECK(status <> 'done') NOT VALID")
                .execute(&pool).await.unwrap();
            user.request(
                Method::POST,
                &path,
                json!("approve"),
                StatusCode::SERVICE_UNAVAILABLE,
            )
            .await;
            sqlx::query("ALTER TABLE swartz.textbook_jobs DROP CONSTRAINT reject_done")
                .execute(&pool)
                .await
                .unwrap();
            let unchanged = user.get(&book).await;
            assert_eq!(unchanged["version"], 4);
            assert_eq!(unchanged["jobs"], deferred["jobs"]);
        }
        other
            .request(Method::POST, &path, json!(decision), StatusCode::NOT_FOUND)
            .await;
        user.request(Method::POST, &path, json!(decision), StatusCode::NO_CONTENT)
            .await;
        user.request(Method::POST, &path, json!("approve"), StatusCode::CONFLICT)
            .await;
    }
    let reviews: Vec<(String, String)> = sqlx::query_as(
        "SELECT subject, decision FROM swartz.approval_decisions ORDER BY subject, decision",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        reviews,
        [
            ("learning".to_owned(), "approve".to_owned()),
            ("textbook".to_owned(), "approve".to_owned()),
            ("textbook".to_owned(), "decline".to_owned()),
            ("textbook".to_owned(), "defer".to_owned()),
        ]
    );
    let latest = user.get(&book).await;
    assert_eq!(latest["version"], 5);
    assert_eq!(
        latest["manuscript"]["sections"][1]["id"],
        v1["manuscript"]["sections"][0]["id"]
    );
    assert_eq!(latest["discussions"][0]["version"], 1);
    let owner = sqlx::query_scalar("SELECT owner_id FROM swartz.projects WHERE id=$1")
        .bind(project.parse::<Uuid>().unwrap())
        .fetch_one(&pool)
        .await
        .unwrap();
    let passage = storage::textbooks::reading_context(
        &pool,
        owner,
        project.parse().unwrap(),
        discussion.parse().unwrap(),
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(
        passage["originalText"],
        v1["manuscript"]["sections"][0]["markdown"]
    );
    assert_eq!(passage["currentVersion"], 5);
    assert_eq!(
        passage["currentText"],
        latest["manuscript"]["sections"][1]["markdown"]
    );
    let mut heading = json!({"version":5,"sectionId":latest["manuscript"]["sections"][2]["id"],"quote":"Forged title","heading":true,"occurrence":0});
    user.request(
        Method::POST,
        &discussions,
        heading.clone(),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    heading["quote"] = json!("Borrowing");
    let extra = user.create(&discussions, heading).await;
    user.delete(&format!("/threads/{extra}")).await;
    assert_eq!(
        user.get(&format!("{book}?version=1")).await["manuscript"],
        v1["manuscript"]
    );
    let run = start_turn(&user, &thread, &connection, "More material").await;
    user.completed(&run).await;
    let job = jobs::claim(&pool).await.unwrap().unwrap();
    jobs::interrupt(&pool).await.unwrap();
    assert_eq!(
        user.get(&book).await["jobs"][0]["error"],
        "execution_interrupted"
    );
    user.request(
        Method::POST,
        &format!("{book}/jobs/{}", job.id),
        json!("retry"),
        StatusCode::NO_CONTENT,
    )
    .await;
    edit(&pool, json!({"action":"unchanged"})).await;
    assert_eq!(user.get(&book).await["version"], 5);
    user.request(
        Method::PUT,
        &format!("{chat}/project"),
        json!({"projectId":null}),
        StatusCode::OK,
    )
    .await;
    assert!(user.get(&chat).await["bookOrigin"].is_null());
    assert_eq!(
        user.get("/threads?root=true").await["items"][0]["id"],
        discussion
    );
    assert!(
        user.get(&book).await["discussions"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        user.get(&format!("{book}?version=2")).await["sources"]
            .as_object()
            .unwrap()
            .len(),
        1
    );
    server.abort();
}
