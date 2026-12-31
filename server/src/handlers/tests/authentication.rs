//! Exercise personal and provider-based deployments against the same migrated database.
use super::*;

/// Each call starts a fresh application, including its owner cache and OAuth attempts.
async fn serve(pool: &PgPool, personal: bool) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let mut config = Config::test(&origin);
    config.single_user = personal;
    config.github = None;
    if !personal {
        config.google = Some(crate::config::OAuth {
            client_id: "fixture".into(),
            client_secret: "fixture".into(),
            redirect_uri: format!("{origin}/api/v1/auth/google/callback"),
        });
    }
    let state = crate::state(config, pool.clone()).unwrap();
    let server = tokio::spawn(async move {
        axum::serve(listener, crate::router(state)).await.unwrap();
    });
    (origin, server)
}

/// A private deployment never borrows an existing account, even with a valid cookie.
/// Restarting must reopen the local project, while normal mode still requires login.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn personal_workspace(pool: PgPool) {
    let (origin, server) = serve(&pool, true).await;
    let previous = Account::new(&pool, &origin, 1).await;
    let browser = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap();
    let entry = browser.get(&origin).send().await.unwrap();
    assert_eq!(entry.headers()[header::LOCATION], "/chat/");
    let profile = previous.get("/session").await;
    assert_ne!(profile["id"], previous.id.to_string());
    assert_eq!(profile["identities"][0]["provider"], "local");
    assert_eq!(
        previous.get("/auth/methods").await,
        json!({"github":false,"google":false,"email":false})
    );
    previous.assert_missing("/auth/github/start").await;
    previous
        .request(
            Method::POST,
            "/auth/logout",
            Value::Null,
            StatusCode::NOT_FOUND,
        )
        .await;
    let url = format!("{origin}/api/v1");
    assert_eq!(
        browser
            .get(format!("{url}/session"))
            .header(header::HOST, "example.org")
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        browser
            .post(format!("{url}/projects"))
            .header(header::ORIGIN, "https://example.org")
            .json(&json!({"title":"blocked"}))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let project = previous
        .create("/projects", json!({"title":"Private"}))
        .await;
    server.abort();

    let (origin, server) = serve(&pool, true).await;
    let url = format!("{origin}/api/v1");
    let restored: Value = browser
        .get(format!("{url}/session"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(profile["id"], restored["id"]);
    let projects: Value = browser
        .get(format!("{url}/projects"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(projects["items"][0]["id"], project);
    server.abort();

    let (origin, server) = serve(&pool, false).await;
    let url = format!("{origin}/api/v1");
    assert_eq!(
        browser
            .get(format!("{url}/session"))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let methods: Value = browser
        .get(format!("{url}/auth/methods"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(methods, json!({"github":false,"google":true,"email":false}));
    assert_eq!(
        browser
            .get(format!("{url}/auth/github/start"))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    let redirect = browser
        .get(format!("{url}/auth/google/start"))
        .send()
        .await
        .unwrap();
    assert!(
        redirect.headers()[header::LOCATION]
            .to_str()
            .unwrap()
            .starts_with("https://accounts.google.com/")
    );
    let original = Account::new(&pool, &origin, 1).await;
    assert_eq!(previous.id, original.id);
    assert_eq!(original.get("/projects").await["items"], json!([]));
    server.abort();
}
