//! Check account web credentials and the tools exposed to the model.
use super::*;

/// Inspect actual provider payloads without making a paid search request.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn hosted_search(pool: PgPool) {
    let model = SequencedHttpClient::new(
        (0..4).map(|_| MockHttpResponse::ErrorResponse(StatusCode::UNAUTHORIZED, "fixture".into())),
    );
    let (server, user, _) = test_server(&pool, &model, None).await;
    enable_model_search(&user).await;
    let project = user
        .create("/projects", json!({"title":"Search","background":""}))
        .await;
    for (provider, kind, model_id) in [
        ("openai", "web_search", "gpt-6.2-astra"),
        ("anthropic", "web_search_20250305", "claude-sonnet-4-6"),
        ("xai", "web_search", "grok-4.7"),
        ("gcp.gemini", "googleSearch", "gemini-3.5-flash"),
    ] {
        let id = user
            .create(
                "/model-connections",
                json!({"providerId":provider,"apiKey":"fixture"}),
            )
            .await;
        let caps = user
            .get(&format!("/model-connections/{id}/capabilities"))
            .await;
        assert_eq!(caps["webConnection"]["provider"], "native");
        assert!(
            caps["tools"]
                .as_array()
                .unwrap()
                .contains(&json!("web_fetch"))
        );
        let thread = user.create("/threads", json!({"projectId":project})).await;
        let runs = format!("/threads/{thread}/runs");
        let run = user.request(Method::POST,&runs,json!({"requestKey":Uuid::new_v4(),"connectionId":id,"modelId":model_id,"text":"Research this"}),StatusCode::ACCEPTED).await;
        user.events(&format!("{runs}/{}", run["id"].as_str().unwrap()))
            .await
            .text()
            .await
            .unwrap();
        let body: Value = serde_json::from_slice(&model.requests().last().unwrap().body).unwrap();
        let tools = body["tools"].as_array().unwrap();
        assert!(
            tools
                .iter()
                .any(|tool| tool["type"] == kind || tool.get(kind).is_some()),
            "{provider} {tools:?}"
        );
        assert!(body["tools"].to_string().contains("web_fetch"));
        assert!(
            !tools
                .iter()
                .any(|tool| tool["name"] == "web_search" && tool["type"] == "function")
        );
    }
    server.abort();
}

/// Web access is account scoped and an explicitly pinned connection cannot be silently replaced.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn personal_web_settings(pool: PgPool) {
    let model = SequencedHttpClient::new([answer("Ready")]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    let key = "fixture-search-1234";
    let deepseek = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"model-one"}),
        )
        .await;
    let second = user
        .create(
            "/model-connections",
            json!({"providerId":"deepseek","apiKey":"model-two"}),
        )
        .await;
    let groq = user
        .create(
            "/model-connections",
            json!({"providerId":"groq","apiKey":"other-model"}),
        )
        .await;
    let settings = "/web-settings";
    let model_caps = format!("/model-connections/{groq}/capabilities");
    let ds_caps = format!("/model-connections/{deepseek}/capabilities");
    assert!(user.get(&ds_caps).await["webConnection"].is_null());

    // Simulate the preceding release having pinned a different DeepSeek key.
    // Neither provider may inherit that choice. The first explicit selection
    // must also clear the pin for a server rolling back to the prior release.
    sqlx::query("INSERT INTO swartz.web_settings(owner_id,deepseek_connection_id) VALUES($1,$2)")
        .bind(user.id)
        .bind(second.parse::<Uuid>().unwrap())
        .execute(&pool)
        .await
        .unwrap();
    assert!(user.get(settings).await["selected"].is_null());
    assert!(user.get(&ds_caps).await["webConnection"].is_null());
    assert!(user.get(&model_caps).await["webConnection"].is_null());
    enable_model_search(&user).await;
    let pin: Option<Uuid> = sqlx::query_scalar(
        "SELECT deepseek_connection_id FROM swartz.web_settings WHERE owner_id=$1",
    )
    .bind(user.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(pin.is_none());
    assert_eq!(
        user.get(settings).await["selected"],
        json!({"provider":"model"})
    );
    assert_eq!(
        user.get(&ds_caps).await["webConnection"],
        json!({"provider":"deepseek","connectionId":deepseek})
    );
    let caps = user.get(&model_caps).await;
    assert!(caps["webConnection"].is_null());
    let model_id = caps["models"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["tools"] == true)
        .unwrap()["id"]
        .clone();
    let project = user
        .create("/projects", json!({"title":"Study","background":""}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{thread}/runs");
    let mut input = json!({"requestKey":Uuid::new_v4(),"connectionId":groq,"modelId":model_id,
        "text":"Research this topic","options":{"web":true}});
    let error = user
        .request(
            Method::POST,
            &runs,
            input.clone(),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(error["error"]["code"], "web_unavailable");
    // A second model key cannot be pinned as an external search service.
    let response = user
        .client
        .put(format!("{}{settings}", user.api))
        .json(&json!({"provider":"deepseek","connectionId":second}))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(
        user.get(settings).await["selected"],
        json!({"provider":"model"})
    );
    user.request(
        Method::PUT,
        settings,
        json!({"provider":"tavily"}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    user.request(
        Method::PUT,
        settings,
        json!({"provider":"tavily","apiKey":key}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let saved = user.get(settings).await;
    assert_eq!(saved["tavilyKeySuffix"], "1234");
    assert_eq!(saved["selected"]["provider"], "tavily");
    assert!(!saved.to_string().contains(key));
    assert_eq!(
        other.get(settings).await,
        json!({"selected":null,"tavilyKeySuffix":null})
    );
    assert_eq!(
        user.get(&model_caps).await["webConnection"],
        saved["selected"]
    );
    assert_eq!(user.get(&ds_caps).await["webConnection"], saved["selected"]);
    let encrypted: Vec<u8> =
        sqlx::query_scalar("SELECT encrypted_tavily_key FROM swartz.web_settings")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(
        !encrypted
            .windows(key.len())
            .any(|bytes| bytes == key.as_bytes())
    );
    input["options"]["webConnection"] = saved["selected"].clone();
    enable_model_search(&user).await;
    assert!(user.get(&model_caps).await["webConnection"].is_null());
    assert_eq!(
        user.get(&ds_caps).await["webConnection"]["connectionId"],
        deepseek
    );
    let stale = user
        .request(
            Method::POST,
            &runs,
            input.clone(),
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(stale["error"]["code"], "web_unavailable");
    user.request(
        Method::PUT,
        settings,
        json!({"provider":"tavily"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    let accepted = user
        .request(Method::POST, &runs, input, StatusCode::ACCEPTED)
        .await;
    let result = user
        .completed(&format!("{runs}/{}", accepted["id"].as_str().unwrap()))
        .await;
    assert!(!result.to_string().contains(key));
    let snapshot: Value = sqlx::query_scalar("SELECT request_snapshot FROM swartz.runs")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(snapshot["options"]["webConnection"], saved["selected"]);
    assert!(!snapshot.to_string().contains(key));
    user.request(
        Method::PUT,
        settings,
        json!({"provider":"none"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert!(user.get(&ds_caps).await["webConnection"].is_null());
    assert!(user.get(&model_caps).await["webConnection"].is_null());
    enable_model_search(&user).await;
    user.delete("/web-settings/tavily").await;
    assert_eq!(
        user.get(settings).await,
        json!({"selected":{"provider":"model"},"tavilyKeySuffix":null})
    );
    user.delete(&format!("/model-connections/{second}")).await;
    assert!(user.get(&model_caps).await["webConnection"].is_null());
    server.abort();
}
