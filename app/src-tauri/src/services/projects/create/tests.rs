use serde_json::json;

use super::{CreateProject, InitialConversation};

#[test]
fn empty_creation_is_explicit_and_has_no_conversation_id() {
    let input: CreateProject = serde_json::from_value(json!({
        "operationId": "op-empty", "name": "Rust 基础", "initialConversation": { "kind": "none" }
    }))
    .unwrap();
    assert!(matches!(
        input.initial_conversation,
        InitialConversation::None {}
    ));
}

#[test]
fn attach_requires_an_existing_conversation_and_expected_placement_revision() {
    let input: CreateProject = serde_json::from_value(json!({
        "operationId": "op-attach", "name": "Rust 基础",
        "initialConversation": { "kind": "attach", "conversationId": "C1", "expectedPlacementRevision": "r9" }
    })).unwrap();
    match input.initial_conversation {
        InitialConversation::Attach {
            conversation_id,
            expected_placement_revision,
        } => {
            assert_eq!(conversation_id.0, "C1");
            assert_eq!(expected_placement_revision.0, "r9");
        }
        InitialConversation::None {} => panic!("the attach intent must be preserved"),
    }
    assert!(
        serde_json::from_value::<CreateProject>(json!({
            "operationId": "op-attach", "name": "Rust 基础",
            "initialConversation": { "kind": "attach", "conversationId": "C1" }
        }))
        .is_err()
    );
}

#[test]
fn ipc_cannot_infer_creation_intent_or_self_authorize() {
    for value in [
        json!({ "operationId": "op", "name": "Rust 基础" }),
        json!({ "operationId": "op", "name": "Rust 基础", "initialConversation": { "kind": "none" }, "confirmed": true }),
        json!({ "operationId": "op", "name": "Rust 基础", "initialConversation": { "kind": "none" }, "actor": "system" }),
    ] {
        assert!(serde_json::from_value::<CreateProject>(value).is_err());
    }
}

#[test]
fn empty_creation_cannot_smuggle_an_attached_conversation() {
    assert!(
        serde_json::from_value::<CreateProject>(json!({
            "operationId": "op", "name": "Rust 基础",
            "initialConversation": { "kind": "none", "conversationId": "C1" }
        }))
        .is_err()
    );
}
