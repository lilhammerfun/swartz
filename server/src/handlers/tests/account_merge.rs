//! Verify transfers through the authenticated API using the existing chat and model fixtures.
use super::*;
use crate::services::{auth::Completion, connections};

/// Use the only session seeded for this account, in place of a real issuer redirect.
async fn session(pool: &PgPool, user: &Account) -> Vec<u8> {
    sqlx::query_scalar("SELECT token_hash FROM swartz.auth_sessions WHERE user_id=$1")
        .bind(user.id)
        .fetch_one(pool)
        .await
        .unwrap()
}

/// A Google proof with a stable subject independent of its visible label.
fn google() -> Identity {
    Identity::Google {
        subject: "private-google-subject".into(),
        email: "learner@example.org".into(),
        avatar_url: None,
    }
}

/// Consolidating two bylines preserves private membership, topic links, and external
/// followers. A pair of subscriptions between the merged accounts must disappear.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn community_byline_merge(pool: PgPool) {
    let (server, source, current) = test_server(&pool, &SequencedHttpClient::new([]), None).await;
    let reader = Account::new(&pool, current.api.trim_end_matches("/api/v1"), 3).await;
    let first = super::community::byline(&source, "First").await;
    let retained = super::community::byline(&current, "Retained").await;
    super::community::byline(&reader, "Reader").await;
    let club = reader
        .create(
            "/community/groups",
            json!({"name":"Rust","description":"","private":true}),
        )
        .await;
    reader
        .request(
            Method::PUT,
            &format!("/community/groups/{club}/members/{first}"),
            Value::Null,
            StatusCode::NO_CONTENT,
        )
        .await;
    source
        .request(
            Method::PUT,
            "/inbox/read",
            Value::Null,
            StatusCode::NO_CONTENT,
        )
        .await;
    for (account, profile) in [
        (&current, &first),
        (&source, &retained),
        (&reader, &first),
        (&reader, &retained),
    ] {
        account
            .request(
                Method::PUT,
                &format!("/community/people/{profile}/follow"),
                Value::Null,
                StatusCode::NO_CONTENT,
            )
            .await;
    }
    let group = source
        .create(
            "/community/groups",
            json!({"name":"Geometry","description":"","private":true}),
        )
        .await;
    source
        .request(
            Method::PUT,
            &format!("/community/groups/{group}/members/{retained}"),
            Value::Null,
            StatusCode::NO_CONTENT,
        )
        .await;
    let id = source
        .create(
            "/community/topics",
            json!({"title":"Area","markdown":"A triangle","groupId":group}),
        )
        .await;
    let path = format!("/community/topics/{id}");
    source
        .create(
            &format!("{path}/replies"),
            json!({"markdown":"Which height?"}),
        )
        .await;
    source
        .request(
            Method::PUT,
            &format!("{path}/summary"),
            json!({"version":0,"markdown":"A perpendicular."}),
            StatusCode::NO_CONTENT,
        )
        .await;
    auth::link(&pool, &session(&pool, &source).await, &google())
        .await
        .unwrap();
    assert!(matches!(
        auth::link(&pool, &session(&pool, &current).await, &google())
            .await
            .unwrap(),
        Completion::MergeRequired
    ));
    let review = current.get("/auth/merge").await;
    assert_eq!(review["current"]["communityName"], "Retained");
    assert_eq!(review["other"]["communityName"], "First");
    current
        .request(
            Method::POST,
            "/auth/merge",
            json!({"id":review["id"]}),
            StatusCode::OK,
        )
        .await;
    let mine = current.get("/community/me").await;
    assert_eq!(mine["following"], json!([]));
    assert_eq!(mine["groups"].as_array().unwrap().len(), 1);
    let inbox = current.get("/inbox").await;
    assert_eq!(inbox["items"].as_array().unwrap().len(), 1);
    assert_eq!(inbox["items"][0]["groupId"], club);
    assert_eq!(inbox["items"][0]["unread"], false);
    assert_eq!(mine["groups"][0]["ownerId"], retained);
    let topic = current.get(&path).await;
    assert_eq!(topic["author"]["id"], retained);
    assert_eq!(topic["replies"][0]["author"]["id"], retained);
    assert_eq!(topic["history"][0]["author"]["id"], retained);
    assert_eq!(
        reader.get("/community/me").await["following"],
        json!([{"id":retained,"name":"Retained"}])
    );
    reader.assert_missing(&path).await;
    server.abort();
}

/// An older workspace contains real chats, a branch, a credential and a notebook.
/// Both provider logins must reach the retained profile and can continue the same chat.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn merge_and_continue(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("A circle has a radius."),
        answer("Twice its radius."),
    ]);
    let (server, source, current) = test_server(&pool, &model, None).await;
    let hash = session(&pool, &current).await;
    let source_hash = session(&pool, &source).await;
    auth::link(&pool, &source_hash, &google()).await.unwrap();
    let connection = source
        .create(
            "/model-connections",
            json!({"providerId":"groq","apiKey":"fixture-only"}),
        )
        .await;
    source
        .request(
            Method::PUT,
            "/web-settings",
            json!({"provider":"tavily","apiKey":"search-fixture"}),
            StatusCode::NO_CONTENT,
        )
        .await;
    let default_connection = current
        .create(
            "/model-connections",
            json!({"providerId":"groq","apiKey":"own-connection"}),
        )
        .await;
    let own = current
        .create("/projects", json!({"title":"Geometry"}))
        .await;
    let project = source
        .create("/projects", json!({"title":"Geometry"}))
        .await;
    let root = source
        .create("/threads", json!({"projectId":project}))
        .await;
    super::textbooks::approve_course(&pool, &source, &project, &root, json!({
        "goal":"Explain shapes", "plan":{"overview":"Geometry","nodes":[{"title":"Shapes","depth":0,"markdown":""}]}
    })).await;
    super::textbooks::published_course(&pool, &source, &project, "Geometry", "Shapes.", |_| {})
        .await;
    let first = source.ask(&root, &connection, "What is a circle?").await;
    let child = source
        .create(
            &format!("/threads/{root}/branches"),
            json!({"sourceMessageId":first["resultMessageId"],"selectedText":"a radius"}),
        )
        .await;
    let note = source
        .create(
            "/notes",
            json!({"projectId":project,"title":"Units","markdown":"Private content"}),
        )
        .await;
    let path = format!("/notes/{note}");
    let original = source.get(&path).await;
    let history = source.get(&format!("/threads/{root}/messages")).await;
    let deleted = source
        .create(
            "/notes",
            json!({"projectId":project,"title":"Deleted","markdown":"Draft"}),
        )
        .await;
    sqlx::query("UPDATE swartz.notes SET deleted_at=now() WHERE id=$1")
        .bind(deleted.parse::<Uuid>().unwrap())
        .execute(&pool)
        .await
        .unwrap();
    // Complete the automatic task before transferring ownership.
    let job = super::textbooks::claim_after_idle(&pool)
        .await
        .unwrap()
        .unwrap();
    let base = storage::textbooks::jobs::base(&pool, &job).await.unwrap();
    storage::textbooks::jobs::finish(
        &pool,
        &job,
        &base,
        crate::models::textbook::Change::Unchanged,
        vec![],
        &[],
    )
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO swartz.approval_decisions(request_id,run_id,user_id,subject,decision)
        VALUES(gen_random_uuid(),$1,$2,'learning','approve')",
    )
    .bind(first["id"].as_str().unwrap().parse::<Uuid>().unwrap())
    .bind(source.id)
    .execute(&pool)
    .await
    .unwrap();

    assert!(matches!(
        auth::link(&pool, &hash, &google()).await.unwrap(),
        Completion::MergeRequired
    ));
    let review = current.get("/auth/merge").await;
    assert_eq!(review["current"]["projects"], 1);
    assert_eq!(review["other"]["projects"], 1);
    assert_eq!(review["other"]["chats"], 1);
    assert_eq!(review["other"]["notes"], 1);
    assert_eq!(review["other"]["textbooks"], 1);
    assert_eq!(review["other"]["connections"], 1);
    assert_eq!(review["other"]["hasTavily"], true);
    assert_eq!(
        review["other"]["identities"][1]["label"],
        "learner@example.org"
    );
    for private in [
        "credentials",
        &connection,
        "private-google-subject",
        "fixture-only",
        "Private content",
        "search-fixture",
    ] {
        assert!(!review.to_string().contains(private));
    }
    current.assert_missing(&path).await;
    let body = json!({"id":review["id"]});
    source
        .request(
            Method::GET,
            "/auth/merge",
            Value::Null,
            StatusCode::CONFLICT,
        )
        .await;
    source
        .request(
            Method::POST,
            "/auth/merge",
            body.clone(),
            StatusCode::CONFLICT,
        )
        .await;
    let forged = current
        .client
        .post(format!("{}/auth/merge", current.api))
        .json(&json!({"id":review["id"],"source":current.id}))
        .send()
        .await
        .unwrap();
    assert_eq!(forged.status(), StatusCode::UNPROCESSABLE_ENTITY);
    current
        .request(Method::POST, "/auth/merge", body.clone(), StatusCode::OK)
        .await;
    current
        .request(Method::POST, "/auth/merge", body, StatusCode::CONFLICT)
        .await;
    source
        .request(
            Method::GET,
            "/session",
            Value::Null,
            StatusCode::UNAUTHORIZED,
        )
        .await;
    let profile = current.get("/session").await;
    assert_eq!(profile["login"], "student-2");
    assert_eq!(profile["identities"].as_array().unwrap().len(), 3);
    assert_eq!(
        storage::auth::upsert(&pool, &google()).await.unwrap(),
        current.id
    );
    let signed_in = Account::new(&pool, current.api.trim_end_matches("/api/v1"), 1).await;
    assert_eq!(signed_in.id, current.id);
    assert_eq!(signed_in.get("/session").await["displayName"], "student-2");
    let connections = current.get("/model-connections").await;
    assert_eq!(connections["items"][0]["id"], default_connection);
    assert_eq!(connections["items"][1]["id"], connection);
    assert_eq!(signed_in.get(&path).await, original);
    current.assert_missing(&format!("/notes/{deleted}")).await;
    let projects = storage::projects::list(&pool, current.id).await.unwrap();
    assert_eq!(projects.len(), 2);
    assert!(projects.iter().any(|p| p.id.to_string() == own));
    assert_eq!(
        current.get(&format!("/threads/{root}/messages")).await,
        history
    );
    assert_eq!(
        current
            .get(&format!("/projects/{project}/textbook/status"))
            .await["edition"],
        "0.1.0"
    );
    let approver: Uuid = sqlx::query_scalar("SELECT user_id FROM swartz.approval_decisions")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(approver, current.id);
    let web = current.get("/web-settings").await;
    assert_eq!(web["tavilyKeySuffix"], "ture");
    assert!(web["selected"].is_null());
    current
        .request(
            Method::PUT,
            "/web-settings",
            json!({"provider":"tavily"}),
            StatusCode::NO_CONTENT,
        )
        .await;
    let (key_id, sealed): (Uuid, Vec<u8>) = sqlx::query_as(
        "SELECT tavily_id,encrypted_tavily_key FROM swartz.web_settings WHERE owner_id=$1",
    )
    .bind(current.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        connections::open(&[7; 32], current.id, key_id, &sealed).unwrap(),
        "search-fixture"
    );
    assert!(connections::open(&[7; 32], source.id, key_id, &sealed).is_err());
    signed_in
        .ask(&child, &connection, "What is the diameter?")
        .await;
    server.abort();
}

/// Cancelling, refreshing in another tab or changing access must not transfer either account.
/// A failed credential rewrite rolls back session revocation and the one-time review.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn review_and_rollback(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("Unused")]);
    let (server, current, source) = test_server(&pool, &model, None).await;
    let hash = session(&pool, &current).await;
    let other = session(&pool, &source).await;
    auth::link(&pool, &other, &google()).await.unwrap();
    let endpoint = "/auth/merge";
    let review = async || {
        assert!(matches!(
            auth::link(&pool, &hash, &google()).await.unwrap(),
            Completion::MergeRequired
        ));
        json!({"id":current.get(endpoint).await["id"]})
    };
    let first = review().await;
    current
        .request(
            Method::DELETE,
            endpoint,
            first.clone(),
            StatusCode::NO_CONTENT,
        )
        .await;
    current
        .request(Method::POST, endpoint, first, StatusCode::CONFLICT)
        .await;
    let previous = review().await;
    let latest = review().await;
    current
        .request(
            Method::DELETE,
            endpoint,
            previous.clone(),
            StatusCode::NO_CONTENT,
        )
        .await;
    current
        .request(Method::POST, endpoint, previous, StatusCode::CONFLICT)
        .await;
    auth::link(&pool, &other, &Identity::Email("added@example.org".into()))
        .await
        .unwrap();
    assert_eq!(
        current
            .request(Method::POST, endpoint, latest, StatusCode::CONFLICT)
            .await["error"]["code"],
        "merge_changed"
    );
    let expired = review().await;
    sqlx::query("UPDATE swartz.account_merge_requests SET expires_at=now()")
        .execute(&pool)
        .await
        .unwrap();
    current
        .request(Method::POST, endpoint, expired, StatusCode::CONFLICT)
        .await;
    let id = source
        .create(
            "/model-connections",
            json!({"providerId":"groq","apiKey":"fixture-only"}),
        )
        .await
        .parse::<Uuid>()
        .unwrap();
    let original = storage::connections::credential(&pool, source.id, id)
        .await
        .unwrap()
        .encrypted_api_key;
    for (account, key) in [(&current, "retained-key"), (&source, "discarded-search")] {
        account
            .request(
                Method::PUT,
                "/web-settings",
                json!({"provider":"tavily","apiKey":key}),
                StatusCode::NO_CONTENT,
            )
            .await;
    }
    // A replacement in the same slot must not be silently discarded under an old review.
    let before_rotation = review().await;
    source
        .request(
            Method::PUT,
            "/web-settings",
            json!({"provider":"tavily","apiKey":"rotated-search"}),
            StatusCode::NO_CONTENT,
        )
        .await;
    assert_eq!(
        current
            .request(
                Method::POST,
                endpoint,
                before_rotation,
                StatusCode::CONFLICT
            )
            .await["error"]["code"],
        "merge_changed"
    );
    let decision = review().await;
    sqlx::query("UPDATE swartz.model_connections SET encrypted_api_key='bad' WHERE id=$1")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    current
        .request(
            Method::POST,
            endpoint,
            decision.clone(),
            StatusCode::SERVICE_UNAVAILABLE,
        )
        .await;
    assert_eq!(source.get("/session").await["id"], json!(source.id));
    assert_eq!(current.get(endpoint).await["id"], decision["id"]);
    assert_eq!(
        storage::auth::upsert(&pool, &google()).await.unwrap(),
        source.id
    );
    sqlx::query("UPDATE swartz.model_connections SET encrypted_api_key=$2 WHERE id=$1")
        .bind(id)
        .bind(original)
        .execute(&pool)
        .await
        .unwrap();
    let post = || {
        current
            .client
            .post(format!("{}{endpoint}", current.api))
            .json(&decision)
            .send()
    };
    let (a, b) = tokio::join!(post(), post());
    let mut statuses = [a.unwrap().status(), b.unwrap().status()];
    statuses.sort();
    assert_eq!(statuses, [StatusCode::OK, StatusCode::CONFLICT]);
    assert_eq!(
        current.get("/web-settings").await["tavilyKeySuffix"],
        "-key"
    );
    assert_eq!(
        storage::auth::upsert(&pool, &google()).await.unwrap(),
        current.id
    );
    server.abort();
}

/// In-flight work keeps its original user and credentials until it finishes.
/// A second confirmation can use the same review if the displayed counts did not change.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn finish_work_before_merge(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("Existing answer")]);
    let (server, current, source) = test_server(&pool, &model, None).await;
    let hash = session(&pool, &current).await;
    let other = session(&pool, &source).await;
    auth::link(&pool, &other, &google()).await.unwrap();
    let project = source
        .create("/projects", json!({"title":"Geometry"}))
        .await;
    let thread = source
        .create("/threads", json!({"projectId":project}))
        .await;
    let connection = source
        .create(
            "/model-connections",
            json!({"providerId":"groq","apiKey":"fixture-only"}),
        )
        .await;
    super::textbooks::approve_course(&pool, &source, &project, &thread, json!({
        "goal":"Explain shapes", "plan":{"overview":"Geometry","nodes":[{"title":"Shapes","depth":0,"markdown":""}]}
    })).await;
    super::textbooks::published_course(&pool, &source, &project, "Geometry", "Shapes.", |_| {})
        .await;
    auth::link(&pool, &hash, &google()).await.unwrap();
    let body = json!({"id":current.get("/auth/merge").await["id"]});
    let assert_busy = async || {
        let failure = current
            .request(
                Method::POST,
                "/auth/merge",
                body.clone(),
                StatusCode::CONFLICT,
            )
            .await;
        assert_eq!(failure["error"]["code"], "merge_busy");
        assert_eq!(source.get("/session").await["id"], json!(source.id));
    };
    let paused = pause_execution(&pool).await;
    let run = source
        .submit(&thread, &connection, "What is a triangle?")
        .await;
    assert_busy().await;
    paused.rollback().await.unwrap();
    source.completed(&run).await;
    // The successful exchange itself now queues the author.
    assert_busy().await;
    let job = super::textbooks::claim_after_idle(&pool)
        .await
        .unwrap()
        .unwrap();
    assert_busy().await;
    storage::textbooks::jobs::fail(&pool, job.id, "test")
        .await
        .unwrap();
    current
        .request(Method::POST, "/auth/merge", body, StatusCode::OK)
        .await;
    assert_eq!(current.get(&run).await["status"], "succeeded");
    server.abort();
}

/// Opposing reviews can never each consume the other's workspace. A fresh login
/// with either issuer must resolve the same surviving user after the race.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn reciprocal_merges(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("Unused")]);
    let (server, a, b) = test_server(&pool, &model, None).await;
    let email = Identity::Email("a@example.org".into());
    let (sa, sb) = (session(&pool, &a).await, session(&pool, &b).await);
    auth::link(&pool, &sa, &email).await.unwrap();
    auth::link(&pool, &sb, &google()).await.unwrap();
    auth::link(&pool, &sa, &google()).await.unwrap();
    auth::link(&pool, &sb, &email).await.unwrap();
    let request = async |account: &Account| {
        let id = account.get("/auth/merge").await;
        account
            .client
            .post(format!("{}/auth/merge", account.api))
            .json(&json!({"id":id["id"]}))
    };
    let (one, two) = tokio::join!(request(&a), request(&b));
    let (one, two) = tokio::join!(one.send(), two.send());
    let mut statuses = [one.unwrap().status(), two.unwrap().status()];
    statuses.sort();
    assert_eq!(statuses, [StatusCode::OK, StatusCode::CONFLICT]);
    let owner = storage::auth::upsert(&pool, &email).await.unwrap();
    assert_eq!(
        storage::auth::upsert(&pool, &google()).await.unwrap(),
        owner
    );
    let profile = storage::auth::user(&pool, owner).await.unwrap();
    assert_eq!(profile["identities"].as_array().unwrap().len(), 4);
    server.abort();
}
