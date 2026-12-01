use opju_core::{parse_opju_bytes, OpjuParseSummary};

#[tauri::command]
fn parse_opju_file(path: String) -> Result<OpjuParseSummary, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("Failed to read {}: {}", path, e))?;
    Ok(parse_opju_bytes(&bytes))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![parse_opju_file])
        .run(tauri::generate_context!())
        .expect("error while running OriginMac Tauri application");
}
