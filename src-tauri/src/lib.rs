use std::fs;
use std::path::PathBuf;

use tauri::Manager;

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|error| format!("{path}: {error}"))
}

#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    fs::write(&path, contents).map_err(|error| format!("{path}: {error}"))
}

fn draft_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.join("draft.excalidraw"))
}

#[tauri::command]
fn read_draft(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = draft_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn write_draft(app: tauri::AppHandle, contents: String) -> Result<(), String> {
    let path = draft_path(&app)?;
    fs::write(path, contents).map_err(|error| error.to_string())
}

/// The `.excalidraw` path passed by the OS when the app is opened via file association.
#[tauri::command]
fn initial_file() -> Option<String> {
    std::env::args()
        .skip(1)
        .find(|arg| arg.to_lowercase().ends_with(".excalidraw"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_text_file,
            write_text_file,
            read_draft,
            write_draft,
            initial_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
