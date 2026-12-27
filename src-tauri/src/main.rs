//! A small prototype: Blattwerk with Tauri in the place of Electron. It opens, saves and typesets projects, and it only runs with a test folder.
mod files;
mod tex;
use files::{Entry, Project};
use serde_json::json;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{atomic::AtomicU64, Mutex};
use tauri::menu::{MenuBuilder, MenuItem, SubmenuBuilder};
use tauri::webview::{Color, NewWindowResponse, WebviewWindowBuilder};
use tauri::{ipc::Response, AppHandle, Manager, State, Url, WebviewUrl, WebviewWindow, WindowEvent};
use tex::{Known, Made, Tex};

struct Root(PathBuf);
type Answer<T> = Result<T, &'static str>;
fn no(e: std::io::Error) -> &'static str {
    match e.kind() { std::io::ErrorKind::StorageFull => "full", std::io::ErrorKind::PermissionDenied => "denied", _ => "other" }
}
/// Only a .tex file the project really has can be typeset.
fn asked(root: &Path, id: &str, main: &str) -> Answer<PathBuf> {
    let dir = files::folder(root, id).map_err(no)?;
    if main.to_lowercase().ends_with(".tex") && files::walk(&dir).map_err(no)?.iter().any(|f| f == main) { Ok(dir) } else { Err("bad request") }
}

#[tauri::command(async)]
fn load(root: State<Root>) -> Answer<Vec<Project>> { files::load(&root.0).map_err(no) }
#[tauri::command(async)]
fn write(root: State<Root>, saving: State<Mutex<()>>, id: &str, was: Option<Entry>, now: Entry) -> Answer<bool> {
    let _one = saving.lock().unwrap();
    files::write(&root.0, id, was, now).map_err(no)
}
#[tauri::command(async)]
fn compile(window: WebviewWindow, root: State<Root>, tex: State<Tex>, id: &str, main: &str) -> Answer<Made> {
    let dir = asked(&root.0, id, main)?;
    Ok(tex.compile(id, &dir, main, |step, name| {
        let _ = window.eval(format!("dispatchEvent(new CustomEvent('blattwerk-step', {{ detail: {} }}))", json!([id, { "step": step, "name": name }])));
    }))
}
#[tauri::command(async)]
fn last(root: State<Root>, tex: State<Tex>, id: &str, main: &str) -> Answer<Option<Known>> { Ok(tex.last(id, &asked(&root.0, id, main)?, main)) }
#[tauri::command(async)]
fn made(tex: State<Tex>, id: &str, sync: bool) -> Answer<Response> { tex.made(id, sync).map(Response::new).map_err(no) }
#[tauri::command(async)]
fn cancel(tex: State<Tex>) { tex.cancel() }
/// The window only closes when everything is stored; otherwise it stays open.
#[tauri::command]
fn flushed(app: AppHandle, ok: bool) { if ok { app.exit(0) } }
#[tauri::command]
fn report(text: &str) { if cfg!(feature = "measure") { println!("{text}") } }

fn outside(url: &Url) { if ["http", "https", "mailto"].contains(&url.scheme()) { let _ = Command::new("/usr/bin/open").arg(url.as_str()).spawn(); } }

/// Is it the home folder itself, however its path is written? Nothing when that can not be told.
fn real_home(dir: &Path) -> Option<bool> {
    let [a, b] = [std::fs::metadata(dir).ok()?, std::fs::metadata(std::env::var_os("HOME")?).ok()?];
    Some((a.dev(), a.ino()) == (b.dev(), b.ino()))
}

fn main() {
    let Some(home) = std::env::var_os("BLATTWERK_HOME").map(PathBuf::from).filter(|h| h.is_absolute() && real_home(h) == Some(false)) else {
        eprintln!("This prototype only runs with a test folder: set BLATTWERK_HOME to one.");
        std::process::exit(1);
    };
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![load, write, compile, last, made, cancel, flushed, report])
        .setup(move |app| {
            let (root, tools) = (home.join("Documents/Blattwerk"), app.path().resource_dir()?.join("tex"));
            std::fs::create_dir_all(&root)?;
            app.manage(Root(root));
            app.manage(Mutex::new(()));
            app.manage(Tex { bin: tools.join("bin"), packages: tools.join("packages"), support: tools.join("support"), work: home.join("Library/Caches/Blattwerk"), hide: home.clone(),
                offline: std::env::var_os("BLATTWERK_OFFLINE").is_some(), busy: Mutex::new(false), turn: AtomicU64::new(0), leash: Mutex::new(None) });
            // Without this menu macOS knows no ⌘C and ⌘V. The usual end would not wait for the last save.
            let quit = MenuItem::with_id(app, "quit", "Quit", true, Some("Cmd+Q"))?;
            let menu = MenuBuilder::new(app).item(&SubmenuBuilder::new(app, "Blattwerk").item(&quit).build()?).item(&SubmenuBuilder::new(app, "Edit").cut().copy().paste().select_all().build()?).build()?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, _| { if let Some(w) = app.get_webview_window("main") { let _ = w.close(); } });
            let mut script = include_str!("../../dist-tauri/bridge.js").to_string();
            if cfg!(feature = "measure") { if let Some(f) = std::env::var_os("BLATTWERK_SCRIPT") { script += &std::fs::read_to_string(f)? } }
            let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into())).title("Blattwerk").inner_size(1360.0, 880.0).min_inner_size(480.0, 400.0)
                .background_color(Color(0x1b, 0x22, 0x2c, 255)).disable_drag_drop_handler().initialization_script(script)
                .on_navigation(|u| { let own = u.scheme() == "tauri" && u.host_str() == Some("localhost"); if !own { outside(u) } own })
                .on_new_window(|u, _| { outside(&u); NewWindowResponse::Deny }).build()?;
            let page = w.clone();
            w.on_window_event(move |e| if let WindowEvent::CloseRequested { api, .. } = e { api.prevent_close(); let _ = page.eval("dispatchEvent(new Event('blattwerk-flush'))"); });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the window could not be opened");
}
