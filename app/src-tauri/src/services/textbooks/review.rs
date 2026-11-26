//! System-only expiry review. It never appends a Tutor reply to the source conversation.

use crate::{
    agents::HarnessService,
    models::{
        conversations::sessions::{ConversationId, MessageSpan},
        operations::{Page, PageRequest, Revision, Timestamp, WriteReceipt},
        projects::project::ProjectId,
        textbooks::{
            synthesis::SynthesisId,
            todos::{KnowledgeUnitId, SynthesisTodo},
        },
    },
    services::{access::SystemContext, error::OperationError},
    storage::business::BusinessStore,
};

pub(crate) struct ScanExpiredConversations {
    pub as_of: Timestamp,
    pub inactivity_seconds: u64,
    pub policy_revision: Revision,
    pub page: PageRequest,
}

pub(crate) struct ExpiredConversation {
    pub conversation_id: ConversationId,
    pub project_id: ProjectId,
    pub placement_revision: Revision,
    pub exchange_checkpoint: String,
    pub last_exchange_at: Timestamp,
}

pub(crate) struct SynthesisCandidate {
    pub knowledge_id: KnowledgeUnitId,
    pub origin: ExpiredConversation,
    pub suggested_title: String,
    pub explanation: String,
    pub sources: Vec<MessageSpan>,
}

pub(crate) enum PublishTodoResult {
    Published(SynthesisTodo),
    Existing(SynthesisTodo),
    Suppressed(SuppressionReason),
}

pub(crate) enum SuppressionReason {
    AlreadyOrganized,
    ExplicitlyIgnored,
    NoLongerEligible,
}

pub(crate) async fn scan_expired_conversations(
    _store: &BusinessStore,
    _system: &SystemContext,
    _input: ScanExpiredConversations,
) -> Result<Page<ExpiredConversation>, OperationError> {
    todo!(
        "Only assigned active conversations; use original exchange time after projection catch-up, not open/replay time; interval stays configurable"
    )
}

pub(crate) async fn identify_synthesis_candidates(
    _store: &BusinessStore,
    _harness: &HarnessService,
    _system: &SystemContext,
    _origin: ExpiredConversation,
) -> Result<Vec<SynthesisCandidate>, OperationError> {
    todo!(
        "Use isolated Harness execution to find concrete standalone unorganized knowledge; reuse known knowledge identities and ignored coverage; no source-session messages"
    )
}

pub(crate) async fn publish_synthesis_todo(
    _store: &BusinessStore,
    _system: &SystemContext,
    _candidate: SynthesisCandidate,
) -> Result<WriteReceipt<PublishTodoResult>, OperationError> {
    todo!(
        "Recheck expiry/placement/coverage at commit; concurrent scans deduplicate; REVIEW D: same-knowledge matching across project moves"
    )
}

/// Called INSIDE the textbook publication transaction, never as a separate commit.
pub(in crate::services::textbooks) async fn finish_covered_todos(
    _transaction: &mut crate::storage::business::BusinessTransaction<'_>,
    _synthesis_id: &SynthesisId,
    _coverage: &[KnowledgeUnitId],
) -> Result<(), OperationError> {
    todo!(
        "Implement as a storage transaction step shared with publish_textbook_synthesis, not as a standalone database write"
    )
}
