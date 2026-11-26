//! Receipt lookup does not retry or recreate native Agent executions.
#![expect(
    dead_code,
    reason = "Reviewable interface skeleton; not wired into the application yet"
)]

use super::{access::ReadAccess, error::OperationError};
use crate::{
    models::operations::{OperationId, ReceiptLookup},
    storage::business::BusinessStore,
};

pub(crate) async fn write_receipt(
    _store: &BusinessStore,
    _access: &ReadAccess,
    _operation_id: OperationId,
) -> Result<ReceiptLookup, OperationError> {
    todo!(
        "Return committed history; no receipt does not prove the original invocation is no longer in flight"
    )
}
