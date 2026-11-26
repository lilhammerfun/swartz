//! Background textbook agents return candidates; only application operations may publish them.

use serde::{Deserialize, Serialize};

use crate::{
    agents::HarnessService,
    models::{
        conversations::sessions::MessageSpan,
        textbooks::{synthesis::GeneratedSection, todos::KnowledgeUnitId},
    },
    services::{
        access::SystemContext,
        error::OperationError,
        textbooks::review::{ExpiredConversation, SynthesisCandidate},
    },
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SynthesisOutput {
    pub sections: Vec<GeneratedSection>,
}

pub(crate) struct KnowledgeReviewInput {
    pub origin: ExpiredConversation,
    pub sources: Vec<MessageSpan>,
    pub already_organized: Vec<KnowledgeUnitId>,
    pub explicitly_ignored: Vec<KnowledgeUnitId>,
}

pub(crate) async fn review_knowledge(
    _harness: &HarnessService,
    _system: &SystemContext,
    _input: KnowledgeReviewInput,
) -> Result<Vec<SynthesisCandidate>, OperationError> {
    todo!(
        "Run a read-only background Agent through Harness; return concrete standalone knowledge with stable identity; never append messages to the learner session or publish todos directly"
    )
}
