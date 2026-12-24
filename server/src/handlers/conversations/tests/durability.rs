//! Exercise the committed boundaries through authenticated chat APIs, real
//! PostgreSQL transactions and Rig's scripted provider transport.
use super::*;

/// Emit a single provider chunk and wait indefinitely for the driver to drop it.
fn open_stream() -> rig::test_utils::PacedStreamingClient {
    rig::test_utils::PacedStreamingClient {
        chunks: vec![concat!(
            r#"data: {"id":"a","object":"chat.completion.chunk","created":1,"model":"fixture","choices":[{"index":0,"delta":{"role":"assistant","content":"A circle"},"finish_reason":null}]}"#,
            "\n\n"
        )],
        gap: Duration::from_millis(10),
    }
}

/// Observe an actual streamed prefix without racing provider completion.
async fn wait_for_text(user: &Account, run: &str, expected: &str) {
    tokio::time::timeout(Duration::from_secs(6), async {
        loop {
            let view = user.get(run).await;
            assert_eq!(view["status"], "running", "{view}");
            if view["partialOutput"][0] == expected {
                return;
            }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    })
    .await
    .unwrap()
}

/// Exercise a replacement while the transport is still producing a response.
/// A stale target or failed admission must never cancel a different attempt.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn edit_streaming_question(pool: PgPool) {
    let model = open_stream();
    let (server, user, other) = test_server(&pool, &model, None).await;
    let (connection, _, thread) = course(&user).await;
    let first = start_turn(&user, &thread, &connection, "Original").await;
    wait_for_text(&user, &first, "A circle").await;
    let question = user.get(&first).await["userMessageId"].clone();
    let path = format!("/threads/{thread}/runs");
    let mut body = json!({"requestKey":Uuid::new_v4(),"text":"Replacement",
        "connectionId":connection,"modelId":rig::providers::deepseek::DEEPSEEK_FLASH,
        "editMessageId":question});
    other
        .request(Method::POST, &path, body.clone(), StatusCode::NOT_FOUND)
        .await;
    let mut invalid = body.clone();
    invalid["editMessageId"] = json!(Uuid::new_v4());
    user.request(Method::POST, &path, invalid, StatusCode::CONFLICT)
        .await;
    assert_eq!(user.get(&first).await["status"], "running");
    let second = user
        .request(Method::POST, &path, body.clone(), StatusCode::ACCEPTED)
        .await;
    let next = format!("{path}/{}", second["id"].as_str().unwrap());
    wait_for_text(&user, &next, "A circle").await;
    assert_eq!(user.get(&first).await["status"], "cancelled");
    assert_eq!(
        user.request(Method::POST, &path, body.clone(), StatusCode::ACCEPTED)
            .await["id"],
        second["id"]
    );
    body["requestKey"] = json!(Uuid::new_v4());
    user.request(Method::POST, &path, body, StatusCode::CONFLICT)
        .await;
    let timeline = user.get(&format!("/threads/{thread}/messages")).await;
    assert_eq!(timeline["runs"].as_array().unwrap().len(), 1);
    assert_eq!(timeline["runs"][0]["status"], "running");
    assert_eq!(timeline["items"].as_array().unwrap().len(), 1);
    assert_eq!(timeline["items"][0]["text"], "Replacement");
    assert_eq!(
        user.get(&format!("/threads/{thread}")).await["title"],
        "Replacement"
    );
    server.abort();
}

/// Editing an earlier turn retains its files and prefix. Verify the next model
/// request too, after the log contains both retired and newly appended messages.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn edit_question_with_followups(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("Kept answer"),
        answer("Retired answer"),
        answer("Retired followup"),
        answer("New answer"),
        answer("Next answer"),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let (connection, project, thread) = course(&user).await;
    let prefix = start_turn(&user, &thread, &connection, "Kept question").await;
    user.completed(&prefix).await;
    let path = format!("/threads/{thread}/runs");
    let original = user
        .request(
            Method::POST,
            &path,
            json!({
                "requestKey":Uuid::new_v4(),"text":"Retired question","connectionId":connection,
                "modelId":rig::providers::deepseek::DEEPSEEK_FLASH,
                "attachments":[{"name":"shapes.txt","text":"Frozen example"}]
            }),
            StatusCode::ACCEPTED,
        )
        .await;
    user.completed(&format!("{path}/{}", original["id"].as_str().unwrap()))
        .await;
    let tail = start_turn(&user, &thread, &connection, "Retired later question").await;
    user.completed(&tail).await;
    let edited = user.request(Method::POST, &path, json!({
        "requestKey":Uuid::new_v4(),"text":"New question","connectionId":connection,
        "modelId":rig::providers::deepseek::DEEPSEEK_FLASH,"editMessageId":original["userMessageId"]
    }),StatusCode::ACCEPTED).await;
    user.completed(&format!("{path}/{}", edited["id"].as_str().unwrap()))
        .await;
    assert_eq!(edited["attachments"], json!(["shapes.txt"]));
    let next = start_turn(&user, &thread, &connection, "Continue").await;
    user.completed(&next).await;
    let sent = model.requests();
    assert_eq!(sent.len(), 5);
    for (i, request) in sent.iter().enumerate().skip(3) {
        let data: Value = serde_json::from_slice(&request.body).unwrap();
        let messages = data["messages"].to_string();
        for expected in [
            "Kept question",
            "Kept answer",
            "New question",
            "Frozen example",
        ] {
            assert_eq!(messages.matches(expected).count(), 1, "{messages}");
        }
        assert!(!messages.contains("Retired"), "{messages}");
        assert_eq!(messages.contains("New answer"), i == 4);
    }
    let timeline = user.get(&format!("/threads/{thread}/messages")).await;
    assert_eq!(timeline["items"].as_array().unwrap().len(), 6);
    assert_eq!(timeline["runs"].as_array().unwrap().len(), 3);
    assert!(!timeline.to_string().contains("Retired"));
    let results = user
        .get(&format!("/projects/{project}/search?q=Retired"))
        .await;
    assert_eq!(results["items"], json!([]));
    assert_eq!(user.get(&tail).await["status"], "succeeded");
    server.abort();
}

/// DeepSeek emits thinking before its answer. Pause after the first words,
/// reopen on a new worker and continue only the answer prefix.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn pause_and_resume_stream(pool: PgPool) {
    let mut model = open_stream();
    model.gap = Duration::from_millis(150);
    model.chunks.insert(0, concat!(
        r#"data: {"id":"a","object":"chat.completion.chunk","created":1,"model":"fixture","choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"Compare shapes.","content":null},"finish_reason":null}]}"#,
        "\n\n"
    ));
    let (server, user, other) = test_server(&pool, &model, None).await;
    let (connection, _, thread) = course(&user).await;
    let run = start_turn(&user, &thread, &connection, "Describe a circle").await;
    let control = format!("{run}/control");
    let mut events = user.events(&run).await;
    assert_eq!(
        events.headers()[header::CACHE_CONTROL],
        "no-store, no-transform"
    );
    let mut received = Vec::new();
    tokio::time::timeout(Duration::from_secs(6), async {
        loop {
            received.extend_from_slice(&events.chunk().await.unwrap().unwrap());
            let stream = String::from_utf8_lossy(&received);
            if let Some(answer) = stream.find("A circle") {
                assert!(
                    stream[..answer].lines().any(|line| {
                        line.contains(r#""reasoningText":"Compare shapes.""#)
                            && line.contains(r#""reasoningActive":true"#)
                            && line.contains(r#""partialOutput":[""]"#)
                    }),
                    "{stream}"
                );
                break;
            }
        }
    })
    .await
    .unwrap();
    drop(events);
    wait_for_text(&user, &run, "A circle").await;
    other
        .request(
            Method::POST,
            &control,
            json!({"action":"pause"}),
            StatusCode::NOT_FOUND,
        )
        .await;
    user.request(
        Method::POST,
        &control,
        json!({"action":"resume"}),
        StatusCode::CONFLICT,
    )
    .await;
    let paused = user
        .request(
            Method::POST,
            &control,
            json!({"action":"pause"}),
            StatusCode::OK,
        )
        .await;
    assert_eq!(paused["paused"], true);
    assert_eq!(paused["reasoningText"], "Compare shapes.");
    let elapsed = paused["reasoningMs"].as_u64().unwrap();
    assert!(elapsed >= 100);
    assert!(paused.get("reasoningActive").is_none());
    assert_eq!(paused["partialOutput"][0], "A circle");
    server.abort();
    let model = SequencedHttpClient::new([
        notebook_turn(
            json!({"role":"assistant","reasoning_content":"Consider radii.","content":" has a radius."}),
            "stop",
            100,
        ),
        answer("Next."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let restored = user.get(&run).await;
    assert_eq!(restored["paused"], true);
    assert_eq!(restored["reasoningMs"], elapsed);
    assert!(model.requests().is_empty());
    user.request(
        Method::POST,
        &control,
        json!({"action":"resume"}),
        StatusCode::OK,
    )
    .await;
    user.completed(&run).await;
    let timeline = user.get(&format!("/threads/{thread}/messages")).await;
    assert_eq!(timeline["items"][1]["text"], "A circle has a radius.");
    let combined = "Compare shapes.\nConsider radii.";
    assert_eq!(timeline["runs"][0]["reasoningText"], combined);
    assert!(timeline["runs"][0]["reasoningMs"].as_u64().unwrap() >= elapsed);
    assert!(timeline["runs"][0].get("reasoningActive").is_none());
    assert_eq!(timeline["runs"].as_array().unwrap().len(), 1);
    let next = user
        .request(
            Method::POST,
            &format!("/threads/{thread}/runs"),
            json!({"text":"And a square?", "requestKey":Uuid::new_v4(),
                "connectionId":connection, "modelId":rig::providers::deepseek::DEEPSEEK_V4_PRO}),
            StatusCode::ACCEPTED,
        )
        .await;
    user.completed(&format!(
        "/threads/{thread}/runs/{}",
        next["id"].as_str().unwrap()
    ))
    .await;
    let sent = model.requests();
    // DeepSeek requires reasoning_content when replaying messages with tools.
    // Check both the temporary continuation and the accepted native history.
    assert_eq!(sent.len(), 2);
    for (request, (text, reasoning)) in sent.iter().zip([
        ("A circle", "Compare shapes."),
        ("A circle has a radius.", combined),
    ]) {
        let body: Value = serde_json::from_slice(&request.body).unwrap();
        let previous = body["messages"]
            .as_array()
            .unwrap()
            .iter()
            .find(|message| message["role"] == "assistant")
            .unwrap();
        assert_eq!(previous["content"], text);
        assert_eq!(previous["reasoning_content"], reasoning);
    }
    let history: Value = serde_json::from_slice(&sent[1].body).unwrap();
    assert!(
        !history["messages"]
            .to_string()
            .contains("Continue the interrupted")
    );
    server.abort();
    pool.close().await;
}

/// Sending text interrupts the current generation immediately. The new user
/// message is part of the native history, without a second admission or queue.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn steer_running_and_paused_stream(pool: PgPool) {
    let model = open_stream();
    let (server, user, _) = test_server(&pool, &model, None).await;
    let (connection, project, thread) = course(&user).await;
    let run = start_turn(&user, &thread, &connection, "Explain shapes").await;
    let control = format!("{run}/control");
    wait_for_text(&user, &run, "A circle").await;
    user.request(
        Method::POST,
        &control,
        json!({"action":"steer","text":"  "}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    let guided = user
        .request(
            Method::POST,
            &control,
            json!({"action":"steer","text":"Use a circle"}),
            StatusCode::OK,
        )
        .await;
    assert_eq!(
        guided["steers"],
        json!([{"beforeTool":0,"partial":"A circle","text":"Use a circle"}])
    );
    wait_for_text(&user, &run, "A circle").await;
    user.request(
        Method::POST,
        &control,
        json!({"action":"pause"}),
        StatusCode::OK,
    )
    .await;
    server.abort();
    let model = SequencedHttpClient::new([answer("Here is the diagram.")]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    user.request(
        Method::POST,
        &control,
        json!({"action":"steer","text":"Draw it"}),
        StatusCode::OK,
    )
    .await;
    let done = user.completed(&run).await;
    assert_eq!(done["steers"][1]["text"], "Draw it");
    let results = user
        .get(&format!("/projects/{project}/search?q=Draw%20it"))
        .await;
    assert_eq!(results["items"].as_array().unwrap().len(), 1);
    assert_eq!(
        results["items"][0]["messageId"],
        format!("{}:steer:1:reply", done["id"].as_str().unwrap())
    );
    let timeline = user.get(&format!("/threads/{thread}/messages")).await;
    assert_eq!(timeline["items"].as_array().unwrap().len(), 2);
    assert_eq!(timeline["runs"].as_array().unwrap().len(), 1);
    let sent = model.requests();
    assert_eq!(sent.len(), 1);
    let request: Value = serde_json::from_slice(&sent[0].body).unwrap();
    let turns: Vec<_> = request["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["role"] != "system")
        .map(|m| m["content"].as_str().unwrap())
        .collect();
    assert_eq!(
        turns,
        [
            "Explain shapes",
            "A circle",
            "Use a circle",
            "A circle",
            "Draw it"
        ]
    );
    user.request(
        Method::POST,
        &control,
        json!({"action":"steer","text":"Too late"}),
        StatusCode::CONFLICT,
    )
    .await;
    server.abort();
    pool.close().await;
}

/// Hold the first lookup open while the owner pauses. Resume must execute just
/// the remaining slot. Steering instead closes that slot with Rig's own result.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn pause_between_tools(pool: PgPool) {
    let batch = notebook_turn(
        json!({"role":"assistant","content":"Checking notes.","tool_calls":[
            {"index":0,"id":"first","type":"function","function":{"name":"note_search","arguments":json!({"query":"radius"}).to_string()}},
            {"index":1,"id":"second","type":"function","function":{"name":"note_search","arguments":json!({"query":"diameter"}).to_string()}}
        ]}),
        "tool_calls",
        100,
    );
    let model =
        SequencedHttpClient::new([batch.clone(), answer("Done."), batch, answer("Changed.")]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    for steer in [false, true] {
        let (connection, _, thread) = course(&user).await;
        let mut lock = pool.begin().await.unwrap();
        sqlx::query("LOCK TABLE swartz.notes IN ACCESS EXCLUSIVE MODE")
            .execute(&mut *lock)
            .await
            .unwrap();
        let run = start_turn(&user, &thread, &connection, "Check my notes").await;
        let path = format!("{run}/control");
        tokio::time::timeout(Duration::from_secs(5), async {
            while user.get(&run).await["tools"][0]["status"] != "running" {
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
        })
        .await
        .unwrap();
        let pause = user.request(
            Method::POST,
            &path,
            json!({"action":"pause"}),
            StatusCode::OK,
        );
        let (paused, ()) = tokio::join!(pause, async {
            tokio::time::sleep(Duration::from_millis(120)).await;
            lock.commit().await.unwrap();
        });
        assert_eq!(paused["paused"], true);
        assert_eq!(paused["tools"].as_array().unwrap().len(), 1);
        assert_eq!(paused["tools"][0]["status"], "completed");
        let action = if steer {
            json!({"action":"steer","text":"Skip the rest"})
        } else {
            json!({"action":"resume"})
        };
        user.request(Method::POST, &path, action, StatusCode::OK)
            .await;
        let done = user.completed(&run).await;
        assert_eq!(
            done["tools"].as_array().unwrap().len(),
            if steer { 1 } else { 2 }
        );
        let requests = model.requests();
        let request: Value = serde_json::from_slice(&requests.last().unwrap().body).unwrap();
        let results: Vec<_> = request["messages"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|m| m["tool_call_id"].as_str())
            .collect();
        assert_eq!(results, ["first", "second"]);
        if steer {
            assert_eq!(done["steers"][0]["beforeTool"], 1);
        }
    }
    assert_eq!(model.requests().len(), 4);
    server.abort();
}

/// Create a project where the model can ask about a concrete learning goal.
async fn course(user: &Account) -> (String, String, String) {
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture-private-key"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Geometry","background":"Use diagrams."}),
        )
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    (connection, project, thread)
}

/// Reload repeated phrases through the real timeline and migrate positionless history
/// without moving an ambiguous quotation to its first occurrence.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn repeated_answer_ranges(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("📐 **同一句**，同一句。")]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let (connection, _, thread) = course(&user).await;
    let run = start_turn(&user, &thread, &connection, "repeat").await;
    let first = user.completed(&run).await;
    let path = format!("/threads/{thread}/branches");
    let mut ids = Vec::new();
    for (start, end, text) in [(2, 5, "同一句"), (6, 9, "同一句"), (6, 10, "同一句。")] {
        let ranges = json!([{"start":start,"end":end}]);
        let id = user.create(&path, json!({
            "sourceMessageId":first["resultMessageId"],"selectedText":text,"sourceRanges":ranges
        })).await;
        let reloaded = user.get(&format!("/threads/{thread}/messages")).await;
        let branch = reloaded["branches"]
            .as_array()
            .unwrap()
            .iter()
            .find(|b| b["id"] == id)
            .unwrap();
        assert_eq!(branch["sourceRanges"], ranges);
        ids.push(id);
    }
    sqlx::query(
        "UPDATE swartz.threads SET source_ranges=NULL WHERE source_thread_id=$1 AND id<>$2",
    )
    .bind(thread.parse::<Uuid>().unwrap())
    .bind(ids[1].parse::<Uuid>().unwrap())
    .execute(&pool)
    .await
    .unwrap();
    storage::migrate(&pool).await.unwrap();
    let expected = [
        json!([]),
        json!([{"start":6,"end":9}]),
        json!([{"start":6,"end":10}]),
    ];
    for (id, ranges) in ids.iter().zip(expected) {
        let branch = user.get(&format!("/threads/{id}")).await;
        assert_eq!(branch["sourceRanges"], ranges);
    }
    server.abort();
}

/// Return the exact SDK snapshot and native transcript so a failed transaction
/// cannot accidentally pass by leaving only its public preview unchanged.
async fn stored(pool: &PgPool, thread: &str) -> (Vec<u8>, Vec<u8>, i64) {
    sqlx::query_as(
        "SELECT r.checkpoint,s.bytes,r.revision FROM swartz.runs r
        JOIN swartz.session_objects s ON r.thread_id=s.thread_id AND s.is_log
        WHERE r.thread_id=$1 AND r.status='running'",
    )
    .bind(thread.parse::<Uuid>().unwrap())
    .fetch_one(pool)
    .await
    .unwrap()
}

/// Reject writes in turn at the business, session and execution boundaries.
/// A successful retry must settle the original request exactly once.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn approval_is_atomic(pool: PgPool) {
    let model = SequencedHttpClient::new([
        learning_call(
            "proposal",
            "ask_user",
            json!({
                "question":"Start this course?",
                "draft":{"goal":"Learn geometry","plan":{"overview":"Shapes","nodes":[
                    {"depth":0,"title":"Circles","markdown":"Study the radius."}
                ]}}
            }),
        ),
        answer("Saved."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let (connection, project, thread) = course(&user).await;
    let run = start_turn(&user, &thread, &connection, "Plan a course").await;
    let pending = pending_question(&user, &run).await;
    user.request(
        Method::POST,
        &format!("{run}/control"),
        json!({"action":"steer","text":"approve"}),
        StatusCode::CONFLICT,
    )
    .await;
    let before = stored(&pool, &thread).await;
    assert!(!String::from_utf8_lossy(&before.0).contains("fixture-private-key"));
    let approve = json!({"decision":"approve"});
    for table in ["plan_revisions", "session_objects", "runs"] {
        // NOT VALID applies the fault only to new writes in this test database.
        sqlx::query(&format!(
            "ALTER TABLE swartz.{table} ADD CONSTRAINT simulate_failure CHECK(false) NOT VALID"
        ))
        .execute(&pool)
        .await
        .unwrap();
        user.request(
            Method::POST,
            &pending.0,
            approve.clone(),
            StatusCode::SERVICE_UNAVAILABLE,
        )
        .await;
        sqlx::query(&format!(
            "ALTER TABLE swartz.{table} DROP CONSTRAINT simulate_failure"
        ))
        .execute(&pool)
        .await
        .unwrap();
        assert!(before == stored(&pool, &thread).await, "{table}");
        assert_eq!(pending, pending_question(&user, &run).await);
        let state = user.context(&pool, &project).await;
        assert!(state["goal"].is_null() && state["plan"].is_null());
        let counts: (i64, i64, i64, i64) = sqlx::query_as(
            "SELECT (SELECT count(*) FROM swartz.approval_decisions),
             (SELECT count(*) FROM swartz.textbook_jobs), (SELECT count(*) FROM swartz.messages),
             (SELECT count(*) FROM swartz.learning_nodes)",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(counts, (0, 0, 2, 0));
        assert_eq!(model.requests().len(), 1);
    }
    let send = || {
        user.client
            .post(format!("{}{}", user.api, pending.0))
            .json(&approve)
            .send()
    };
    let (a, b) = tokio::join!(send(), send());
    let mut statuses = [a.unwrap().status(), b.unwrap().status()];
    statuses.sort();
    assert_eq!(statuses, [StatusCode::NO_CONTENT, StatusCode::CONFLICT]);
    user.completed(&run).await;
    let state = user.context(&pool, &project).await;
    assert_eq!(state["plan"], pending.1["draft"]["plan"]);
    assert_eq!(state["goal"]["version"], 1);
    let counts: (i64,i64,bool) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM swartz.approval_decisions WHERE decision='approve'),
        (SELECT count(*) FROM swartz.textbook_jobs), checkpoint IS NULL AND NOT in_flight FROM swartz.runs")
        .fetch_one(&pool).await.unwrap();
    // Only the completed general exchange submits a job, even with concurrent approvals.
    assert_eq!(counts, (1, 1, true));
    assert_eq!(model.requests().len(), 2);
    server.abort();
}

/// A single model response can contain a mix of immediate tools, ordinary
/// feedback and a draft. Only one complete, ordered result batch is legal.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn resume_partial_batch(pool: PgPool) {
    let call = |index: u64, id: &str, name: &str, args: Value| json!({"index":index,"id":id,"type":"function","function":{"name":name,"arguments":args.to_string()}});
    let model = SequencedHttpClient::new([
        notebook_turn(
            json!({"role":"assistant","content":"First, a question.","tool_calls":[
                call(0,"lookup","note_search",json!({"query":"geometry"})),
                call(1,"ask","ask_user",json!({"question":"Example?"})),
                call(2,"change","ask_user",json!({"question":"New goal?","draft":{"goal":"Geometry"}})),
                call(3,"lookup-again","note_search",json!({"query":"square"})),
            ]}),
            "tool_calls",
            100,
        ),
        notebook_turn(
            json!({"role":"assistant","content":"Understood."}),
            "stop",
            200,
        ),
        answer("Next answer."),
        answer("Branch answer."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let (connection, project, thread) = course(&user).await;
    let run = start_turn(&user, &thread, &connection, "Discuss a goal").await;
    let first = pending_question(&user, &run).await;
    let prior = user.get(&run).await;
    assert_eq!(prior["tools"][0]["status"], "completed");
    assert_eq!(prior["tools"][1]["status"], "running");
    server.abort();
    // Start with a fresh registry and the same durable account and run.
    let (server, user, _) = test_server(&pool, &model, None).await;
    assert_eq!(pending_question(&user, &run).await, first);
    user.request(
        Method::POST,
        &first.0,
        json!({"decision":"answer","feedback":"Use a square."}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let second = pending_question(&user, &run).await;
    assert_ne!(first.0, second.0);
    let log = storage::sessions::load(&mut pool.acquire().await.unwrap(), thread.parse().unwrap())
        .await
        .unwrap();
    assert_eq!(log.messages().len(), 2);
    assert_eq!(log.asides().next().unwrap().1.kind, "swartz.reply");
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM swartz.approval_decisions")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    assert_eq!(model.requests().len(), 1);
    user.request(
        Method::POST,
        &second.0,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let saved = user.completed(&run).await;
    assert_eq!(saved["usage"], json!({"input":300,"output":20,"total":320}));
    assert_eq!(saved["leadIns"], json!({"0":"First, a question."}));
    let source = &saved["leadInMessageIds"]["0"];
    assert!(source.is_string());
    let timeline = user.get(&format!("/threads/{thread}/messages")).await;
    assert_eq!(&timeline["runs"][0]["leadInMessageIds"]["0"], source);
    // Rating the answer before a question must leave the subsequent answer untouched.
    let feedback = format!(
        "/threads/{thread}/messages/{}/feedback",
        source.as_str().unwrap()
    );
    user.request(
        Method::PUT,
        &feedback,
        json!({"helpful":true}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let rated = user.get(&format!("/threads/{thread}/messages")).await;
    assert_eq!(
        rated["runs"][0]["leadInFeedback"][source.as_str().unwrap()],
        true
    );
    assert!(rated["items"][1]["helpful"].is_null());
    user.delete(&feedback).await;
    assert_eq!(user.get(&run).await["leadInFeedback"], json!({}));
    assert_eq!(saved["tools"].as_array().unwrap().len(), 4);
    assert!(
        saved["tools"]
            .as_array()
            .unwrap()
            .iter()
            .all(|t| t["status"] == "completed")
    );
    assert_eq!(
        user.context(&pool, &project).await["goal"]["markdown"],
        "Geometry"
    );
    let log = storage::sessions::load(&mut pool.acquire().await.unwrap(), thread.parse().unwrap())
        .await
        .unwrap();
    assert_eq!(log.messages().len(), 4);
    let kinds: Vec<_> = log.asides().map(|(_, aside)| aside.kind.as_str()).collect();
    assert_eq!(kinds, ["swartz.reply", "swartz.decision"]);
    let next = start_turn(&user, &thread, &connection, "Continue").await;
    user.completed(&next).await;
    assert_eq!(model.requests().len(), 3);
    for sent in &model.requests()[1..] {
        let body: Value = serde_json::from_slice(&sent.body).unwrap();
        let messages = body["messages"].as_array().unwrap();
        let results: Vec<_> = messages.iter().filter(|m| m["role"] == "tool").collect();
        let ids: Vec<_> = results
            .iter()
            .map(|r| r["tool_call_id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["lookup", "ask", "change", "lookup-again"]);
        assert!(results[1]["content"].to_string().contains("Use a square."));
        assert!(results[2]["content"].to_string().contains("goalVersion"));
        assert!(
            !body
                .to_string()
                .contains(&second.0.split('/').next_back().unwrap().to_owned())
        );
    }
    // A follow-up before the first choice must not inherit the remainder of
    // this batch, its tool calls, the learner's decisions or the final answer.
    let branches = format!("/threads/{thread}/branches");
    user.request(
        Method::POST,
        &branches,
        json!({"sourceMessageId":source,"selectedText":"Understood"}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    let child = user
        .create(
            &branches,
            json!({
                "sourceMessageId":source, "selectedText":"a question","sourceRanges":[{"start":6,"end":15}]
            }),
        )
        .await;
    let follow = start_turn(&user, &child, &connection, "Explain that phrase").await;
    user.completed(&follow).await;
    let request: Value = serde_json::from_slice(&model.requests()[3].body).unwrap();
    let history = request["messages"].as_array().unwrap();
    let replies: Vec<_> = history
        .iter()
        .filter(|m| m["role"] == "assistant")
        .collect();
    assert_eq!(replies.len(), 1);
    assert_eq!(replies[0]["content"], "First, a question.");
    assert!(replies[0].get("tool_calls").is_none());
    assert!(!history.iter().any(|m| m["role"] == "tool"));
    server.abort();
}

/// A database failure after receiving a provider response must not lose it
/// or authorize a second request when the owner clicks Retry save.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn retry_only_the_uncommitted_step(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("One answer.")]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let (connection, _, thread) = course(&user).await;
    sqlx::query(
        "ALTER TABLE swartz.runs ADD CONSTRAINT no_response CHECK
        (in_flight OR status <> 'running' OR answer_generated IS NULL) NOT VALID",
    )
    .execute(&pool)
    .await
    .unwrap();
    let run = start_turn(&user, &thread, &connection, "Ready?").await;
    tokio::time::timeout(Duration::from_secs(8), async {
        loop {
            let view = user.get(&run).await;
            if view["saveFailed"] == true {
                assert_eq!(view["status"], "saving");
                break;
            }
            assert_eq!(view["status"], "running", "{view}");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    let save = format!("{run}/save");
    other
        .request(Method::POST, &save, Value::Null, StatusCode::NOT_FOUND)
        .await;
    assert_eq!(
        user.request(Method::POST, &save, Value::Null, StatusCode::OK)
            .await["saveFailed"],
        true
    );
    assert_eq!(model.requests().len(), 1);
    sqlx::query("ALTER TABLE swartz.runs DROP CONSTRAINT no_response")
        .execute(&pool)
        .await
        .unwrap();
    user.request(Method::POST, &save, Value::Null, StatusCode::OK)
        .await;
    user.completed(&run).await;
    let history = user.get(&format!("/threads/{thread}/messages")).await;
    assert_eq!(history["items"][1]["text"], "One answer.");
    assert_eq!(model.requests().len(), 1);
    server.abort();
}

/// Recover a cancellation committed by an older deployment. Unanswered tool
/// calls must not leak discarded decisions into the next provider request.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn cancelled_batch_stays_out_of_context(pool: PgPool) {
    let model = SequencedHttpClient::new([
        learning_call(
            "stale",
            "ask_user",
            json!({"question":"Change settings?","draft":{"goal":"Discard this draft"}}),
        ),
        answer("A fresh topic."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let (connection, _, thread) = course(&user).await;
    let run = start_turn(&user, &thread, &connection, "Initial question").await;
    let pending = pending_question(&user, &run).await;
    server.abort();
    sqlx::query("UPDATE swartz.runs SET status='cancelling' WHERE thread_id=$1")
        .bind(thread.parse::<Uuid>().unwrap())
        .execute(&pool)
        .await
        .unwrap();
    let (server, user, _) = test_server(&pool, &model, None).await;
    let recovered = user.events(&run).await.text().await.unwrap();
    assert!(recovered.contains("\"status\":\"cancelled\""));
    user.request(
        Method::POST,
        &pending.0,
        json!({"decision":"approve"}),
        StatusCode::CONFLICT,
    )
    .await;
    let next = start_turn(&user, &thread, &connection, "New question").await;
    user.completed(&next).await;
    let request: Value = serde_json::from_slice(&model.requests()[1].body).unwrap();
    let history = request["messages"].to_string();
    assert!(history.contains("Initial question") && history.contains("New question"));
    assert!(!history.contains("Discard this draft"));
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM swartz.approval_decisions")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    server.abort();
}

/// Simulate the pre-log format. Opening a branch must keep source identity,
/// and a second use of the parent must not import its prefix a second time.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn existing_chat_survives_import(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("A right triangle."),
        answer("Use the Pythagorean theorem."),
        answer("The next example."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let (connection, _, thread) = course(&user).await;
    let original = start_turn(&user, &thread, &connection, "Which shape?").await;
    user.completed(&original).await;
    let messages = format!("/threads/{thread}/messages");
    let before = user.get(&messages).await;
    let source = &before["items"][1]["id"];
    let id: Uuid = thread.parse().unwrap();
    let mut tx = pool.begin().await.unwrap();
    let log = storage::sessions::load(&mut tx, id).await.unwrap();
    for (seq, msg) in log.messages().iter().enumerate() {
        sqlx::query("UPDATE swartz.messages SET protocol_version=1,native_message=$3 WHERE thread_id=$1 AND seq=$2")
            .bind(id).bind(seq as i64+1).bind(json!(msg)).execute(&mut *tx).await.unwrap();
    }
    sqlx::query("DELETE FROM swartz.session_objects WHERE thread_id=$1")
        .bind(id)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(user.get(&messages).await["items"], before["items"]);
    let branch = user
        .create(
            &format!("/threads/{thread}/branches"),
            json!({
                "sourceMessageId":source,"selectedText":"right triangle"
            }),
        )
        .await;
    assert_eq!(
        user.get(&format!("/threads/{branch}")).await["sourceMessageId"],
        *source
    );
    let sub = start_turn(&user, &branch, &connection, "Which theorem?").await;
    user.completed(&sub).await;
    let next = start_turn(&user, &thread, &connection, "Continue here").await;
    user.completed(&next).await;
    let latest = user.get(&messages).await;
    assert_eq!(latest["items"][1]["id"], *source);
    assert_eq!(latest["items"].as_array().unwrap().len(), 4);
    let log = storage::sessions::load(&mut pool.acquire().await.unwrap(), id)
        .await
        .unwrap();
    assert_eq!(log.messages().len(), 4);
    for sent in &model.requests()[1..] {
        let body: Value = serde_json::from_slice(&sent.body).unwrap();
        let transcript = body["messages"].to_string();
        assert_eq!(transcript.matches("Which shape?").count(), 1);
        assert_eq!(transcript.matches("A right triangle.").count(), 1);
        assert!(!transcript.contains("displayText"));
    }
    server.abort();
}

/// The first startup after migration must release legacy execution slots
/// without interpreting old request formats or silently repeating work.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn legacy_execution_is_interrupted(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("A new answer.")]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let (connection, _, thread) = course(&user).await;
    server.abort();
    let id: Uuid = thread.parse().unwrap();
    let question = Uuid::new_v4();
    let run = Uuid::new_v4();
    let mut db = pool.begin().await.unwrap();
    sqlx::query(
        "INSERT INTO swartz.messages (id,thread_id,seq,kind,native_message)
        VALUES($1,$2,1,'user',$3)",
    )
    .bind(question)
    .bind(id)
    .bind(json!(rig::message::Message::user("Old request")))
    .execute(&mut *db)
    .await
    .unwrap();
    sqlx::query("UPDATE swartz.threads SET next_seq=2 WHERE id=$1")
        .bind(id)
        .execute(&mut *db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO swartz.runs
        (id,thread_id,user_message_id,request_key,request_fingerprint,status,request_snapshot,partial_output)
        VALUES($1,$2,$3,$4,'previous-version','running','{}','[\"Old output\"]')")
        .bind(run).bind(id).bind(question).bind(Uuid::new_v4())
        .execute(&mut *db).await.unwrap();
    db.commit().await.unwrap();

    let (server, user, _) = test_server(&pool, &model, None).await;
    let path = format!("/threads/{thread}/runs/{run}");
    tokio::time::timeout(Duration::from_secs(5), user.events(&path).await.text())
        .await
        .unwrap()
        .unwrap();
    let previous = user.get(&path).await;
    assert_eq!(previous["status"], "interrupted");
    assert_eq!(previous["canRetry"], false);
    assert_eq!(previous["partialOutput"], json!(["Old output"]));
    assert!(model.requests().is_empty());
    let next = start_turn(&user, &thread, &connection, "Current request").await;
    user.completed(&next).await;
    let body: Value = serde_json::from_slice(&model.requests()[0].body).unwrap();
    let history = body["messages"].to_string();
    assert!(history.contains("Old request") && !history.contains("Old output"));
    assert_eq!(model.requests().len(), 1);
    server.abort();
}

/// A provider rejection before generation allows an explicit retry. The
/// transcript, including files, notes and textbook sections, must come from Rig rather than a
/// second copy in the run options or the public message projection.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn retry_reuses_original_prompt_and_attachments(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("Earlier answer."),
        MockHttpResponse::ErrorResponse(StatusCode::UNAUTHORIZED, "private rejection".into()),
        answer("Accepted on retry."),
    ]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let (connection, project, thread) = course(&user).await;
    let first = start_turn(&user, &thread, &connection, "Earlier question").await;
    user.completed(&first).await;
    let path = format!("/threads/{thread}/runs");
    let note = user
        .create(
            "/notes",
            json!({"projectId":project,"title":"Circle","markdown":"Original formula"}),
        )
        .await;
    let second = user
        .create(
            "/notes",
            json!({"projectId":project,"title":"Circle","markdown":"Second formula"}),
        )
        .await;
    let book: Uuid = sqlx::query_scalar("SELECT id FROM swartz.textbooks WHERE project_id=$1")
        .bind(project.parse::<Uuid>().unwrap())
        .fetch_one(&pool)
        .await
        .unwrap();
    let chapter = Uuid::new_v4();
    let planned = Uuid::new_v4();
    let publish = |version: i64, text: &'static str| {
        let manuscript = json!({"title":"Geometry","guide":"Editor only","sections":[
            {"id":chapter,"key":"c","level":1,"title":"Circles","markdown":text,
             "evidence":"","seeAlso":[],"incompleteLinks":false,"sources":[]},
            {"id":Uuid::new_v4(),"key":"d","level":2,"title":"Radius","markdown":"Unselected child",
             "evidence":"","seeAlso":[],"incompleteLinks":false,"sources":[]},
            {"id":planned,"key":"e","level":2,"title":"Diameter","markdown":"",
             "evidence":"","seeAlso":[],"incompleteLinks":false,"sources":[]}
        ]});
        sqlx::query("INSERT INTO swartz.textbook_revisions(book_id,version,manuscript,reason,edition) VALUES($1,$2,$3,'Draft',$4)")
            .bind(book).bind(version).bind(manuscript).bind(format!("1.{version}.0")).execute(&pool)
    };
    publish(1, "Superseded prose").await.unwrap();
    publish(2, "Chosen chapter prose").await.unwrap();
    let note_ref = |id: &str| json!({"kind":"note","id":id});
    let section_ref = |id: Uuid| json!({"kind":"section","id":id});
    let mut request = json!({
        "requestKey":Uuid::new_v4(),"connectionId":connection,
        "modelId":rig::providers::deepseek::DEEPSEEK_FLASH,
        "text":"Read this file","attachments":[{"name":"lesson.md","text":"Measure the radius"}]
    });
    for account in [&user, &other] {
        let elsewhere = account.create("/projects", json!({"title":"Other"})).await;
        let private = account
            .create(
                "/notes",
                json!({"projectId":elsewhere,"markdown":"Private"}),
            )
            .await;
        request["mentions"] = json!([note_ref(&note), note_ref(&private)]);
        user.request(
            Method::POST,
            &path,
            request.clone(),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    }
    request["mentions"] = json!([section_ref(chapter), section_ref(Uuid::new_v4())]);
    user.request(
        Method::POST,
        &path,
        request.clone(),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    request["mentions"] = json!([
        note_ref(&second),
        section_ref(chapter),
        note_ref(&note),
        section_ref(planned)
    ]);
    let run = user
        .request(Method::POST, &path, request.clone(), StatusCode::ACCEPTED)
        .await;
    let attempt = format!("{path}/{}", run["id"].as_str().unwrap());
    user.events(&attempt).await.text().await.unwrap();
    let failure = user.get(&attempt).await;
    assert_eq!(failure["errorCode"], "provider_auth");
    assert_eq!(failure["canRetry"], true);
    user.request(
        Method::PUT,
        &format!("/notes/{note}"),
        json!({
            "projectId":project,"expectedVersion":1,"title":"Changed","markdown":"New formula"
        }),
        StatusCode::OK,
    )
    .await;
    publish(3, "Later chapter prose").await.unwrap();
    let replay = user
        .request(Method::POST, &path, request.clone(), StatusCode::ACCEPTED)
        .await;
    assert_eq!(replay["id"], run["id"]);
    request["mentions"] = json!([note_ref(&second), section_ref(planned), note_ref(&note)]);
    user.request(Method::POST, &path, request, StatusCode::CONFLICT)
        .await;
    let retry = user
        .request(
            Method::POST,
            &format!("{attempt}/retries"),
            json!({"requestKey":Uuid::new_v4()}),
            StatusCode::ACCEPTED,
        )
        .await;
    let result = user
        .completed(&format!("{path}/{}", retry["id"].as_str().unwrap()))
        .await;
    assert_eq!(result["userMessageId"], failure["userMessageId"]);
    assert_eq!(result["attachments"], json!(["lesson.md"]));
    assert_eq!(
        result["mentions"],
        json!([
            {"kind":"note","title":"Circle"},{"kind":"section","title":"1 Circles"},
            {"kind":"note","title":"Circle"},{"kind":"section","title":"1.2 Diameter"}
        ])
    );
    let timeline = user.get(&format!("/threads/{thread}/messages")).await;
    assert_eq!(timeline["items"].as_array().unwrap().len(), 4);
    assert!(!timeline.to_string().contains("Measure the radius"));
    assert!(!timeline.to_string().contains("Original formula"));
    assert!(!timeline.to_string().contains("Chosen chapter prose"));
    let snapshots: Vec<Value> = sqlx::query_scalar("SELECT request_snapshot FROM swartz.runs")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert!(
        snapshots
            .iter()
            .all(|s| s.get("prompt").is_none() && s.get("history").is_none())
    );
    let requests = model.requests();
    assert_eq!(requests.len(), 3);
    for request in &requests[1..] {
        let body: Value = serde_json::from_slice(&request.body).unwrap();
        let history = body["messages"].to_string();
        for absent in [
            "New formula",
            "Superseded prose",
            "Later chapter prose",
            "Editor only",
            "Unselected child",
        ] {
            assert!(!history.contains(absent), "{absent}");
        }
        assert!(
            history.find("Second formula").unwrap() < history.find("Original formula").unwrap()
        );
        for text in [
            "Earlier question",
            "Earlier answer.",
            "Read this file",
            "Measure the radius",
            "Original formula",
            "Chosen chapter prose",
            "1.2 Diameter",
            "Second formula",
        ] {
            assert_eq!(history.matches(text).count(), 1, "{history}");
        }
    }
    server.abort();
}
