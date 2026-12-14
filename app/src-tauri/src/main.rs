//! Launch the native desktop host without an additional console in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Share application setup with the mobile entry point.
fn main() {
    swartz_lib::run()
}
