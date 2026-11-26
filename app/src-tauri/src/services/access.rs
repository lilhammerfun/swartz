//! Trusted adapter contexts. None of these can be deserialized from IPC/tool arguments.
#![expect(
    dead_code,
    reason = "Authorization adapters are part of the interface skeleton"
)]

use crate::models::{
    conversations::sessions::{ConversationId, MessageRef},
    operations::{OperationId, Revision},
    projects::project::ProjectId,
};

pub(crate) struct LearnerAction {
    operation_id: OperationId,
    /// Binds confirmation to the normalized action, not just to a project name.
    action_binding: String,
    evidence: LearnerEvidence,
}

pub(crate) enum LearnerEvidence {
    InterfaceAction {
        interaction_id: String,
    },
    ExplicitRequest {
        message: MessageRef,
        expected_placement_revision: Revision,
    },
    ConfirmedProposal {
        proposal: MessageRef,
        confirmation: MessageRef,
        expected_placement_revision: Revision,
    },
}

impl LearnerAction {
    pub(crate) fn from_interface(
        _operation_id: OperationId,
        _action_binding: String,
        _interaction_id: String,
    ) -> Self {
        todo!("Construct only at a learner IPC boundary; no confirmed=true field is accepted")
    }

    pub(crate) fn from_conversation(
        _operation_id: OperationId,
        _action_binding: String,
        _evidence: LearnerEvidence,
    ) -> Result<Self, super::error::OperationError> {
        todo!(
            "REVIEW: validate original learner request or exact proposal confirmation; confirming only a name does not authorize creation/moving"
        )
    }
}

pub(crate) enum ReadAccess {
    Learner,
    Tutor {
        conversation_id: ConversationId,
        project_id: Option<ProjectId>,
        placement_revision: Revision,
    },
}

pub(crate) struct TutorContext {
    /// Assigned/persisted by the trusted adapter; replaying a tool call reuses it.
    pub operation_id: OperationId,
    pub conversation_id: ConversationId,
    pub project_id: Option<ProjectId>,
    pub placement_revision: Revision,
    pub tool_call_id: String,
    pub learner_action: Option<LearnerAction>,
}

/// Only background review/publication adapters construct this; it is not a Tutor capability.
pub(crate) struct SystemContext {
    pub operation_id: OperationId,
    pub reason: SystemReason,
}

pub(crate) enum SystemReason {
    NativeReconciliation,
    ExpiryReview,
    SynthesisExecution,
    SynthesisPublication,
}
