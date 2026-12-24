//! Keep one in-memory model catalog for the server without delaying startup or chat requests.
use crate::{AppState, clients::catalog};
use std::time::Duration;

/// Start once per server. Only successful downloads replace the current snapshot; a cold
/// start without network access can still use the catalog packaged with Rig.
pub fn start(state: &AppState) {
    let http = state.http.clone();
    let current = state.catalog.clone();
    tokio::spawn(async move {
        let mut etag = None;
        loop {
            match catalog::fetch(&http, etag.as_ref()).await {
                Ok(Some((catalog, tag))) => {
                    let models = catalog.iter().count();
                    current.send_replace(catalog);
                    etag = tag;
                    tracing::info!(models, "Updated Rig model catalog from models.dev");
                }
                Ok(None) => tracing::debug!("Rig model catalog unchanged"),
                Err(error) => tracing::warn!(%error, "Keeping current Rig model catalog"),
            }
            tokio::time::sleep(Duration::from_secs(3600)).await;
        }
    });
}
