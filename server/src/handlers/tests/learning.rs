//! Drive learning profile changes and approval decisions through chat.
use super::*;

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

/// An obsolete clarification call cannot open a card. An affirmative chat reply
/// still needs a separate goal-only proposal and the owner's approval.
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
        answer("Do you want to count lines and keep the plan?"),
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

    let run = submit("I might want to count lines instead.").await;
    let discussion = user.completed(&run).await;
    assert_eq!(discussion["tools"][0]["status"], "failed");
    assert_eq!(user.context(&pool, &project).await, before);
    let run = submit("确认，目标改成统计行数，计划保持不变。").await;
    let (edit, preview) = pending_question(&user, &run).await;
    assert_eq!(user.context(&pool, &project).await, before);
    assert_eq!(preview["draft"]["goal"], goal);
    assert!(preview["draft"]["plan"].is_null());
    assert_eq!(preview["options"], json!([]));
    let request: Value = serde_json::from_slice(&model.requests()[4].body).unwrap();
    let schema = &request["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|tool| tool["function"]["name"] == "ask_user")
        .unwrap()["function"]["parameters"];
    assert_eq!(schema["required"], json!(["question", "draft"]));
    assert!(schema["properties"].get("options").is_none());
    assert!(
        request["messages"]
            .to_string()
            .contains("确认，目标改成统计行数")
    );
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
        serde_json::from_str(saved["tools"][0]["output"].as_str().unwrap()).unwrap();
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
        answer("What would you like to understand about circles?"),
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
    let discussion = user.completed(&path).await;
    assert!(discussion["tools"].as_array().is_none_or(Vec::is_empty));
    let path = start_turn(&user, &thread, &connection, "Area with examples").await;
    let approve = json!({"decision":"approve"});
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
        serde_json::from_str(result["tools"][0]["output"].as_str().unwrap()).unwrap();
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
