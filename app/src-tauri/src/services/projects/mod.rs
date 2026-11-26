//! Project operations shared by IPC and authorized Tutor tools.
#![expect(
    dead_code,
    reason = "Reviewable interface skeleton; not wired into the application yet"
)]

pub(crate) mod create;
pub(crate) mod learning;
pub(crate) mod lifecycle;
pub(crate) mod queries;
