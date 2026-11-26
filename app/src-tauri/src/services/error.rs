//! Business failures retain technical sources until the IPC/tool boundary.
#![expect(
    dead_code,
    reason = "Error variants are consumed as each operation is implemented"
)]

use std::{error::Error, fmt};

use crate::models::operations::{OperationId, Revision};

#[derive(Debug)]
pub(crate) enum OperationError {
    InvalidInput {
        field: &'static str,
        reason: String,
    },
    AuthorizationRequired,
    ActionNotAuthorized,
    NotFound {
        entity: &'static str,
        id: String,
    },
    ProjectDeleted,
    ConversationArchived,
    RevisionConflict {
        expected: Revision,
        actual: Revision,
    },
    ConversationContextChanged,
    OperationIdReused {
        operation_id: OperationId,
    },
    ConversationBusy,
    SynthesisBusy,
    SourceUnavailable,
    SourceChanged,
    StreamDisconnected,
    StorageUnavailable {
        source: Box<dyn Error + Send + Sync>,
    },
    HarnessUnavailable {
        source: Box<dyn Error + Send + Sync>,
    },
    /// Reconcile before resending native creation/prompt. A timeout is not rollback.
    OutcomeUnknown {
        operation_id: Option<OperationId>,
    },
}

impl fmt::Display for OperationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidInput { field, reason } => write!(f, "Invalid {field}: {reason}"),
            Self::NotFound { entity, .. } => write!(f, "{entity} was not found"),
            Self::AuthorizationRequired => f.write_str("Learner authorization is required"),
            Self::ActionNotAuthorized => f.write_str("This action was not authorized"),
            Self::ProjectDeleted => f.write_str("The project was deleted"),
            Self::ConversationArchived => f.write_str("The conversation is archived"),
            Self::RevisionConflict { .. } => f.write_str("The expected revision no longer matches"),
            Self::ConversationContextChanged => f.write_str("The conversation placement changed"),
            Self::OperationIdReused { .. } => {
                f.write_str("The operation ID was reused with different input")
            }
            Self::ConversationBusy => f.write_str("The conversation has an active turn"),
            Self::SynthesisBusy => f.write_str("The synthesis is active"),
            Self::SourceUnavailable => f.write_str("The original message is unavailable"),
            Self::SourceChanged => f.write_str("The original message content changed"),
            Self::StreamDisconnected => f.write_str("The stream receiver disconnected"),
            Self::StorageUnavailable { .. } => f.write_str("Business storage is unavailable"),
            Self::HarnessUnavailable { .. } => f.write_str("The Harness is unavailable"),
            Self::OutcomeUnknown { .. } => f.write_str("The native operation outcome is unknown"),
        }
    }
}

impl Error for OperationError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::StorageUnavailable { source } | Self::HarnessUnavailable { source } => {
                Some(source.as_ref())
            }
            _ => None,
        }
    }
}
