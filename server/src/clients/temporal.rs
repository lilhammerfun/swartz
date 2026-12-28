//! Typed Temporal RPCs for textbook commissions. The reusable client holds no
//! model credentials. Every operation addresses the durable job UUID.
use crate::{
    AppState,
    models::drafting::Delivery,
    workers::drafts::{Command, Progress, TextbookDraft},
};
use temporalio_client::{
    Client, ClientOptions, Connection, ConnectionOptions, WorkflowIdConflictPolicy,
    WorkflowIdReusePolicy, WorkflowQueryOptions, WorkflowSignalOptions, WorkflowStartOptions,
};
use uuid::Uuid;

/// Connect once per process, retrying initialization on the next request after a failure.
pub(crate) async fn client(state: &AppState) -> anyhow::Result<&Client> {
    state
        .temporal
        .get_or_try_init(|| async {
            let config = state
                .config
                .temporal
                .as_ref()
                .ok_or_else(|| anyhow::anyhow!("Drafts disabled"))?;
            let connection =
                Connection::connect(ConnectionOptions::new(config.address.clone()).build()).await?;
            Ok(Client::new(
                connection,
                ClientOptions::new(config.namespace.clone()).build(),
            )?)
        })
        .await
}

/// Deliver the latest committed intent. A stop can overtake an unacknowledged
/// start. Signal-with-start then delivers cancellation before the first task
/// or wakes the existing workflow. Never reopen a completed commission.
pub(crate) async fn deliver(state: &AppState, id: Uuid, request: Delivery) -> anyhow::Result<()> {
    let config = state
        .config
        .temporal
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("Drafts disabled"))?;
    let options = WorkflowStartOptions::new(config.queue.clone(), id.to_string())
        .id_conflict_policy(WorkflowIdConflictPolicy::UseExisting)
        .id_reuse_policy(WorkflowIdReusePolicy::RejectDuplicate)
        .build();
    let client = client(state).await?;
    match request {
        Delivery::Start => {
            client
                .start_workflow(TextbookDraft::run, id, options)
                .await?
        }
        Delivery::Cancel => {
            client
                .signal_with_start_workflow(
                    TextbookDraft::run,
                    id,
                    TextbookDraft::control,
                    Command::Cancel,
                    options,
                )
                .await?
        }
    };
    Ok(())
}

/// The HTTP layer authorizes the live job before issuing a durable signal.
pub(crate) async fn signal(state: &AppState, id: Uuid, command: Command) -> anyhow::Result<()> {
    client(state)
        .await?
        .get_workflow_handle::<TextbookDraft>(id.to_string())
        .signal(
            TextbookDraft::control,
            command,
            WorkflowSignalOptions::default(),
        )
        .await?;
    Ok(())
}

/// Fetch transient control state only for the current, owner-authorized book.
pub(crate) async fn query(state: &AppState, id: Uuid) -> anyhow::Result<Progress> {
    Ok(client(state)
        .await?
        .get_workflow_handle::<TextbookDraft>(id.to_string())
        .query(TextbookDraft::status, (), WorkflowQueryOptions::default())
        .await?)
}
