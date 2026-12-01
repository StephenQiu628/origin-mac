use opju_core::{parse_opju_bytes, OpjuParseSummary};
use tauri::{Emitter, Manager};

mod native_io;
use native_io::{
    acknowledge_native_file, pending_native_files, pick_native_files, pick_native_save_path,
    read_native_file, write_native_file, NativeIo,
};

#[tauri::command]
fn parse_opju_file(path: String) -> Result<OpjuParseSummary, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("Failed to read {}: {}", path, e))?;
    Ok(parse_opju_bytes(&bytes))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(NativeIo::default())
        .invoke_handler(tauri::generate_handler![
            parse_opju_file,
            pending_native_files,
            acknowledge_native_file,
            pick_native_files,
            read_native_file,
            pick_native_save_path,
            write_native_file,
        ])
        .build(tauri::generate_context!())
        .expect("error while building OriginMac Tauri application")
        .run(|app, event| {
            #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
            if let tauri::RunEvent::Opened { urls } = event {
                // Store first: the WebView may not have mounted its listener yet.
                app.state::<NativeIo>().enqueue_urls(urls);
                if let Err(error) = app.emit("originmac://files-opened", ()) {
                    eprintln!("Could not notify frontend of queued files: {error}");
                }
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        });
}
