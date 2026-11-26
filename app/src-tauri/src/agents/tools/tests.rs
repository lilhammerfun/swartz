use serde_json::json;

use super::{
    TOOL_NAMES,
    projects::{CreateProjectArgs, CreationIntent},
};

#[test]
fn tutor_defaults_to_an_empty_project_even_inside_an_existing_project() {
    let input: CreateProjectArgs = serde_json::from_value(json!({ "name": "Rust 进阶" })).unwrap();
    assert!(matches!(input.initial_conversation, CreationIntent::Empty));
}

#[test]
fn tutor_can_express_attach_current_but_not_choose_an_arbitrary_source() {
    let input: CreateProjectArgs = serde_json::from_value(json!({
        "name": "Rust 基础", "initialConversation": "attach_current"
    }))
    .unwrap();
    assert!(matches!(
        input.initial_conversation,
        CreationIntent::AttachCurrent
    ));
    for value in [
        json!({ "name": "Rust 基础", "conversationId": "someone-else" }),
        json!({ "name": "Rust 基础", "operationId": "forged" }),
        json!({ "name": "Rust 基础", "confirmed": true }),
    ] {
        assert!(serde_json::from_value::<CreateProjectArgs>(value).is_err());
    }
}

#[test]
fn tutor_cannot_publish_system_todos_or_delete_projects() {
    for forbidden in [
        "delete_project",
        "publish_textbook_synthesis",
        "publish_synthesis_todo",
        "ignore_synthesis_todo",
        "mark_synthesis_todo_seen",
    ] {
        assert!(!TOOL_NAMES.contains(&forbidden));
    }
    assert!(TOOL_NAMES.contains(&"record_mastery_assessment"));
}
