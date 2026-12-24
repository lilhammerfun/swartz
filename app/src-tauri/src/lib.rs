//! Host the Web workspace in a native window. The configured web origin serves
//! both the UI and its API, so the server owns authentication, data and agent runs.

use tauri::{WebviewWindowBuilder, webview::NewWindowResponse};

/// Keep same-window navigation in the workspace. Open web links targeting a
/// new window in the system browser so provider sign-in never needs a native
/// callback, access to browser cookies or an IPC command exposed to the page.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            for window in &app.config().app.windows {
                WebviewWindowBuilder::from_config(app, window)?
                    .on_new_window(|url, _| {
                        if matches!(url.scheme(), "http" | "https")
                            && let Err(error) = webbrowser::open(url.as_str())
                        {
                            eprintln!("Could not open the system browser: {error}");
                        }
                        NewWindowResponse::Deny
                    })
                    .build()?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Swartz");
}
