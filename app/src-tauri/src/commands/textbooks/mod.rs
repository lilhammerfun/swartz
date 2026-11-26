//! Learner-facing queries/writes only; background publication and review have no IPC command.
#![expect(
    dead_code,
    reason = "New IPC operations are not registered until implementation"
)]

pub(crate) mod editing;
pub(crate) mod queries;
pub(crate) mod synthesis;
pub(crate) mod todos;
