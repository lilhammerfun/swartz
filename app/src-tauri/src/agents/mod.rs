//! Run the local Tutor on its dedicated Rig thread and prepare teaching context.
mod host;
pub(crate) mod tutor;

pub(crate) use host::{AgentHost, EventSink, TutorEvent, TutorResult, WindowLifetime};

#[cfg(test)]
pub(crate) use host::TutorOutcome;
