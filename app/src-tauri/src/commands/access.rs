//! Authority comes from the IPC call, never from a caller-supplied role/confirmed flag.
#![expect(
    dead_code,
    reason = "New IPC operations are not registered until implementation"
)]

use serde::Serialize;

use super::error::CommandError;
use crate::{models::operations::OperationId, services::access::LearnerAction};

pub(crate) fn learner_action(
    operation_id: &OperationId,
    input: &impl Serialize,
) -> Result<LearnerAction, CommandError> {
    let binding = serde_json::to_string(input).map_err(|_| CommandError::InvalidInput {
        field: "input".into(),
        reason: "The action could not be encoded".into(),
    })?;
    Ok(LearnerAction::from_interface(
        operation_id.clone(),
        binding,
        operation_id.0.clone(),
    ))
}
