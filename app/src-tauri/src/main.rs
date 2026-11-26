// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args()
        .nth(1)
        .is_some_and(|arg| matches!(arg.as_str(), "acp" | "acp-session"))
    {
        if let Err(error) = swartz_lib::run_harness() {
            eprintln!("{error}");
            std::process::exit(1);
        }
    } else {
        swartz_lib::run()
    }
}
