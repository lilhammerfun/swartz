//! Exercise model selection and provider connections through authenticated chat.
use super::*;

/// Refresh an existing connection, then use its new tools and reasoning settings in a real run.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn refreshed_model_in_chat(pool: PgPool) {
    let event = json!({"type":"response.completed","sequence_number":1,"response":{
        "id":"resp_1","object":"response","created_at":0,"status":"completed","model":"gpt-fixture","tools":[],
        "usage":{"input_tokens":240,"output_tokens":10,"total_tokens":250},
        "output":[{"type":"message","id":"msg_1","role":"assistant","status":"completed",
        "content":[{"type":"output_text","text":"Hi","annotations":[]}]}]
    }});
    let model = SequencedHttpClient::new([MockHttpResponse::success_typed(
        format!("event: response.completed\ndata: {event}\n\n"),
        "text/event-stream",
    )]);
    let (server, user, _, state) = server_with_state(&pool, &model, None, None).await;
    let catalog = state.catalog;
    let id = user
        .create(
            "/model-connections",
            json!({"providerId":"openai","apiKey":"fixture"}),
        )
        .await;
    let path = format!("/model-connections/{id}/capabilities");
    let before = user.get(&path).await;
    assert!(
        !before["models"]
            .as_array()
            .unwrap()
            .iter()
            .any(|m| m["id"] == "gpt-fixture")
    );
    catalog.send_replace(
        crate::clients::catalog::merge(
            r#"{"openai":{"models":{"gpt-fixture":{
        "name":"Test model","tool_call":true,"reasoning":true,
        "reasoning_options":[{"type":"effort","values":["low","high"]}],
        "limit":{"input":922000,"context":1050000},"modalities":{"input":["text"],"output":["text"]}
    }}}}"#,
        )
        .unwrap(),
    );
    let after = user.get(&path).await;
    let choice = after["models"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == "gpt-fixture")
        .unwrap();
    assert_eq!(choice["tools"], true);
    assert_eq!(choice["efforts"], json!(["low", "high"]));
    let project = user
        .create("/projects", json!({"title":"Study","background":""}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{thread}/runs");
    let mut input = question(&id, "Hi");
    input["modelId"] = choice["id"].clone();
    input["options"] = json!({"effort":"high","notebook":true});
    let run = user
        .request(Method::POST, &runs, input, StatusCode::ACCEPTED)
        .await;
    let saved = user
        .completed(&format!("{runs}/{}", run["id"].as_str().unwrap()))
        .await;
    assert_eq!(saved["context"], json!({"used":240,"limit":922000}));
    let body: Value = serde_json::from_slice(&model.requests()[0].body).unwrap();
    assert_eq!(body["model"], "gpt-fixture");
    assert_eq!(body["reasoning"]["effort"], "high");
    assert!(
        !body["tools"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["name"] == "note_read")
    );
    server.abort();
}

/// Exercise saved destinations through Rig without sending credentials outside the test.
#[sqlx::test]
#[ignore = "requires a PostgreSQL DATABASE_URL with permission to create test databases"]
async fn gateway_connection(pool: PgPool) {
    let model = SequencedHttpClient::new([
        answer("OK"),
        answer("Hello"),
        MockHttpResponse::ErrorResponse(StatusCode::UNAUTHORIZED, "private upstream body".into()),
    ]);
    let (server, user, other) = test_server(&pool, &model, None).await;
    enable_model_search(&user).await;
    let base = "https://gateway.example.com/infer/v1";
    let id = user
        .create(
            "/model-connections",
            json!({
                "providerId":"deepseek","baseUrl":format!("{base}/"),"apiKey":"gateway-fixture"
            }),
        )
        .await;
    let path = format!("/model-connections/{id}");
    let test = format!("{path}/test");
    let request = json!({"modelId":"company/deepseek"});
    let saved = user.get("/model-connections").await;
    assert_eq!(saved["items"][0]["baseUrl"], base);
    assert!(saved["defaultModel"].is_null());
    let default_path = format!("{path}/default-model");
    other
        .request(
            Method::PUT,
            &default_path,
            request.clone(),
            StatusCode::NOT_FOUND,
        )
        .await;
    user.request(
        Method::PUT,
        &default_path,
        request.clone(),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert_eq!(
        user.get("/model-connections").await["defaultModel"],
        json!({"connectionId":id,"modelId":"company/deepseek"})
    );
    assert!(other.get("/model-connections").await["defaultModel"].is_null());
    let visibility = format!("{path}/visible-models");
    other
        .request(
            Method::PUT,
            &visibility,
            json!({"modelIds":[]}),
            StatusCode::NOT_FOUND,
        )
        .await;
    for ids in [json!(["deepseek-v4-pro"]), json!([]), Value::Null] {
        user.request(
            Method::PUT,
            &visibility,
            json!({"modelIds":ids}),
            StatusCode::NO_CONTENT,
        )
        .await;
        assert_eq!(
            user.get("/model-connections").await["items"][0]["visibleModelIds"],
            ids
        );
    }
    assert!(!saved.to_string().contains("gateway-fixture"));
    assert!(user.get(&format!("{path}/capabilities")).await["webConnection"].is_null());
    user.request(
        Method::PUT,
        "/web-settings",
        json!({"provider":"deepseek","connectionId":id}),
        StatusCode::NOT_FOUND,
    )
    .await;
    other
        .request(Method::POST, &test, request.clone(), StatusCode::NOT_FOUND)
        .await;
    user.request(
        Method::PATCH,
        &path,
        json!({"baseUrl":""}),
        StatusCode::UNPROCESSABLE_ENTITY,
    )
    .await;
    user.request(
        Method::PATCH,
        &path,
        json!({"label":"Work"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    user.request(Method::POST, &test, request.clone(), StatusCode::NO_CONTENT)
        .await;
    let project = user
        .create("/projects", json!({"title":"Study","background":""}))
        .await;
    let thread = user.create("/threads", json!({"projectId":project})).await;
    let runs = format!("/threads/{thread}/runs");
    let run = user
        .request(
            Method::POST,
            &runs,
            json!({"requestKey":Uuid::new_v4(),
        "text":"Hi","connectionId":id,"modelId":request["modelId"]}),
            StatusCode::ACCEPTED,
        )
        .await;
    user.completed(&format!("{runs}/{}", run["id"].as_str().unwrap()))
        .await;
    let error = user
        .request(
            Method::POST,
            &test,
            request,
            StatusCode::UNPROCESSABLE_ENTITY,
        )
        .await;
    assert_eq!(error["error"]["code"], "provider_auth");
    assert!(!error.to_string().contains("private upstream body"));
    let requests = model.requests();
    assert_eq!(requests.len(), 3);
    for sent in requests {
        assert_eq!(sent.uri, format!("{base}/chat/completions"));
        assert_eq!(sent.headers["authorization"], "Bearer gateway-fixture");
        let body: Value = serde_json::from_slice(&sent.body).unwrap();
        assert_eq!(body["model"], "company/deepseek");
        assert!(tool_names(&body).is_empty());
        assert_eq!(body["stream"], true);
    }
    user.request(
        Method::PATCH,
        &path,
        json!({"baseUrl":"","apiKey":"direct-fixture"}),
        StatusCode::NO_CONTENT,
    )
    .await;
    assert_eq!(
        user.get(&format!("{path}/capabilities")).await["webConnection"]["connectionId"],
        id
    );
    user.delete(&path).await;
    assert!(user.get("/model-connections").await["defaultModel"].is_null());
    server.abort();
}
