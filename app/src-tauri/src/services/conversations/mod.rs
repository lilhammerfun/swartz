//! Swartz owns placement; native message history and Agent execution stay in Harness.
#![expect(
    dead_code,
    reason = "Reviewable interface skeleton; not wired into the application yet"
)]

pub(crate) mod native;
pub(crate) mod placement;
pub(crate) mod queries;
pub(crate) mod reconciliation;
