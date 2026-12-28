//! Host the Web workspace in a native window. The configured web origin serves
//! both the UI and its API, so the server owns authentication, data and agent runs.

#[cfg(desktop)]
use tauri::{WebviewWindowBuilder, webview::NewWindowResponse};

/// Open browser approval links outside the workspace without sharing cookies.
/// WKWebView on iOS lacks Tauri's new-window hook, so the iOS configuration
/// creates the window and scopes the opener plugin to web links only.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "ios")]
    let builder = builder.plugin(tauri_plugin_opener::init());
    #[cfg(desktop)]
    let builder = builder.setup(|app| {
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
    });
    builder
        .run(tauri::generate_context!())
        .expect("error while running Swartz");
}
