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

/// A selection is a standalone snapshot, while replies, summaries and public
/// continuations keep stable references to their own discussion.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn public_discussion(pool: PgPool) {
    let (server, writer, reader) = test_server(&pool, &SequencedHttpClient::new([]), None).await;
    let visitor = guest(&writer);
    let profile = byline(&writer, "River").await;
    for image in [
        "![private](/api/v1/files/325f299e-94d6-44c1-aa55-8d34fbadb91b)",
        r#"<img alt="drawing" src="data:image/png;base64,YQ==">"#,
    ] {
        let rejected = writer
            .request(
                Method::POST,
                "/community/topics",
                json!({"title":"Private image","markdown":image}),
                StatusCode::UNPROCESSABLE_ENTITY,
            )
            .await;
        assert_eq!(rejected["error"]["code"], "private_community_image");
    }
    let note = writer
        .create(
            "/notes",
            json!({"title":"private name","markdown":"Only this. Secret context."}),
        )
        .await;
    let group = writer
        .create(
            "/community/groups",
            json!({"name":"图论","description":"Matching","private":false}),
        )
        .await;
    let topic = writer
        .create(
            "/community/topics",
            json!({"groupId":group,"title":"派单","markdown":"Only this."}),
        )
        .await;
    let path = format!("/community/topics/{topic}");
    let public = visitor.get(&path).await;
    assert_eq!(public["author"], json!({"id":profile,"name":"River"}));
    assert_eq!(public["markdown"], "Only this.");
    assert!(!public.to_string().contains("Secret"));
    assert!(!public.to_string().contains(&writer.id.to_string()));
    assert_eq!(
        visitor.get("/community/groups?q=图论").await["items"][0]["id"],
        group
    );
    assert_eq!(
        visitor.get("/community/people?q=graph").await["items"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    reader.assert_missing(&format!("/notes/{note}")).await;
    let deleted = writer
        .client
        .delete(format!("{}/notes/{note}", writer.api))
        .header(header::IF_MATCH, "1")
        .send()
        .await
        .unwrap();
    assert_eq!(deleted.status(), StatusCode::NO_CONTENT);
    assert_eq!(visitor.get(&path).await["markdown"], "Only this.");
    let follow = format!("/community/people/{profile}/follow");
    reader
        .request(Method::PUT, &follow, Value::Null, StatusCode::NO_CONTENT)
        .await;
    assert_eq!(
        reader.get("/community/topics?following=true").await["items"][0]["id"],
        topic
    );
    reader.delete(&follow).await;
    assert_eq!(
        reader.get("/community/topics?following=true").await["items"],
        json!([])
    );
    let replies = format!("{path}/replies");
    visitor
        .request(
            Method::POST,
            &replies,
            json!({"markdown":"Anonymous"}),
            StatusCode::UNAUTHORIZED,
        )
        .await;
    byline(&reader, "Stone").await;
    reader
        .request(
            Method::POST,
            &replies,
            json!({"markdown":"Join first"}),
            StatusCode::NOT_FOUND,
        )
        .await;
    reader
        .request(
            Method::PUT,
            &format!("/community/groups/{group}/join"),
            Value::Null,
            StatusCode::NO_CONTENT,
        )
        .await;
    let reply = reader
        .create(
            &replies,
            json!({"markdown":"Three slots?","quote":"Only this."}),
        )
        .await;
    writer
        .create(
            &replies,
            json!({"parentId":reply,"quote":"Three slots?","markdown":"Three seats."}),
        )
        .await;
    let linked = reader
        .create(
            "/community/topics",
            json!({"sourceId":topic,"title":"Seats","markdown":"A matching problem"}),
        )
        .await;
    reader
        .request(
            Method::POST,
            &format!("/community/topics/{linked}/replies"),
            json!({"parentId":reply,"markdown":"Wrong root"}),
            StatusCode::NOT_FOUND,
        )
        .await;
    let summary = format!("{path}/summary");
    reader
        .request(
            Method::PUT,
            &summary,
            json!({"version":0,"markdown":"Not an editor"}),
            StatusCode::NOT_FOUND,
        )
        .await;
    writer
        .request(
            Method::PUT,
            &summary,
            json!({"version":0,"markdown":"One seat per slot"}),
            StatusCode::NO_CONTENT,
        )
        .await;
    writer
        .request(
            Method::PUT,
            &summary,
            json!({"version":0,"markdown":"Stale"}),
            StatusCode::CONFLICT,
        )
        .await;
    writer
        .request(
            Method::PUT,
            &summary,
            json!({"version":1,"markdown":"Revised"}),
            StatusCode::NO_CONTENT,
        )
        .await;
    assert_eq!(
        visitor.get(&format!("{path}?version=1")).await["summary"]["markdown"],
        "One seat per slot"
    );
    let latest = visitor.get(&path).await;
    assert_eq!(latest["summary"]["markdown"], "Revised");
    assert_eq!(
        visitor
            .get(&format!("/community/topics?group={group}"))
            .await["items"][0]["preview"],
        "Only this."
    );
    let explanations = visitor.get("/community/topics?explained=true").await;
    assert_eq!(explanations["items"][0]["preview"], "Revised");
    assert_eq!(explanations["items"][0]["version"], 2);
    assert_eq!(latest["history"].as_array().unwrap().len(), 2);
    assert_eq!(latest["links"][0]["id"], linked);
    assert_eq!(latest["replies"][1]["parentId"], reply);
    visitor
        .request(Method::GET, "/inbox", Value::Null, StatusCode::UNAUTHORIZED)
        .await;
    let inbox = reader.get("/inbox").await;
    let messages = inbox["items"].as_array().unwrap();
    assert_eq!(messages.len(), 3);
    assert_eq!(messages[0]["kind"], "explanation");
    assert_eq!(messages[0]["version"], 2);
    assert_eq!(messages[1]["version"], 1);
    assert_eq!(messages[2]["kind"], "reply");
    assert_eq!(messages[2]["preview"], "Three seats.");
    assert_eq!(messages[2]["id"], latest["replies"][1]["id"]);
    assert_eq!(writer.get("/inbox").await["items"][0]["id"], reply);
    assert_eq!(writer.get("/session").await["inboxUnread"], 1);
    let mark = format!("/inbox/{}/read", messages[0]["id"].as_str().unwrap());
    writer
        .request(Method::PUT, &mark, Value::Null, StatusCode::NO_CONTENT)
        .await;
    assert_eq!(reader.get("/session").await["inboxUnread"], 3);
    reader
        .request(Method::PUT, &mark, Value::Null, StatusCode::NO_CONTENT)
        .await;
    assert_eq!(
        reader.get("/inbox?filter=unread").await["items"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(reader.get("/inbox").await["items"][0]["unread"], false);
    assert_eq!(
        reader.get("/inbox?filter=pending").await["items"],
        json!([])
    );
    reader
        .request(Method::DELETE, &path, Value::Null, StatusCode::NOT_FOUND)
        .await;
    reader.delete(&format!("{replies}/{reply}")).await;
    assert_eq!(writer.get("/inbox").await["items"], json!([]));
    let remaining = visitor.get(&path).await;
    assert!(remaining["replies"][0]["markdown"].is_null());
    assert!(remaining["replies"][1]["quote"].is_null());
    assert_eq!(remaining["replies"][1]["markdown"], "Three seats.");
    writer.delete(&path).await;
    assert!(visitor.get(&path).await["markdown"].is_null());
    assert!(visitor.get(&format!("/community/topics/{linked}")).await["source"]["title"].is_null());
    server.abort();
}

/// An invited account cannot browse, read, reply or expose a private backlink
/// until it joins. Removing membership immediately revokes direct links too.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn invitation_and_private_references(pool: PgPool) {
    let (server, owner, other) = test_server(&pool, &SequencedHttpClient::new([]), None).await;
    let visitor = guest(&owner);
    let owner_id = byline(&owner, "A").await;
    let other_id = byline(&other, "B").await;
    let public = owner
        .create(
            "/community/topics",
            json!({"title":"Example","markdown":"Public"}),
        )
        .await;
    let group = owner
        .create(
            "/community/groups",
            json!({"name":"Secret club","description":"Closed","private":true}),
        )
        .await;
    let path = format!("/community/groups/{group}");
    let member = format!("{path}/members/{other_id}");
    let topic = owner
        .create(
            "/community/topics",
            json!({"groupId":group,"title":"Secret","markdown":"Secret notes","sourceId":public}),
        )
        .await;
    let private = format!("/community/topics/{topic}");
    let original = format!("/community/topics/{public}");
    other
        .request(
            Method::PUT,
            &format!("{path}/join"),
            Value::Null,
            StatusCode::NOT_FOUND,
        )
        .await;
    other
        .request(Method::PUT, &member, Value::Null, StatusCode::NOT_FOUND)
        .await;
    owner
        .request(Method::PUT, &member, Value::Null, StatusCode::NO_CONTENT)
        .await;
    assert_eq!(other.get("/community/me").await["groups"], json!([]));
    let inbox = other.get("/inbox?filter=pending").await;
    let invitation = &inbox["items"][0];
    assert_eq!(invitation["kind"], "invitation");
    assert_eq!(invitation["title"], "Secret club");
    assert_eq!(invitation["groupId"], group);
    assert!(!inbox.to_string().contains("Secret notes"));
    assert!(!inbox.to_string().contains("Closed"));
    let offer = format!(
        "/community/invitations/{}",
        invitation["id"].as_str().unwrap()
    );
    owner
        .request(Method::PUT, &offer, Value::Null, StatusCode::NOT_FOUND)
        .await;
    other
        .request(
            Method::PUT,
            "/inbox/read",
            Value::Null,
            StatusCode::NO_CONTENT,
        )
        .await;
    assert_eq!(other.get("/inbox?filter=unread").await["items"], json!([]));
    assert_eq!(
        other.get("/inbox?filter=pending").await["items"][0]["unread"],
        false
    );
    for outsider in [&visitor, &other] {
        outsider.assert_missing(&path).await;
        outsider.assert_missing(&private).await;
        for directory in [
            "/community/groups",
            "/community/topics?q=Secret",
            &format!("/community/topics?group={group}"),
        ] {
            assert_eq!(outsider.get(directory).await["items"], json!([]));
        }
        assert_eq!(outsider.get(&original).await["links"], json!([]));
        assert_eq!(
            outsider.get(&format!("/community/people/{owner_id}")).await["groups"],
            json!([])
        );
    }
    other
        .request(
            Method::POST,
            &format!("{private}/replies"),
            json!({"markdown":"No"}),
            StatusCode::NOT_FOUND,
        )
        .await;
    other
        .request(Method::PUT, &offer, Value::Null, StatusCode::NO_CONTENT)
        .await;
    other
        .request(Method::DELETE, &offer, Value::Null, StatusCode::NOT_FOUND)
        .await;
    assert_eq!(other.get("/inbox").await["items"], json!([]));
    assert_eq!(other.get("/community/me").await["groups"][0]["id"], group);
    assert_eq!(other.get(&original).await["links"][0]["id"], topic);
    assert_eq!(other.get(&private).await["source"]["id"], public);
    let reply = other
        .create(
            &format!("{private}/replies"),
            json!({"markdown":"Member reply"}),
        )
        .await;
    owner
        .create(
            &format!("{private}/replies"),
            json!({"parentId":reply,"markdown":"**Private** response"}),
        )
        .await;
    assert_eq!(
        other.get("/inbox").await["items"][0]["preview"],
        "Private response"
    );
    other
        .request(
            Method::POST,
            "/community/topics",
            json!({"title":"Public","markdown":"No leaks","sourceId":topic}),
            StatusCode::NOT_FOUND,
        )
        .await;
    owner.delete(&member).await;
    other.assert_missing(&private).await;
    assert_eq!(other.get("/inbox").await["items"], json!([]));
    assert_eq!(other.get("/session").await["inboxUnread"], 0);
    assert_eq!(other.get(&original).await["links"], json!([]));
    owner
        .request(Method::PUT, &member, Value::Null, StatusCode::NO_CONTENT)
        .await;
    let renewed = other.get("/inbox?filter=unread").await;
    let next = renewed["items"][0]["id"].as_str().unwrap();
    assert_ne!(invitation["id"], next);
    other
        .request(Method::PUT, &offer, Value::Null, StatusCode::NOT_FOUND)
        .await;
    other
        .delete(&format!("/community/invitations/{next}"))
        .await;
    assert_eq!(other.get("/inbox").await["items"], json!([]));
    other
        .request(
            Method::PUT,
            &format!("{path}/join"),
            Value::Null,
            StatusCode::NOT_FOUND,
        )
        .await;
    owner
        .request(
            Method::DELETE,
            &format!("{path}/members/{owner_id}"),
            Value::Null,
            StatusCode::NOT_FOUND,
        )
        .await;
    server.abort();
}
