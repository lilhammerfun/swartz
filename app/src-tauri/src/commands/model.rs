//! Tauri adapters for loading and saving model settings.

use std::sync::Arc;

use crate::services::model::{ModelInput, ModelService, ModelSettings};

/// Read the current model configuration without returning the stored secret.
#[tauri::command]
pub(crate) async fn load_model_settings(
    service: tauri::State<'_, Arc<ModelService>>,
) -> Result<ModelSettings, String> {
    service.settings().await
}

/// Apply a model selection and persist any credential update through the model service.
#[tauri::command]
pub(crate) async fn save_model_settings(
    service: tauri::State<'_, Arc<ModelService>>,
    input: ModelInput,
) -> Result<ModelSettings, String> {
    service.save(input).await
}
