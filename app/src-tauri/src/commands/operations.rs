#![expect(
    dead_code,
    reason = "New IPC operations are not registered until implementation"
)]

use super::error::CommandError;
use crate::{
    models::operations::{OperationId, ReceiptLookup},
    services::{access::ReadAccess, operations},
    storage::business::BusinessStore,
};

#[tauri::command]
pub(crate) async fn write_receipt(
    store: tauri::State<'_, BusinessStore>,
    operation_id: OperationId,
) -> Result<ReceiptLookup, CommandError> {
    operations::write_receipt(store.inner(), &ReadAccess::Learner, operation_id)
        .await
        .map_err(Into::into)
}
