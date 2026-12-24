//! Private editing runs outside chat delivery. The single server executor
//! drains committed work across books, extending each pending draft in submission order.
use crate::{
    AppState,
    models::{Error, Result},
    services::authoring,
    storage::textbooks::jobs,
};
use futures::FutureExt;
use tokio::task::JoinSet;

/// Drain pending work at startup and on committed signals. Bounded concurrency
/// keeps separate projects responsive without parallel writes to the same book.
pub async fn start(state: AppState) -> Result<()> {
    jobs::interrupt(&state.pool).await?;
    tokio::spawn(async move {
        let mut active = JoinSet::new();
        loop {
            while active.len() < 4 {
                match jobs::claim(&state.pool).await {
                    Ok(Some(job)) => {
                        active.spawn(run(state.clone(), job));
                    }
                    Ok(None) => break,
                    Err(error) => {
                        tracing::error!(%error,"Could not claim a textbook job");
                        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                        continue;
                    }
                }
            }
            tokio::select! {
                _=state.editor.notified()=>{},
                _=active.join_next(), if !active.is_empty()=>{},
            }
        }
    });
    Ok(())
}

/// Never rerun a billable operation silently. Persist only safe error codes
/// and retain the previous manuscript and the learner's source exchange.
async fn run(state: AppState, job: jobs::Job) {
    let result = std::panic::AssertUnwindSafe(authoring::write(&state, &job))
        .catch_unwind()
        .await
        .unwrap_or(Err(Error::Conflict("execution_interrupted")));
    if let Err(error) = result {
        tracing::warn!(job=%job.id,%error,"Textbook edit did not complete");
        if let Err(storage) = jobs::fail(&state.pool, job.id, &error.to_string()).await {
            tracing::error!(job=%job.id,%storage,"Could not persist textbook failure");
        }
    }
}
