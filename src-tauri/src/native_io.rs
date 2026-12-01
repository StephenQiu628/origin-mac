//! Transports original bytes; rich OPJU parsing belongs to the frontend.
//! Finder opens survive frontend startup and remain queued until acknowledged.
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{atomic::{AtomicU64, Ordering}, Mutex},
    time::UNIX_EPOCH,
};
use tauri::{ipc::{InvokeBody, Request, Response}, AppHandle, Manager, State, Url};
use tauri_plugin_dialog::DialogExt;

const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;
const INPUT_EXTENSIONS: &[&str] = &["opju", "opj", "omac", "csv", "tsv", "txt", "xlsx", "xls"];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeFileInfo {
    path: String,
    name: String,
    size: u64,
    last_modified: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct OpenRequest {
    id: u64,
    file: Option<NativeFileInfo>,
    error: Option<String>,
}

#[derive(Default)]
pub struct NativeIo {
    sequence: AtomicU64,
    pending: Mutex<VecDeque<OpenRequest>>,
    readable: Mutex<HashSet<PathBuf>>,
    save_targets: Mutex<HashMap<String, PathBuf>>,
}

impl NativeIo {
    fn next_id(&self) -> u64 { self.sequence.fetch_add(1, Ordering::Relaxed) + 1 }

    fn grant_read(&self, path: &Path) -> Result<NativeFileInfo, String> {
        let info = describe_input(path)?;
        self.readable.lock().map_err(|_| "File access state is unavailable")?
            .insert(PathBuf::from(&info.path));
        Ok(info)
    }

    pub fn enqueue_urls(&self, urls: Vec<Url>) {
        for url in urls {
            let result = url.to_file_path()
                .map_err(|_| format!("Unsupported file URL: {url}"))
                .and_then(|path| self.grant_read(&path));
            let (file, error) = match result {
                Ok(file) => (Some(file), None),
                Err(error) => (None, Some(error)),
            };
            self.pending.lock().unwrap_or_else(|e| e.into_inner()).push_back(OpenRequest {
                id: self.next_id(), file, error,
            });
        }
    }

    fn snapshot(&self) -> Vec<OpenRequest> {
        self.pending.lock().unwrap_or_else(|e| e.into_inner()).iter().cloned().collect()
    }

    fn acknowledge(&self, id: u64) {
        self.pending.lock().unwrap_or_else(|e| e.into_inner()).retain(|request| request.id != id);
    }
}

fn describe_input(path: &Path) -> Result<NativeFileInfo, String> {
    let path = fs::canonicalize(path).map_err(|e| format!("Cannot open {}: {e}", path.display()))?;
    let extension = path.extension().and_then(|x| x.to_str()).unwrap_or("").to_ascii_lowercase();
    if !INPUT_EXTENSIONS.contains(&extension.as_str()) {
        return Err(format!("Unsupported file type: {}", path.display()));
    }
    let metadata = fs::metadata(&path).map_err(|e| e.to_string())?;
    if !metadata.is_file() { return Err("Please select a file, not a folder".into()); }
    if metadata.len() > MAX_FILE_BYTES { return Err("File exceeds the 512 MiB import limit".into()); }
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let last_modified = metadata.modified().ok().and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64).unwrap_or(0);
    Ok(NativeFileInfo { path: path.to_string_lossy().into_owned(), name, size: metadata.len(), last_modified })
}

#[tauri::command]
pub fn pending_native_files(state: State<'_, NativeIo>) -> Vec<OpenRequest> { state.snapshot() }

#[tauri::command]
pub fn acknowledge_native_file(id: u64, state: State<'_, NativeIo>) { state.acknowledge(id); }

#[tauri::command]
pub async fn pick_native_files(app: AppHandle) -> Result<Vec<NativeFileInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file().set_title("Open project or data")
            .add_filter("Origin projects and data", INPUT_EXTENSIONS);
        if let Some(window) = app.get_webview_window("main") { dialog = dialog.set_parent(&window); }
        let Some(paths) = dialog.blocking_pick_files() else { return Ok(Vec::new()); };
        let state = app.state::<NativeIo>();
        paths.into_iter().map(|path| {
            let path = path.into_path().map_err(|e| e.to_string())?;
            state.grant_read(&path)
        }).collect()
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn read_native_file(path: String, app: AppHandle) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let info = describe_input(Path::new(&path))?;
        let allowed = app.state::<NativeIo>().readable.lock()
            .map_err(|_| "File access state is unavailable")?.contains(Path::new(&info.path));
        if !allowed { return Err("Choose the file in Open, Finder, or the Dock first".into()); }
        // Bound the actual read if another process grows the file after stat.
        let file = fs::File::open(&info.path).map_err(|e| e.to_string())?;
        let mut bytes = Vec::with_capacity(info.size as usize);
        file.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_FILE_BYTES { return Err("File exceeds the 512 MiB import limit".into()); }
        Ok(Response::new(bytes))
    }).await.map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
pub struct FileFilter { name: String, extensions: Vec<String> }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOptions {
    default_name: String,
    filters: Option<Vec<FileFilter>>,
    title: Option<String>,
}

#[derive(Serialize)]
pub struct SaveTarget { token: String, path: String }

#[tauri::command]
pub async fn pick_native_save_path(options: SaveOptions, app: AppHandle) -> Result<Option<SaveTarget>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let name = Path::new(&options.default_name).file_name().and_then(|s| s.to_str())
            .filter(|s| !s.is_empty()).unwrap_or("OriginMac.omac");
        let mut dialog = app.dialog().file().set_file_name(name)
            .set_title(options.title.unwrap_or_else(|| "Save file".into()));
        for filter in options.filters.unwrap_or_default() {
            let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
            if !extensions.is_empty() { dialog = dialog.add_filter(filter.name, &extensions); }
        }
        if let Some(window) = app.get_webview_window("main") { dialog = dialog.set_parent(&window); }
        let Some(path) = dialog.blocking_save_file() else { return Ok(None); };
        let path = path.into_path().map_err(|e| e.to_string())?;
        let state = app.state::<NativeIo>();
        let token = state.next_id().to_string();
        state.save_targets.lock().map_err(|_| "Save state is unavailable")?.insert(token.clone(), path.clone());
        Ok(Some(SaveTarget { token, path: path.to_string_lossy().into_owned() }))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn write_native_file(request: Request<'_>, app: AppHandle) -> Result<(), String> {
    let token = request.headers().get("x-originmac-save-token")
        .and_then(|value| value.to_str().ok()).ok_or("Missing save authorization")?;
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) if bytes.len() as u64 <= MAX_FILE_BYTES => bytes.clone(),
        InvokeBody::Raw(_) => return Err("Export exceeds the 512 MiB limit".into()),
        _ => return Err("Expected raw binary file content".into()),
    };
    let path = app.state::<NativeIo>().save_targets.lock().map_err(|_| "Save state is unavailable")?
        .remove(token).ok_or("Save target expired; open the Save dialog again")?;
    tauri::async_runtime::spawn_blocking(move || atomic_write(&path, &bytes)).await.map_err(|e| e.to_string())?
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("Save target has no parent directory")?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    if let Ok(metadata) = fs::metadata(path) {
        temporary.as_file().set_permissions(metadata.permissions()).map_err(|e| e.to_string())?;
    }
    temporary.write_all(bytes).map_err(|e| e.to_string())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    temporary.persist(path).map_err(|e| format!("Could not save {}: {}", path.display(), e.error))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cold_start_queue_survives_snapshot_and_acknowledges_only_one_open() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("Chinese-name-\u{6837}\u{672c}.opju");
        fs::write(&path, [0, 255, 13, 10]).unwrap();
        let state = NativeIo::default();
        let url = Url::from_file_path(&path).unwrap();
        state.enqueue_urls(vec![url.clone(), url]);
        let requests = state.snapshot();
        assert_eq!(requests.len(), 2);
        assert_eq!(state.snapshot().len(), 2);
        assert_eq!(requests[0].file.as_ref().unwrap().size, 4);
        assert_ne!(requests[0].id, requests[1].id);
        state.acknowledge(requests[0].id);
        assert_eq!(state.snapshot()[0].id, requests[1].id);
    }

    #[test]
    fn malformed_opens_surface_errors_without_read_grants() {
        let state = NativeIo::default();
        state.enqueue_urls(vec![Url::parse("https://example.com/project.opju").unwrap()]);
        assert!(state.snapshot()[0].error.is_some());
        assert!(state.readable.lock().unwrap().is_empty());
    }

    #[test]
    fn atomic_export_preserves_binary_bytes_and_replaces_existing_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("figure.png");
        fs::write(&path, b"previous longer content").unwrap();
        atomic_write(&path, &[0, 255, 1, 128]).unwrap();
        assert_eq!(fs::read(&path).unwrap(), [0, 255, 1, 128]);
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
    }

    #[test]
    fn failed_export_keeps_existing_directory_and_cleans_temporary_file() {
        let directory = tempfile::tempdir().unwrap();
        let target = directory.path().join("existing-folder");
        fs::create_dir(&target).unwrap();
        assert!(atomic_write(&target, b"must not replace a directory").is_err());
        assert!(target.is_dir());
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
    }
}
