//! Follow the authenticated plan, book, quote and review path. A separate
//! scripted Rig transport lets the editor fail independently of a chat reply.
use super::*;
use crate::{
    services::{authoring, pedagogy},
    storage::textbooks::jobs,
};

/// Reproduce projects migrated from manual editing, which have no automatic billing consent.
async fn legacy_project(pool: &PgPool, project: &str) {
    sqlx::query("UPDATE swartz.projects SET auto_systematize=false WHERE id=$1")
        .bind(project.parse::<Uuid>().unwrap())
        .execute(pool)
        .await
        .unwrap();
}

/// Start an editing fixture with the same approved documents as a learner.
pub(super) async fn approve_course(
    pool: &PgPool,
    user: &Account,
    project: &str,
    thread: &str,
    documents: Value,
) {
    let mut draft: crate::models::learning::Draft = serde_json::from_value(documents).unwrap();
    if let Some(plan) = &mut draft.plan {
        plan.prepare(None).unwrap();
    }
    let mut tx = pool.begin().await.unwrap();
    storage::learning::approve(
        &mut tx,
        user.id,
        project.parse().unwrap(),
        thread.parse().unwrap(),
        &draft,
    )
    .await
    .unwrap();
    tx.commit().await.unwrap();
}

/// Supply an already published first edition for tests of subsequent lessons.
/// Keep the approved topic IDs so progress, quotes and later edits share the same book.
pub(super) async fn published_course(
    pool: &PgPool,
    user: &Account,
    project: &str,
    title: &str,
    opening: &str,
    prepare: impl FnOnce(&mut crate::models::textbook::Manuscript),
) {
    let pid = project.parse::<Uuid>().unwrap();
    let (course, _) = storage::learning::current(pool, user.id, pid)
        .await
        .unwrap();
    let mut manuscript =
        crate::models::textbook::Manuscript::planned(course.plan.as_ref().unwrap()).unwrap();
    manuscript.title = title.into();
    manuscript.sections[0].markdown = opening.into();
    prepare(&mut manuscript);
    sqlx::query("WITH b AS (INSERT INTO swartz.textbooks(project_id) VALUES ($1) RETURNING id)
        INSERT INTO swartz.textbook_revisions(book_id,version,manuscript,reason,edition,goal_version,plan_version)
        SELECT id,1,$2,'Opening','0.1.0',$3,$4 FROM b")
        .bind(pid).bind(json!(manuscript)).bind(course.goal.unwrap().version).bind(course.plan_version)
        .execute(pool).await.unwrap();
}

/// Inspect the DeepSeek system message separately from user text and history.
/// The assertions check role routing without prescribing the model's response.
pub(super) fn system_text(request: &Value) -> &str {
    let system = &request["messages"][0];
    assert_eq!(system["role"], "system");
    system["content"][0]["text"].as_str().unwrap()
}

/// A proposed correction must leave the published text intact until the owner approves it.
async fn approve_edit(user: &Account, book: &str, expected: &str) {
    let pending = user.get(book).await;
    let job = &pending["jobs"][0];
    assert_eq!(job["status"], "proposed");
    let pending_items = user.get("/inbox?filter=pending").await;
    assert!(
        pending_items["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["kind"] == "textbook" && item["id"] == job["id"])
    );
    assert_eq!(job["baseVersion"], pending["version"]);
    assert_eq!(
        job["proposal"]["release"]["from"],
        pending["history"][0]["edition"]
    );
    assert_eq!(job["proposal"]["release"]["to"], expected);
    user.request(
        Method::POST,
        &format!("{book}/jobs/{}", job["id"].as_str().unwrap()),
        json!("approve"),
        StatusCode::NO_CONTENT,
    )
    .await;
    let remaining = user.get("/inbox").await;
    assert!(
        !remaining["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["id"] == job["id"])
    );
}

/// Supply the structured subject material at the model transport boundary.
pub(super) fn brief_response(material: &str) -> MockHttpResponse {
    answer(&json!({"subject":"Data structures", "material":material}).to_string())
}

/// Supply a structural decision independently of the final writing call.
pub(super) fn commission(edit: &Value) -> MockHttpResponse {
    answer(
        &json!({"action":"revise","rationale":"Keep the lesson discoverable.",
        "assignments":"Teach the central distinction before the example.",
        "outline":edit.get("outline").cloned().unwrap_or(json!([]))})
        .to_string(),
    )
}

/// Only the extractor sees the exchange. Both editorial stages can inspect the book.
async fn edit(pool: &PgPool, response: Value) {
    let job = claim_after_idle(pool).await.unwrap().unwrap();
    let head = jobs::base(pool, &job).await.unwrap().head;
    let notes = json!({
        "subject":"Borrowing", "material":"The scope of exclusive access.",
        "audience":"Familiar with Python",
        "design":{"objective":"Explain which accesses overlap","demonstration":"Two uses of a mutable slice"}
    });
    let mut replies = vec![answer(&notes.to_string())];
    if job.automatic() {
        replies.push(commission(&response));
    }
    if head.is_some() {
        replies.push(learning_call(
            "inspect",
            "read_sections",
            json!({"keys":["n1"]}),
        ));
    }
    replies.push(learning_call("draft", "final_result", response));
    let model = SequencedHttpClient::new(replies);
    let mut state = crate::state(Config::test("http://127.0.0.1"), pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(model.clone());
    authoring::write(&state, &job).await.unwrap();
    let sent = model.requests();
    let calls: i64 = sqlx::query_scalar("SELECT count(*) FROM swartz.model_usage WHERE task_id=$1 AND purpose IN ('extract','commission','edit')")
        .bind(job.id).fetch_one(pool).await.unwrap();
    assert_eq!(calls as usize, sent.len());
    let reader: Value = serde_json::from_slice(&sent[0].body).unwrap();
    let body: Value = serde_json::from_slice(&sent[1 + usize::from(job.automatic())].body).unwrap();
    let draft: Value = serde_json::from_slice(&sent.last().unwrap().body).unwrap();
    let input = |request: &Value| -> Value {
        let prompt = request["messages"].as_array().unwrap().last().unwrap();
        serde_json::from_str(prompt["content"].as_str().unwrap()).unwrap()
    };
    let records = input(&reader);
    let material = input(&body);
    if job.automatic() {
        let chief: Value = serde_json::from_slice(&sent[1].body).unwrap();
        assert_eq!(input(&chief)["subjectNotes"], json!([notes]));
        assert!(input(&chief).get("answer").is_none());
        assert_eq!(
            tool_names(&chief).contains(&"read_sections"),
            head.is_some()
        );
        assert_eq!(
            material["commission"]["assignments"],
            "Teach the central distinction before the example."
        );
    }
    assert!(!system_text(&reader).contains(pedagogy::TUTOR));
    assert!(!system_text(&reader).contains(pedagogy::DESIGN));
    assert!(!system_text(&reader).contains(pedagogy::TEACHING_EXAMPLE));
    assert!(!system_text(&reader).contains(pedagogy::COURSE_OPENING));
    assert_eq!(
        system_text(&body).contains(pedagogy::COURSE_OPENING),
        head.is_none()
    );
    assert!(system_text(&body).contains(pedagogy::ONE_TO_ONE_TEACHING));
    assert!(system_text(&body).contains(pedagogy::TEACHING_EXAMPLE));
    assert!(system_text(&body).contains(pedagogy::CORE));
    assert!(!system_text(&body).contains(pedagogy::CONVERSATION));
    assert!(!system_text(&body).contains(pedagogy::TUTOR));
    assert!(system_text(&body).contains(pedagogy::DESIGN));
    assert!(records.get("currentBook").is_none());
    assert!(records.get("earlierDiscussions").is_none());
    assert_eq!(tool_names(&reader), ["final_result"]);
    assert_eq!(material["automatic"], job.excerpt.is_none());
    assert_eq!(material["subjectNotes"], json!([notes]));
    assert_eq!(material["goal"], "Build a Rust CLI");
    assert_eq!(material["plan"]["overview"], "Read Rust");
    assert_eq!(records["background"], "I know Python.");
    assert!(material.get("background").is_none());
    assert!(material.get("recentRevisions").is_none());
    let ownership = material["plan"]["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["title"] == "Ownership")
        .unwrap();
    assert_eq!(ownership["design"]["transfer"], "Review disjoint fields");
    assert!(records["answer"].is_string());
    assert!(material.get("answer").is_none());
    assert!(material.get("question").is_none());
    if matches!(head, Some((1, _))) {
        assert_eq!(records["question"], "What about exclusivity?");
        assert_eq!(records["answer"], "Only one exclusive borrow.");
        assert_eq!(
            records["bookPassage"]["originalText"],
            "Borrow **without** moving."
        );
        assert_eq!(material["bookPassage"]["quote"], "without moving");
        assert_eq!(material["bookPassage"]["currentTitle"], "Ownership");
        assert!(material["bookPassage"].get("originalText").is_none());
        assert!(material["bookPassage"].get("currentText").is_none());
        let messages = draft["messages"].to_string();
        assert!(!messages.contains("What about exclusivity?"));
        assert!(!messages.contains("Only one exclusive borrow."));
        assert!(!messages.contains("Plan saved"));
    }
    if head.is_some() {
        assert_eq!(material["guide"], "Private notes");
        assert!(records.get("guide").is_none());
        assert_eq!(
            tool_names(&body),
            [
                "final_result",
                "read_sections",
                "view_image",
                "web_fetch",
                "web_search"
            ]
        );
        assert!(!body["messages"].to_string().contains("Run the example."));
        assert!(
            !body["messages"]
                .to_string()
                .contains("Borrow **without** moving.")
        );
        assert!(draft["messages"].to_string().contains("Run the example."));
    } else {
        assert_eq!(
            tool_names(&body),
            ["final_result", "view_image", "web_fetch", "web_search"]
        );
    }
}

/// A parent can teach before its children are filled. Local changes preserve
/// reading identity, while the review setting protects later chapter changes.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn textbook_lifecycle(pool: PgPool) {
    let model = SequencedHttpClient::new([
        learning_call(
            "plan",
            "ask_user",
            json!({"question":"Start?","draft":{"goal":"Build a Rust CLI","plan":{"overview":"Read Rust",
            "nodes":[{"depth":0,"title":"Ownership","markdown":"Study access rules",
                      "design":{"objective":"Recognize a conflicting borrow","transfer":"Review disjoint fields"}},
                        {"depth":1,"title":"Borrowing","markdown":""},{"depth":0,"title":"Strings","markdown":""}]}}}),
        ),
        answer("Plan saved"),
        answer("A borrow allows access without moving."),
        answer("Only one exclusive borrow."),
        answer("Use a slice."),
        answer("A different path"),
        answer("Again"),
        answer("Still learning"),
        answer("More"),
        answer("Another exchange."),
    ]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    enable_model_search(&user).await;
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
    legacy_project(&pool, &project).await;
    let root = format!("/projects/{project}");
    let book = format!("{root}/textbook");
    let status = format!("{book}/status");
    let sections = format!("{book}/sections");
    other.assert_missing(&sections).await;
    assert_eq!(user.get(&sections).await, json!([]));
    let prefs = format!("{book}/settings");
    other.assert_missing(&prefs).await;
    assert_eq!(user.get(&prefs).await["changes"], json!([]));
    other.assert_missing(&book).await;
    other.assert_missing(&status).await;
    assert_eq!(
        user.get(&status).await,
        json!({"version":null,"title":null,"edition":null,"publishedAt":null,"characterCount":null,"jobs":[]})
    );
    assert!(user.get(&book).await["manuscript"].is_null());
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{thread}/runs");
    let turn = user
        .request(
            Method::POST,
            &runs,
            json!({"text":"Set a goal and make a plan","connectionId":connection,
        "modelId":rig::providers::deepseek::DEEPSEEK_FLASH,"requestKey":Uuid::new_v4(),
        "options":{"learningRequest":"plan"}}),
            StatusCode::ACCEPTED,
        )
        .await;
    let run = format!("{runs}/{}", turn["id"].as_str().unwrap());
    let (approval, _) = pending_question(&user, &run).await;
    let request: Value = serde_json::from_slice(&model.requests()[0].body).unwrap();
    assert!(system_text(&request).contains(pedagogy::CORE));
    assert!(system_text(&request).contains(pedagogy::CONVERSATION));
    assert!(!system_text(&request).contains(pedagogy::TUTOR));
    assert!(!system_text(&request).contains(pedagogy::DESIGN));
    assert!(!system_text(&request).contains(pedagogy::REVIEWER));
    assert!(system_text(&request).contains(pedagogy::PLANNING));
    assert!(system_text(&request).contains(r#""CLI""#));
    assert!(tool_names(&request).contains(&"ask_user"));
    assert!(!tool_names(&request).contains(&"record_learning"));
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    user.request(
        Method::POST,
        &approval,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&run).await;
    assert!(user.get(&book).await["id"].is_null());
    user.request(
        Method::PUT,
        &prefs,
        json!({"outlineDepth":3,"reviewTextbook":false}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let run = start_turn(&user, &thread, &connection, "Explain borrowing").await;
    user.completed(&run).await;
    let lesson: Value = serde_json::from_slice(&model.requests().last().unwrap().body).unwrap();
    assert!(system_text(&lesson).contains(pedagogy::CORE));
    assert!(system_text(&lesson).contains(pedagogy::CONVERSATION));
    assert!(system_text(&lesson).contains(pedagogy::TUTOR));
    assert!(system_text(&lesson).contains(pedagogy::TEXTBOOK_INTENT));
    assert!(system_text(&lesson).contains(pedagogy::DESIGN));
    assert!(!system_text(&lesson).contains(pedagogy::GUIDED_DIDACTIC_CONVERSATION));
    assert!(system_text(&lesson).contains("Review disjoint fields"));
    // Even direct publication does not authorize a first book.
    assert_eq!(user.get(&status).await["jobs"], json!([]));
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    published_course(
        &pool,
        &user,
        &project,
        "Using Rust",
        "Borrow **without** moving.",
        |book| {
            book.guide = "Private notes".into();
            let link = book.sections[1].id;
            book.sections[0].see_also.push(link);
            book.sections[0].evidence = "Run the example.".into();
            book.sections[0]
                .sources
                .push(run.rsplit('/').next().unwrap().parse().unwrap());
        },
    )
    .await;
    let v1 = user.get(&book).await;
    assert_eq!(v1["version"], 1);
    let headings = user.get(&sections).await;
    let chapter = json!({"projectId":project,"sectionId":headings[0]["id"]});
    other
        .request(
            Method::PUT,
            "/favorites",
            chapter.clone(),
            StatusCode::NOT_FOUND,
        )
        .await;
    user.request(
        Method::PUT,
        "/favorites",
        json!({"projectId":project,"sectionId":Uuid::new_v4()}),
        StatusCode::NOT_FOUND,
    )
    .await;
    user.request(
        Method::PUT,
        "/favorites",
        json!({"projectId":project}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.request(Method::PUT, "/favorites", chapter, StatusCode::NO_CONTENT)
        .await;
    let favorites = user.get("/favorites").await;
    assert_eq!(favorites["items"][0]["sectionId"], headings[0]["id"]);
    assert_eq!(favorites["items"][0]["title"], "Ownership");
    assert!(favorites["items"][0].get("preview").is_none());
    assert_eq!(favorites["items"][1]["title"], "Using Rust");
    assert_eq!(favorites["items"][1]["preview"], "Build a Rust CLI");
    assert_eq!(other.get("/favorites").await["items"], json!([]));
    let hits = user
        .get(&format!("{root}/search?q=MOVING&kind=textbook"))
        .await;
    assert_eq!(hits["items"].as_array().unwrap().len(), 1);
    assert_eq!(hits["items"][0]["sectionId"], headings[0]["id"]);
    let private = user
        .get(&format!("{root}/search?q=Private%20notes&kind=textbook"))
        .await;
    assert_eq!(private["items"], json!([]));
    assert_eq!(headings[1]["title"], "Borrowing");
    assert!(headings[1]["lastOpenedAt"].is_null());
    let visit = format!(
        "{book}/revisions/1/sections/{}/open",
        headings[1]["id"].as_str().unwrap()
    );
    other
        .request(Method::POST, &visit, json!({}), StatusCode::NOT_FOUND)
        .await;
    // The second heading is still empty. Only a readable body can receive a visit.
    user.request(Method::POST, &visit, json!({}), StatusCode::NOT_FOUND)
        .await;
    let visit = format!(
        "{book}/revisions/1/sections/{}/open",
        headings[0]["id"].as_str().unwrap()
    );
    for _ in 0..2 {
        user.request(Method::POST, &visit, json!({}), StatusCode::NO_CONTENT)
            .await;
    }
    let opened = user.get(&sections).await;
    assert_eq!(opened.as_array().unwrap().len(), 3);
    assert!(opened[0]["lastOpenedAt"].is_string());
    assert!(opened[1]["lastOpenedAt"].is_null());
    let learning = user.context(&pool, &project).await;
    assert_eq!(learning["goal"]["markdown"], "Build a Rust CLI");
    assert_eq!(v1["description"], learning["goal"]);
    assert_eq!(
        v1["manuscript"]["sections"][0]["id"],
        learning["plan"]["nodes"][0]["id"]
    );
    assert_eq!(v1["manuscript"]["title"], "Using Rust");
    assert!(!v1["manuscript"].to_string().contains("Build a Rust CLI"));
    assert_eq!(
        user.get(&status).await,
        json!({"version":1,"title":"Using Rust","preview":"Build a Rust CLI","edition":"0.1.0","publishedAt":v1["history"][0]["createdAt"],"characterCount":"Borrow **without** moving.".chars().count(),"jobs":[]})
    );
    assert_eq!(
        v1["manuscript"]["sections"][0]["sources"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(!v1.to_string().contains("Private notes"));
    assert!(v1["manuscript"]["sections"][1]["markdown"] == "");
    assert_eq!(
        v1["manuscript"]["sections"][0]["seeAlso"][0],
        v1["manuscript"]["sections"][1]["id"]
    );
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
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
    user.request(Method::PUT,&prefs,json!({"reviewTextbook":true,"outlineDepth":4,"authorConnection":connection,"authorModel":rig::providers::deepseek::DEEPSEEK_FLASH}),StatusCode::NO_CONTENT).await;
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
    let roots = user.get("/threads").await;
    assert_eq!(roots["items"].as_array().unwrap().len(), 2);
    assert_eq!(roots["items"][0]["id"], discussion);
    assert_eq!(roots["items"][1]["id"], thread);
    let page = user.get(&project_chats).await;
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    assert_eq!(page["items"][0]["id"], discussion);
    assert!(page["nextCursor"].is_string());
    let draft = user.get(&book).await;
    assert_eq!(draft["discussions"][0]["threadId"], discussion);
    assert!(draft["discussions"][0].get("questionPreview").is_none());
    assert_eq!(user.get(&chat).await["annotation"]["version"], 1);
    assert_eq!(user.get(&chat).await["selectedText"], "without moving");
    let run = start_turn(&user, &discussion, &connection, "What about exclusivity?").await;
    user.completed(&run).await;
    let messages = user.get(&format!("{chat}/messages")).await;
    assert_eq!(messages["items"].as_array().unwrap().len(), 2);
    assert_eq!(messages["items"][0]["text"], "What about exclusivity?");
    let change = json!({"action":"revise","reason":"Explain exclusivity","topics":[1],
        "changes":[{"key":"n2","markdown":"One exclusive reference."}]});
    edit(&pool, change).await;
    approve_edit(&user, &book, "0.1.1").await;
    let v2 = user.get(&book).await;
    assert_eq!(v2["version"], 2);
    let preview = &v2["discussions"][0];
    assert_eq!(preview["questionPreview"], "What about exclusivity?");
    assert_eq!(preview["answerPreview"], "Only one exclusive borrow.");
    assert_eq!(preview["quote"], "without moving");
    assert!(preview["createdAt"].is_string());
    assert_eq!(user.get(&project_chats).await["items"][0]["id"], discussion);
    let learning = user.context(&pool, &project).await;
    let node = learning["plan"]["nodes"][0]["id"].as_str().unwrap();
    assert_eq!(learning["states"][node]["progress"], "not_started");
    assert_eq!(
        v2["sources"][run.rsplit('/').next().unwrap()]["threadId"],
        discussion
    );
    let run = start_turn(&user, &thread, &connection, "Explain slices").await;
    user.completed(&run).await;
    edit(&pool,json!({"action":"revise","reason":"Strings","changes":[{"key":"n3","markdown":"A **slice** refers to a range."}]})).await;
    approve_edit(&user, &book, "0.1.2").await;
    // Browsing an earlier edition never moves the head or creates a new revision.
    let earlier = user.get(&format!("{book}?version=1")).await;
    assert_eq!(earlier["manuscript"], v1["manuscript"]);
    let latest = user.get(&book).await;
    assert_eq!(latest["version"], 3);
    assert_eq!(latest["history"][0]["edition"], "0.1.2");
    assert_eq!(user.get(&status).await["edition"], "0.1.2");
    let page = user.get(&prefs).await;
    assert_eq!(page["settings"], latest["settings"]);
    assert_eq!(page["changes"][0]["edition"], "0.1.2");
    assert_eq!(page["changes"][0]["reason"], "Strings");
    assert_eq!(page["changes"][2]["reason"], "Opening");
    assert_eq!(
        page["changes"][0]["createdAt"],
        latest["history"][0]["createdAt"]
    );
    assert!(latest["history"][0].get("reason").is_none());
    assert!(page.get("manuscript").is_none());
    assert_eq!(
        latest["manuscript"]["sections"][1]["markdown"],
        "One exclusive reference."
    );
    assert_eq!(
        latest["manuscript"]["sections"][2]["markdown"],
        "A **slice** refers to a range."
    );
    let restructure = json!({"action":"revise","reason":"Change route","impact":"Move strings before ownership",
        "outline":[{"key":"n3","level":1,"title":"Strings"},{"key":"n1","level":1,"title":"Ownership"},
        {"key":"n2","level":2,"title":"Borrowing"}]});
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
        assert_eq!(request["version"], 3);
        let job = &request["jobs"][0];
        assert_eq!(job["status"], "proposed");
        let path = format!("{book}/jobs/{}", job["id"].as_str().unwrap());
        if decision == "approve" {
            user.request(Method::POST, &path, json!("defer"), StatusCode::NO_CONTENT)
                .await;
            let deferred = user.get(&book).await;
            assert_eq!(deferred["jobs"][0]["status"], "deferred");
            assert_eq!(deferred["jobs"][0]["proposal"], job["proposal"]);
            assert_eq!(deferred["version"], 3);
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
            assert_eq!(unchanged["version"], 3);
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
            ("textbook".to_owned(), "approve".to_owned()),
            ("textbook".to_owned(), "approve".to_owned()),
            ("textbook".to_owned(), "decline".to_owned()),
            ("textbook".to_owned(), "defer".to_owned()),
        ]
    );
    let latest = user.get(&book).await;
    assert_eq!(latest["version"], 4);
    assert_eq!(latest["history"][0]["edition"], "0.2.0");
    let reordered = user.context(&pool, &project).await;
    assert_eq!(
        reordered["plan"]["nodes"][1]["id"],
        latest["manuscript"]["sections"][1]["id"]
    );
    assert_eq!(
        reordered["plan"]["nodes"][1]["markdown"],
        "Study access rules"
    );
    assert_eq!(
        reordered["plan"]["nodes"][1]["design"],
        learning["plan"]["nodes"][0]["design"]
    );
    assert!(reordered["plan"]["nodes"][0].get("design").is_none());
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
    assert_eq!(passage["currentVersion"], 4);
    assert_eq!(
        passage["currentText"],
        latest["manuscript"]["sections"][1]["markdown"]
    );
    let mut heading = json!({"version":4,"sectionId":latest["manuscript"]["sections"][2]["id"],"quote":"Forged title","heading":true,"occurrence":0});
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
    let job = claim_after_idle(&pool).await.unwrap().unwrap();
    jobs::recover(&pool).await.unwrap();
    let restored = jobs::claim(&pool).await.unwrap().unwrap();
    assert_eq!(restored.id, job.id);
    assert_eq!(restored.batch_runs, job.batch_runs);
    jobs::fail(&pool, restored.id, "model_turn_limit")
        .await
        .unwrap();
    // Identical errors on separate edits must remain independently actionable.
    let next = start_turn(&user, &thread, &connection, "Another example").await;
    user.completed(&next).await;
    let second = claim_after_idle(&pool).await.unwrap().unwrap();
    jobs::fail(&pool, second.id, "model_turn_limit")
        .await
        .unwrap();
    jobs::recover(&pool).await.unwrap();
    assert!(jobs::claim(&pool).await.unwrap().is_none());
    let tasks = user.get(&status).await;
    let failures = tasks["jobs"].as_array().unwrap();
    assert_eq!(failures.len(), 2);
    assert!(
        failures
            .iter()
            .all(|task| task["error"] == "model_turn_limit")
    );
    user.request(
        Method::POST,
        &format!("{book}/jobs/{}", second.id),
        json!("dismiss"),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert_eq!(user.get(&status).await["jobs"], json!([failures[0]]));
    user.request(
        Method::POST,
        &format!("{book}/jobs/{}", job.id),
        json!("retry"),
        StatusCode::NO_CONTENT,
    )
    .await;
    let retried = user.get(&status).await;
    assert_eq!(retried["jobs"][0]["id"], job.id.to_string());
    assert_eq!(retried["jobs"][0]["status"], "queued");
    assert!(retried["jobs"][0].get("error").is_none());
    edit(&pool, json!({"action":"unchanged"})).await;
    assert_eq!(user.get(&book).await["version"], 4);
    let other_project = user
        .create("/projects", json!({"title":"Archive","background":""}))
        .await;
    user.request(
        Method::PUT,
        &format!("{chat}/project"),
        json!({"projectId":other_project}),
        StatusCode::OK,
    )
    .await;
    assert!(user.get(&chat).await["annotation"].is_null());
    assert_eq!(
        user.get(&format!("/threads?projectId={other_project}"))
            .await["items"][0]["id"],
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

/// Check both one-turn excerpts and persistent outline discussions against
/// the same historical edition. Readers get only the requested published text.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn quote_in_chat(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("We are discussing caches."),
        learning_call("toc", "read_sections", json!({"keys":[]})),
        learning_call("more", "read_sections", json!({"keys":["a"]})),
        answer("This occurrence refers to a shared cache."),
        answer("Still in the same chat."),
        learning_call("outline", "read_sections", json!({"keys":[]})),
        learning_call("chapter", "read_sections", json!({"keys":["a"]})),
        answer("Keep the cache example."),
        learning_call(
            "rewrite",
            "ask_user",
            json!({"question":"Bridge the missing step?", "draft":{"revisions":[{"key":"a","target":"1 Caching","change":"Explain eviction."}]}}),
        ),
        answer("Revision requested."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Data", "background":"Use concrete examples."}),
        )
        .await;
    let pid = Uuid::parse_str(&project).unwrap();
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{thread}/runs");
    legacy_project(&pool, &project).await;
    let prior = start_turn(&user, &thread, &connection, "Explain caching").await;
    user.completed(&prior).await;
    let section = Uuid::new_v4();
    let book: Uuid =
        sqlx::query_scalar("INSERT INTO swartz.textbooks(project_id) VALUES($1) RETURNING id")
            .bind(pid)
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::query("INSERT INTO swartz.plan_revisions(project_id,version,plan) VALUES ($1,1,$2)")
        .bind(pid)
        .bind(json!({"overview":"Data systems","nodes":[]}))
        .execute(&pool)
        .await
        .unwrap();
    for (version, text) in [
        (
            1_i64,
            "The first cache is local.\n\n## Remote layer\n\nThe second **cache** is shared.\n\nRead-through details.",
        ),
        (2, "New edition only."),
    ] {
        let manuscript = json!({"title":"Performance","guide":"Private guide",
            "sections":[{"id":section,"key":"a","level":1,"title":"Caching","markdown":text,
            "evidence":"Private evidence","seeAlso":[],"incompleteLinks":false,"sources":[]},
            {"id":Uuid::new_v4(),"key":"b","level":1,"title":"Time limits","markdown":"Another section body.",
            "evidence":"","seeAlso":[],"incompleteLinks":false,"sources":[]}]});
        sqlx::query("INSERT INTO swartz.textbook_revisions(book_id,version,manuscript,reason,edition) VALUES ($1,$2,$3,'Draft',$4)")
            .bind(book).bind(version).bind(manuscript).bind(format!("0.{version}.0")).execute(&pool).await.unwrap();
    }
    let mut body = json!({"text":"What does this mean?","connectionId":connection,
        "modelId":rig::providers::deepseek::DEEPSEEK_FLASH,"requestKey":Uuid::new_v4(),
        "textbook":{"version":1,"sectionId":section,"quote":"cache","occurrence":1}});
    let other_project = user.create("/projects", json!({"title":"Other"})).await;
    let different = user
        .create("/threads", json!({"projectId":other_project}))
        .await;
    user.request(
        Method::POST,
        &format!("/threads/{different}/runs"),
        body.clone(),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    body["textbook"]["occurrence"] = json!(8);
    user.request(
        Method::POST,
        &runs,
        body.clone(),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    body["textbook"]["occurrence"] = json!(1);
    let accepted = user
        .request(Method::POST, &runs, body.clone(), StatusCode::ACCEPTED)
        .await;
    let saved = user
        .completed(&format!("{runs}/{}", accepted["id"].as_str().unwrap()))
        .await;
    assert_eq!(saved["textbook"]["quote"], "cache");
    assert_eq!(saved["textbook"]["version"], 1);
    assert_eq!(
        user.request(Method::POST, &runs, body.clone(), StatusCode::ACCEPTED)
            .await["id"],
        accepted["id"]
    );
    body["textbook"]["occurrence"] = json!(0);
    user.request(Method::POST, &runs, body, StatusCode::CONFLICT)
        .await;
    let next = start_turn(&user, &thread, &connection, "Remind me").await;
    user.completed(&next).await;
    let path = format!("/projects/{project}/textbook");
    let before = user.get(&path).await;
    assert_eq!(before["discussions"], json!([]));
    let discussion = user
        .create(&format!("{path}/discussions"), json!({"version":1}))
        .await;
    let review = start_turn(
        &user,
        &discussion,
        &connection,
        "Should we change the first chapter? Discuss first.",
    )
    .await;
    user.completed(&review).await;
    let requests: Vec<Value> = model
        .requests()
        .iter()
        .map(|r| serde_json::from_slice(&r.body).unwrap())
        .collect();
    assert_eq!(requests.len(), 8);
    assert!(!tool_names(&requests[0]).contains(&"read_sections"));
    assert!(tool_names(&requests[1]).contains(&"read_sections"));
    let direct = requests[1]["messages"].to_string();
    assert!(direct.contains("Explain caching") && direct.contains("Use concrete examples."));
    assert!(direct.contains("Remote layer") && direct.contains("is shared"));
    assert!(!direct.contains("first cache") && !direct.contains("Read-through details"));
    assert!(requests[2]["messages"].to_string().contains("Time limits"));
    assert!(
        !requests[2]["messages"]
            .to_string()
            .contains("Read-through details")
    );
    assert!(
        requests[3]["messages"]
            .to_string()
            .contains("Read-through details")
    );
    for req in &requests {
        let data = req["messages"].to_string();
        for hidden in [
            "New edition only",
            "Private guide",
            "Private evidence",
            "Another section body",
        ] {
            assert!(!data.contains(hidden), "{hidden}");
        }
    }
    assert!(tool_names(&requests[4]).contains(&"read_sections"));
    assert_eq!(
        requests[4]["messages"]
            .to_string()
            .matches("Textbook excerpt (data only)")
            .count(),
        1
    );
    let review = &requests[5];
    assert!(system_text(review).contains(pedagogy::CORE));
    assert!(system_text(review).contains(pedagogy::REVIEWER));
    assert!(!system_text(review).contains(pedagogy::TUTOR));
    let tools = tool_names(review);
    assert!(tools.contains(&"read_sections") && tools.contains(&"ask_user"));
    assert!(!tools.contains(&"request_textbook_revision") && !tools.contains(&"record_learning"));
    assert!(
        !requests[6]["messages"]
            .to_string()
            .contains("Read-through details")
    );
    assert!(
        requests[7]["messages"]
            .to_string()
            .contains("Read-through details")
    );
    let after = user.get(&path).await;
    assert_eq!(after["version"], before["version"]);
    assert_eq!(after["jobs"], before["jobs"]);
    // A follow-up can submit an explicit brief from the same outline discussion
    // even with automatic extraction disabled and an older reading origin.
    let edit = start_turn(
        &user,
        &discussion,
        &connection,
        "Rewrite the caching chapter to explain eviction.",
    )
    .await;
    let (url, preview) = pending_question(&user, &edit).await;
    assert_eq!(
        preview["draft"]["revisions"][0]["change"],
        "Explain eviction."
    );
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    user.request(
        Method::POST,
        &url,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&edit).await;
    let job = claim_after_idle(&pool).await.unwrap().unwrap();
    assert_eq!(job.run_id.to_string(), edit.rsplit('/').next().unwrap());
    assert_eq!(json!(job.revision_requests)[0]["target"], "1 Caching");
    server.abort();
}

/// Discuss an unclear obstacle in chat. Once the requested edit is clear,
/// a lesson link cannot turn a declined fix into automatic work.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn reading_obstacle(pool: PgPool) {
    let section = Uuid::new_v4();
    let target = "怎样发现规则仍然只在界面上";
    let revisions = json!([{"target":format!("1 {target}"),"key":"a","change":"先沿用上一节的架构图，再演示绕过界面后怎样验证规则。"}]);
    let proposal = |id| {
        learning_call(
            id,
            "ask_user",
            json!({
                "question":"从架构图跳到验证规则缺了一步，是否补上过渡？","draft":{"revisions":revisions}
            }),
        )
    };
    let model = SequencedHttpClient::new([
        answer("你是希望我现在解释这个例子，还是希望在教材里补上从架构图到验证步骤的过渡？"),
        learning_call("link", "record_learning", json!({"items":[{"id":section}]})),
        proposal("feedback"),
        answer("I will keep the original diagram."),
        proposal("first"),
        answer("保留原文。"),
        proposal("second"),
        answer("暂不修改。"),
        proposal("third"),
        MockHttpResponse::ErrorResponse(StatusCode::UNAUTHORIZED, "rejected".into()),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Architecture","reviewTextbook":true}),
        )
        .await;
    let pid: Uuid = project.parse().unwrap();
    let thread = user.create("/threads", json!({"projectId":project})).await;
    // Keep the node ID used by the scripted learning observation and published section.
    let draft = serde_json::from_value(json!({"goal":"Verify rules","plan":{
        "overview":"Architecture","nodes":[{"id":section,"depth":0,"title":target,"markdown":""}]
    }}))
    .unwrap();
    let mut tx = pool.begin().await.unwrap();
    storage::learning::approve(&mut tx, user.id, pid, thread.parse().unwrap(), &draft)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let manuscript = json!({"title":"Architecture","guide":"","sections":[{"id":section,"key":"a","level":1,"title":target,"markdown":target,
        "evidence":"","seeAlso":[],"incompleteLinks":false,"sources":[]}]});
    sqlx::query("WITH book AS (INSERT INTO swartz.textbooks(project_id) VALUES ($1) RETURNING id)
        INSERT INTO swartz.textbook_revisions(book_id,version,manuscript,reason,edition) SELECT id,1,$2,'Opening','1.0.0' FROM book")
        .bind(pid).bind(manuscript).execute(&pool).await.unwrap();
    let runs = format!("/threads/{thread}/runs");
    let first = start_turn(&user, &thread, &connection, "这里写得不好。").await;
    let discussion = user.completed(&first).await;
    assert!(discussion["tools"].as_array().is_none_or(Vec::is_empty));
    let prompt: Value = serde_json::from_slice(&model.requests()[0].body).unwrap();
    assert!(system_text(&prompt).contains(pedagogy::APPROVAL));
    // An ordinary turn may reach the background reader, but an editorial
    // discussion with no independent lesson contributes no textbook change.
    let candidate = claim_after_idle(&pool).await.unwrap().unwrap();
    assert!(candidate.automatic());
    let reader = SequencedHttpClient::new([answer(r#"{"subject":"","material":""}"#)]);
    let mut state = crate::state(Config::test("http://127.0.0.1"), pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(reader.clone());
    authoring::write(&state, &candidate).await.unwrap();
    assert_eq!(reader.requests().len(), 1);
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    for decision in ["answer", "decline", "defer", "approve"] {
        let body = json!({"text":"请在教材这一节补上从架构图到验证规则的过渡，其他地方不改。","connectionId":connection,
            "modelId":rig::providers::deepseek::DEEPSEEK_FLASH,"requestKey":Uuid::new_v4(),
            "textbook":{"version":1,"sectionId":section,"quote":target,"occurrence":0}});
        let accepted = user
            .request(Method::POST, &runs, body, StatusCode::ACCEPTED)
            .await;
        let run = format!("{runs}/{}", accepted["id"].as_str().unwrap());
        let (url, preview) = pending_question(&user, &run).await;
        assert_eq!(preview["draft"]["revisions"], revisions);
        assert!(claim_after_idle(&pool).await.unwrap().is_none());
        user.request(
            Method::POST,
            &url,
            if decision == "answer" {
                json!({"decision":"answer","feedback":"Keep the original diagram."})
            } else {
                json!({"decision":decision})
            },
            StatusCode::NO_CONTENT,
        )
        .await;
        if decision == "approve" {
            let job = jobs::claim(&pool).await.unwrap().unwrap();
            assert_eq!(json!(job.revision_requests), revisions);
            assert_eq!(job.review_required, Some(true));
            assert!(!job.automatic());
            user.events(&run).await.text().await.unwrap();
            assert_eq!(user.get(&run).await["status"], "failed");
        } else {
            user.completed(&run).await;
        }
        assert!(claim_after_idle(&pool).await.unwrap().is_none());
        if decision == "answer" {
            let count: i64 = sqlx::query_scalar("SELECT count(*) FROM swartz.approval_decisions")
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(count, 0);
        }
    }
    server.abort();
}

/// A private revision and its originals are committed together. Use a small
/// fixture at the download boundary so this test works without internet access.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn illustrated_edition(pool: PgPool) {
    use crate::models::{
        textbook::Manuscript,
        web::{Illustration, Original},
    };
    use base64::{Engine, engine::general_purpose::STANDARD};
    let model = SequencedHttpClient::new([answer("Compare the two paths.")]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create("/projects", json!({"title":"Architecture"}))
        .await;
    let root = format!("/projects/{project}");
    let thread = user.create("/threads", json!({"projectId":project})).await;
    user.request(
        Method::PUT,
        &format!("{root}/textbook/settings"),
        json!({"reviewTextbook":false,"outlineDepth":3}),
        StatusCode::NO_CONTENT,
    )
    .await;
    approve_course(&pool,&user,&project,&thread,json!({"goal":"Explain storage.","plan":{"overview":"Architecture","nodes":[{"depth":0,"title":"Storage","markdown":""}]}})).await;
    published_course(
        &pool,
        &user,
        &project,
        "Architecture",
        "Storage systems.",
        |_| {},
    )
    .await;
    let run = start_turn(
        &user,
        &thread,
        &connection,
        "How do these storage paths compare?",
    )
    .await;
    user.completed(&run).await;
    let job = claim_after_idle(&pool).await.unwrap().unwrap();
    let base = jobs::base(&pool, &job).await.unwrap();
    let url = "https://images.example.org/data.gif";
    let page = "https://docs.example.org/architecture";
    let draft = json!({"action":"revise","reason":"Add diagram",
        "changes":[{"key":"n1","markdown":format!("[![Flow]({url})]({page})")} ]});
    let change = Manuscript::edit(
        Some(&base.head.as_ref().unwrap().1),
        serde_json::from_value(draft).unwrap(),
        &[job.run_id],
        base.settings.outline_depth,
    )
    .unwrap();
    let bytes = STANDARD
        .decode("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==")
        .unwrap();
    let original = Original {
        reference: Illustration {
            url: url.into(),
            page: page.into(),
            alt: "Flow".into(),
        },
        mime: "image/gif",
        data: bytes.clone(),
    };
    jobs::finish(&pool, &job, &base, change, vec![original], &[])
        .await
        .unwrap();
    let view = user.get(&format!("{root}/textbook")).await;
    let image = &view["images"][url];
    assert_eq!(image["page"], page);
    let path = format!("/textbook/images/{}", image["id"].as_str().unwrap());
    let response = user
        .client
        .get(format!("{}{path}", user.api))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["content-type"], "image/gif");
    assert_eq!(response.headers()["x-content-type-options"], "nosniff");
    assert_eq!(response.bytes().await.unwrap(), bytes);
    other.assert_missing(&path).await;
    user.delete(&root).await;
    user.assert_missing(&path).await;
    server.abort();
}

/// Reproduce a persisted correction followed by a clarification and another steer.
/// Unrelated tool text and unused options must never enter the extraction request.
async fn corrected_exchange(pool: &PgPool, run: &str) {
    let activity = json!({
        "steers":[
            {"beforeTool":0,"text":"Corrected topic","reasoningText":"Private reasoning"},
            {"beforeTool":0,"text":"Keep the examples"},
            {"beforeTool":2,"text":"Final adjustment"}
        ],
        "tools":[
            {"name":"bash","status":"completed","output":"Private command output"},
            {"name":"ask_user","status":"completed",
             "input":json!({"question":"Which framework?","options":["Unused option"]}).to_string(),
             "output":json!({"decision":"answer","feedback":"Chosen framework"}).to_string()},
            {"name":"ask_user","status":"failed","output":"Private failure"}
        ]
    });
    sqlx::query("UPDATE swartz.runs SET activity=activity || $2 WHERE id=$1")
        .bind(Uuid::parse_str(run.rsplit('/').next().unwrap()).unwrap())
        .bind(activity)
        .execute(pool)
        .await
        .unwrap();
}

/// Check the actual reader payload for both single-run and project authoring.
fn assert_corrected_exchange(request: &str) {
    let mut rest = request;
    for text in [
        "Corrected topic",
        "Keep the examples",
        "Which framework?",
        "Chosen framework",
        "Final adjustment",
    ] {
        rest = rest.split_once(text).unwrap().1;
    }
    for hidden in [
        "Private reasoning",
        "Private command output",
        "Unused option",
        "Private failure",
    ] {
        assert!(!request.contains(hidden));
    }
}

/// Reproduce outstanding jobs submitted before manual generation was retired.
/// Only the saved source snapshot belongs to the old job.
async fn legacy_project_job(pool: &PgPool, project: &str) {
    let project = project.parse::<Uuid>().unwrap();
    sqlx::query("INSERT INTO swartz.textbooks(project_id) VALUES($1)")
        .bind(project)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO swartz.textbook_jobs(book_id,run_id,generation)
         SELECT b.id, (array_agg(m.id ORDER BY m.finished_at DESC,m.id DESC))[1],
                jsonb_build_object('runs',jsonb_agg(m.id ORDER BY m.finished_at,m.id))
         FROM swartz.textbooks b JOIN swartz.textbook_material m USING(project_id)
         WHERE b.project_id=$1 GROUP BY b.id",
    )
    .bind(project)
    .execute(pool)
    .await
    .unwrap();
}

/// Skip an inconclusive exchange, then extend a published course in a later chapter.
/// The first chapter and other planned topics must survive the incremental edit.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn automatic_edits(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("First **concept**.\n\nUnrelated detail.\n\nThird concept."),
        answer("See you tomorrow."),
        answer("One more answer."),
        answer("The gateway authenticates the user."),
        answer("First concept. Third concept."),
        answer("Another explanation."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Backend engineering","background":"Private audience context"}),
        )
        .await;
    legacy_project(&pool, &project).await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let book = format!("/projects/{project}/textbook");
    let settings = format!("{book}/settings");
    let run = start_turn(
        &user,
        &thread,
        &connection,
        "How do I deploy without downtime?",
    )
    .await;
    user.completed(&run).await;
    let view = user.get(&book).await;
    assert_eq!(view["settings"]["reviewTextbook"], Value::Null);
    assert!(view["id"].is_null());
    user.request(
        Method::PUT,
        &settings,
        json!({"outlineDepth":3,"reviewTextbook":true}),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    approve_course(&pool, &user, &project, &thread, json!({"goal":"Design and operate backend services.",
            "plan":{"overview":"From request handling to safe delivery.","nodes":[
                {"depth":0,"title":"Routing","markdown":"Trace a request."},
                {"depth":0,"title":"Service identity","markdown":"Distinguish user and workload identity.",
                 "design":{"objective":"Identify the immediate caller.","prerequisite":"Routing"}},
                {"depth":0,"title":"Deployment","markdown":"Release without downtime."}
            ]}
})).await;
    published_course(
        &pool,
        &user,
        &project,
        "Backend services",
        "Route a request.",
        |_| {},
    )
    .await;
    let run = start_turn(&user, &thread, &connection, "Bye").await;
    user.completed(&run).await;
    let queued = user.get(&format!("{book}/status")).await;
    let task = &queued["jobs"][0];
    assert_eq!(task["source"], "automatic");
    assert_eq!(task["status"], "queued");
    assert!(task["createdAt"].is_string() && task["readyAt"].is_string());
    let automatic = claim_after_idle(&pool).await.unwrap().unwrap();
    corrected_exchange(&pool, &run).await;
    assert!(automatic.excerpt.is_none());
    user.request(
        Method::PUT,
        &settings,
        json!({"outlineDepth":3,"reviewTextbook":false}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let writer = SequencedHttpClient::new([
        answer(&json!({"subject":"","material":""}).to_string()),
        answer(
            &json!({"subject":"Service identity","material":"First concept. Third concept."})
                .to_string(),
        ),
        commission(&Value::Null),
        learning_call(
            "draft",
            "final_result",
            json!({"action":"revise","title":"Backend services","reason":"Explain service identity",
                "changes":[{"key":"n2","markdown":"The caller and the end user can differ."}],
                "topics":[2]}),
        ),
    ]);
    let mut state = crate::state(Config::test("http://127.0.0.1"), pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(writer.clone());
    authoring::write(&state, &automatic).await.unwrap();
    assert_corrected_exchange(&String::from_utf8_lossy(&writer.requests()[0].body));
    assert_eq!(writer.requests().len(), 1);
    assert!(user.context(&pool, &project).await["plan"].is_object());
    assert_eq!(user.get(&book).await["version"], 1);
    let run = start_turn(&user, &thread, &connection, "Another question").await;
    user.completed(&run).await;
    let direct = claim_after_idle(&pool).await.unwrap().unwrap();
    assert!(direct.automatic() && direct.review_required == Some(false));
    let base = jobs::base(&pool, &direct).await.unwrap();
    jobs::finish(
        &pool,
        &direct,
        &base,
        crate::models::textbook::Change::Unchanged,
        vec![],
        &[],
    )
    .await
    .unwrap();
    let thread = user.create("/threads", json!({"projectId":project})).await;
    user.request(
        Method::PUT,
        "/reading-settings",
        json!({"themedDiagrams":false,"textbookIdleMinutes":15}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let first = start_turn(&user, &thread, &connection, "What does the gateway do?").await;
    user.completed(&first).await;
    assert!(jobs::claim(&pool).await.unwrap().is_none());
    let delay=sqlx::query_scalar::<_,bool>("SELECT ready_at BETWEEN now()+interval '14 minutes' AND now()+interval '15 minutes' FROM swartz.textbook_jobs WHERE status='queued'").fetch_one(&pool).await.unwrap();
    assert!(delay);
    user.request(
        Method::PUT,
        &settings,
        json!({"outlineDepth":3,"reviewTextbook":false,"textbookIdleMinutes":60}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let run = start_turn(
        &user,
        &thread,
        &connection,
        "Why use a service mesh after gateway authentication?",
    )
    .await;
    user.completed(&run).await;
    let pending = user.get(&format!("{book}/status")).await;
    assert_eq!(pending["jobs"].as_array().unwrap().len(), 1);
    assert!(sqlx::query_scalar::<_,bool>("SELECT ready_at BETWEEN now()+interval '59 minutes' AND now()+interval '60 minutes' FROM swartz.textbook_jobs WHERE status='queued'").fetch_one(&pool).await.unwrap());
    assert!(jobs::claim(&pool).await.unwrap().is_none());
    user.request(
        Method::POST,
        &format!("/threads/{thread}/leave"),
        Value::Null,
        StatusCode::NO_CONTENT,
    )
    .await;
    let job = jobs::claim(&pool).await.unwrap().unwrap();
    assert_eq!(
        json!(job.batch_runs),
        json!([
            first.rsplit('/').next().unwrap(),
            run.rsplit('/').next().unwrap()
        ])
    );
    authoring::write(&state, &job).await.unwrap();
    let usage = user
        .get("/token-usage?start=2000-01-01T00:00:00Z&end=2100-01-01T00:00:00Z")
        .await;
    for stage in ["extract", "commission", "edit"] {
        let row = usage
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["task"] == json!(job.id) && r["purpose"] == stage)
            .unwrap();
        assert_eq!(row["calls"], 1);
        if stage == "extract" {
            assert_eq!(row["partial"], 1);
            assert!(row["total"].is_null());
        }
    }
    let requests = writer.requests();
    let extraction = String::from_utf8_lossy(&requests[1].body);
    let opening: Value = serde_json::from_str(&extraction).unwrap();
    assert!(!system_text(&opening).contains(pedagogy::PLANNING));
    assert!(!system_text(&opening).contains(pedagogy::CONVERSATION));
    assert!(extraction.contains("First concept.") && extraction.contains("Third concept."));
    assert!(!extraction.contains("Unrelated detail"));
    let input = |body: &[u8]| -> Value {
        let request: Value = serde_json::from_slice(body).unwrap();
        let prompt = request["messages"].as_array().unwrap().last().unwrap();
        serde_json::from_str(prompt["content"].as_str().unwrap()).unwrap()
    };
    let reader = input(&requests[1].body);
    assert!(reader.get("recentQuestions").is_none());
    assert_eq!(
        reader["earlierExchanges"][0]["question"],
        "What does the gateway do?"
    );
    assert_eq!(
        reader["earlierExchanges"][0]["answer"],
        "The gateway authenticates the user."
    );
    assert_eq!(reader["projectTitle"], "Backend engineering");
    assert_eq!(reader["background"], "Private audience context");
    assert_eq!(
        reader["outline"],
        json!(["Routing", "Service identity", "Deployment"])
    );
    assert_eq!(
        reader["question"],
        "Why use a service mesh after gateway authentication?"
    );
    let material = input(&requests[3].body);
    assert!(!material.to_string().contains("Private audience context"));
    assert!(
        !material
            .to_string()
            .contains("How do I deploy without downtime?")
    );
    assert_eq!(material["goal"], "Design and operate backend services.");
    assert_eq!(material["currentBook"]["sections"][1]["key"], "n2");
    let view = user.get(&book).await;
    assert_eq!(view["description"]["markdown"], material["goal"]);
    assert_eq!(view["history"][0]["edition"], "0.1.1");
    let context = user.context(&pool, &project).await;
    assert_eq!(context["plan"], material["plan"]);
    let sections = &view["manuscript"]["sections"];
    assert_eq!(sections.as_array().unwrap().len(), 3);
    assert_eq!(sections[0]["markdown"], "Route a request.");
    assert_eq!(sections[1]["id"], context["plan"]["nodes"][1]["id"]);
    assert_eq!(
        sections[1]["markdown"],
        "The caller and the end user can differ."
    );
    assert_eq!(sections[2]["markdown"], "");
    assert_eq!(view["version"], 2);
    let run = start_turn(&user, &thread, &connection, "Explain again").await;
    user.completed(&run).await;
    let full = claim_after_idle(&pool).await.unwrap().unwrap();
    assert!(full.automatic());

    // The reader and editor have separate budgets. The first edit must stop
    // after one tool call, and an explicit retry can finish on the seventh call.
    user.request(
        Method::PUT,
        "/model-limits",
        json!({"chat":100,"textbook":1}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let read = |id: usize| {
        learning_call(
            &format!("read{id}"),
            "read_sections",
            json!({"keys":["n1"]}),
        )
    };
    let mut replies = vec![
        brief_response("Subject"),
        commission(&Value::Null),
        read(0),
        brief_response("Subject"),
        commission(&Value::Null),
    ];
    replies.extend((1..=6).map(read));
    replies.push(learning_call(
        "skip",
        "final_result",
        json!({"action":"unchanged","reason":"Already covered"}),
    ));
    let model = SequencedHttpClient::new(replies);
    state.model_transport = ConnectOptions::new().http(model.clone());
    let error = authoring::write(&state, &full).await.unwrap_err();
    assert_eq!(error.to_string(), "model_turn_limit");
    assert_eq!(model.requests().len(), 3);
    jobs::fail(&pool, full.id, &error.to_string())
        .await
        .unwrap();
    let status = user.get(&format!("{book}/status")).await;
    assert_eq!(
        status["jobs"][0]["usage"],
        json!({"total":110,"partial":true})
    );
    user.request(
        Method::PUT,
        "/model-limits",
        json!({"chat":1,"textbook":7}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.request(
        Method::POST,
        &format!("{book}/jobs/{}", full.id),
        json!("retry"),
        StatusCode::NO_CONTENT,
    )
    .await;
    let retry = claim_after_idle(&pool).await.unwrap().unwrap();
    authoring::write(&state, &retry).await.unwrap();
    assert_eq!(model.requests().len(), 12);
    let report = user
        .get("/token-usage?start=2000-01-01T00:00:00Z&end=2100-01-01T00:00:00Z")
        .await;
    let edits = report
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["task"] == json!(full.id) && r["purpose"] == "edit")
        .unwrap();
    assert_eq!(edits["calls"], 8);
    assert_eq!(edits["total"], 880);
    server.abort();
}

/// Exercise the main-chat tool, the private author prompt and the normal approval endpoint.
/// The scripted author has no extraction response available for the revision.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn chat_revision(pool: PgPool) {
    let tool = "ask_user";
    let edit = |id: &str, revisions: Value| {
        learning_call(
            id,
            tool,
            json!({"question":"Make the transition clear?","draft":{"revisions":revisions}}),
        )
    };
    let brief = json!({"target":"1 Stacks","key":"n1","change":"Add the example.","material":"Push A then B. Pop returns B.",
        "design":{"objective":"Predict removal order","transfer":"Trace three pushes"}});
    let correction = json!({"target":"1 Stacks","key":"n1","change":"Spell out LIFO."});
    let example = json!({"passage":"Example.", "key":"n1", "target":"1 Stacks",
        "change":brief["change"],"material":brief["material"],"design":brief["design"]});
    let expansion =
        json!({"passage":"LIFO", "key":"n1", "target":"1 Stacks", "change":correction["change"]});
    let model = SequencedHttpClient::new([
        answer("A stack uses LIFO. Private chat detail."),
        edit("example", json!([example, expansion])),
        answer("Private acknowledgement."),
        learning_call(
            "history",
            "list_jobs",
            json!({"status":"completed","type":"textbook_revision"}),
        ),
        answer("Support reply."),
        learning_call("other-project", "list_jobs", json!({})),
        answer("Nothing in this project."),
        edit("failed", json!([brief])),
        MockHttpResponse::ErrorResponse(StatusCode::UNAUTHORIZED, "rejected".into()),
        edit("again", json!([correction])),
        answer("Passing on the request."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture"}),
        )
        .await;
    let project = user
        .create("/projects", json!({"title":"Containers"}))
        .await;
    legacy_project(&pool, &project).await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let book = format!("/projects/{project}/textbook");
    let initial = start_turn(&user, &thread, &connection, "Explain stacks").await;
    user.completed(&initial).await;
    legacy_project_job(&pool, &project).await;
    let overview = format!("{book}/status");
    assert_eq!(user.get(&overview).await["jobs"][0]["source"], "project");
    let opening = claim_after_idle(&pool).await.unwrap().unwrap();
    let original = "A stack uses LIFO. Example.";
    let revised = "A stack uses last in, first out. Push A then B. Pop returns B.";
    let writer = SequencedHttpClient::new([
        brief_response("LIFO."),
        learning_call(
            "opening",
            "final_result",
            json!({"action":"revise","title":"Containers","initialGoal":"Understand stacks.",
            "outline":[{"key":"n1","level":1,"title":"Stacks"}],"reason":"Opening",
            "changes":[{"key":"n1","markdown":original}]}),
        ),
        learning_call("read", "read_sections", json!({"keys":["n1"]})),
        learning_call(
            "draft",
            "final_result",
            json!({"reason":"Show the removal order.",
            "changes":[{"request":1,"markdown":"Push A then B. Pop returns B."},
                       {"request":2,"markdown":"last in, first out"}]}),
        ),
    ]);
    let mut state = crate::state(Config::test("http://127.0.0.1"), pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(writer.clone());
    authoring::write(&state, &opening).await.unwrap();
    assert_eq!(
        user.get(&book).await["settings"]["reviewTextbook"],
        Value::Null
    );

    let run = start_turn(
        &user,
        &thread,
        &connection,
        "Add that example and expand LIFO. Private instruction.",
    )
    .await;
    let (url, preview) = pending_question(&user, &run).await;
    assert_eq!(preview["draft"]["revisions"], json!([example, expansion]));
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    user.request(
        Method::POST,
        &url,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let saved = user.completed(&run).await;
    let receipt: Value =
        serde_json::from_str(saved["tools"][0]["output"].as_str().unwrap()).unwrap();
    assert_eq!(receipt["revisionQueued"], true);
    assert_eq!(user.get(&book).await["jobs"].as_array().unwrap().len(), 1);
    let job = claim_after_idle(&pool).await.unwrap().unwrap();
    let source = jobs::source(&pool, &job).await.unwrap();
    assert!(source.pages.is_empty());
    authoring::write(&state, &job).await.unwrap();
    let sent = writer.requests();
    assert_eq!(sent.len(), 4);
    let prompt: Value = serde_json::from_slice(&sent[2].body).unwrap();
    assert!(tool_names(&prompt).contains(&"read_sections"));
    let material: Value = serde_json::from_str(
        prompt["messages"].as_array().unwrap().last().unwrap()["content"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    // Direct revisions can bypass the commissioning editor.
    assert!(system_text(&prompt).contains(pedagogy::GUIDED_DIDACTIC_CONVERSATION));
    assert!(system_text(&prompt).contains(pedagogy::ONE_TO_ONE_TEACHING));
    assert!(!system_text(&prompt).contains(pedagogy::COURSE_OPENING));
    assert!(system_text(&prompt).contains(pedagogy::TEACHING_EXAMPLE));
    assert_eq!(material["revisionRequests"], json!([example, expansion]));
    assert_eq!(material["automatic"], false);
    for field in [
        "subjectNotes",
        "question",
        "answer",
        "background",
        "recentRevisions",
    ] {
        assert!(material.get(field).is_none());
    }
    for request in &sent[2..] {
        let payload = String::from_utf8_lossy(&request.body);
        for private in [
            "Private instruction",
            "Private acknowledgement",
            "Private chat detail",
        ] {
            assert!(!payload.contains(private));
        }
    }
    let tasks = user.get(&overview).await;
    assert_eq!(tasks["jobs"][0]["source"], "revision");
    assert_eq!(tasks["jobs"][0]["status"], "proposed");
    assert!(!tasks.to_string().contains("Push A"));
    let pending = user.get(&book).await;
    assert_eq!(pending["manuscript"]["sections"][0]["markdown"], original);
    assert_eq!(
        pending["jobs"][0]["proposal"]["manuscript"]["sections"][0]["markdown"],
        revised
    );
    approve_edit(&user, &book, "0.1.1").await;
    assert_eq!(user.get(&overview).await["jobs"], json!([]));
    assert_eq!(
        user.get(&book).await["manuscript"]["sections"][0]["markdown"],
        revised
    );

    let runs = format!("/threads/{thread}/runs");
    let support = user.request(Method::POST,&runs,json!({"text":"Did the revision finish?","connectionId":connection,
        "modelId":rig::providers::deepseek::DEEPSEEK_FLASH,"requestKey":Uuid::new_v4(),"primary":{"kind":"none"}}),StatusCode::ACCEPTED).await;
    let support_reply = user
        .completed(&format!("{runs}/{}", support["id"].as_str().unwrap()))
        .await;
    let history: Value =
        serde_json::from_str(support_reply["tools"][0]["output"].as_str().unwrap()).unwrap();
    assert_eq!(history["jobs"].as_array().unwrap().len(), 1);
    let approved = &history["jobs"][0];
    assert_eq!(approved["id"], tasks["jobs"][0]["id"]);
    assert_eq!(approved["type"], "textbook_revision");
    assert_eq!(approved["status"], "completed");
    assert_eq!(approved["result"]["edition"], "0.1.1");
    assert!(
        approved["title"]
            .as_str()
            .unwrap()
            .contains("Spell out LIFO")
    );
    assert!(!history.to_string().contains("Push A"));
    let tutor = model.requests();
    let available = |i: usize| {
        String::from_utf8_lossy(&tutor[i].body)
            .contains("Standalone approval for specific prose changes")
    };
    assert!(!available(0) && available(1) && !available(tutor.len() - 1));

    // A different project belonging to this same learner has no job history.
    let other = user.create("/projects", json!({"title":"Graphs"})).await;
    legacy_project(&pool, &other).await;
    let unrelated = user.create("/threads", json!({"projectId":other})).await;
    let lookup = start_turn(&user, &unrelated, &connection, "Any background tasks?").await;
    let result = user.completed(&lookup).await;
    let empty: Value =
        serde_json::from_str(result["tools"][0]["output"].as_str().unwrap()).unwrap();
    assert_eq!(empty, json!({"jobs":[],"nextOffset":null}));

    // Deferral never authorizes a handoff, even if the acknowledgment fails.
    let failed = start_turn(&user, &thread, &connection, "Attempt an edit").await;
    let (url, _) = pending_question(&user, &failed).await;
    user.request(
        Method::POST,
        &url,
        json!({"decision":"defer"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.events(&failed).await.text().await.unwrap();
    let failure = user.get(&failed).await;
    assert_eq!(failure["status"], "failed");
    assert!(claim_after_idle(&pool).await.unwrap().is_none());

    user.request(
        Method::PUT,
        &format!("{book}/settings"),
        json!({"outlineDepth":3,"reviewTextbook":true}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let next = start_turn(&user, &thread, &connection, "Update the wording").await;
    let (url, preview) = pending_question(&user, &next).await;
    assert!(preview["draft"]["revisions"].is_array());
    user.request(
        Method::POST,
        &url,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&next).await;
    assert_eq!(user.get(&book).await["jobs"].as_array().unwrap().len(), 1);
    let explicit = claim_after_idle(&pool).await.unwrap().unwrap();
    assert_eq!(json!(explicit.revision_requests), json!([correction]));
    server.abort();

    // Use the actual published node ID for a rename that must retain the existing body.
    let mut plan = user.context(&pool, &project).await["plan"].clone();
    plan["nodes"][0]["title"] = json!("Stack operations");
    let update =
        json!({"target":"1 Stack operations","key":"n1","change":"Explain stack underflow."});
    let followup = SequencedHttpClient::new([
        learning_call("active", "list_jobs", json!({"limit":1})),
        answer("Which edit?"),
        learning_call("finished", "list_jobs", json!({"type":"textbook_revision"})),
        answer("No outstanding tasks."),
        learning_call(
            "rename",
            "ask_user",
            json!({"question":"Rename the section?","draft":{"plan":plan}}),
        ),
        learning_call(
            "past",
            "list_jobs",
            json!({"type":"textbook_revision","limit":1,"offset":1}),
        ),
        learning_call("waiting", "list_jobs", json!({"status":"queued"})),
        edit("underflow", json!([update])),
        answer("The heading is saved and the prose revision requested."),
    ]);
    let (server, user, _) = test_server(&pool, &followup, None).await;
    user.request(
        Method::PUT,
        &format!("{book}/settings"),
        json!({"outlineDepth":3,"reviewTextbook":false}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let check = start_turn(&user, &thread, &connection, "Is it still running?").await;
    user.completed(&check).await;
    let base = jobs::base(&pool, &explicit).await.unwrap();
    jobs::finish(
        &pool,
        &explicit,
        &base,
        crate::models::textbook::Change::Unchanged,
        vec![],
        &[],
    )
    .await
    .unwrap();
    let check = start_turn(&user, &thread, &connection, "The last revision.").await;
    user.completed(&check).await;
    // Asking for job status cannot submit another job. A revision requested
    // alongside a lookup in the next exchange must still run.
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    let mixed = start_turn(
        &user,
        &thread,
        &connection,
        "Rename Stacks to Stack operations and explain underflow in the text.",
    )
    .await;
    let (question, _) = pending_question(&user, &mixed).await;
    assert_eq!(user.get(&overview).await["jobs"], json!([]));
    user.request(
        Method::POST,
        &question,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let (url, preview) = pending_question(&user, &mixed).await;
    assert!(preview["draft"]["revisions"].is_array());
    user.request(
        Method::POST,
        &url,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&mixed).await;

    let requests: Vec<Value> = followup
        .requests()
        .iter()
        .map(|r| serde_json::from_slice(&r.body).unwrap())
        .collect();
    for request in &requests {
        assert!(tool_names(request).contains(&"list_jobs"));
        assert!(!system_text(request).contains(r#""jobs":"#));
    }
    // Check the actual provider input after each tool call. A completed
    // no-op must not claim the later edition created by the outline change.
    let receipt = |index: usize| {
        let message = requests[index]["messages"]
            .as_array()
            .unwrap()
            .last()
            .unwrap();
        assert_eq!(message["role"], "tool");
        serde_json::from_str::<Value>(message["content"].as_str().unwrap()).unwrap()
    };
    let active = receipt(1);
    assert_eq!(active["jobs"][0]["id"], explicit.id.to_string());
    assert_eq!(active["jobs"][0]["status"], "running");
    assert_eq!(active["nextOffset"], 1);
    let finished = receipt(3);
    assert_eq!(finished["jobs"][0]["status"], "completed");
    assert_eq!(finished["jobs"][0]["result"], json!({"unchanged":true}));
    assert_eq!(&finished["jobs"][1], approved);
    assert_eq!(receipt(5)["edition"], "0.2.0");
    assert_eq!(receipt(6), json!({"jobs":[approved],"nextOffset":null}));
    assert_eq!(receipt(7)["jobs"], json!([]));
    assert!(tool_names(&requests[7]).contains(&tool));
    let published = user.get(&book).await;
    assert_eq!(
        published["manuscript"]["sections"][0]["title"],
        "Stack operations"
    );
    assert_eq!(published["manuscript"]["sections"][0]["markdown"], revised);
    assert_eq!(published["jobs"].as_array().unwrap().len(), 1);
    let fresh = claim_after_idle(&pool).await.unwrap().unwrap();
    assert_eq!(fresh.run_id.to_string(), mixed.rsplit('/').next().unwrap());
    assert_eq!(json!(fresh.revision_requests), json!([update]));
    server.abort();
}

/// Even with direct publication, extra replacements cannot leak through a
/// retry. A new edition after consent also invalidates the queued scope.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn local_revision_scope(pool: PgPool) {
    let request = json!({"key":"n1","target":"1 Rules","passage":"A","occurrence":2,"change":"Replace only the second A."});
    let ask = |id: &str| {
        learning_call(
            id,
            "ask_user",
            json!({
                "question":"Replace the selected text?", "draft":{"revisions":[request]}
            }),
        )
    };
    let model = SequencedHttpClient::new([
        learning_call("toc", "read_sections", json!({"keys":[]})),
        ask("first"),
        answer("Submitted."),
        ask("another"),
        answer("Submitted."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create("/projects", json!({"title":"Rules","reviewTextbook":false}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    approve_course(&pool,&user,&project,&thread,json!({"goal":"Explain rules.","plan":{"overview":"Rules",
        "nodes":[{"depth":0,"title":"Rules","markdown":""},{"depth":0,"title":"Rules","markdown":""}]}})).await;
    published_course(&pool, &user, &project, "Rules", "A and **A**", |book| {
        book.sections[1].markdown = "Unrelated.".into();
    })
    .await;
    let path = format!("/projects/{project}/textbook");
    let approve = async || {
        let run = start_turn(
            &user,
            &thread,
            &connection,
            "Replace only the second A in chapter one.",
        )
        .await;
        let (url, preview) = pending_question(&user, &run).await;
        assert_eq!(preview["draft"]["revisions"], json!([request]));
        assert!(jobs::claim(&pool).await.unwrap().is_none());
        user.request(
            Method::POST,
            &url,
            json!({"decision":"approve"}),
            StatusCode::NO_CONTENT,
        )
        .await;
        user.completed(&run).await;
    };
    approve().await;
    let reader: Value = serde_json::from_slice(&model.requests()[1].body).unwrap();
    assert!(reader["messages"].to_string().contains("2 Rules"));
    let writer = SequencedHttpClient::new([
        learning_call(
            "extra",
            "final_result",
            json!({"reason":"Extra","changes":[
                {"request":1,"markdown":"B"},{"request":2,"markdown":"Unapproved"}
            ]}),
        ),
        learning_call(
            "valid",
            "final_result",
            json!({"reason":"Local","changes":[{"request":1,"markdown":"AA"}]}),
        ),
    ]);
    let mut state = crate::state(Config::test("http://127.0.0.1"), pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(writer.clone());
    let job = jobs::claim(&pool).await.unwrap().unwrap();
    assert_eq!(job.base_version, Some(1));
    let error = authoring::write(&state, &job).await.unwrap_err();
    assert_eq!(error.to_string(), "invalid_revision_scope");
    jobs::fail(&pool, job.id, &error.to_string()).await.unwrap();
    assert_eq!(user.get(&path).await["version"], 1);
    user.request(
        Method::POST,
        &format!("{path}/jobs/{}", job.id),
        json!("retry"),
        StatusCode::NO_CONTENT,
    )
    .await;
    let retry = jobs::claim(&pool).await.unwrap().unwrap();
    authoring::write(&state, &retry).await.unwrap();
    let published = user.get(&path).await;
    assert_eq!(published["version"], 2);
    assert_eq!(
        published["manuscript"]["sections"][0]["markdown"],
        "A and **AA**"
    );
    assert_eq!(
        published["manuscript"]["sections"][1]["markdown"],
        "Unrelated."
    );
    approve().await;
    user.request(
        Method::PATCH,
        &path,
        json!({"edition":"0.1.1","title":"Updated rules"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let stale = jobs::claim(&pool).await.unwrap().unwrap();
    let error = authoring::write(&state, &stale)
        .await
        .unwrap_err()
        .to_string();
    assert_eq!(error, "revision_expired");
    jobs::fail(&pool, stale.id, &error).await.unwrap();
    let task = format!("{path}/jobs/{}", stale.id);
    user.request(Method::POST, &task, json!("retry"), StatusCode::CONFLICT)
        .await;
    user.request(
        Method::POST,
        &task,
        json!("dismiss"),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert!(jobs::claim(&pool).await.unwrap().is_none());
    assert_eq!(writer.requests().len(), 2);
    assert_eq!(
        user.get(&path).await["manuscript"]["sections"],
        published["manuscript"]["sections"]
    );
    server.abort();
}

/// Publish the goal, plan and prose together and confirm every subsequent revision.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn first_edition_from_project(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("A stack uses LIFO."),
        answer("A queue uses FIFO."),
        answer("Private unrelated answer"),
        learning_call(
            "wording",
            "ask_user",
            json!({"question":"Rephrase?","draft":{"goal":"Compare the structures."}}),
        ),
        answer("Reworded."),
        learning_call(
            "goal",
            "ask_user",
            json!({"question":"Change the objective?","draft":{"goal":"Design a graph index."}}),
        ),
        answer("Goal changed."),
        learning_call(
            "contents",
            "ask_user",
            json!({"question":"Replace the path?","draft":{"bookTitle":"Graph indexes","plan":{"overview":"Indexes","nodes":[{"depth":0,"title":"Graph traversal","markdown":"Search."}]}}}),
        ),
        answer("New path."),
        learning_call(
            "rename",
            "ask_user",
            json!({"question":"Rename?","draft":{"bookTitle":"Index design"}}),
        ),
        answer("Renamed."),
        learning_call(
            "profile",
            "update_learner_profile",
            json!({"profile":"Comfortable with graph traversal."}),
        ),
        answer("Profile saved."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create("/projects", json!({"title":"Data structures"}))
        .await;
    let second = user.create("/projects", json!({"title":"Other"})).await;
    legacy_project(&pool, &project).await;
    legacy_project(&pool, &second).await;
    let book = format!("/projects/{project}/textbook");
    for (p, text) in [
        (&project, "Explain stacks"),
        (&project, "Explain queues"),
        (&second, "Elsewhere"),
    ] {
        let thread = user.create("/threads", json!({"projectId":p})).await;
        let run = start_turn(&user, &thread, &connection, text).await;
        user.completed(&run).await;
        if text == "Explain stacks" {
            corrected_exchange(&pool, &run).await;
        }
    }
    legacy_project_job(&pool, &project).await;
    let queued = user.context(&pool, &project).await;
    assert!(queued["goal"].is_null() && queued["plan"].is_null());
    assert_eq!(model.requests().len(), 3);
    let job = claim_after_idle(&pool).await.unwrap().unwrap();
    let writer = SequencedHttpClient::new([
        brief_response("LIFO and FIFO"),
        learning_call(
            "book",
            "final_result",
            json!({"action":"revise","title":"Containers","initialGoal":"Compare data structures",
            "outline":[{"key":"n1","level":1,"title":"Ordering"},{"key":"n2","level":2,"title":"Stacks and queues"}],
            "reason":"Opening","changes":[{"key":"n2","markdown":"A stack removes its newest entry."}]}),
        ),
    ]);
    let mut state = crate::state(Config::test("http://127.0.0.1"), pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(writer.clone());
    authoring::write(&state, &job).await.unwrap();
    let extraction = String::from_utf8_lossy(&writer.requests()[0].body).into_owned();
    assert_corrected_exchange(&extraction);
    assert!(
        extraction.contains("LIFO")
            && extraction.contains("FIFO")
            && !extraction.contains("Private unrelated")
    );
    let published = user.get(&book).await;
    let saved = user.context(&pool, &project).await;
    assert_eq!(saved["goal"]["markdown"], "Compare data structures");
    assert_eq!(published["history"][0]["edition"], "0.1.0");
    assert_eq!(
        published["description"]["markdown"],
        "Compare data structures"
    );
    assert_eq!(
        published["manuscript"]["sections"][1]["title"],
        "Stacks and queues"
    );
    assert_eq!(
        published["manuscript"]["sections"][1]["id"],
        saved["plan"]["nodes"][1]["id"]
    );
    assert_eq!(published["sources"].as_object().unwrap().len(), 2);
    assert_eq!(user.context(&pool, &project).await["planVersion"], 1);

    // Revisions made from the learning workflow must move prose with its subject.
    let mut plan: crate::models::learning::Plan =
        serde_json::from_value(saved["plan"].clone()).unwrap();
    plan.nodes[1].title = "Removal order".into();
    plan.nodes[1].depth = 0;
    plan.nodes.swap(0, 1);
    let draft = crate::models::learning::Draft {
        revisions: vec![],
        book_title: None,
        previous_book_title: None,
        release: Some(crate::models::learning::Release {
            from: "0.1.0".into(),
            to: "0.2.0".into(),
            impact: crate::models::learning::Impact::Minor,
        }),
        goal: None,
        goal_version: Some(1),
        plan: Some(plan),
        plan_version: Some(1),
    };
    let thread = jobs::source(&pool, &job).await.unwrap().thread;
    let mut tx = pool.begin().await.unwrap();
    storage::learning::approve(&mut tx, job.owner_id, job.project_id, thread, &draft)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    let changed = user.get(&book).await;
    assert_eq!(changed["version"], 2);
    assert_eq!(
        changed["manuscript"]["sections"][0]["id"],
        saved["plan"]["nodes"][1]["id"]
    );
    assert_eq!(
        changed["manuscript"]["sections"][0]["title"],
        "Removal order"
    );
    assert_eq!(
        changed["manuscript"]["sections"][0]["markdown"],
        published["manuscript"]["sections"][1]["markdown"]
    );
    assert_eq!(user.context(&pool, &project).await["planVersion"], 2);
    assert_eq!(
        user.get(&format!("{book}?version=1")).await["manuscript"],
        published["manuscript"]
    );
    assert_eq!(changed["history"][0]["edition"], "0.2.0");
    let chat = thread.to_string();
    for (prompt, from, to) in [
        ("Reword this goal", "0.2.0", "1.0.0"),
        ("Change my goal", "1.0.0", "2.0.0"),
    ] {
        let run = start_turn(&user, &chat, &connection, prompt).await;
        let (url, preview) = pending_question(&user, &run).await;
        assert_eq!(preview["draft"]["release"]["from"], from);
        assert_eq!(preview["draft"]["release"]["to"], to);
        user.request(
            Method::POST,
            &url,
            json!({"decision":"approve"}),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
        assert_eq!(user.get(&book).await["history"][0]["edition"], from);
        user.request(
            Method::POST,
            &url,
            json!({"decision":"approve","confirmGoal":true}),
            StatusCode::NO_CONTENT,
        )
        .await;
        user.completed(&run).await;
        let updated = user.get(&book).await;
        assert_eq!(updated["history"][0]["edition"], to);
        assert_eq!(updated["manuscript"], changed["manuscript"]);
    }
    let earlier = user.get(&format!("{book}?version=2")).await;
    assert_eq!(
        earlier["description"]["markdown"],
        "Compare data structures"
    );
    let discussion = user
        .create(&format!("{book}/discussions"), json!({"version":4}))
        .await;
    let reference = user.get(&format!("/threads/{discussion}")).await;
    assert_eq!(reference["annotation"]["kind"], "contents");
    assert_eq!(reference["annotation"]["version"], 4);
    assert!(
        reference["selectedText"]
            .as_str()
            .unwrap()
            .contains("Removal order")
    );
    user.request(
        Method::PUT,
        &format!("{book}/settings"),
        json!({"outlineDepth":3,"reviewTextbook":true}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let run = start_turn(&user, &discussion, &connection, "Change the path").await;
    let (url, preview) = pending_question(&user, &run).await;
    assert_eq!(preview["draft"]["release"]["to"], "2.1.0");
    assert_eq!(
        preview["draft"]["previousBookTitle"],
        changed["manuscript"]["title"]
    );
    user.request(
        Method::POST,
        &url,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&run).await;
    let updated = user.get(&book).await;
    assert_eq!(updated["history"][0]["edition"], "2.1.0");
    assert_eq!(updated["manuscript"]["title"], "Graph indexes");
    assert_eq!(
        updated["manuscript"]["sections"][0]["title"],
        "Graph traversal"
    );
    assert_eq!(updated["discussions"][0]["version"], 4);
    // A plan description can change without any change to the printed headings or prose.
    let current = user.context(&pool, &project).await;
    let mut notes: crate::models::learning::Plan =
        serde_json::from_value(current["plan"].clone()).unwrap();
    notes.overview = "Study traversal first".into();
    let update = crate::models::learning::Draft {
        revisions: vec![],
        book_title: None,
        previous_book_title: None,
        goal: None,
        goal_version: Some(3),
        plan: Some(notes),
        plan_version: current["planVersion"].as_i64(),
        release: Some(crate::models::learning::Release {
            from: "2.1.0".into(),
            to: "2.2.0".into(),
            impact: crate::models::learning::Impact::Minor,
        }),
    };
    let mut tx = pool.begin().await.unwrap();
    storage::learning::approve(&mut tx, job.owner_id, job.project_id, thread, &update)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(user.get(&book).await["history"][0]["edition"], "2.2.0");
    assert_eq!(user.get(&book).await["manuscript"], updated["manuscript"]);

    // Renaming alone advances only the book. Updating the profile has no publishing effect.
    {
        let run = start_turn(&user, &chat, &connection, "Rename my textbook").await;
        let (url, preview) = pending_question(&user, &run).await;
        assert_eq!(preview["draft"]["bookTitle"], "Index design");
        assert_eq!(preview["draft"]["release"]["to"], "2.2.1");
        user.request(
            Method::POST,
            &url,
            json!({"decision":"approve"}),
            StatusCode::NO_CONTENT,
        )
        .await;
        user.completed(&run).await;
    }
    let run = start_turn(
        &user,
        &chat,
        &connection,
        "I am comfortable with graph traversal.",
    )
    .await;
    user.completed(&run).await;
    let before = user.context(&pool, &project).await;
    assert_eq!(before["audience"], "Comfortable with graph traversal.");
    assert_eq!(before["bookTitle"], "Index design");
    assert_eq!(before["edition"], "2.2.1");
    let prior = user.get(&book).await["version"].as_i64().unwrap();
    let edit = json!({"edition":"2.2.1","title":"Designing indexes"});
    user.request(Method::PATCH, &book, edit.clone(), StatusCode::NO_CONTENT)
        .await;
    user.request(Method::PATCH, &book, edit, StatusCode::CONFLICT)
        .await;
    let renamed = user.get(&book).await;
    assert_eq!(renamed["history"][0]["edition"], "2.2.2");
    assert_eq!(renamed["manuscript"]["title"], "Designing indexes");
    assert_eq!(
        renamed["manuscript"]["sections"],
        updated["manuscript"]["sections"]
    );
    assert_eq!(
        user.context(&pool, &project).await["planVersion"],
        before["planVersion"]
    );
    assert_eq!(
        user.get(&format!("{book}?version={prior}")).await["manuscript"]["title"],
        "Index design"
    );
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    server.abort();
}

/// Drive ordinary exchanges through the real chat, editor and decision endpoints.
/// A replacement sees original answers across threads, including a declined chain.
/// The current published edition remains visible until the update is accepted.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn unpublished_discussions(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("Original stack answer."),
        answer("Original queue answer."),
        answer("Original deque answer."),
        answer("After publication."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Containers","reviewTextbook":true}),
        )
        .await;
    let planning = user.create("/threads", json!({"projectId":project})).await;
    approve_course(&pool, &user, &project, &planning, json!({"goal":"Compare container operations.",
        "plan":{"overview":"Removal order","nodes":[{"depth":0,"title":"Containers","markdown":"Compare operations."}]}})).await;
    published_course(
        &pool,
        &user,
        &project,
        "Containers",
        "Removal order.",
        |_| {},
    )
    .await;
    let path = format!("/projects/{project}/textbook");
    let mut state = crate::state(Config::test("http://127.0.0.1"), pool.clone()).unwrap();
    let mut previous = String::new();
    for (index, question) in [
        "Explain stacks",
        "Explain queues",
        "Explain deques",
        "One more",
    ]
    .into_iter()
    .enumerate()
    {
        let thread = user.create("/threads", json!({"projectId":project})).await;
        let run = start_turn(&user, &thread, &connection, question).await;
        user.completed(&run).await;
        let job = claim_after_idle(&pool).await.unwrap().unwrap();
        let base = jobs::base(&pool, &job).await.unwrap();
        if index == 3 {
            assert!(base.earlier.is_empty());
            assert_eq!(
                base.head.unwrap().1.sections[0].markdown,
                "Candidate 2 prose"
            );
            let reader = SequencedHttpClient::new([
                brief_response("Existing material."),
                answer(r#"{"action":"unchanged","rationale":"Covered","assignments":""}"#),
            ]);
            state.model_transport = ConnectOptions::new().http(reader.clone());
            authoring::write(&state, &job).await.unwrap();
            assert_eq!(reader.requests().len(), 2);
            assert!(
                !String::from_utf8_lossy(&reader.requests()[0].body)
                    .contains("Original stack answer.")
            );
            break;
        }
        assert_eq!(base.head.as_ref().unwrap().0, 1);
        assert_eq!(base.earlier.len(), index);
        let marker = format!("Candidate {index}");
        let writer = SequencedHttpClient::new([
            brief_response("Removal order"),
            commission(&Value::Null),
            learning_call(
                "write",
                "final_result",
                json!({"action":"revise",
             "reason":format!("{marker} reason"),"guide":format!("{marker} guide"),
             "changes":[{"key":"n1","markdown":format!("{marker} prose")}]}),
            ),
        ]);
        state.model_transport = ConnectOptions::new().http(writer.clone());
        authoring::write(&state, &job).await.unwrap();
        let calls = writer.requests();
        let extraction = String::from_utf8_lossy(&calls[0].body);
        if index > 0 {
            assert!(extraction.contains("Original stack answer."));
        }
        if index == 2 {
            assert!(extraction.contains("Original queue answer."));
        }
        for call in &calls {
            let text = String::from_utf8_lossy(&call.body);
            for old in 0..index {
                assert!(!text.contains(&format!("Candidate {old}")));
            }
        }
        let view = user.get(&path).await;
        assert_eq!(view["version"], 1);
        assert_eq!(view["jobs"].as_array().unwrap().len(), 1);
        assert_eq!(
            view["jobs"][0]["proposal"]["reason"],
            format!("{marker} reason")
        );
        if index == 1 {
            user.request(
                Method::POST,
                &previous,
                json!("approve"),
                StatusCode::CONFLICT,
            )
            .await;
        }
        previous = format!("{path}/jobs/{}", job.id);
        let decision = ["defer", "decline", "approve"][index];
        user.request(
            Method::POST,
            &previous,
            json!(decision),
            StatusCode::NO_CONTENT,
        )
        .await;
        assert!(jobs::claim(&pool).await.unwrap().is_none());
    }
    assert_eq!(
        user.get(&path).await["description"]["markdown"],
        "Compare container operations."
    );
    server.abort();
}

/// A domain correction in ordinary chat should lead to a goal and plan
/// conversation. Saving both documents still does not authorize initial writing.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn saving_course_does_not_authorize_writing(pool: PgPool) {
    let goal = "Design a software quality strategy.";
    let plan = json!({"overview":"Start with risks.","nodes":[{"depth":0,"title":"Quality risks","markdown":"Identify risks."}]});
    let model = SequencedHttpClient::new([
        answer("Quality engineering prevents defects."),
        answer("What do you want to achieve?"),
        learning_call(
            "course",
            "ask_user",
            json!({"question":"Study risks first?","draft":{"goal":goal,"plan":plan}}),
        ),
        learning_call(
            "revised",
            "ask_user",
            json!({"question":"Start with payment risks?","draft":{"goal":goal,"plan":{
                "overview":"Start with payment risks.","nodes":plan["nodes"]}}}),
        ),
        answer("Plan saved."),
        answer("Start with duplicate charges."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture"}),
        )
        .await;
    let project = user
        .create("/projects", json!({"title":"Quality Engineering"}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let status = format!("/projects/{project}/textbook/status");
    let first = start_turn(&user, &thread, &connection, "说说什么是质量工程？").await;
    user.completed(&first).await;
    let request: Value = serde_json::from_slice(&model.requests()[0].body).unwrap();
    assert!(system_text(&request).contains(pedagogy::FIRST_DIRECTION));
    assert!(tool_names(&request).contains(&"ask_user"));
    user.request(
        Method::POST,
        &format!("/threads/{thread}/leave"),
        Value::Null,
        StatusCode::NO_CONTENT,
    )
    .await;
    assert_eq!(user.get(&status).await["jobs"], json!([]));
    let run = start_turn(&user, &thread, &connection, "我问的是软件的吧？").await;
    user.completed(&run).await;
    assert!(user.context(&pool, &project).await["goal"].is_null());
    let run = start_turn(&user, &thread, &connection, "Improve my team.").await;
    let (url, proposal) = pending_question(&user, &run).await;
    assert_eq!(proposal["draft"]["goal"], goal);
    assert_eq!(proposal["draft"]["plan"]["overview"], plan["overview"]);
    user.request(
        Method::POST,
        &url,
        json!({"decision":"answer","feedback":"Keep the goal and start with payment risks."}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let (url, proposal) = pending_question(&user, &run).await;
    assert_eq!(proposal["draft"]["goal"], goal);
    assert_eq!(
        proposal["draft"]["plan"]["overview"],
        "Start with payment risks."
    );
    assert!(user.context(&pool, &project).await["goal"].is_null());
    let request: Value = serde_json::from_slice(&model.requests()[3].body).unwrap();
    let feedback: Value = serde_json::from_str(
        request["messages"].as_array().unwrap().last().unwrap()["content"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(
        feedback["feedback"],
        "Keep the goal and start with payment risks."
    );
    assert_eq!(feedback["status"], "not_saved");
    assert!(user.context(&pool, &project).await["plan"].is_null());
    assert_eq!(user.get(&status).await["jobs"], json!([]));
    user.request(
        Method::POST,
        &url,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&run).await;
    assert_eq!(user.get(&status).await["jobs"], json!([]));
    let lesson = start_turn(
        &user,
        &thread,
        &connection,
        "How can I identify a payment risk?",
    )
    .await;
    user.completed(&lesson).await;
    assert_eq!(user.get(&status).await["jobs"], json!([]));
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    let course = user.context(&pool, &project).await;
    assert_eq!(course["goal"]["markdown"], goal);
    assert_eq!(course["plan"]["overview"], "Start with payment risks.");
    // A previously queued automatic lesson must not create a book after upgrade.
    legacy_project_job(&pool, &project).await;
    sqlx::query("UPDATE swartz.textbook_jobs SET generation=NULL")
        .execute(&pool)
        .await
        .unwrap();
    let job = claim_after_idle(&pool).await.unwrap().unwrap();
    let calls = model.requests().len();
    let mut state = crate::state(Config::test("http://127.0.0.1"), pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(model.clone());
    authoring::write(&state, &job).await.unwrap();
    assert_eq!(model.requests().len(), calls);
    assert!(user.get(&status).await["version"].is_null());
    let request: Value = serde_json::from_slice(&model.requests().last().unwrap().body).unwrap();
    assert!(!system_text(&request).contains(pedagogy::FIRST_DIRECTION));
    server.abort();
}

/// A learner can explicitly choose a narrow scope in a broad project. Neither
/// planner nor writer can replace that goal, even before a plan exists.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn plan_for_saved_goal(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("A queue removes the oldest item first.")]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Computer science","reviewTextbook":true}),
        )
        .await;
    let goal = "Choose between a stack and a queue.";
    let mut tx = pool.begin().await.unwrap();
    let id = project.parse().unwrap();
    storage::learning::lock(&mut tx, user.id, id).await.unwrap();
    storage::goals::append(&mut tx, id, None, goal)
        .await
        .unwrap();
    tx.commit().await.unwrap();

    let thread = user.create("/threads", json!({"projectId":project})).await;
    let run = start_turn(&user, &thread, &connection, "What is FIFO?").await;
    user.completed(&run).await;
    let path = format!("/projects/{project}/textbook");
    assert!(user.get(&path).await["jobs"].as_array().unwrap().is_empty());
    let request: Value = serde_json::from_slice(&model.requests()[0].body).unwrap();
    assert!(system_text(&request).contains(pedagogy::FIRST_DIRECTION));
    // A pre-upgrade automatic batch must exit without any additional model calls.
    legacy_project_job(&pool, &project).await;
    sqlx::query("UPDATE swartz.textbook_jobs SET generation=NULL")
        .execute(&pool)
        .await
        .unwrap();
    let job = claim_after_idle(&pool).await.unwrap().unwrap();
    let mut state = crate::state(Config::test("http://127.0.0.1"), pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(model.clone());
    authoring::write(&state, &job).await.unwrap();
    assert_eq!(model.requests().len(), 1);
    let context = user.context(&pool, &project).await;
    assert_eq!(context["goal"]["markdown"], goal);
    assert!(context["plan"].is_null());
    assert!(user.get(&path).await["version"].is_null());
    server.abort();
}

/// An independent approval in chat can advance the goal before any edition exists.
/// Reject the obsolete book and preserve the goal chosen by the learner.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn stale_first_draft(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("Push and pop."),
        learning_call(
            "correct",
            "ask_user",
            json!({"question":"Move stacks into compiler design?", "draft":{
                "goal":"Build a compiler.",
                "plan":{"overview":"From syntax to execution.","nodes":[
                    {"depth":0,"title":"Parsing","markdown":"Use a stack to parse expressions."}
                ]}
            }}),
        ),
        answer("Updated the goal and plan."),
        answer("Use the parser stack."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture"}),
        )
        .await;
    let project = user
        .create("/projects", json!({"title":"Stacks","reviewTextbook":true}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let run = start_turn(&user, &thread, &connection, "How do stacks work?").await;
    user.completed(&run).await;
    legacy_project_job(&pool, &project).await;
    sqlx::query("UPDATE swartz.textbook_jobs SET review_required=true")
        .execute(&pool)
        .await
        .unwrap();
    let job = claim_after_idle(&pool).await.unwrap().unwrap();
    let base = jobs::base(&pool, &job).await.unwrap();
    let change = crate::models::textbook::Manuscript::edit(None, serde_json::from_value(json!({
        "action":"revise","title":"Stacks","initialGoal":"Explain stacks.","reason":"Introduction",
        "outline":[{"key":"a","level":1,"title":"Stacks"}],
        "changes":[{"key":"a","markdown":"Push and pop."}]
    })).unwrap(), &[job.run_id],3).unwrap();
    jobs::finish(&pool, &job, &base, change, vec![], &[])
        .await
        .unwrap();
    let path = format!("/projects/{project}/textbook");
    let endpoint = format!("{path}/jobs/{}", job.id);
    let run = start_turn(
        &user,
        &thread,
        &connection,
        "Stacks were just an example. I want to build a compiler.",
    )
    .await;
    let (url, preview) = pending_question(&user, &run).await;
    user.request(
        Method::POST,
        &url,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&run).await;
    assert_eq!(
        user.context(&pool, &project).await["plan"],
        preview["draft"]["plan"]
    );
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    let lesson = start_turn(&user, &thread, &connection, "Explain parsing").await;
    user.completed(&lesson).await;
    // A pending first draft is not a published book.
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    assert_eq!(user.get(&path).await["jobs"][0]["proposal"]["stale"], true);
    user.request(
        Method::POST,
        &endpoint,
        json!("approve"),
        StatusCode::CONFLICT,
    )
    .await;
    user.request(
        Method::POST,
        &endpoint,
        json!("decline"),
        StatusCode::NO_CONTENT,
    )
    .await;
    let view = user.get(&path).await;
    assert!(view["version"].is_null());
    assert_eq!(view["description"]["markdown"], "Build a compiler.");
    assert_eq!(view["jobs"], json!([]));
    server.abort();
}

/// A regular conversation can correct an over-narrow book without publishing a
/// pending draft or losing the original lesson when its chapter moves.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn project_direction(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("A service authenticates its caller."),
        answer("What should the course cover?"),
        learning_call(
            "offer",
            "ask_user",
            json!({"question":"Expand the scope?","draft":{
            "goal":"Design backend systems.","plan":{"overview":"Services and storage.",
            "nodes":[{"depth":0,"title":"Storage","markdown":"Design a schema."}]}}}),
        ),
        answer("Kept the draft."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"fixture"}),
        )
        .await;
    // This scenario exercises a deferred draft, so opt into review before the first turn.
    let project = user
        .create(
            "/projects",
            json!({"title":"Backend engineering","reviewTextbook":true}),
        )
        .await;
    let path = format!("/projects/{project}/textbook");
    let first = user.create("/threads", json!({"projectId":project})).await;
    let run = start_turn(
        &user,
        &first,
        &connection,
        "What does a gateway authenticate?",
    )
    .await;
    user.completed(&run).await;
    legacy_project_job(&pool, &project).await;
    sqlx::query("UPDATE swartz.textbook_jobs SET review_required=true")
        .execute(&pool)
        .await
        .unwrap();
    let job = claim_after_idle(&pool).await.unwrap().unwrap();
    let base = jobs::base(&pool, &job).await.unwrap();
    // A legacy first draft has no initialPlan. It still has a real outline.
    let change = crate::models::textbook::Manuscript::edit(
        None,
        serde_json::from_value(json!({
            "action":"revise","title":"Service boundaries","initialGoal":"Identify each caller.",
            "reason":"Opening","outline":[{"key":"a","level":1,"title":"Workload identity"}],
            "changes":[{"key":"a","markdown":"Verify the peer certificate."}]
        }))
        .unwrap(),
        &[job.run_id],
        3,
    )
    .unwrap();
    jobs::finish(&pool, &job, &base, change, vec![], &[])
        .await
        .unwrap();
    let endpoint = format!("{path}/jobs/{}", job.id);
    user.request(
        Method::POST,
        &endpoint,
        json!("defer"),
        StatusCode::NO_CONTENT,
    )
    .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let run = start_turn(
        &user,
        &thread,
        &connection,
        "This course is far too narrow.",
    )
    .await;
    user.completed(&run).await;
    let request: Value = serde_json::from_slice(&model.requests()[1].body).unwrap();
    let prompt = system_text(&request);
    assert!(prompt.contains(pedagogy::PROPOSE_DIRECTION));
    assert!(prompt.contains("Backend engineering") && prompt.contains("Identify each caller."));
    assert!(
        prompt.contains("Workload identity") && !prompt.contains("Verify the peer certificate.")
    );
    let run = start_turn(
        &user,
        &thread,
        &connection,
        "Backend systems, including storage.",
    )
    .await;
    let (proposal, preview) = pending_question(&user, &run).await;
    assert!(preview["draft"]["plan"].is_object());
    assert!(user.context(&pool, &project).await["goal"].is_null());
    user.request(
        Method::POST,
        &proposal,
        json!({"decision":"decline"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&run).await;
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    assert!(user.context(&pool, &project).await["plan"].is_null());
    let book = user.get(&path).await;
    assert_eq!(book["jobs"][0]["status"], "deferred");
    user.request(
        Method::POST,
        &endpoint,
        json!("approve"),
        StatusCode::NO_CONTENT,
    )
    .await;
    let before = user.context(&pool, &project).await;
    let identity = &before["plan"]["nodes"][0];
    server.abort();

    // Use the actual topic ID supplied to the model in a fresh chat.
    let goal = "Design and operate backend systems.";
    let plan = json!({"overview":"From storage to service design.","nodes":[
        {"depth":0,"title":"Databases","markdown":"Choose consistency guarantees."},
        {"depth":0,"title":"Microservices","markdown":"Design trust boundaries."},
        {"depth":1,"title":"Workload identity","markdown":"Identify peers.","id":identity["id"]}
    ]});
    let model = SequencedHttpClient::new([
        learning_call(
            "correct",
            "ask_user",
            json!({"question":"Keep identity under services?",
            "draft":{"goal":goal,"plan":plan}}),
        ),
        answer("Saved both."),
        answer("Braise over low heat."),
        answer("Use a new cooking project to preserve your backend work."),
        answer("A kitchen ticket identifies an order. A caller also needs proof of its identity."),
    ]);
    let (server, user, _) = test_server(&pool, &model, None).await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let run = start_turn(
        &user,
        &thread,
        &connection,
        "I meant backend system design for experienced developers. Use Rust examples and skip frameworks.",
    ).await;
    let (url, preview) = pending_question(&user, &run).await;
    assert_eq!(preview["draft"]["release"]["to"], "1.0.0");
    assert!(preview.get("writing").is_none());
    // A client cannot add a rewrite to a published course's save-only offer.
    user.request(
        Method::POST,
        &url,
        json!({"decision":"approve","confirmGoal":true,"writeDraft":{
            "connectionId":connection,"modelId":"deepseek-flash","rewrite":true
        }}),
        StatusCode::CONFLICT,
    )
    .await;
    assert_eq!(user.context(&pool, &project).await, before);
    user.request(
        Method::POST,
        &url,
        json!({"decision":"approve","confirmGoal":true}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&run).await;
    let saved = user.context(&pool, &project).await;
    assert_eq!(saved["goal"]["markdown"], goal);
    assert_eq!(saved["plan"], preview["draft"]["plan"]);
    let book = user.get(&path).await;
    assert_eq!(book["history"][0]["edition"], "1.0.0");
    let moved = &book["manuscript"]["sections"][2];
    assert_eq!(moved["id"], identity["id"]);
    assert_eq!(moved["markdown"], "Verify the peer certificate.");

    // Saving a course change alone has no billable editorial follow-up.
    // Ordinary questions still reach extraction without requiring a lesson link.
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    let reader =
        SequencedHttpClient::new((0..2).map(|_| answer(r#"{"subject":"","material":""}"#)));
    let mut state = crate::state(Config::test("http://127.0.0.1"), pool.clone()).unwrap();
    state.model_transport = ConnectOptions::new().http(reader.clone());
    for text in [
        "How do I braise pork?",
        "Replace this course with a full cooking curriculum.",
    ] {
        let run = start_turn(&user, &thread, &connection, text).await;
        user.completed(&run).await;
        let job = claim_after_idle(&pool).await.unwrap().unwrap();
        authoring::write(&state, &job).await.unwrap();
        assert_eq!(user.context(&pool, &project).await, saved);
        assert_eq!(user.get(&path).await["jobs"], json!([]));
    }
    assert_eq!(reader.requests().len(), 2);
    let request: Value = serde_json::from_slice(&reader.requests()[0].body).unwrap();
    let data: Value = serde_json::from_str(
        request["messages"].as_array().unwrap().last().unwrap()["content"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(data["goal"], goal);
    assert_eq!(
        data["outline"],
        json!(["Databases", "Microservices", "Workload identity"])
    );

    // The same domain can supply an analogy for an existing subject.
    let run = start_turn(
        &user,
        &thread,
        &connection,
        "Explain caller identity using a restaurant.",
    )
    .await;
    user.completed(&run).await;
    let lesson = claim_after_idle(&pool).await.unwrap().unwrap();
    let writer = SequencedHttpClient::new([
        answer(
            r#"{"subject":"Workload identity","material":"An order ticket is not proof of identity."}"#,
        ),
        commission(&Value::Null),
        learning_call(
            "illustrate",
            "final_result",
            json!({
                "action":"revise","reason":"Illustrate identity with a kitchen ticket.",
                "outline":[{"key":"a","level":1,"title":"Restaurant operations"}],
                "changes":[{"key":"a","markdown":"Verify the peer certificate. An order ticket alone cannot identify the caller."}]
            }),
        ),
    ]);
    state.model_transport = ConnectOptions::new().http(writer);
    authoring::write(&state, &lesson).await.unwrap();
    let book = user.get(&path).await;
    let example = &book["jobs"][0]["proposal"]["manuscript"]["sections"][2];
    assert_eq!(example["id"], identity["id"]);
    assert!(
        example["markdown"]
            .as_str()
            .unwrap()
            .contains("order ticket")
    );
    assert_eq!(user.context(&pool, &project).await, saved);
    server.abort();
}

/// Advance only the editorial deadline for fixtures that exercise downstream publishing.
pub(super) async fn claim_after_idle(pool: &PgPool) -> crate::models::Result<Option<jobs::Job>> {
    sqlx::query("UPDATE swartz.textbook_jobs SET ready_at=now() WHERE status='queued' AND ready_at IS NOT NULL").execute(pool).await?;
    jobs::claim(pool).await
}
