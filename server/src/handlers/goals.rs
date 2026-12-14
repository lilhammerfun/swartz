//! Read-only goal views for the signed-in project owner.
use crate::{
    AppState,
    middleware::User,
    models::{Result, goals::GoalRevision},
    storage::goals,
};
use axum::{
    Json,
    extract::{Path, State},
    routing::get,
};
use serde_json::{Value, json};
use uuid::Uuid;

/// Return JSON null when the owner has not set a goal.
async fn current(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Option<GoalRevision>>> {
    Ok(Json(goals::current(&s.pool, user, id).await?))
}

/// Show revision metadata including the current version.
async fn history(
    State(s): State<AppState>,
    User(user): User,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>> {
    Ok(Json(
        json!({"items": goals::history(&s.pool, user, id).await?}),
    ))
}

/// Open one snapshot without changing which goal is current.
async fn revision(
    State(s): State<AppState>,
    User(user): User,
    Path((id, version)): Path<(Uuid, i64)>,
) -> Result<Json<GoalRevision>> {
    Ok(Json(goals::revision(&s.pool, user, id, version).await?))
}

/// Register only reads under the project's stable identity.
pub(super) fn router() -> axum::Router<AppState> {
    axum::Router::new()
        .route("/projects/{id}/goal", get(current))
        .route("/projects/{id}/goal/revisions", get(history))
        .route("/projects/{id}/goal/revisions/{version}", get(revision))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        config::Config,
        models::{Error, identity::Identity},
        services::auth,
        storage,
    };
    use reqwest::{Client, Method, StatusCode, header};

    /// Create an isolated account and cookie for the real session extractor.
    async fn account(pool: &sqlx::PgPool, id: i64) -> (Uuid, String) {
        let owner = storage::auth::upsert(
            pool,
            &Identity::GitHub {
                id,
                login: format!("student-{id}"),
                name: None,
            },
        )
        .await
        .unwrap();
        let token = auth::token();
        storage::auth::create_session(pool, owner, &auth::digest(&token))
            .await
            .unwrap();
        (owner, format!("swartz_session={token}"))
    }

    /// Exercise the same project lock and revision append used by approved batches.
    async fn append(
        pool: &sqlx::PgPool,
        user: Uuid,
        id: Uuid,
        version: Option<i64>,
        markdown: &str,
    ) -> Result<GoalRevision> {
        let mut tx = pool.begin().await?;
        storage::learning::lock(&mut tx, user, id).await?;
        let result = goals::append(&mut tx, id, version, markdown).await?;
        tx.commit().await?;
        Ok(result)
    }

    /// Exercise real migrations, concurrent initial writes and authenticated read-only HTTP views.
    #[sqlx::test]
    #[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
    async fn goal_revisions(pool: sqlx::PgPool) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let state = crate::state(Config::test(&origin), pool.clone()).unwrap();
        let server = tokio::spawn(async move {
            axum::serve(listener, crate::router(state)).await.unwrap();
        });
        let (owner, cookie) = account(&pool, 1).await;
        let (other, stranger) = account(&pool, 2).await;
        let id = storage::projects::create(&pool, owner, "Learning", "")
            .await
            .unwrap()
            .id;
        let project = format!("{origin}/api/v1/projects/{id}");
        let goal = format!("{project}/goal");
        let history = format!("{goal}/revisions");
        let first = format!("{history}/1");
        let client = Client::builder().no_proxy().build().unwrap();
        let get = async |url: &str| {
            client
                .get(url)
                .header(header::COOKIE, &cookie)
                .send()
                .await
                .unwrap()
                .error_for_status()
                .unwrap()
                .json::<Value>()
                .await
                .unwrap()
        };
        assert_eq!(get(&goal).await, Value::Null);
        assert_eq!(get(&history).await, json!({"items":[]}));
        assert!(matches!(
            append(&pool, other, id, None, "private").await,
            Err(Error::NotFound)
        ));
        let (a, b) = tokio::join!(
            append(&pool, owner, id, None, "  # Learn Rust\n"),
            append(&pool, owner, id, None, "Try **SQL**\n"),
        );
        let original = match (a, b) {
            (Ok(goal), Err(Error::VersionConflict(_)))
            | (Err(Error::VersionConflict(_)), Ok(goal)) => goal,
            _ => panic!("exactly one initial write must succeed"),
        };
        assert_eq!(get(&goal).await, json!(original));
        assert_eq!(
            append(&pool, owner, id, Some(1), &original.markdown)
                .await
                .unwrap()
                .version,
            1
        );
        append(&pool, owner, id, Some(1), "New goal").await.unwrap();
        assert!(matches!(
            append(&pool, owner, id, Some(1), "New goal").await,
            Err(Error::VersionConflict(_))
        ));
        assert_eq!(get(&first).await, json!(original));
        assert_eq!(get(&goal).await["version"], 2);
        let restored = append(&pool, owner, id, Some(2), &original.markdown)
            .await
            .unwrap();
        assert_eq!(restored.version, 3);
        assert_eq!(get(&goal).await, json!(restored));
        assert_eq!(get(&first).await, json!(original));
        let list = get(&history).await;
        let items = list["items"].as_array().unwrap();
        assert_eq!(
            items
                .iter()
                .map(|v| v["version"].as_i64().unwrap())
                .collect::<Vec<_>>(),
            [3, 2, 1]
        );
        assert!(items.iter().all(|v| v.get("markdown").is_none()));
        let status = async |method: Method, url: &str, session: &str| {
            client
                .request(method, url)
                .header(header::ORIGIN, &origin)
                .header(header::COOKIE, session)
                .send()
                .await
                .unwrap()
                .status()
        };
        assert_eq!(
            status(Method::GET, &format!("{history}/4"), &cookie).await,
            StatusCode::NOT_FOUND
        );
        for url in [&goal, &history, &first] {
            assert_eq!(
                client.get(url).send().await.unwrap().status(),
                StatusCode::UNAUTHORIZED
            );
            assert_eq!(
                status(Method::GET, url, &stranger).await,
                StatusCode::NOT_FOUND
            );
            for method in [Method::POST, Method::PUT, Method::PATCH, Method::DELETE] {
                assert_eq!(
                    status(method, url, &cookie).await,
                    StatusCode::METHOD_NOT_ALLOWED
                );
            }
        }
        assert_eq!(
            status(Method::DELETE, &project, &cookie).await,
            StatusCode::NO_CONTENT
        );
        for url in [&goal, &history, &first] {
            assert_eq!(
                status(Method::GET, url, &cookie).await,
                StatusCode::NOT_FOUND
            );
        }
        assert!(matches!(
            append(&pool, owner, id, Some(3), "deleted").await,
            Err(Error::NotFound)
        ));
        server.abort();
    }
}
