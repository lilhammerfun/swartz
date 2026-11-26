//! Transactional business storage handle. Harness continues to own native session history.
#![expect(
    dead_code,
    reason = "Storage implementation follows review of the operation contracts"
)]

use std::path::PathBuf;

pub(crate) struct BusinessStore {
    database_path: PathBuf,
}

impl BusinessStore {
    pub(crate) fn open(_database_path: PathBuf) -> Result<Self, std::io::Error> {
        todo!(
            "Choose/open transactional local storage; do not split project, placement and receipts across independent commits"
        )
    }

    pub(crate) async fn begin_write(&self) -> Result<BusinessTransaction<'_>, std::io::Error> {
        todo!("Begin one real local transaction; no Harness/model wait inside it")
    }
}

pub(crate) struct BusinessTransaction<'store> {
    database: &'store BusinessStore,
}

impl BusinessTransaction<'_> {
    pub(crate) async fn commit(self) -> Result<(), std::io::Error> {
        todo!(
            "Atomically commit all business rows and receipt; dropping an uncommitted transaction must roll it back"
        )
    }
}
