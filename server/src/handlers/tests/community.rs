//! Drive community permissions and attribution through the ordinary API with
//! distinct learners and a reader who has no session or model connection.
use super::*;

/// Create an independent public byline through the same operation as first publication.
pub(super) async fn byline(account: &Account, name: &str) -> String {
    account
        .request(
            Method::PUT,
            "/community/me",
            json!({"name":name,"bio":"Graph theory"}),
            StatusCode::OK,
        )
        .await["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

/// Visit public links without carrying either learner's authenticated cookies.
fn guest(account: &Account) -> Account {
    Account {
        id: Uuid::nil(),
        client: Client::builder().no_proxy().build().unwrap(),
        api: account.api.clone(),
    }
}

/// Exercise the same owner-authorized preview and publish sequence as the UI.
pub(super) async fn publish(account: &Account, source: Value, thought: &str) -> String {
    let preview = account
        .request(
            Method::POST,
            "/community/preview",
            source.clone(),
            StatusCode::OK,
        )
        .await;
    account
        .create(
            "/community/shares",
            json!({"source":source,"revision":preview["revision"],"thought":thought}),
        )
        .await
}

/// Use a real conversation and publisher, with only the model provider scripted.
pub(super) async fn chat(user: &Account) -> (String, String, String) {
    let connection = user
        .create(
            "/model-connections",
            json!({"providerId":"groq","apiKey":"fixture-only"}),
        )
        .await;
    let project = user
        .create(
            "/projects",
            json!({"title":"Private project","background":"Private instructions"}),
        )
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    (connection, project, thread)
}

/// A follow-up includes later main turns already present at publication, but
/// neither unrelated branches nor anything typed after confirmation.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn conversation_snapshot(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("There are two routes."),
        answer("First follow-up."),
        answer("Sibling secret."),
        answer("After the fork."),
        answer("Never published."),
        answer("A continuation of the whole share."),
        answer("A private continuation."),
    ]);
    let (server, writer, reader) = test_server(&pool, &model, None).await;
    let visitor = guest(&reader);
    let author = byline(&writer, "River").await;
    let (connection, _, root) = chat(&writer).await;
    let first = writer.ask(&root, &connection, "How many routes?").await;
    let branch_path = format!("/threads/{root}/branches");
    let link = json!({"sourceMessageId":first["resultMessageId"],"selectedText":"two routes"});
    let child = writer.create(&branch_path, link.clone()).await;
    writer.ask(&child, &connection, "Which one?").await;
    let sibling = writer.create(&branch_path, link).await;
    writer
        .ask(&sibling, &connection, "Unrelated question")
        .await;
    let source = json!({"kind":"conversation","id":child});
    reader
        .request(
            Method::POST,
            "/community/preview",
            source.clone(),
            StatusCode::NOT_FOUND,
        )
        .await;
    let preview = writer
        .request(
            Method::POST,
            "/community/preview",
            source.clone(),
            StatusCode::OK,
        )
        .await;
    writer.ask(&root, &connection, "Later main question").await;
    let changed = writer
        .request(
            Method::POST,
            "/community/shares",
            json!({"source":source,"revision":preview["revision"]}),
            StatusCode::CONFLICT,
        )
        .await;
    assert_eq!(changed["error"]["code"], "share_changed");
    assert_eq!(visitor.get("/community/shares").await["items"], json!([]));
    let id = publish(&writer, source, "Try switching the order.").await;
    writer.ask(&root, &connection, "After publication").await;
    let url = format!("/community/shares/{id}");
    let share = visitor.get(&url).await;
    assert_eq!(share["author"], json!({"id":author,"name":"River"}));
    assert_eq!(share["thought"], "Try switching the order.");
    let content = &share["content"];
    assert_eq!(content["turns"].as_array().unwrap().len(), 2);
    assert_eq!(content["turns"][1]["answer"], "After the fork.");
    assert_eq!(content["focus"]["after"], 0);
    assert_eq!(content["focus"]["turns"][0]["question"], "Which one?");
    assert_eq!(content["focus"]["turns"][0]["answer"], "First follow-up.");
    let public = share.to_string();
    for secret in [
        "Never published",
        "Sibling secret",
        "Unrelated question",
        "Private instructions",
        "Private project",
        &root,
        &child,
        &connection,
        &writer.id.to_string(),
    ] {
        assert!(!public.contains(secret), "{public}");
    }
    let card = &visitor.get("/community/shares?q=Which").await["items"][0];
    assert_eq!(card["id"], id);
    assert_eq!(card["content"]["count"], 3);
    assert!(card["content"].get("turns").is_none());
    assert_eq!(
        visitor.get("/community/shares?view=books").await["items"],
        json!([])
    );
    for view in ["following", "mine", "saved"] {
        visitor
            .request(
                Method::GET,
                &format!("/community/shares?view={view}"),
                Value::Null,
                StatusCode::UNAUTHORIZED,
            )
            .await;
    }
    let (own, project, _) = chat(&reader).await;
    let whole = json!({"kind":"community","shareId":id,"anchor":{"kind":"conversation"}});
    let session = reader
        .create("/threads", json!({"projectId":project,"origin":whole}))
        .await;
    reader
        .ask(&session, &own, "Continue the shared conversation")
        .await;
    let sent = model.requests();
    let context = String::from_utf8_lossy(&sent.last().unwrap().body);
    assert!(context.contains("First follow-up.") && context.contains("After the fork."));
    assert!(!context.contains("Never published.") && !context.contains("Sibling secret."));
    let origin = json!({"kind":"community","shareId":id,"anchor":{"kind":"followUp","turn":0}});
    let fork = reader
        .create("/threads", json!({"projectId":project,"origin":origin}))
        .await;
    assert_eq!(
        reader.get(&format!("/threads/{fork}")).await["sourceShareId"],
        id
    );
    reader.ask(&fork, &own, "My question").await;
    let requests = model.requests();
    let request = String::from_utf8_lossy(&requests.last().unwrap().body);
    assert!(request.contains("First follow-up.") && request.contains("How many routes?"));
    assert!(!request.contains("After the fork.") && !request.contains("Sibling secret."));
    let timeline = reader.get(&format!("/threads/{fork}/messages")).await;
    assert_eq!(timeline["items"][0]["text"], "My question");
    assert_eq!(writer.get("/inbox").await["items"], json!([]));
    byline(&reader, "Kai").await;
    let follow = publish(
        &reader,
        json!({"kind":"conversation","id":fork}),
        "A different angle.",
    )
    .await;
    let continuation = visitor.get(&format!("/community/shares/{follow}")).await;
    assert_eq!(continuation["sourceId"], id);
    assert_eq!(
        continuation["content"]["turns"][0]["question"],
        "My question"
    );
    assert_eq!(
        writer.get("/inbox").await["items"][0]["kind"],
        "continuation"
    );
    assert_eq!(
        visitor.get(&format!("/community/shares?source={id}")).await["items"][0]["id"],
        follow
    );
    reader
        .request(Method::DELETE, &url, Value::Null, StatusCode::NOT_FOUND)
        .await;
    writer.delete(&url).await;
    visitor.assert_missing(&url).await;
    assert!(visitor.get(&format!("/community/shares/{follow}")).await["sourceId"].is_null());
    assert_eq!(
        reader.get(&format!("/threads/{fork}/messages")).await["items"][0]["text"],
        "My question"
    );
    server.abort();
}

/// A complete book can be studied privately. Only public sections and linked
/// images follow the copy; the author's personal evidence and history cannot.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn edition_copy_and_images(pool: PgPool) {
    let (server, writer, reader) = test_server(&pool, &SequencedHttpClient::new([]), None).await;
    let visitor = guest(&reader);
    let (_, project, root) = chat(&writer).await;
    byline(&writer, "Ari").await;
    textbooks::approve_course(
        &pool,
        &writer,
        &project,
        &root,
        json!({"goal":"Private book goal","plan":{"overview":"Editor context","nodes":[
            {"title":"Lookup","depth":0,"markdown":""},{"title":"Splitting","depth":1,"markdown":""}
        ]}}),
    )
    .await;
    let image_url = "https://example.org/diagram.png";
    let opening = format!("How the index works.\n\n![Diagram]({image_url})");
    textbooks::published_course(&pool, &writer, &project, "Indexing", &opening, |m| {
        m.guide = "Private guide".into();
        m.sections[0].sources = vec![Uuid::new_v4()];
        m.sections[0].evidence = "Private evidence".into();
        m.sections[0].see_also = vec![m.sections[1].id];
        m.sections[1].markdown = "Second section".into();
    })
    .await;
    let mut images = vec![];
    for url in [image_url, "https://example.org/not-in-this-edition.png"] {
        let id:Uuid=sqlx::query_scalar("INSERT INTO swartz.textbook_images(book_id,source_url,page_url,mime,data)
                SELECT id,$2,'https://example.org/book','image/png',$3 FROM swartz.textbooks WHERE project_id=$1 RETURNING id")
            .bind(project.parse::<Uuid>().unwrap()).bind(url).bind(&b"image bytes"[..]).fetch_one(&pool).await.unwrap();
        images.push(id);
    }
    let source = json!({"kind":"textbook","id":project,"version":1});
    reader
        .request(
            Method::POST,
            "/community/preview",
            source.clone(),
            StatusCode::NOT_FOUND,
        )
        .await;
    let id = publish(&writer, source, "Learn by tracing one lookup.").await;
    let path = format!("/community/shares/{id}");
    let shared = visitor.get(&path).await;
    let content = &shared["content"];
    assert_eq!(content["sections"].as_array().unwrap().len(), 2);
    assert_eq!(content["sections"][1]["markdown"], "Second section");
    assert_eq!(content["sections"][0]["seeAlso"], json!([1]));
    assert_eq!(content["images"].as_object().unwrap().len(), 1);
    for source in [
        "Private guide",
        "Private evidence",
        "Private book goal",
        "Editor context",
        &project,
        &root,
    ] {
        assert!(!shared.to_string().contains(source));
    }
    let image_path = format!("{path}/images/{}", images[0]);
    let response = visitor
        .client
        .get(format!("{}{image_path}", visitor.api))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(&response.bytes().await.unwrap()[..], b"image bytes");
    visitor
        .assert_missing(&format!("{path}/images/{}", images[1]))
        .await;
    visitor
        .request(
            Method::POST,
            &format!("{path}/study"),
            Value::Null,
            StatusCode::UNAUTHORIZED,
        )
        .await;
    let other = reader.create(&format!("{path}/study"), Value::Null).await;
    let book = format!("/projects/{other}/textbook");
    let copy = reader.get(&book).await;
    assert_eq!(copy["manuscript"]["title"], "Indexing");
    assert_eq!(
        copy["manuscript"]["sections"][1]["markdown"],
        "Second section"
    );
    assert_eq!(copy["manuscript"]["sections"][0]["sources"], json!([]));
    assert_eq!(copy["images"].as_object().unwrap().len(), 1);
    assert_ne!(copy["images"][image_url]["id"], images[0].to_string());
    writer.assert_missing(&book).await;
    let card = &visitor.get("/community/shares?view=books").await["items"][0];
    assert_eq!(card["content"]["chapters"], 1);
    assert_eq!(card["content"]["preview"], "How the index works.");
    writer.delete(&path).await;
    visitor.assert_missing(&image_path).await;
    assert_eq!(reader.get(&book).await["manuscript"]["title"], "Indexing");
    server.abort();
}

/// Private follows and bookmarks share neither reader identity nor read state.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn reactions_and_inbox(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("Yes.")]);
    let (server, writer, reader) = test_server(&pool, &model, None).await;
    let visitor = guest(&reader);
    let (connection, _, root) = chat(&writer).await;
    writer
        .ask(&root, &connection, "Can we study together?")
        .await;
    let profile = byline(&writer, "River").await;
    let id = publish(&writer, json!({"kind":"conversation","id":root}), "").await;
    let url = format!("/community/shares/{id}");
    let like = format!("{url}/like");
    let comments = format!("{url}/comments");
    let follow = format!("/community/people/{profile}/follow");
    visitor
        .request(Method::PUT, &like, Value::Null, StatusCode::UNAUTHORIZED)
        .await;
    for _ in 0..2 {
        reader
            .request(Method::PUT, &like, Value::Null, StatusCode::NO_CONTENT)
            .await;
        reader
            .request(Method::PUT, &follow, Value::Null, StatusCode::NO_CONTENT)
            .await;
        reader
            .request(
                Method::PUT,
                "/favorites",
                json!({"shareId":id}),
                StatusCode::NO_CONTENT,
            )
            .await;
    }
    assert_eq!(visitor.get(&url).await["likes"], 1);
    assert_eq!(visitor.get(&url).await["liked"], false);
    assert_eq!(reader.get(&url).await["liked"], true);
    for view in ["following", "saved"] {
        let list = reader.get(&format!("/community/shares?view={view}")).await;
        assert_eq!(list["items"][0]["id"], id);
    }
    let bookmarks = reader.get("/favorites").await;
    assert_eq!(bookmarks["items"].as_array().unwrap().len(), 1);
    assert_eq!(bookmarks["items"][0]["shareId"], id);
    assert_eq!(writer.get("/favorites").await["items"], json!([]));
    reader
        .request(
            Method::POST,
            &comments,
            json!({"body":"Hi"}),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    byline(&reader, "Kai").await;
    let comment = reader
        .create(&comments, json!({"body":"Did you try it?"}))
        .await;
    assert_eq!(
        visitor.get(&comments).await["items"][0]["body"],
        "Did you try it?"
    );
    assert_eq!(writer.get("/session").await["inboxUnread"], 2);
    let receipt = format!("/inbox/{comment}/read");
    reader
        .request(Method::PUT, &receipt, Value::Null, StatusCode::NO_CONTENT)
        .await;
    assert_eq!(writer.get("/session").await["inboxUnread"], 2);
    writer
        .request(Method::PUT, &receipt, Value::Null, StatusCode::NO_CONTENT)
        .await;
    assert_eq!(
        writer.get("/inbox?filter=unread").await["items"][0]["kind"],
        "like"
    );
    writer
        .request(
            Method::PUT,
            "/inbox/read",
            Value::Null,
            StatusCode::NO_CONTENT,
        )
        .await;
    assert_eq!(writer.get("/session").await["inboxUnread"], 0);
    let remove = format!("{comments}/{comment}");
    writer
        .request(Method::DELETE, &remove, Value::Null, StatusCode::NOT_FOUND)
        .await;
    reader.delete(&remove).await;
    reader.delete(&like).await;
    reader.delete(&follow).await;
    assert_eq!(writer.get("/inbox").await["items"], json!([]));
    assert_eq!(
        reader.get("/community/shares?view=following").await["items"],
        json!([])
    );
    writer.delete(&url).await;
    assert_eq!(reader.get("/favorites").await["items"], json!([]));
    server.abort();
}

/// Deep links stay useful when later comments push the original beyond one page.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn comment_pagination(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("Count the choices.")]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    byline(&user, "Ari").await;
    let (connection, _, thread) = chat(&user).await;
    user.ask(&thread, &connection, "Where do we start?").await;
    let share = publish(&user, json!({"kind":"conversation","id":thread}), "").await;
    let path = format!("/community/shares/{share}/comments");
    let mut ids = vec![];
    for i in 0..21 {
        ids.push(
            user.create(&path, json!({"body":format!("Observation {i}")}))
                .await,
        );
    }
    let pinned = format!("{path}?focus={}", ids[0]);
    let first = other.get(&pinned).await;
    assert_eq!(first["items"][0]["id"], ids[0]);
    assert_eq!(first["nextOffset"], 20);
    let last = other.get(&format!("{pinned}&offset=20")).await;
    assert_eq!(last["items"].as_array().unwrap().len(), 1);
    assert_eq!(last["items"][0]["id"], ids[1]);
    assert!(last["nextOffset"].is_null());
    server.abort();
}
