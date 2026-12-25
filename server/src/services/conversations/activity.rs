//! Project Rig events to the existing stream and history API without exposing raw provider items.
use crate::models::{
    activity::{Activity, ToolActivity},
    conversation::RunInput,
};
use rig::{
    agent::PromptResponse,
    catalog::Catalog,
    message::{AssistantContent, SourceLocation, ToolCall, ToolResult},
};
use serde_json::{Value, json};

impl Activity {
    /// A model's request is visible as running only once Rig starts dispatching it.
    pub(super) fn start(&mut self, call: &ToolCall) {
        let name = call.function.name.to_string();
        let text = match name.as_str() {
            "bash" => call.function.arguments.get("command"),
            "subagent" => call.function.arguments.get("prompt"),
            _ => None,
        };
        self.tools.push(ToolActivity {
            id: self.tools.len().to_string(),
            call: Some(call.id.clone()),
            name,
            input: text
                .and_then(Value::as_str)
                .map(str::to_owned)
                .unwrap_or_else(|| json!(call.function.arguments).to_string()),
            output: None,
            exit_code: None,
            truncated: false,
            status: "running".into(),
        });
    }

    /// Use committed results for display, including validation failures that never ran.
    pub(super) fn result(&mut self, result: &ToolResult) {
        let name = result.name.to_string();
        let mut output = result
            .content
            .iter()
            .map(|item| item.to_text("[image]"))
            .collect::<Vec<_>>()
            .join("\n");
        if !result.is_error && matches!(name.as_str(), "web_search" | "web_fetch") {
            for item in &result.content {
                if let Ok(value) = item.deserialize_json::<Value>() {
                    for source in value
                        .as_array()
                        .map(Vec::as_slice)
                        .unwrap_or(std::slice::from_ref(&value))
                    {
                        if let Some(url) = source["url"].as_str() {
                            self.add_source(
                                url,
                                source["title"].as_str(),
                                source["description"].as_str(),
                            );
                        }
                    }
                }
            }
        }
        let mut exit_code = None;
        let mut truncated = false;
        if name == "bash"
            && !result.is_error
            && let Some(data) = result
                .content
                .iter()
                .find_map(|item| item.deserialize_json::<Value>().ok())
        {
            exit_code = data["exitCode"]
                .as_i64()
                .and_then(|n| i32::try_from(n).ok());
            truncated = data["truncated"] == true;
            if let Some(text) = data["output"].as_str() {
                output = text.to_owned();
            }
        }
        let status = if result.is_error || (name == "bash" && (truncated || exit_code != Some(0))) {
            "failed"
        } else {
            "completed"
        };
        if let Some(tool) = self
            .tools
            .iter_mut()
            .rev()
            .find(|tool| tool.call.as_ref() == Some(&result.call) && tool.status == "running")
        {
            tool.status = status.into();
            tool.output = Some(output);
            tool.exit_code = exit_code;
            tool.truncated = truncated;
        } else {
            self.tools.push(ToolActivity {
                id: self.tools.len().to_string(),
                call: Some(result.call.clone()),
                name,
                input: String::new(),
                output: Some(output),
                exit_code,
                truncated,
                status: status.into(),
            });
        }
    }

    /// Keep one entry per public URL. Never project native blobs or arbitrary provider fields.
    fn add_source(&mut self, url: &str, title: Option<&str>, description: Option<&str>) {
        if crate::clients::web::web_url(url).is_none()
            || self.sources.iter().any(|s| s["url"] == url)
        {
            return;
        }
        self.sources
            .push(json!({"url":url, "title":title.unwrap_or(url),
            "description":description.unwrap_or_default().chars().take(400).collect::<String>()}));
    }

    /// Cumulative billing counts and the last input size have different meanings on multi-call runs.
    pub(super) fn finish(
        &mut self,
        input: &RunInput,
        response: &PromptResponse,
        catalog: &Catalog,
    ) {
        let usage = response.usage;
        let mut counts = serde_json::Map::new();
        for (name, value) in [
            ("input", usage.input_tokens),
            ("output", usage.output_tokens),
            ("total", usage.total_tokens),
        ] {
            if let Some(n) = value {
                counts.insert(name.into(), json!(n));
            }
        }
        if !counts.is_empty() {
            // Rig's Agent::into_tool returns the child's text, without its token accounting.
            if !usage.tokens_complete()
                || self.usage.as_ref().is_some_and(|v| v["partial"] == true)
                || self.tools.iter().any(|t| t.name == "subagent")
            {
                counts.insert("partial".into(), json!(true));
            }
            self.usage = Some(Value::Object(counts));
        }
        let reference = format!("{}/{}", input.provider_id, input.model_id);
        if let Some(used) = response
            .completion_calls
            .last()
            .and_then(|c| c.usage.input_tokens)
            && let Some(limit) = catalog
                .resolve(&reference)
                .ok()
                .and_then(|m| m.spec.input_limit())
        {
            self.context = Some(json!({"used":used, "limit":limit}));
        }
        for part in &response.content {
            match part {
                AssistantContent::Text(text) => {
                    for source in text.citations().iter().flat_map(|c| &c.sources) {
                        if let SourceLocation::Url { url } = &source.location {
                            self.add_source(
                                url,
                                source.title.as_deref(),
                                source.cited_text.as_deref(),
                            );
                        }
                    }
                }
                AssistantContent::Reasoning(block) if !block.redacted => {
                    if let Some(items) = part
                        .native_item()
                        .and_then(|item| item["summary"].as_array())
                    {
                        for item in items {
                            if item["type"] == "summary_text"
                                && let Some(text) = item["text"].as_str()
                            {
                                if !self.reasoning_summary.is_empty() {
                                    self.reasoning_summary.push('\n');
                                }
                                self.reasoning_summary.push_str(text);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    //! Verify public sources against actual typed calls and a mix of Rig result encodings.
    use super::*;
    use rig::message::{ToolFunction, ToolName, ToolResultContent};

    /// Exercise the provider decoder as well as the UI projection. Only public summary text and links survive.
    #[tokio::test]
    async fn summary_excludes_private_provider_data() {
        use rig::{
            completion::Effort,
            message::Message,
            providers::registry::ConnectOptions,
            run::AgentRunStep,
            test_utils::{MockHttpResponse, SequencedHttpClient},
        };
        let event = json!({"type":"response.completed","sequence_number":1,"response":{
            "id":"resp_1","object":"response","created_at":0,"status":"completed","model":"gpt-5.4","tools":[],
            "output":[
                {"type":"reasoning","id":"rs_1","summary":[{"type":"summary_text","text":"Public summary"}],"encrypted_content":"private"},
                {"type":"message","id":"msg_1","role":"assistant","status":"completed","content":[
                    {"type":"output_text","text":"Read the guide.","annotations":[
                        {"type":"url_citation","url":"https://example.org/guide","start_index":9,"end_index":14,"title":"Guide"}
                    ]}
                ]}
            ]
        }});
        let mock = SequencedHttpClient::new([MockHttpResponse::success_typed(
            format!("event: response.completed\ndata: {event}\n\n"),
            "text/event-stream",
        )]);
        let input = RunInput {
            primary: None,
            connection_id: uuid::Uuid::new_v4(),
            provider_id: "openai".into(),
            model_id: "gpt-5.4".into(),
            options: crate::models::conversation::RunOptions {
                effort: Some(Effort::High),
                ..Default::default()
            },
            attachments: vec![],
            files: vec![],
            mentions: vec![],
            textbook: None,
        };
        let agent = crate::clients::llm::agent(
            &input,
            None,
            crate::clients::llm::Connection {
                catalog: Catalog::builtin().clone(),
                provider_id: input.provider_id.clone(),
                base_url: None,
                key: "fixture".into(),
            },
            ConnectOptions::new().http(mock.clone()),
            rig::agent::HookStack::default(),
            |b| b,
        )
        .unwrap();
        let mut activity = Activity::default();
        use crate::models::conversation::Checkpoint;
        let mut saved = Checkpoint::new(Message::user("What should I read?"), vec![], 1);
        let AgentRunStep::CallModel {
            prompt,
            history,
            turn,
        } = saved.agent.next_step().unwrap()
        else {
            panic!()
        };
        crate::clients::llm::model_turn(
            &agent,
            &mut saved.agent,
            &prompt,
            &history,
            turn,
            None,
            |_| {},
        )
        .await
        .unwrap();
        // Finalizing from the accepted response must preserve citations and
        // public summaries without a second request or private fields in UI.
        let mut restored = Checkpoint::decode(&saved.encode().unwrap()).unwrap();
        let AgentRunStep::Done(response) = restored.agent.next_step().unwrap() else {
            panic!()
        };
        activity.finish(&input, &response, Catalog::builtin());
        assert_eq!(mock.requests().len(), 1);
        let request: Value = serde_json::from_slice(&mock.requests()[0].body).unwrap();
        assert_eq!(request["reasoning"]["summary"], "auto");
        assert_eq!(activity.reasoning_summary, "Public summary");
        assert_eq!(activity.sources[0]["title"], "Guide");
        assert!(activity.usage.is_none() && activity.context.is_none());
        assert!(!json!(activity).to_string().contains("private"));
    }

    /// Two turns may reuse the same wire call ID and must keep distinct display entries.
    #[test]
    fn duplicate_wire_ids_keep_distinct_inputs() {
        let mut activity = Activity::default();
        for title in ["First", "Second"] {
            let call = ToolCall::from_wire(
                "call_0",
                ToolFunction::new(
                    ToolName::new("note_search").unwrap(),
                    json!({"query":title}),
                ),
            );
            activity.start(&call);
            activity.result(&call.result(vec![ToolResultContent::Json { value: json!([]) }]));
        }
        assert_ne!(activity.tools[0].id, activity.tools[1].id);
        assert!(activity.tools[1].input.contains("Second"));
        assert!(activity.tools.iter().all(|t| t.status == "completed"));
    }

    /// Web sources come from successful tool outputs, never a private note or an error message.
    #[test]
    fn sources_follow_the_right_tool_call() {
        let mut activity = Activity::default();
        let call = |id: &str, name: &str| {
            ToolCall::from_wire(
                id,
                ToolFunction::new(ToolName::new(name).unwrap(), json!({})),
            )
        };
        let search = call("s", "web_search");
        let fetch = call("f", "web_fetch");
        let note = call("n", "note_read");
        let failed = call("x", "web_fetch");
        for tool in [&search, &fetch, &note, &failed] {
            activity.start(tool);
        }
        let source = json!({"url":"https://example.com/a","title":"A","description":"one"});
        let other = json!({"url":"https://example.com/b","title":"B","description":"two"});
        let mut failure = failed.result(vec![ToolResultContent::Json {
            value: other.clone(),
        }]);
        failure.is_error = true;
        activity.result(&failure);
        activity.result(&note.result(vec![ToolResultContent::Json {
            value: other.clone(),
        }]));
        assert!(activity.sources.is_empty());
        activity.result(&fetch.result(vec![ToolResultContent::Json {
            value: source.clone(),
        }]));
        activity.result(&search.result(vec![ToolResultContent::text(
            json!([source,other,{"url":"javascript:alert(1)"}]).to_string(),
        )]));
        assert_eq!(activity.sources, vec![source, other]);
        assert_eq!(activity.tools[0].status, "completed");
        assert_eq!(activity.tools[3].status, "failed");
    }
}
