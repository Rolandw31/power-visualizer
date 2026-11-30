//! Desktop shell for Power Visualizer.
//!
//! All modelling and solving happens in the web frontend (TypeScript), so the
//! same app runs in a browser. The native side only provides file dialogs and
//! filesystem access for opening/saving projects and exporting reports.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .run(tauri::generate_context!())
        .expect("error while running Power Visualizer");
}
