//! External provider clients; no business persistence or user ownership decisions.
pub mod github;
pub(crate) mod google;
pub(crate) mod images;
pub mod llm;
pub(crate) mod resend;
pub(crate) mod terminal;
pub(crate) mod web;
