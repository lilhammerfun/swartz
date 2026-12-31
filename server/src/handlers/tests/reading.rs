//! Check account-wide reading preferences across sessions.
use super::*;

/// Two sessions share one reader's setting; another account retains the default.
#[sqlx::test]
#[ignore = "requires an isolated PostgreSQL test database"]
async fn reading_preferences_follow_the_account(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("unused")]);
    let (server, reader, other) = test_server(&pool, &model, None).await;
    let origin = reader.api.strip_suffix("/api/v1").unwrap();
    let device = Account::new(&pool, origin, 1).await;
    let path = "/reading-settings";
    assert_eq!(
        reader.get("/session").await["reading"]["themedDiagrams"],
        false
    );
    reader
        .request(
            Method::PUT,
            path,
            json!({"themedDiagrams":true}),
            StatusCode::NO_CONTENT,
        )
        .await;
    assert_eq!(
        device.get("/session").await["reading"]["themedDiagrams"],
        true
    );
    // Axum rejects unknown fields before the handler and returns a plain-text error.
    let invalid = reader
        .client
        .put(format!("{}{path}", reader.api))
        .json(&json!({"themedDiagrams":true,"userId":other.id}))
        .send()
        .await
        .unwrap();
    assert_eq!(invalid.status(), StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        other.get("/session").await["reading"]["themedDiagrams"],
        false
    );
    device
        .request(
            Method::PUT,
            path,
            json!({"themedDiagrams":false}),
            StatusCode::NO_CONTENT,
        )
        .await;
    assert_eq!(
        reader.get("/session").await["reading"]["themedDiagrams"],
        false
    );
    server.abort();
}
