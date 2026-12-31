//! A real Temporal service, PostgreSQL and authenticated HTTP endpoints drive
//! these tests. Only model responses and the two login identities are fixtures.
use super::*;
use crate::{
    clients::temporal,
    config::Temporal,
    models::drafting::Delivery,
    storage::textbooks::{drafts, jobs},
    workers::drafts as worker,
};

/// Allocate an isolated queue so another test cannot execute this book.
fn temporal_config() -> Temporal {
    Temporal {
        address: std::env::var("SWARTZ_TEMPORAL_ADDRESS")
            .expect("Set SWARTZ_TEMPORAL_ADDRESS to the local test server")
            .parse()
            .unwrap(),
        namespace: "default".into(),
        queue: format!("test-{}", Uuid::new_v4()),
    }
}

/// A database commit can precede the final workflow task. Keep polling the
/// test queue until Temporal has recorded completion before stopping its worker.
async fn wait_for_completion(state: &crate::AppState, id: impl ToString) {
    let handle = temporal::client(state)
        .await
        .unwrap()
        .get_workflow_handle::<worker::TextbookDraft>(id.to_string());
    tokio::time::timeout(
        Duration::from_secs(15),
        handle.get_result(Default::default()),
    )
    .await
    .unwrap()
    .unwrap();
}

/// Read the active commission through the compact workspace endpoint, waiting
/// for a workflow transition rather than assuming a fixed task handoff delay.
async fn wait_for(user: &Account, book: &str, check: impl Fn(&Value) -> bool) -> Value {
    let mut last = Value::Null;
    let result = tokio::time::timeout(Duration::from_secs(30), async {
        loop {
            let status = user.get(&format!("{book}/status")).await;
            last = status["jobs"]
                .as_array()
                .unwrap()
                .iter()
                .find(|j| j["source"] == "draft")
                .cloned()
                .unwrap_or(Value::Null);
            if check(&last) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await;
    assert!(result.is_ok(), "Last commission state: {last}");
    last
}

/// One valid structured result at the provider boundary.
fn result(value: Value) -> MockHttpResponse {
    learning_call("result", "final_result", value)
}

/// Exercise the same dialogue contract across tool and text-only providers.
fn dialogue(question: &str) -> Value {
    json!({
        "motivation":"Choose a strategy under changing conditions.",
        "readerQuestion":question,
        "progression":[{"question":"What changes when demand grows?",
            "discovery":"The next choice can leave older items waiting."}],
        "openQuestion":"When would the other choice be better?"
    })
}

/// Planning sends JSON alone. A teaching request carries a Rig text
/// document followed by the learner's question on the chat wire.
fn writing_input(request: &Value) -> Value {
    let content = &request["messages"].as_array().unwrap().last().unwrap()["content"];
    if let Some(text) = content.as_str() {
        return serde_json::from_str(text).unwrap();
    }
    let document = content[0]["text"].as_str().unwrap();
    let data = document.lines().find(|line| line.starts_with('{')).unwrap();
    serde_json::from_str(data).unwrap()
}

/// Exercise a sample via chat approval. Even when the project auto-publishes,
/// the complete plan must survive and only the opening may reach review.
#[sqlx::test]
#[ignore = "requires isolated PostgreSQL and SWARTZ_TEMPORAL_ADDRESS"]
async fn opening_only(pool: PgPool) {
    sample(pool, false).await;
}

/// A chapter includes its nested sections but cannot spend on the next root.
#[sqlx::test]
#[ignore = "requires isolated PostgreSQL and SWARTZ_TEMPORAL_ADDRESS"]
async fn first_chapter_only(pool: PgPool) {
    sample(pool, true).await;
}

/// Exercise both scopes with the same plan. Only the newer plan carries
/// an approved inquiry and skips the independent outline call.
async fn sample(pool: PgPool, chapter: bool) {
    let flag = if chapter {
        "firstChapterOnly"
    } else {
        "openingOnly"
    };
    let kind = if chapter { "firstChapter" } else { "opening" };
    let mut inquiry = dialogue("Where can we go?");
    inquiry["progression"] = json!([
        {"question":"Can we get there?", "discovery":"The road connects the towns."},
        {"question":"Can we return?", "discovery":"The road runs only one way."},
        {"question":"How long will it take?", "discovery":"Traffic affects time."}
    ]);
    let chat = SequencedHttpClient::new([
        learning_call(
            "open",
            "ask_user",
            json!({"question":"Try the opening?","draft":{
                "goal":"Choose a route.", "bookTitle":"Routes","writeTextbook":{(flag):true},
                "plan":{"overview":"Travel","dialogue":chapter.then_some(&inquiry),"nodes":[
                    {"depth":0,"title":"Maps","markdown":"Start with a map.",
                     "design":chapter.then(||json!({"objective":"Find a way back.","demonstration":"A road atlas."}))},
                    {"depth":1,"title":"Roads","markdown":"Trace roads."},
                    {"depth":0,"title":"Travel time","markdown":"Compare times."}
                ]}
            }}),
        ),
        answer("Submitted."),
    ]);
    let (server, user, _, mut state) =
        server_with_state(&pool, &chat, None, Some(temporal_config())).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Routes","reviewTextbook":false}),
        )
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let turn = start_turn(&user, &thread, &connection, "Try the opening.").await;
    let (approval, offer) = pending_question(&user, &turn).await;
    let writing = &offer["writing"];
    assert_eq!(writing["review"], true);
    assert_eq!(writing["sections"], 3);
    assert_eq!(
        writing["comparison"]["workload"]["sections"],
        if chapter { 2 } else { 1 }
    );
    assert_eq!(writing["comparison"]["workload"]["kind"], kind);
    let mut author = writing["author"].clone();
    assert_eq!(author[flag], true);
    author[flag] = json!(false);
    user.request(
        Method::POST,
        &approval,
        json!({"decision":"approve","writeDraft":author}),
        StatusCode::CONFLICT,
    )
    .await;
    user.request(
        Method::POST,
        &approval,
        json!({"decision":"approve","writeDraft":writing["author"]}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&turn).await;
    // An unknown key in a later chapter must not give the first writer
    // that chapter's answer, or alter the approved plan.
    let design = result(json!({"title":"Routes","guide":"Use the same map.",
        "brief":{"reason":"Start here.","discoveryChapters":["n1","n1","unknown"]}}));
    let opening = result(
        json!({"changes":[{"key":"n1","markdown":"A map."},{"key":"n3","markdown":"Extra."}]}),
    );
    let model = if chapter {
        SequencedHttpClient::new([
            design,
            opening,
            result(
                json!({"changes":[{"key":"n2","markdown":"A road."},{"key":"n3","markdown":"Extra."}]}),
            ),
        ])
    } else {
        SequencedHttpClient::new([result(inquiry.clone()), design, opening])
    };
    state.model_transport = ConnectOptions::new().http(model.clone());
    let book = format!("/projects/{project}/textbook");
    let stop = tokio_util::sync::CancellationToken::new();
    let exercise = async {
        let job = wait_for(&user, &book, |j| j["status"] == "proposed").await;
        assert_eq!(job[flag], true);
        wait_for_completion(&state, job["id"].as_str().unwrap()).await;
        stop.cancel();
    };
    let (worker, ()) = tokio::join!(
        worker::run(state.clone(), stop.clone().cancelled_owned()),
        exercise
    );
    worker.unwrap();
    let calls = model.requests();
    assert_eq!(calls.len(), 3);
    let input = |i: usize| writing_input(&serde_json::from_slice(&calls[i].body).unwrap());
    let design = usize::from(!chapter);
    // The author can teach through prose without inheriting the live tutor's
    // tools or waiting for a reply. A worked lesson belongs after the invitation.
    for (index, request) in calls.iter().enumerate() {
        use super::textbooks::system_text;
        use crate::services::pedagogy;
        let payload = serde_json::from_slice(&request.body).unwrap();
        let instructions = system_text(&payload);
        assert!(instructions.contains(pedagogy::CORE));
        assert!(instructions.contains(pedagogy::SYSTEMATIC));
        assert_eq!(
            instructions.contains(pedagogy::ONE_TO_ONE_TEACHING),
            index > design
        );
        assert_eq!(
            instructions.contains(pedagogy::TEACHING_EXAMPLE),
            index > design
        );
        assert_eq!(
            instructions.contains(pedagogy::COURSE_OPENING),
            index == design + 1
        );
        if index > design {
            let user = payload["messages"].as_array().unwrap().last().unwrap();
            assert_eq!(user["role"], "user");
            assert_eq!(user["content"][1]["text"], inquiry["readerQuestion"]);
        }
        assert!(!instructions.contains(pedagogy::TUTOR));
    }
    assert_eq!(input(design)["topics"].as_array().unwrap().len(), 3);
    assert_eq!(input(design)["dialogue"], inquiry);
    // Preserve the inquiry for the first page even with a separate opening.
    let first = input(design + 1);
    assert_eq!(first["key"], "n1");
    assert!(first.get("readerQuestion").is_none());
    assert!(first.get("motivation").is_none());
    assert!(first.get("firstLesson").is_none());
    assert_eq!(input(design)["goal"], "Choose a route.");
    assert_eq!(input(design)["overview"], "Travel");
    assert!(first.get("goal").is_none());
    assert_eq!(
        first["course"],
        json!({
            "title":"Routes","goal":"Choose a route.","overview":"Travel","laterChapters":["Travel time"]
        })
    );
    let current = &first["currentChapter"];
    assert_eq!(current["title"], "Maps");
    assert_eq!(current["lessons"], json!(["Roads"]));
    assert_eq!(first["dialogue"]["motivation"], inquiry["motivation"]);
    assert_eq!(
        first["dialogue"]["readerQuestion"],
        inquiry["readerQuestion"]
    );
    assert_eq!(
        first["dialogue"]["progression"],
        json!([inquiry["progression"][0], inquiry["progression"][1]])
    );
    assert!(!first.to_string().contains("A road atlas."));
    assert!(first.get("guide").is_none() && first.get("currentBook").is_none());
    assert!(first.get("topics").is_none());
    assert_eq!(
        tool_names(&serde_json::from_slice(&calls[design + 1].body).unwrap()),
        ["final_result"]
    );
    if chapter {
        let rest = input(2);
        assert_eq!(rest["course"]["goal"], first["course"]["goal"]);
        assert_eq!(rest["course"]["overview"], first["course"]["overview"]);
        assert!(rest.get("goal").is_none());
        assert_eq!(rest["targetKeys"], json!(["n2"]));
        assert_eq!(rest["topics"][0]["key"], "n1");
        assert!(rest["topics"][0].get("scope").is_none());
        assert_eq!(input(design)["topics"][0]["markdown"], "Start with a map.");
        assert_eq!(rest["topics"][0]["design"]["objective"], "Find a way back.");
        assert_eq!(rest["topics"][1]["scope"], "Trace roads.");
        assert_eq!(
            rest["topics"][0]["design"]["demonstration"],
            "A road atlas."
        );
        assert_eq!(
            rest["dialogue"]["progression"],
            json!([inquiry["progression"][0], inquiry["progression"][1]])
        );
        assert_eq!(rest["dialogue"]["openQuestion"], "");
        let headings = &rest["currentBook"]["sections"];
        assert_eq!(headings[0]["markdown"], "A map.");
        assert_eq!(headings[0]["number"], "1");
        assert_eq!(headings[1]["number"], "1.1");
        assert_eq!(headings[2]["number"], "2");
    }
    let view = user.get(&book).await;
    assert!(view["history"].as_array().unwrap().is_empty());
    let sections = &view["jobs"][0]["proposal"]["manuscript"]["sections"];
    assert_eq!(sections.as_array().unwrap().len(), 3);
    assert_eq!(sections[0]["markdown"], "A map.");
    assert_eq!(
        sections[1]["markdown"],
        if chapter { "A road." } else { "" }
    );
    assert_eq!(sections[2]["markdown"], "");
    server.abort();
}

/// A change of medium can keep topic identities while making every old lesson
/// unsuitable. Exercise the chat grant, the actual queue and the reviewed copy.
#[sqlx::test]
#[ignore = "requires isolated PostgreSQL and SWARTZ_TEMPORAL_ADDRESS"]
async fn course_change_with_writing_offer(pool: PgPool) {
    use super::textbooks::{claim_after_idle, system_text};
    use crate::models::{learning::Draft, textbook::Manuscript};

    let mut original: Draft = serde_json::from_value(json!({
        "goal":"Trace shipping in Python pseudocode.",
        "plan":{"overview":"One order","nodes":[
            {"depth":0,"title":"Tasks","markdown":"Split the work."},
            {"depth":0,"title":"Retries","markdown":"Keep shipments unique."}
        ]}
    }))
    .unwrap();
    let initial = original.plan.as_mut().unwrap();
    initial.prepare(None).unwrap();
    let mut manuscript = Manuscript::planned(initial).unwrap();
    manuscript.title = "Python cookbook".into();
    manuscript.guide = "Private author notes".into();
    manuscript.sections[0].markdown = "Python order example".into();
    manuscript.sections[1].markdown = "Python retry example".into();
    let mut nodes: Vec<_> = [
        "Runtime", "Tasks", "SDK", "Failures", "Retries", "Events", "Timers", "History", "Replay",
        "Testing", "Project",
    ]
    .into_iter()
    .map(|title| json!({"depth":0,"title":title,"markdown":"Use Rust."}))
    .collect();
    nodes[1]["id"] = json!(initial.nodes[0].id);
    nodes[4]["id"] = json!(initial.nodes[1].id);
    let plan = json!({"overview":"Build and operate a service.",
        "dialogue":dialogue("How does a workflow recover?"),"nodes":nodes});
    let goal = "Build and debug durable workflows in Rust.";
    let chat = SequencedHttpClient::new([
        // A lesson link cannot override a save-only decision on a published course.
        learning_call(
            "link",
            "record_learning",
            json!({"items":[{"id":initial.nodes[0].id}]}),
        ),
        learning_call(
            "adapt",
            "ask_user",
            json!({"question":"Revise affected lessons?",
            "draft":{"goal":"Explain reliable shipping.","writeTextbook":{"adapt":true}}}),
        ),
        answer("Saved the goal only."),
        learning_call(
            "extend",
            "ask_user",
            json!({"question":"Add and fill the other chapters?",
            "draft":{"plan":plan,"writeTextbook":{}}}),
        ),
        answer("Kept the old plan."),
        learning_call("read", "read_sections", json!({"keys":[]})),
        learning_call("examples", "read_sections", json!({"keys":["n1","n2"]})),
        learning_call(
            "rewrite",
            "ask_user",
            json!({"question":"Both examples use Python. Rewrite for Rust?",
            "draft":{"goal":goal,"bookTitle":"Rust cookbook","plan":plan,"writeTextbook":{"rewrite":true}}}),
        ),
        answer("Submitted for writing."),
    ]);
    let (server, user, _, mut state) =
        server_with_state(&pool, &chat, None, Some(temporal_config())).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Temporal","reviewTextbook":true}),
        )
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let path = format!("/projects/{project}/textbook");
    let pid: Uuid = project.parse().unwrap();
    let mut tx = pool.begin().await.unwrap();
    storage::learning::approve(&mut tx, user.id, pid, thread.parse().unwrap(), &original)
        .await
        .unwrap();
    sqlx::query("WITH b AS (INSERT INTO swartz.textbooks(project_id) VALUES ($1) RETURNING id)
        INSERT INTO swartz.textbook_revisions(book_id,version,manuscript,reason,edition,goal_version,plan_version)
        SELECT id,1,$2,'Python','0.1.0',1,1 FROM b")
        .bind(pid).bind(json!(manuscript)).execute(&mut *tx).await.unwrap();
    tx.commit().await.unwrap();

    // A learner can take just the goal even if no plan was proposed.
    let run = start_turn(&user, &thread, &connection, "Broaden the learning goal.").await;
    let (url, offer) = pending_question(&user, &run).await;
    assert_eq!(offer["writing"]["comparison"]["workload"]["kind"], "adapt");
    user.request(
        Method::POST,
        &url,
        json!({"decision":"approve","confirmGoal":true}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&run).await;
    assert_eq!(user.context(&pool, &project).await["goal"]["version"], 2);
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    assert!(drafts::undelivered(&pool).await.unwrap().is_empty());

    // Retained headings are excluded from a fill, but included in a rewrite.
    let run = start_turn(&user, &thread, &connection, "Expand the plan.").await;
    let (url, offer) = pending_question(&user, &run).await;
    let scope = &offer["writing"]["comparison"]["workload"];
    assert_eq!(scope["kind"], "fill");
    assert_eq!(scope["sections"], 9);
    user.request(
        Method::POST,
        &url,
        json!({"decision":"decline"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&run).await;
    assert_eq!(user.context(&pool, &project).await["planVersion"], 1);

    let run = start_turn(
        &user,
        &thread,
        &connection,
        "I use Rust. Redesign the course around it.",
    )
    .await;
    let (url, offer) = pending_question(&user, &run).await;
    let writing = &offer["writing"];
    assert_eq!(writing["review"], true);
    assert_eq!(writing["comparison"]["workload"]["kind"], "rewrite");
    assert_eq!(writing["comparison"]["workload"]["sections"], 11);
    let requests = chat.requests();
    let prompt: Value = serde_json::from_slice(&requests[5].body).unwrap();
    assert!(system_text(&prompt).contains(crate::services::pedagogy::INSTRUCTIONAL_CHANGE_IMPACT));
    assert!(tool_names(&prompt).contains(&"read_sections"));
    let evidence = String::from_utf8_lossy(&requests[7].body);
    assert!(evidence.contains("Python retry example"));
    assert!(!evidence.contains("Private author notes"));
    let mut reply = json!({"decision":"approve","confirmGoal":true,"writeDraft":writing["author"]});
    reply["writeDraft"]["rewrite"] = json!(false);
    user.request(Method::POST, &url, reply.clone(), StatusCode::CONFLICT)
        .await;
    assert_eq!(user.context(&pool, &project).await["planVersion"], 1);
    assert!(drafts::undelivered(&pool).await.unwrap().is_empty());
    reply["writeDraft"] = writing["author"].clone();
    // Changing publication policy invalidates the grant and rolls the
    // goal, plan, title and approval record back together.
    for review in [false, true] {
        user.request(
            Method::PUT,
            &format!("{path}/settings"),
            json!({"outlineDepth":3,"reviewTextbook":review}),
            StatusCode::NO_CONTENT,
        )
        .await;
        if !review {
            user.request(Method::POST, &url, reply.clone(), StatusCode::CONFLICT)
                .await;
            let saved = user.context(&pool, &project).await;
            assert_eq!(saved["bookTitle"], "Python cookbook");
            assert_eq!(saved["planVersion"], 1);
            assert_eq!(saved["goal"]["version"], 2);
            assert!(drafts::undelivered(&pool).await.unwrap().is_empty());
        }
    }
    user.request(Method::POST, &url, reply, StatusCode::NO_CONTENT)
        .await;
    user.completed(&run).await;
    let [(job, Delivery::Start)] = drafts::undelivered(&pool).await.unwrap()[..] else {
        panic!("Expected a single approved authoring task");
    };
    let work = drafts::current(&pool, job).await.unwrap().unwrap();
    assert_eq!(work.goal.as_deref(), Some(goal));
    assert_eq!(work.draft.plan_version, 2);
    assert_eq!(work.draft.goal_version, Some(3));
    assert_eq!(work.draft.book.title, "Rust cookbook");
    assert!(work.draft.author.rewrite);
    let responses = std::iter::once(result(json!({"title":"Rust cookbook","guide":"Rust SDK",
        "brief":{"reason":"Realign all examples","revise":[]}})))
    .chain(work.draft.book.sections.iter().map(|s| {
        result(json!({
            "changes":[{"key":s.key,"markdown":format!("Rust example for {}",s.title)}]
        }))
    }));
    let author = SequencedHttpClient::new(responses);
    state.model_transport = ConnectOptions::new().http(author.clone());
    let stop = tokio_util::sync::CancellationToken::new();
    let exercise = async {
        wait_for(&user, &path, |j| j["status"] == "proposed").await;
        wait_for_completion(&state, job).await;
        stop.cancel();
    };
    let (worker, ()) = tokio::join!(
        worker::run(state.clone(), stop.clone().cancelled_owned()),
        exercise
    );
    worker.unwrap();
    // A flat first chapter teaches in the opening response. Each subsequent
    // writer gets the actual preceding lesson and no new course introduction.
    let calls = author.requests();
    assert_eq!(calls.len(), 12);
    for (index, call) in calls.iter().enumerate() {
        use crate::services::pedagogy;
        let request: Value = serde_json::from_slice(&call.body).unwrap();
        let instructions = system_text(&request);
        assert_eq!(instructions.contains(pedagogy::COURSE_OPENING), index == 1);
        assert_eq!(
            instructions.contains(pedagogy::ONE_TO_ONE_TEACHING),
            index > 0
        );
        if index == 1 {
            let input = writing_input(&request);
            assert_eq!(input["course"]["goal"], goal);
            assert_eq!(input["topics"][0]["scope"], "Use Rust.");
            assert_eq!(
                input["targetKeys"],
                json!([work.draft.book.sections[0].key])
            );
            assert_eq!(input["guide"], "Rust SDK");
            assert!(tool_names(&request).contains(&"read_sections"));
        }
        if index == 2 {
            let input = writing_input(&request);
            assert_eq!(
                input["currentBook"]["sections"][0]["markdown"],
                "Rust example for Runtime"
            );
        }
    }
    let book = user.get(&path).await;
    let published = &book["manuscript"]["sections"];
    let revised = &book["jobs"][0]["proposal"]["manuscript"]["sections"];
    assert_eq!(published[1]["markdown"], "Python order example");
    assert_eq!(published[4]["markdown"], "Python retry example");
    assert_eq!(revised[1]["id"], published[1]["id"]);
    assert_eq!(revised[4]["id"], published[4]["id"]);
    assert_eq!(revised.as_array().unwrap().len(), 11);
    for section in revised.as_array().unwrap() {
        assert_eq!(
            section["markdown"],
            format!("Rust example for {}", section["title"].as_str().unwrap())
        );
    }
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    server.abort();
}

/// Demonstrate ambiguous delivery, priority subject to a prerequisite, a failed
/// lesson, explicit retry, and the handover to ordinary editorial review.
#[sqlx::test]
#[ignore = "requires isolated PostgreSQL and SWARTZ_TEMPORAL_ADDRESS"]
async fn commission_and_review(pool: PgPool) {
    let chat = SequencedHttpClient::new([
        learning_call(
            "plan",
            "ask_user",
            json!({"question":"Design a course?","draft":{
            "goal":"Route deliveries",
            "plan":{"overview":"Choose a route","nodes":[
                {"depth":0,"title":"Model a graph","markdown":"Define edges."},
                {"depth":0,"title":"Store it","markdown":"Compare storage."},
                {"depth":0,"title":"Find routes","markdown":"Count hops."}
            ]}}}),
        ),
        answer("Plan saved"),
    ]);
    let (server, user, other, mut state) =
        server_with_state(&pool, &chat, None, Some(temporal_config())).await;
    assert!(!temporal::polling(&state).await.unwrap());
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Routes","background":"Python lists","reviewTextbook":true}),
        )
        .await;
    let root = format!("/projects/{project}");
    let book = format!("{root}/textbook");
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let turn = start_turn(&user, &thread, &connection, "Design a routing course").await;
    let (approval, _) = pending_question(&user, &turn).await;
    let author = json!({
        "connectionId":connection,"modelId":rig::providers::deepseek::DEEPSEEK_FLASH,
        "webConnection":{"provider":"deepseek","connectionId":connection}
    });
    let mut bad = author.clone();
    bad["connectionId"] = json!(Uuid::new_v4());
    user.request(
        Method::POST,
        &approval,
        json!({"decision":"approve","writeDraft":bad}),
        StatusCode::NOT_FOUND,
    )
    .await;
    assert!(user.context(&pool, &project).await["plan"].is_null());
    // A stale research choice cannot commit the plan or trigger paid design.
    user.request(
        Method::POST,
        &approval,
        json!({"decision":"approve","writeDraft":author}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    assert!(user.context(&pool, &project).await["plan"].is_null());
    assert!(drafts::undelivered(&pool).await.unwrap().is_empty());
    enable_model_search(&user).await;
    user.request(
        Method::POST,
        &approval,
        json!({"decision":"approve","writeDraft":author}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&turn).await;
    let approved = user.context(&pool, &project).await;
    let chapter = approved["plan"]["nodes"][2]["id"].clone();
    let [(id, Delivery::Start)] = drafts::undelivered(&pool).await.unwrap()[..] else {
        panic!("Expected one commission")
    };
    let control = format!("{book}/draft/{id}");
    let request = json!({"version":0,"planVersion":1,"goalVersion":1,"author":author});
    user.request(
        Method::POST,
        &format!("{book}/draft"),
        request.clone(),
        StatusCode::CONFLICT,
    )
    .await;
    other
        .request(
            Method::POST,
            &format!("{book}/draft"),
            request,
            StatusCode::NOT_FOUND,
        )
        .await;
    other
        .request(
            Method::POST,
            &control,
            json!({"action":"cancel"}),
            StatusCode::NOT_FOUND,
        )
        .await;
    jobs::recover(&pool).await.unwrap();
    assert!(jobs::claim(&pool).await.unwrap().is_none());
    // Lose the successful start acknowledgement. Delivery must find the
    // existing workflow, including the signals accepted before the worker polls.
    temporal::deliver(&state, id, Delivery::Start)
        .await
        .unwrap();
    user.request(
        Method::POST,
        &control,
        json!({"action":"pause"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.request(
        Method::POST,
        &control,
        json!({"action":"prioritize","chapter":chapter}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let model = SequencedHttpClient::new([
        result(dialogue("Which path should we take?")),
        result(
            json!({"title":"Routes","guide":"Private design","brief":{"reason":"Teach routing",
            "prerequisites":[{"chapter":"n3","requires":["n1"]}]}}),
        ),
        result(json!({"changes":[{"key":"n1","markdown":"Connect A to B."}]})),
        result(json!({"changes":[{"key":"n2","markdown":"Wrong assignment."}]})),
        learning_call("read", "read_sections", json!({"keys":["n1"]})),
        result(json!({"changes":[{"key":"n3","markdown":"Count hops.","seeAlso":["n1"]}]})),
        result(json!({"changes":[{"key":"n2","markdown":"Use a list."}]})),
    ]);
    state.model_transport = ConnectOptions::new().http(model.clone());
    let stop = tokio_util::sync::CancellationToken::new();
    // SDK worker futures may stay on the caller's runtime thread.
    let exercise = async {
        wait_for(&user, &book, |j| j["progress"]["paused"] == true).await;
        assert!(model.requests().is_empty());
        assert!(drafts::undelivered(&pool).await.unwrap().is_empty());
        user.request(
            Method::POST,
            &control,
            json!({"action":"resume"}),
            StatusCode::NO_CONTENT,
        )
        .await;
        let failed = wait_for(&user, &book, |j| j["progress"]["error"].is_string()).await;
        assert_eq!(failed["progress"]["step"]["chapter"], chapter, "{failed}");
        assert_eq!(failed["progress"]["completed"], 1);
        assert_eq!(failed["progress"]["failure"], 1);
        let partial = user.get(&book).await;
        assert!(partial["history"].as_array().unwrap().is_empty());
        assert_eq!(
            partial["draft"]["manuscript"]["sections"][0]["markdown"],
            "Connect A to B."
        );
        assert!(partial["draft"]["manuscript"].get("guide").is_none());
        assert!(partial["draft"]["manuscript"].get("dialogue").is_none());
        assert!(!partial.to_string().contains("Wrong assignment."));
        user.request(
            Method::POST,
            &control,
            json!({"action":"retry","failure":0}),
            StatusCode::NO_CONTENT,
        )
        .await;
        assert_eq!(
            wait_for(&user, &book, |j| j["progress"]["failure"] == 1).await["progress"]["error"],
            failed["progress"]["error"]
        );
        assert_eq!(model.requests().len(), 4);
        user.request(
            Method::POST,
            &control,
            json!({"action":"retry","failure":1}),
            StatusCode::NO_CONTENT,
        )
        .await;
        let ready = wait_for(&user, &book, |j| j["status"] == "proposed").await;
        assert!(ready["usage"].is_object());
        assert_eq!(model.requests().len(), 7);
        let calls = model.requests();
        let opening: Value = serde_json::from_slice(&calls[0].body).unwrap();
        assert_eq!(tool_names(&opening), ["final_result"]);
        let learner = writing_input(&opening);
        assert_eq!(learner["audience"], "Python lists");
        assert!(learner.get("priorKnowledge").is_none());
        assert_eq!(
            tool_names(&serde_json::from_slice(&calls[1].body).unwrap()),
            ["final_result", "read_sections"]
        );
        assert_eq!(
            tool_names(&serde_json::from_slice(&calls[2].body).unwrap()),
            [
                "final_result",
                "read_sections",
                "view_image",
                "web_fetch",
                "web_search"
            ]
        );
        assert!(String::from_utf8_lossy(&model.requests()[5].body).contains("Connect A to B."));
        assert!(jobs::claim(&pool).await.unwrap().is_none());
        let preview = user.get(&book).await;
        assert_eq!(preview["draftUsage"]["requests"], calls.len());
        assert!(preview.get("draft").is_none());
        assert!(preview["manuscript"].is_null());
        let decision = format!("{book}/jobs/{id}");
        user.request(
            Method::POST,
            &decision,
            json!("defer"),
            StatusCode::NO_CONTENT,
        )
        .await;
        assert!(jobs::claim(&pool).await.unwrap().is_none());
        user.request(
            Method::POST,
            &decision,
            json!("approve"),
            StatusCode::NO_CONTENT,
        )
        .await;
        user.request(
            Method::POST,
            &decision,
            json!("approve"),
            StatusCode::CONFLICT,
        )
        .await;
        let published = user.get(&book).await;
        assert_eq!(published["history"].as_array().unwrap().len(), 1);
        let sections = &published["manuscript"]["sections"];
        assert_eq!(sections[1]["markdown"], "Use a list.");
        assert_eq!(sections[2]["seeAlso"][0], sections[0]["id"]);
        assert!(
            sections
                .as_array()
                .unwrap()
                .iter()
                .all(|s| s["sources"] == json!([]))
        );
        assert_eq!(
            user.context(&pool, &project).await["states"],
            approved["states"]
        );
        wait_for_completion(&state, id).await;
        assert!(temporal::polling(&state).await.unwrap());
        stop.cancel();
    };
    let (worker, ()) = tokio::join!(
        worker::run(state.clone(), stop.clone().cancelled_owned()),
        exercise
    );
    worker.unwrap();
    server.abort();
}

/// Save a learning document through a planning turn, without funding a draft.
async fn save_only(user: &Account, thread: &str, connection: &str, kind: &str) {
    let path = format!("/threads/{thread}/runs");
    let run = user.request(Method::POST,&path,json!({
        "text":format!("Review this {kind}"), "connectionId":connection, "requestKey":Uuid::new_v4(),
        "modelId":rig::providers::deepseek::DEEPSEEK_FLASH,"options":{"learningRequest":kind}
    }),StatusCode::ACCEPTED).await;
    let run = format!("{path}/{}", run["id"].as_str().unwrap());
    let (question, _) = pending_question(user, &run).await;
    user.request(
        Method::POST,
        &question,
        json!({"decision":"approve","confirmGoal":true}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&run).await;
}

/// A paused book has no next activity to notice a change of scope. Deleting
/// a second project before startup must also cancel a pending start, even
/// if the original start acknowledgement arrives after deletion.
#[sqlx::test]
#[ignore = "requires isolated PostgreSQL and SWARTZ_TEMPORAL_ADDRESS"]
async fn invalidate_waiting_commissions(pool: PgPool) {
    let plan = || {
        learning_call(
            "plan",
            "ask_user",
            json!({"question":"Plan?","draft":{"goal":"Map routes","plan":{
                "overview":"Stops","nodes":[{"title":"Route","depth":0,"markdown":"Direct line"}]
            }}}),
        )
    };
    let chat = SequencedHttpClient::new([
        plan(),
        answer("Saved."),
        plan(),
        answer("Saved."),
        learning_call(
            "goal",
            "ask_user",
            json!({"question":"New goal?","draft":{"goal":"Find transfers"}}),
        ),
        answer("Changed."),
    ]);
    let (server, user, _, state) =
        server_with_state(&pool, &chat, None, Some(temporal_config())).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let mut books = vec![];
    for title in ["New goal", "Deleted"] {
        let project = user.create("/projects", json!({"title":title})).await;
        let thread = user.create("/threads", json!({"projectId":project})).await;
        save_only(&user, &thread, &connection, "plan").await;
        let book = format!("/projects/{project}/textbook");
        let job = user.request(
            Method::POST, &format!("{book}/draft"),
            json!({"version":0,"planVersion":1,"goalVersion":1,
                "author":{"connectionId":connection,"modelId":rig::providers::deepseek::DEEPSEEK_FLASH}}),
            StatusCode::ACCEPTED,
        ).await;
        books.push((
            project,
            thread,
            book,
            Uuid::parse_str(job["id"].as_str().unwrap()).unwrap(),
        ));
    }
    let (_, thread, book, paused) = books.remove(0);
    let (removed, _, _, deleted) = books.remove(0);
    temporal::deliver(&state, paused, Delivery::Start)
        .await
        .unwrap();
    drafts::delivered(&pool, paused, Delivery::Start)
        .await
        .unwrap();
    user.request(
        Method::POST,
        &format!("{book}/draft/{paused}"),
        json!({"action":"pause"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.delete(&format!("/projects/{removed}")).await;
    drafts::delivered(&pool, deleted, Delivery::Start)
        .await
        .unwrap();
    assert!(
        matches!(drafts::undelivered(&pool).await.unwrap().as_slice(),
        [(id, Delivery::Cancel)] if *id == deleted)
    );
    let stop = tokio_util::sync::CancellationToken::new();
    let exercise = async {
        wait_for(&user, &book, |j| j["progress"]["paused"] == true).await;
        save_only(&user, &thread, &connection, "goal").await;
        wait_for(&user, &book, Value::is_null).await;
        for id in [deleted, paused] {
            wait_for_completion(&state, id).await;
        }
        assert_eq!(user.get(&book).await["draft"]["status"], "cancelled");
        assert!(drafts::undelivered(&pool).await.unwrap().is_empty());
        assert_eq!(chat.requests().len(), 6);
        stop.cancel();
    };
    let (worker, ()) = tokio::join!(
        worker::run(state.clone(), stop.clone().cancelled_owned()),
        exercise
    );
    worker.unwrap();
    server.abort();
}

/// A library commission has no source chat. Stopping before delivery is free.
/// When a newer goal supersedes a finished preview, the next explicit commission
/// can reuse its prose and usage. Unchanged content must not append an edition.
#[sqlx::test]
#[ignore = "requires isolated PostgreSQL and SWARTZ_TEMPORAL_ADDRESS"]
async fn library_continuation(pool: PgPool) {
    let chat = SequencedHttpClient::new([
        learning_call(
            "plan",
            "ask_user",
            json!({"question":"Plan?","draft":{
            "goal":"Model routes","plan":{"overview":"A map","nodes":[
                {"depth":0,"title":"Stations","markdown":"A directed edge"}
            ]}}}),
        ),
        answer("Plan saved."),
        learning_call(
            "goal",
            "ask_user",
            json!({"question":"Update scope?","draft":{"goal":"Model bus routes"}}),
        ),
        answer("Goal saved."),
    ]);
    let (server, user, _, mut state) =
        server_with_state(&pool, &chat, None, Some(temporal_config())).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create("/projects", json!({"title":"Buses","reviewTextbook":true}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let book = format!("/projects/{project}/textbook");
    let path = format!("{book}/draft");
    save_only(&user, &thread, &connection, "plan").await;
    let status = user.get(&format!("{book}/status")).await;
    assert_eq!(status["scope"], "plan");
    assert_eq!(status["jobs"], json!([]));
    let mut input = json!({"version":0,"planVersion":1,"goalVersion":null,
        "author":{"connectionId":connection,"modelId":rig::providers::deepseek::DEEPSEEK_FLASH}});
    user.request(Method::POST, &path, input.clone(), StatusCode::CONFLICT)
        .await;
    input["goalVersion"] = json!(1);
    let first = user
        .request(Method::POST, &path, input.clone(), StatusCode::ACCEPTED)
        .await;
    let control = format!("{path}/{}", first["id"].as_str().unwrap());
    user.request(
        Method::POST,
        &control,
        json!({"action":"cancel"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert!(drafts::undelivered(&pool).await.unwrap().is_empty());
    let stopped = user.get(&book).await;
    assert_eq!(stopped["draft"]["status"], "cancelled");
    assert!(stopped["draftUsage"].is_null());

    let outline = || result(dialogue("Which bus should we board?"));
    let design = || {
        result(
            json!({"title":"Transit","guide":"Use route 42","brief":{"reason":"Explain the map"}}),
        )
    };
    let model = SequencedHttpClient::new([
        outline(),
        design(),
        result(json!({"changes":[{"key":"n1","markdown":"A stop is a vertex."}]})),
        outline(),
        design(),
        outline(),
        design(),
    ]);
    state.model_transport = ConnectOptions::new().http(model.clone());
    let stop = tokio_util::sync::CancellationToken::new();
    let exercise = async {
        let active = user
            .request(Method::POST, &path, input.clone(), StatusCode::ACCEPTED)
            .await;
        assert_ne!(first, active);
        wait_for(&user, &book, |j| j["status"] == "proposed").await;
        save_only(&user, &thread, &connection, "goal").await;
        let replaced = user.get(&book).await;
        assert_eq!(replaced["draft"]["status"], "cancelled", "{replaced}");
        assert_eq!(
            replaced["draft"]["manuscript"]["sections"][0]["markdown"],
            "A stop is a vertex."
        );
        assert_eq!(replaced["description"]["version"], 2);
        assert!(replaced["history"].as_array().unwrap().is_empty());
        user.request(
            Method::POST,
            &format!("{book}/jobs/{}", active["id"].as_str().unwrap()),
            json!("approve"),
            StatusCode::CONFLICT,
        )
        .await;
        user.request(
            Method::PUT,
            &format!("{book}/settings"),
            json!({"outlineDepth":3,"reviewTextbook":false}),
            StatusCode::NO_CONTENT,
        )
        .await;
        input["goalVersion"] = json!(2);
        let published = user
            .request(Method::POST, &path, input.clone(), StatusCode::ACCEPTED)
            .await;
        wait_for(&user, &book, Value::is_null).await;
        let current = user.get(&book).await;
        assert_eq!(current["version"], 1, "{current}");
        assert_eq!(current["draftUsage"]["requests"], 5);
        assert_eq!(current["manuscript"], replaced["draft"]["manuscript"]);
        input["version"] = json!(1);
        user.request(Method::POST, &path, input.clone(), StatusCode::CONFLICT)
            .await;
        input["author"]["adapt"] = json!(true);
        let unchanged_job = user
            .request(Method::POST, &path, input, StatusCode::ACCEPTED)
            .await;
        wait_for(&user, &book, Value::is_null).await;
        assert_eq!(model.requests().len(), 7);
        let unchanged = user.get(&book).await;
        assert_eq!(unchanged["version"], 1);
        assert_eq!(unchanged["draftUsage"]["requests"], 2);
        assert!(unchanged["draft"].is_null());
        for job in [active, published, unchanged_job] {
            wait_for_completion(&state, job["id"].as_str().unwrap()).await;
        }
        stop.cancel();
    };
    let (worker, ()) = tokio::join!(
        worker::run(state.clone(), stop.clone().cancelled_owned()),
        exercise
    );
    worker.unwrap();
    server.abort();
}

/// Start with a real discussion-generated sparse edition. Filling gaps must
/// leave its personal passage intact and let later discussions extend the same book.
/// Only prior experience from the approved plan belongs in the opening planner.
#[sqlx::test]
#[ignore = "requires isolated PostgreSQL and SWARTZ_TEMPORAL_ADDRESS"]
async fn fill_existing_then_discuss(pool: PgPool) {
    use super::textbooks::{brief_response, claim_after_idle, published_course, system_text};
    use crate::services::{authoring, pedagogy};
    let chat = SequencedHttpClient::new([
        answer("The last entry comes off first."),
        answer("The oldest entry leaves first."),
    ]);
    let (server, user, other, mut state) =
        server_with_state(&pool, &chat, None, Some(temporal_config())).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Data structures","reviewTextbook":false}),
        )
        .await;
    let book = format!("/projects/{project}/textbook");
    let thread = user.create("/threads", json!({"projectId":project})).await;
    super::textbooks::approve_course(
        &pool,
        &user,
        &project,
        &thread,
        json!({"goal":"Choose a removal order.",
                        "plan":{"overview":"Compare structures.","nodes":[
                            {"depth":0,"title":"Stacks","markdown":"Remove the last.",
                             "design":{"objective":"Predict the next item.","prerequisite":"LIFO"}},
                            {"depth":0,"title":"Queues","markdown":"Remove the first.",
                             "design":{"objective":"Predict the next item.",
                                       "priorKnowledge":"Has used a print queue.",
                                       "demonstration":"Trace two incoming messages."}}
                        ]}
        }),
    )
    .await;
    let first = start_turn(&user, &thread, &connection, "How does a stack work?").await;
    user.completed(&first).await;
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    // The complete edition eventually exceeds the tool-free inline window.
    let stack = "Remove the last item. ".repeat(420) + "Last stack example.";
    let source: Uuid = first.rsplit('/').next().unwrap().parse().unwrap();
    published_course(&pool, &user, &project, "Data structures", &stack, |book| {
        book.sections[0].sources.push(source);
        book.sections[0].evidence = "A plate pile.".into();
    })
    .await;
    let sparse = user.get(&book).await;
    let personal = &sparse["manuscript"]["sections"][0];
    assert_eq!(sparse["version"], 1);
    assert_eq!(sparse["manuscript"]["sections"][1]["markdown"], "");
    assert_eq!(personal["sources"][0], json!(source));
    let before = user.context(&pool, &project).await;
    // The account may allow web access, but this commission gave no grant.
    enable_model_search(&user).await;
    user.request(
        Method::PUT,
        "/learner-profile",
        json!({"profile":"Familiar with Rust."}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let author =
        json!({"connectionId":connection,"modelId":rig::providers::deepseek::DEEPSEEK_FLASH});
    let job = user.request(Method::POST,&format!("{book}/draft"),json!({
        "version":1,"planVersion":sparse["planVersion"],"goalVersion":sparse["description"]["version"],"author":author
    }),StatusCode::ACCEPTED).await;
    // Later profile changes must not affect any phase of this job.
    user.request(
        Method::PUT,
        "/learner-profile",
        json!({"profile":"Prefer Python."}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let later = start_turn(&user, &thread, &connection, "How does a queue differ?").await;
    user.completed(&later).await;
    assert!(claim_after_idle(&pool).await.unwrap().is_none());
    let inquiry = dialogue("How should a program choose what to process next?");
    let guide = "Stacks first, then queues.";
    let model = SequencedHttpClient::new([
        result(inquiry.clone()),
        result(
            json!({"title":"Replacement","guide":guide,"brief":{"reason":"Fill empty topics.","revise":["n1"]}}),
        ),
        result(json!({"changes":[
            {"key":"n1","markdown":"Unrequested replacement."},
            {"key":"n2","markdown":"Remove the first item.","seeAlso":["n1"]}
        ]})),
    ]);
    state.model_transport = ConnectOptions::new().http(model.clone());
    let stop = tokio_util::sync::CancellationToken::new();
    let exercise = async {
        wait_for(&user, &book, Value::is_null).await;
        wait_for_completion(&state, job["id"].as_str().unwrap()).await;
        stop.cancel();
    };
    let (worker, ()) = tokio::join!(
        worker::run(state.clone(), stop.clone().cancelled_owned()),
        exercise
    );
    worker.unwrap();
    assert_eq!(model.requests().len(), 3);
    let scope: (String, i32, bool) = sqlx::query_as(
        "SELECT draft_kind,draft_sections,draft_finished_at IS NOT NULL
         FROM swartz.textbook_jobs WHERE id=$1",
    )
    .bind(job["id"].as_str().unwrap().parse::<Uuid>().unwrap())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(scope, ("fill".into(), 1, true));
    // The reader's progression precedes any access to case material or existing prose.
    for (phase, call) in model.requests().iter().enumerate() {
        let request: Value = serde_json::from_slice(&call.body).unwrap();
        let instructions = system_text(&request);
        assert!(instructions.contains(pedagogy::GUIDED_DIDACTIC_CONVERSATION));
        assert!(!instructions.contains(pedagogy::COURSE_OPENING));
        assert_eq!(
            instructions.contains(pedagogy::ONE_TO_ONE_TEACHING),
            phase == 2
        );
        // Verify the actual handoff, independently of the instructional wording.
        let records = writing_input(&request);
        if phase == 0 {
            assert_eq!(
                records,
                json!({
                    "goal":"Choose a removal order.", "title":"Data structures",
                    "audience":"", "personalProfile":"Familiar with Rust.",
                    "priorKnowledge":["Has used a print queue."]
                })
            );
            assert_eq!(tool_names(&request), ["final_result"]);
            continue;
        }
        assert_eq!(records["dialogue"], inquiry);
        if phase == 2 {
            assert_eq!(records["guide"], guide);
        }
        let body = String::from_utf8_lossy(&call.body);
        assert!(body.contains("Familiar with Rust."));
        assert!(!body.contains("Prefer Python."));
        assert_eq!(tool_names(&request), ["final_result", "read_sections"]);
    }
    let full = user.get(&book).await;
    assert!(!full.to_string().contains("Familiar with Rust."));
    assert!(full["manuscript"].get("dialogue").is_none());
    assert_eq!(full["id"], sparse["id"]);
    assert_eq!(full["history"][0]["edition"], "0.1.1");
    assert_eq!(full["manuscript"]["sections"][0], *personal);
    assert_eq!(full["manuscript"]["sections"][1]["sources"], json!([]));
    assert_eq!(
        full["manuscript"]["sections"][1]["seeAlso"][0],
        personal["id"]
    );
    assert_eq!(
        user.context(&pool, &project).await["states"],
        before["states"]
    );
    assert_eq!(
        user.get(&format!("{book}?version=1")).await["manuscript"],
        sparse["manuscript"]
    );
    // The independent discussion editor is a text-only model. It should see
    // previews in the commissioning call and the complete selected source in
    // the existing writing call, without copying the unrelated long chapter.
    user.request(
        Method::PUT,
        &format!("{book}/settings"),
        json!({"reviewTextbook":false,"outlineDepth":3,"authorConnection":connection,
            "authorModel":"text-only-editor"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let next = jobs::claim(&pool).await.unwrap().unwrap();
    assert_eq!(next.run_id.to_string(), later.rsplit('/').next().unwrap());
    let updated = dialogue("How can we make a choice fair?");
    let editor = SequencedHttpClient::new([
        brief_response("The oldest entry leaves first."),
        answer(&json!({"action":"revise","rationale":"Explain queues","assignments":"Add to n2","dialogue":updated,
            "readKeys":["n2"]}).to_string()),
        answer(&json!({"action":"revise","reason":"Include an example.",
            "changes":[{"key":"n2","markdown":"Remove the first item. A leaves before B."}],"topics":[2]}).to_string()),
    ]);
    state.model_transport = ConnectOptions::new().http(editor.clone());
    authoring::write(&state, &next).await.unwrap();
    let sent = editor.requests();
    assert_eq!(sent.len(), 3);
    assert!(String::from_utf8_lossy(&sent[0].body).contains("Prefer Python."));
    for (phase, request) in sent.iter().enumerate().skip(1) {
        let payload: Value = serde_json::from_slice(&request.body).unwrap();
        let expected = if phase == 1 { &inquiry } else { &updated };
        assert_eq!(&writing_input(&payload)["dialogue"], expected);
        let instructions = system_text(&payload);
        assert!(instructions.contains(pedagogy::GUIDED_DIDACTIC_CONVERSATION));
        assert_eq!(
            instructions.contains(pedagogy::ONE_TO_ONE_TEACHING),
            phase == 2
        );
        let body = String::from_utf8_lossy(&request.body);
        assert!(!body.contains("Prefer Python."));
    }
    let sections = |body: &[u8]| {
        let request: Value = serde_json::from_slice(body).unwrap();
        writing_input(&request)["currentBook"]["sections"].clone()
    };
    assert_eq!(sections(&sent[1].body)[0]["excerpt"], "opening");
    assert!(sections(&sent[2].body)[0].get("markdown").is_none());
    assert_eq!(
        sections(&sent[2].body)[1]["markdown"],
        "Remove the first item."
    );
    let revised = user.get(&book).await;
    assert_eq!(revised["id"], sparse["id"]);
    assert_eq!(revised["version"], 3);
    assert_eq!(
        revised["manuscript"]["sections"][1]["sources"],
        json!([next.run_id])
    );
    assert_eq!(revised["manuscript"]["sections"][0], *personal);
    // An explicit adaptation now selects the long chapter itself. The writer
    // needs both ends of this source, including the original support.
    let adapting = SequencedHttpClient::new([
        answer(&updated.to_string()),
        answer(
            &json!({"title":"Structures","guide":"Compare orders",
            "brief":{"reason":"Clarify removal","revise":["n1"]}})
            .to_string(),
        ),
        answer(r#"{"changes":[{"key":"n1","markdown":"Lift the top plate first."}]}"#),
    ]);
    state.model_transport = ConnectOptions::new().http(adapting.clone());
    let job = user.request(Method::POST,&format!("{book}/draft"),json!({
        "version":3,"planVersion":revised["planVersion"],"goalVersion":revised["description"]["version"],
        "author":{"connectionId":connection,"modelId":"text-only-editor","adapt":true}
    }),StatusCode::ACCEPTED).await;
    let stop = tokio_util::sync::CancellationToken::new();
    let exercise = async {
        wait_for(&user, &book, Value::is_null).await;
        wait_for_completion(&state, job["id"].as_str().unwrap()).await;
        stop.cancel();
    };
    let (worker, ()) = tokio::join!(
        worker::run(state.clone(), stop.clone().cancelled_owned()),
        exercise
    );
    worker.unwrap();
    let sent = adapting.requests();
    assert_eq!(sent.len(), 3);
    let planner: Value = serde_json::from_slice(&sent[1].body).unwrap();
    assert_eq!(writing_input(&planner)["dialogue"], updated);
    assert_eq!(sections(&sent[1].body)[0]["excerpt"], "opening");
    let replacement = &sections(&sent[2].body)[0];
    assert_eq!(replacement["markdown"], stack);
    assert_eq!(replacement["evidence"], "A plate pile.");
    assert!(replacement.get("excerpt").is_none());
    let adapted = user.get(&book).await;
    assert_eq!(adapted["version"], 4);
    assert_eq!(
        adapted["manuscript"]["sections"][0]["sources"],
        personal["sources"]
    );
    assert_eq!(
        adapted["manuscript"]["sections"][1],
        revised["manuscript"]["sections"][1]
    );
    // An empty selection from the planner must still replace both chapters
    // under a full rewrite grant, leaving the published snapshot intact.
    user.request(
        Method::PUT,
        &format!("{book}/settings"),
        json!({"outlineDepth":3,"reviewTextbook":true}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let rewriting = SequencedHttpClient::new([
        answer(&inquiry.to_string()),
        answer(
            &json!({"title":"Ignored","guide":"Compare orders",
            "brief":{"reason":"Walk through both cases","revise":[]}})
            .to_string(),
        ),
        answer(r#"{"changes":[{"key":"n1","markdown":"Lift B before A."}]}"#),
        answer(r#"{"changes":[{"key":"n2","markdown":"先取 A，再取 B。"}]}"#),
    ]);
    state.model_transport = ConnectOptions::new().http(rewriting.clone());
    let job = user.request(Method::POST,&format!("{book}/draft"),json!({
        "version":4,"planVersion":adapted["planVersion"],"goalVersion":adapted["description"]["version"],
        "author":{"connectionId":connection,"modelId":"text-only-editor","rewrite":true}
    }),StatusCode::ACCEPTED).await;
    let stop = tokio_util::sync::CancellationToken::new();
    let exercise = async {
        wait_for(&user, &book, |j| j["status"] == "proposed").await;
        wait_for_completion(&state, job["id"].as_str().unwrap()).await;
        stop.cancel();
    };
    let (worker, ()) = tokio::join!(
        worker::run(state.clone(), stop.clone().cancelled_owned()),
        exercise
    );
    worker.unwrap();
    let pending = user.get(&book).await;
    assert_eq!(pending["version"], 4);
    assert_eq!(pending["manuscript"], adapted["manuscript"]);
    let replacement = &pending["jobs"][0]["proposal"]["manuscript"];
    assert_eq!(replacement["title"], adapted["manuscript"]["title"]);
    assert_eq!(replacement["sections"][0]["markdown"], "Lift B before A.");
    assert_eq!(replacement["sections"][1]["markdown"], "先取 A，再取 B。");
    assert!(replacement.get("dialogue").is_none());
    assert_eq!(rewriting.requests().len(), 4);
    // Without an explicit allocation both writers retain the progression.
    // The question beyond this course belongs only to the closing chapter.
    let mut first_chapter = inquiry.clone();
    first_chapter["openQuestion"] = json!("");
    let requests = rewriting.requests();
    let dialogue_at = |i: usize| {
        let payload = serde_json::from_slice(&requests[i].body).unwrap();
        writing_input(&payload)["dialogue"].clone()
    };
    assert_eq!(dialogue_at(1), inquiry);
    assert_eq!(dialogue_at(2), first_chapter);
    assert_eq!(dialogue_at(3), inquiry);
    let status = user.get(&format!("{book}/status")).await;
    let count = "Lift the top plate first.Remove the first item. A leaves before B."
        .chars()
        .count();
    assert_eq!(
        status["characterCount"],
        pending["history"][0]["characterCount"]
    );
    assert_eq!(status["characterCount"], count);
    let tasks = user.get("/background-tasks").await;
    assert_eq!(tasks["jobs"][0]["projectId"], project);
    assert_eq!(tasks["jobs"][0]["id"], job["id"]);
    assert_eq!(tasks["jobs"][0]["published"], true);
    assert_eq!(other.get("/background-tasks").await["jobs"], json!([]));
    server.abort();
}

/// Seed finished one-section books with two measured calls each. A cancelled
/// draft, stale task, mismatched scope, model or incomplete call must not count.
/// Only four of these owners also have a resumed task, below the disclosure limit.
async fn comparison_samples(pool: &PgPool, model: &str) {
    for (student, tokens) in [
        (10, 3000_i64),
        (11, 6000),
        (12, 10000),
        (13, 14000),
        (14, 21000),
    ] {
        let account = Account::new(pool, "http://localhost", student).await;
        let project = storage::projects::create(pool, account.id, "Course", "")
            .await
            .unwrap();
        sqlx::query(
            "WITH book AS (
                INSERT INTO swartz.textbooks(project_id) VALUES($1) RETURNING id
             ), samples AS (
                SELECT gen_random_uuid() AS task,id AS book,n FROM book,generate_series(0,8) n
                WHERE n<>8 OR $5
             ), jobs AS (
                INSERT INTO swartz.textbook_jobs(id,book_id,status,base_version,draft_kind,
                    draft_sections,draft_research,draft_finished_at)
                SELECT task,book,CASE WHEN n=1 THEN 'cancelled' ELSE 'done' END,0,
                    CASE WHEN n=2 THEN 'fill' WHEN n=8 THEN 'resume' ELSE 'new' END,
                    CASE WHEN n=3 THEN 2 ELSE 1 END,n=4,
                    CASE WHEN n=1 THEN NULL WHEN n=5 THEN now()-interval '31 days' ELSE now() END
                FROM samples
                RETURNING id
             )
             INSERT INTO swartz.model_usage(owner_id,project_id,task_id,purpose,provider,model,
                input_tokens,output_tokens,total_tokens)
             SELECT $2,$1,id,phase,'deepseek',CASE WHEN n=6 AND phase='draft_write' THEN 'other' ELSE $3 END,
                1000,$4::bigint-1000,CASE WHEN n=7 AND phase='draft_write' THEN NULL ELSE $4 END
             FROM jobs JOIN samples ON task=id,unnest(ARRAY['draft_design','draft_write']) phase",
        )
        .bind(project.id)
        .bind(account.id)
        .bind(model)
        .bind(tokens)
        .bind(student < 14)
        .execute(pool)
        .await
        .unwrap();
    }
}

/// A chat can commission an already saved plan without resubmitting it or
/// exposing a mutable working copy in the reading response.
#[sqlx::test]
#[ignore = "requires isolated PostgreSQL and SWARTZ_TEMPORAL_ADDRESS"]
async fn chat_commission_and_controls(pool: PgPool) {
    let chat = SequencedHttpClient::new([
        learning_call(
            "plan",
            "ask_user",
            json!({"question":"Plan?","draft":{
            "bookTitle":"First proposal","writeTextbook":{}, "goal":"Use durable workflows","plan":{"overview":"Cookbook","nodes":[
                {"depth":0,"title":"Retry a delivery","markdown":"Recover after a crash."}
            ]}}}),
        ),
        answer("Saved."),
        learning_call(
            "remember",
            "update_learner_profile",
            json!({"scope":"personal","profile":"I know Rust."}),
        ),
        learning_call(
            "fill",
            "ask_user",
            json!({"question":"Write it?","draft":{"bookTitle":"Temporal Cookbook","writeTextbook":{}}}),
        ),
        answer("Submitted."),
    ]);
    let (server, user, _, _) = server_with_state(&pool, &chat, None, Some(temporal_config())).await;
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"test-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Temporal Cookbook","reviewTextbook":true}),
        )
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let plan = start_turn(&user, &thread, &connection, "Plan a course and write it.").await;
    let (decision, offer) = pending_question(&user, &plan).await;
    assert_eq!(offer["writing"]["sections"], 1);
    assert_eq!(offer["writing"]["comparison"]["workload"]["kind"], "new");
    assert!(offer["writing"]["comparison"]["distribution"].is_null());
    assert_eq!(offer["draft"]["bookTitle"], "First proposal");
    user.request(
        Method::POST,
        &decision,
        json!({"decision":"approve"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&plan).await;
    comparison_samples(
        &pool,
        offer["writing"]["author"]["modelId"].as_str().unwrap(),
    )
    .await;
    assert!(user.context(&pool, &project).await["bookTitle"].is_null());
    assert!(drafts::undelivered(&pool).await.unwrap().is_empty());
    assert_eq!(
        user.get(&format!("/projects/{project}/textbook/status"))
            .await["jobs"],
        json!([])
    );
    let turn = start_turn(
        &user,
        &thread,
        &connection,
        "I know Rust. Fill all missing sections.",
    )
    .await;
    let (approval, preview) = pending_question(&user, &turn).await;
    // Each book has two calls. The P10, P50 and P90 labels use the same
    // interpolated distribution of book totals as the rest of the curve.
    let distribution = &preview["writing"]["comparison"]["distribution"];
    assert_eq!(distribution["count"], 5);
    let curve = distribution["percentiles"].as_array().unwrap();
    assert_eq!(curve.len(), 19);
    assert_eq!(curve[1], 8400);
    assert_eq!(curve[9], 20000);
    assert_eq!(curve[17], 36000);
    assert_eq!(user.get("/learner-profile").await["profile"], "");
    // A settings change wins the account write, while the book keeps the
    // context of this approval, including the pending same-turn update.
    user.request(
        Method::PUT,
        "/learner-profile",
        json!({"profile":"Use Go by default."}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let author = &preview["writing"]["author"];
    assert_eq!(author["connectionId"], connection);
    assert_eq!(author["adapt"], false);
    assert_eq!(preview["writing"]["review"], true);
    let mut changed = author.clone();
    changed["adapt"] = json!(true);
    user.request(
        Method::POST,
        &approval,
        json!({"decision":"approve","writeDraft":changed}),
        StatusCode::CONFLICT,
    )
    .await;
    assert!(drafts::undelivered(&pool).await.unwrap().is_empty());
    user.request(
        Method::POST,
        &approval,
        json!({"decision":"approve","writeDraft":author}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&turn).await;
    let [(job, Delivery::Start)] = drafts::undelivered(&pool).await.unwrap()[..] else {
        panic!("Expected a single draft");
    };
    let task = drafts::current(&pool, job).await.unwrap().unwrap();
    assert_eq!(
        task.draft.audience.as_ref().unwrap().personal,
        "I know Rust."
    );
    assert_eq!(
        user.get("/learner-profile").await["profile"],
        "Use Go by default."
    );
    let book = format!("/projects/{project}/textbook");
    let reader = user.get(&format!("{book}?reader=true")).await;
    assert_eq!(reader["jobs"], json!([]));
    assert!(reader.get("draft").is_none() && reader.get("draftUsage").is_none());
    let working = user.get(&book).await;
    assert_eq!(working["draft"]["id"], job.to_string());
    assert_eq!(working["draft"]["manuscript"]["title"], "Temporal Cookbook");
    assert!(reader.get("manuscript").is_none());
    let requests = chat.requests();
    assert!(
        tool_names(&serde_json::from_slice(&requests[2].body).unwrap())
            .contains(&"control_textbook")
    );
    let commands = SequencedHttpClient::new([
        learning_call("list", "list_jobs", json!({"type":"textbook_draft"})),
        learning_call(
            "stop",
            "control_textbook",
            json!({"job":job,"action":"cancel"}),
        ),
        answer("Stopped."),
        learning_call(
            "resume",
            "ask_user",
            json!({"question":"Continue?","draft":{"writeTextbook":{}}}),
        ),
        answer("Resumed."),
    ]);
    // Reconnect with the same owner after a server restart. No worker has taken the start yet.
    server.abort();
    let (server, user, _, _) =
        server_with_state(&pool, &commands, None, Some(temporal_config())).await;
    let stop = start_turn(&user, &thread, &connection, "Stop writing.").await;
    user.completed(&stop).await;
    assert!(drafts::undelivered(&pool).await.unwrap().is_empty());
    assert_eq!(user.get(&book).await["draft"]["status"], "cancelled");
    assert_eq!(user.get(&format!("{book}/status")).await["jobs"], json!([]));
    let turn = start_turn(&user, &thread, &connection, "Continue this book.").await;
    let (approval, offer) = pending_question(&user, &turn).await;
    let writing = &offer["writing"];
    assert_eq!(writing["comparison"]["workload"]["kind"], "resume");
    assert!(writing["comparison"]["distribution"].is_null());
    user.request(
        Method::POST,
        &approval,
        json!({"decision":"approve","writeDraft":writing["author"]}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.completed(&turn).await;
    let [(resumed, Delivery::Start)] = drafts::undelivered(&pool).await.unwrap()[..] else {
        panic!("Expected a resumed draft");
    };
    let task = drafts::current(&pool, resumed).await.unwrap().unwrap();
    assert_eq!(
        task.draft.audience.as_ref().unwrap().personal,
        "I know Rust."
    );
    server.abort();
}
