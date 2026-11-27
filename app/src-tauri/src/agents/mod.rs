//! Agent execution, reusable teaching profiles and adapters to Swartz business tools.
//! The desktop host runs Rig in-process; unfinished business tools remain unregistered.

mod host;
pub(crate) mod profiles;

pub(crate) use host::{AgentHost, EventSink, TutorEvent, TutorResult, WindowLifetime};

#[cfg(test)]
pub(crate) use host::TutorOutcome;

#[expect(
    dead_code,
    reason = "Tool adapters are compiled for review, not registered with the Agent host yet"
)]
pub(crate) mod tools;
