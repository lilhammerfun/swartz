//! Assemble Tauri services and coordinate the in-process Rig thread with window and application exit.

mod agents;
mod clients;
mod commands;
mod config;
mod models;
mod services;
mod storage;

use std::{path::PathBuf, sync::Arc};

use tauri::Manager;

use services::{model::ModelService, tutor::TutorService};
use storage::projects::ProjectStore;

/// Resolve project storage; debug builds accept the existing isolated-data environment override.
fn project_file(app: &tauri::AppHandle) -> tauri::Result<PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("SWARTZ_PROJECTS_FILE") {
        return Ok(path.into());
    }
    Ok(app.path().app_local_data_dir()?.join("projects.json"))
}

/// Assemble desktop services and coordinate window destruction and Tutor thread shutdown.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let config = config::AppConfig::default();
            let model = Arc::new(ModelService::default());
            let projects = Arc::new(ProjectStore::new(project_file(app.handle())?));
            let conversations = app.path().app_local_data_dir()?.join("conversations");
            app.manage(
                TutorService::new(
                    model.clone(),
                    projects.clone(),
                    conversations,
                    config.context,
                )
                .map_err(std::io::Error::other)?,
            );
            app.manage(model);
            app.manage(projects);
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
                // Tauri can begin loading configured windows before setup registers services.
                && let Some(tutor) = webview.try_state::<TutorService>()
            {
                // Reloading replaces the JavaScript caller even when its native window remains open.
                tutor.cancel_owner(webview.window().label());
            }
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed)
                && let Some(tutor) = window.try_state::<TutorService>()
            {
                tutor.cancel_owner(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::model::load_model_settings,
            commands::model::save_model_settings,
            commands::tutor::load_conversations,
            commands::tutor::create_tutor_conversation,
            commands::tutor::run_tutor,
            commands::tutor::cancel_tutor,
            commands::projects::list_projects,
            commands::projects::get_project_detail,
            commands::projects::get_library,
            commands::projects::update_library
        ])
        .build(tauri::generate_context!())
        .expect("error while building Swartz")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit)
                && let Some(tutor) = app.try_state::<TutorService>()
            {
                tutor.shutdown();
            }
        });
}
