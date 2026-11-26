//! Serializable boundary failures never expose database/provider error bodies.
#![expect(
    dead_code,
    reason = "New IPC operations are not registered until implementation"
)]

use serde::Serialize;

use crate::{
    models::operations::{OperationId, Revision},
    services::error::OperationError,
};

#[derive(Debug, Serialize)]
#[serde(
    tag = "code",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub(crate) enum CommandError {
    InvalidInput {
        field: String,
        reason: String,
    },
    AuthorizationRequired,
    ActionNotAuthorized,
    NotFound {
        entity: String,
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
    StorageUnavailable,
    HarnessUnavailable,
    OutcomeUnknown {
        operation_id: Option<OperationId>,
    },
}

impl From<OperationError> for CommandError {
    fn from(error: OperationError) -> Self {
        match error {
            OperationError::InvalidInput { field, reason } => Self::InvalidInput {
                field: field.into(),
                reason,
            },
            OperationError::AuthorizationRequired => Self::AuthorizationRequired,
            OperationError::ActionNotAuthorized => Self::ActionNotAuthorized,
            OperationError::NotFound { entity, id } => Self::NotFound {
                entity: entity.into(),
                id,
            },
            OperationError::ProjectDeleted => Self::ProjectDeleted,
            OperationError::ConversationArchived => Self::ConversationArchived,
            OperationError::RevisionConflict { expected, actual } => {
                Self::RevisionConflict { expected, actual }
            }
            OperationError::ConversationContextChanged => Self::ConversationContextChanged,
            OperationError::OperationIdReused { operation_id } => {
                Self::OperationIdReused { operation_id }
            }
            OperationError::ConversationBusy => Self::ConversationBusy,
            OperationError::SynthesisBusy => Self::SynthesisBusy,
            OperationError::SourceUnavailable => Self::SourceUnavailable,
            OperationError::SourceChanged => Self::SourceChanged,
            OperationError::StreamDisconnected => Self::StreamDisconnected,
            OperationError::StorageUnavailable { .. } => Self::StorageUnavailable,
            OperationError::HarnessUnavailable { .. } => Self::HarnessUnavailable,
            OperationError::OutcomeUnknown { operation_id } => {
                Self::OutcomeUnknown { operation_id }
            }
        }
    }
}
