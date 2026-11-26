//! Persist model configuration in the native credential store.

use keyring::{Entry, Error as KeyringError};

use crate::models::model::ModelConfig;

const SERVICE: &str = "dev.swartz.desktop";
const ACCOUNT: &str = "model-settings";

fn keyring_entry() -> Result<Entry, String> {
    Entry::new(SERVICE, ACCOUNT).map_err(|_| {
        "System credential storage is unavailable. Unlock your keyring and try again.".into()
    })
}

pub(crate) fn read_config() -> Result<Option<ModelConfig>, String> {
    // Isolated native smoke tests never read or replace the user's keyring settings.
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("SWARTZ_MODEL_CONFIG_FILE") {
        let raw =
            std::fs::read(path).map_err(|_| "Could not read the test model configuration.")?;
        return serde_json::from_slice(&raw)
            .map(Some)
            .map_err(|_| "Invalid test model configuration.".into());
    }
    match keyring_entry()?.get_password() {
        Ok(raw) => serde_json::from_str(&raw).map(Some).map_err(|_| {
            "Saved model settings could not be read. Save them again in Settings.".into()
        }),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(_) => {
            Err("Unable to access model settings. Unlock your system keyring and try again.".into())
        }
    }
}

pub(crate) fn write_config(config: &ModelConfig) -> Result<(), String> {
    let serialized =
        serde_json::to_string(config).map_err(|_| "Could not save model settings.".to_string())?;
    // Example: {"apiFormat":"openai_responses","baseUrl":"https://api.deepseek.com","model":"deepseek-flash","apiKey":"sk-example"}
    keyring_entry()?.set_password(&serialized).map_err(|_| {
        "Could not save the API key. Unlock your system keyring and try again.".to_string()
    })
}
