//! Textbook publication and independent synthesis todos share a transaction boundary.
#![expect(
    dead_code,
    reason = "Reviewable interface skeleton; not wired into the application yet"
)]

pub(crate) mod editing;
pub(crate) mod queries;
pub(crate) mod review;
pub(crate) mod synthesis;
pub(crate) mod todos;
