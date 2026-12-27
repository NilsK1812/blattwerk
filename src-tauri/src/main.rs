//! Blattwerk with Tauri in the place of Electron. Until everything of electron/ is here, it only runs with a test folder.
mod disk;
mod format;
mod grammar;
mod history;
mod net;
mod place;
mod tex;
use disk::{Disk, Entry, Outcome, Patch};
use grammar::{Grammar, LANGS};
use history::{good_title, good_version, listed, History, Keeper, Shown};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{atomic::{AtomicBool, AtomicU64, Ordering::SeqCst}, mpsc::{channel, RecvTimeoutError}, Arc, Mutex};
use std::time::Duration;
use tauri::menu::{MenuBuilder, MenuItem, SubmenuBuilder};
use tauri::webview::{Color, NewWindowResponse, WebviewWindowBuilder};
use tauri::{ipc::Response, AppHandle, Manager, State, Url, WebviewUrl, WebviewWindow, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tex::{Job, Known, Made, Tex};

struct App {
    disk: Mutex<Disk>,
    /// Apart from the disk, because that one is busy while a project moves.
    halt: Arc<AtomicBool>,
    tex: Tex,
    grammar: Arc<Grammar>,
    keeper: Keeper,
    asking: AtomicBool,
    /// Folders the person has chosen. The page gets a key and can never name a folder itself.
    spots: Mutex<HashMap<String, PathBuf>>,
    choosing: Mutex<()>,
    prefs: Mutex<Value>,
    settings: PathBuf,
    home: PathBuf,
}
type Answer<T> = Result<T, &'static str>;
const BAD: &str = "bad request";
type Here<'a> = State<'a, App>;

/// Only what the settings know, and only in words they know.
fn taken(p: &Value) -> Value {
    let mut out = json!({});
    for (k, fine) in [("lang", matches!(p["lang"].as_str(), Some("de" | "en"))), ("theme", matches!(p["theme"].as_str(), Some("light" | "dark" | "system"))), ("banner", p["banner"].is_boolean()),
        ("name", p["name"].as_str().is_some_and(|x| x.len() < 500)), ("mail", p["mail"].as_str().is_some_and(|x| x.len() < 500))] { if fine { out[k] = p[k].clone() } }
    out
}
impl App {
    fn say(&self, en: &'static str, de: &'static str) -> &'static str { if self.prefs.lock().unwrap()["lang"] == "de" { de } else { en } }
    fn spot(&self, key: &str) -> Answer<PathBuf> { self.spots.lock().unwrap().get(key).cloned().ok_or(BAD) }
    /// Only a .tex file the project really has can be typeset. What the library adds is only ever a list of sources.
    fn job(&self, id: &str, main: String, more: Option<Entry>) -> Answer<Job> {
        let (dir, files) = self.disk.lock().unwrap().files(id).ok_or(BAD)?;
        let fine = files.contains_key(&main) && main.to_lowercase().ends_with(".tex") && more.as_ref().is_none_or(|m| place::good(&m.name) && m.name.to_lowercase().ends_with(".bib") && m.data.is_none());
        if fine { Ok(Job { dir, files, main, more }) } else { Err(BAD) }
    }
}
fn tell(w: &WebviewWindow, name: &str, detail: Value) { let _ = w.eval(format!("dispatchEvent(new CustomEvent('blattwerk-{name}', {{ detail: {detail} }}))")); }

#[tauri::command(async)]
fn load(app: Here) -> (Outcome, Value) {
    let (out, ids) = { let mut d = app.disk.lock().unwrap(); let out = d.load(); (out, d.ids()) };
    if out.problem.is_none() { app.tex.tidy(&ids) }
    (out, app.prefs.lock().unwrap().clone())
}
#[tauri::command(async)]
fn scan(app: Here) -> Outcome { app.disk.lock().unwrap().scan() }
#[tauri::command(async)]
fn file(app: Here, id: &str, name: &str) -> Option<Entry> { app.disk.lock().unwrap().file(id, name) }
#[tauri::command(async)]
fn save(app: Here, patch: Patch) -> Answer<Outcome> { let spots = app.spots.lock().unwrap().clone(); app.disk.lock().unwrap().save(patch, &spots).map_err(|e| e.kind()) }
#[tauri::command(async)]
fn prefs(app: Here, prefs: Value) -> Answer<()> {
    let new = taken(&prefs);
    *app.prefs.lock().unwrap() = new.clone();
    disk::put_whole(&app.settings, new.to_string().as_bytes()).map_err(|_| "other")
}

/// Asks for a folder. A test can not use the window of the system; then a file in its folder says what the person chooses.
#[tauri::command(async)]
fn pick(window: WebviewWindow, app: Here, what: &str, id: Option<&str>) -> Answer<Option<Value>> {
    let (Ok(_one), project) = (app.choosing.try_lock(), what == "project") else { return Err(BAD) };
    if !project && what != "place" { return Err(BAD) }
    let test: Option<Value> = std::fs::read(app.home.join("pick.json")).ok().and_then(|x| serde_json::from_slice(&x).ok());
    let dir = match &test {
        Some(t) => t["folder"].as_str().map(PathBuf::from),
        None => window.dialog().file().set_parent(&window).set_title(if project { app.say("Choose the folder with your LaTeX files.", "Wähle den Ordner mit deinen LaTeX-Dateien.") } else { app.say("Choose the folder the project folder is put into.", "Wähle den Ordner, in den der Projektordner kommt.") }).blocking_pick_folder().and_then(|x| x.into_path().ok()),
    };
    let Some(dir) = dir.map(|d| std::fs::canonicalize(&d).unwrap_or(d)) else { return Ok(None) };
    let (label, no) = { let d = app.disk.lock().unwrap(); (d.label(&dir), d.refuse(&dir, project, id).err().map(|e| e.kind())) };
    // A folder that is in the list already is simply opened.
    if no.is_some() && (no != Some("taken") || id.is_some()) { return Ok(Some(json!({ "label": label, "no": no }))) }
    if project && no.is_none() && Disk::big(&dir) {
        let go = match &test {
            Some(t) => t["big"] == true,
            None => window.dialog().message(app.say("Blattwerk reads all files in it and can get slow. A folder with only one document is better.", "Blattwerk liest alle Dateien darin und kann langsam werden. Besser ist ein Ordner mit nur einem Dokument.")).title(app.say("This folder is very large.", "Dieser Ordner ist sehr groß.")).kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(app.say("Open anyway", "Trotzdem öffnen").into(), app.say("Cancel", "Abbrechen").into())).parent(&window).blocking_show(),
        };
        if !go { return Ok(None) }
    }
    let into = uuid::Uuid::new_v4().to_string();
    app.spots.lock().unwrap().insert(into.clone(), dir);
    Ok(Some(json!({ "into": into, "label": label })))
}
#[tauri::command(async)]
fn place_for_new(app: Here) -> Value { let d = app.disk.lock().unwrap(); let (dir, own, away) = d.home_for_new(); json!({ "label": d.label(&dir), "own": own, "away": away }) }
#[tauri::command(async)]
fn set_base(app: Here, into: Option<&str>) -> Answer<Outcome> { let dir = into.map(|k| app.spot(k)).transpose()?; Ok(app.disk.lock().unwrap().set_base(dir.as_deref())) }
#[tauri::command(async)]
fn open_folder(app: Here, into: &str) -> Answer<Outcome> { let dir = app.spot(into)?; Ok(app.disk.lock().unwrap().open(&dir)) }
#[tauri::command(async)]
fn locate(app: Here, id: &str, into: &str) -> Answer<Outcome> { let dir = app.spot(into)?; Ok(app.disk.lock().unwrap().locate(id, &dir)) }
#[tauri::command(async)]
fn shift(window: WebviewWindow, app: Here, id: &str, into: &str) -> Answer<Outcome> { let dir = app.spot(into)?; Ok(app.disk.lock().unwrap().shift(id, &dir, &|done| tell(&window, "moving", json!(done)))) }
#[tauri::command(async)]
fn stop_move(app: Here) { app.halt.store(true, SeqCst) }
#[tauri::command(async)]
fn leave(app: Here, ids: Vec<String>) -> Outcome { app.disk.lock().unwrap().leave(&ids) }
#[tauri::command(async)]
fn reveal(app: Here, id: &str) -> bool { app.disk.lock().unwrap().folder_of(id).is_some_and(|d| Command::new("/usr/bin/open").arg("-R").arg(d).status().is_ok_and(|s| s.success())) }

#[tauri::command(async)]
fn compile(window: WebviewWindow, app: Here, id: &str, main: String, more: Option<Entry>) -> Answer<Made> {
    Ok(app.tex.compile(id, &app.job(id, main, more)?, |step, name| tell(&window, "step", json!([id, { "step": step, "name": name }]))))
}
#[tauri::command(async)]
fn last(app: Here, id: &str, main: String, more: Option<Entry>) -> Answer<Option<Known>> { Ok(app.tex.last(id, &app.job(id, main, more)?)) }
#[tauri::command(async)]
fn made(app: Here, id: &str, sync: bool) -> Answer<Response> { app.tex.made(id, sync).map(Response::new).map_err(|_| "missing") }
#[tauri::command(async)]
fn cancel(app: Here) { app.tex.cancel() }

// ---- Earlier versions. The page names a project, a version and files, never a place on the disk.
impl App {
    fn history<T: Send + 'static>(&self, job: impl FnOnce(&mut History) -> std::io::Result<T> + Send + 'static) -> Result<T, String> { self.keeper.ask(Duration::from_secs(600), job).ok_or("time")?.map_err(|e| e.to_string()) }
    fn known(&self, id: String, version: &str) -> Answer<String> { if good_version(version) && self.disk.lock().unwrap().now(&id).is_some() { Ok(id) } else { Err(BAD) } }
}
#[tauri::command(async)]
fn versions(app: Here, id: String) -> Result<Shown, String> { let now = listed(&app.disk.lock().unwrap().now(&id).ok_or(BAD)?); app.history(move |h| h.list(&id, now)) }
#[tauri::command(async)]
fn version_file(app: Here, id: String, version: String, name: String) -> Result<Entry, String> { let id = app.known(id, &version)?; app.history(move |h| h.file(&id, &version, &name)) }
#[tauri::command(async)]
fn add_version(app: Here, id: String, name: Option<String>, why: Option<&str>) -> Result<String, String> {
    if name.as_ref().is_some_and(|n| !good_title(n)) { return Err(BAD.into()) }
    let why = if name.is_some() { "named" } else if why == Some("format") { "format" } else { "before" };
    let now = app.disk.lock().unwrap().now(&id).ok_or(BAD)?;
    app.history(move |h| h.take(&id, now, why, name.map(|n| n.trim().into())))
}
#[tauri::command(async)]
fn name_version(app: Here, id: String, version: String, name: String) -> Result<(), String> { let id = app.known(id, &version)?; if !good_title(&name) { return Err(BAD.into()) } app.history(move |h| h.rename(&id, &version, name.trim().into())) }
#[tauri::command(async)]
fn drop_version(app: Here, id: String, version: String) -> Result<(), String> { let id = app.known(id, &version)?; app.history(move |h| h.remove(&id, &version)) }
/// How files were before another program changed them.
#[tauri::command(async)]
fn was(app: Here, id: &str, old: Vec<(String, Option<Entry>)>) -> Answer<()> { app.disk.lock().unwrap().was(id, old).map_err(|e| e.kind()) }

#[tauri::command(async)]
fn tidy_text(app: Here, text: String, style: Value) -> Result<String, String> { format::format(&app.tex.bin, text, &format::style(&style).ok_or(BAD)?).map_err(|e| e.to_string()) }

// ---- The grammar check. The page can start and stop the download, but names no address, no file and no version.
#[tauri::command(async)]
fn grammar_state(app: Here) -> Value { app.grammar.state() }
#[tauri::command(async)]
fn setup_grammar(app: Here) { app.grammar.setup() }
#[tauri::command(async)]
fn stop_setup(app: Here) { app.grammar.stop() }
#[tauri::command(async)]
fn remove_grammar(app: Here) -> Result<(), String> { app.grammar.remove().map_err(|e| e.to_string()) }
#[tauri::command(async)]
fn rest_grammar(app: Here) { app.grammar.end() }
#[tauri::command(async)]
fn check_text(app: Here, lang: &str, text: &str, keep: Vec<String>) -> Answer<String> {
    if !LANGS.contains(&lang) || keep.len() > 5 || !keep.iter().all(|k| LANGS.contains(&k.as_str())) || text.encode_utf16().count() > 20_000 { return Err(BAD) }
    app.grammar.check(lang, text, &keep)
}
/// Asks one catalogue about a DOI or an ISBN. One question at a time.
#[tauri::command]
async fn ask(app: Here<'_>, catalogue: String, value: String) -> Answer<Option<String>> {
    if app.tex.offline { return Err("offline") }
    if app.asking.swap(true, SeqCst) { return Err(BAD) }
    let got = net::ask(&catalogue, &value).await;
    app.asking.store(false, SeqCst);
    got
}

/// The window only closes when everything is stored; otherwise it stays open. A slow disk does not keep it open for ever.
#[tauri::command(async)]
fn flushed(handle: AppHandle, app: Here, ok: bool) {
    if !ok { return }
    app.disk.lock().unwrap().keep(true);
    app.keeper.ask(Duration::from_secs(10), |_| ());
    app.grammar.end();
    handle.exit(0)
}
#[tauri::command]
fn report(text: &str) { if cfg!(feature = "measure") { println!("{text}") } }

fn outside(url: &Url) { if ["http", "https", "mailto"].contains(&url.scheme()) { let _ = Command::new("/usr/bin/open").arg(url.as_str()).spawn(); } }
/// Is it the home folder itself, however its path is written? Nothing when that can not be told.
fn real_home(dir: &Path) -> Option<bool> {
    let [a, b] = [std::fs::metadata(dir).ok()?, std::fs::metadata(std::env::var_os("HOME")?).ok()?];
    Some((a.dev(), a.ino()) == (b.dev(), b.ino()))
}
/// Tests must not fill the person's Trash, so they can name a folder in its place.
fn trash(path: &Path) -> bool {
    if let Some(bin) = std::env::var_os("BLATTWERK_TRASH") { return std::fs::rename(path, Path::new(&bin).join(uuid::Uuid::new_v4().to_string())).is_ok() }
    let mut t = trash::TrashContext::default();
    // The other way asks the Finder, which needs a permission of its own.
    #[cfg(target_os = "macos")]
    trash::macos::TrashContextExtMacos::set_delete_method(&mut t, trash::macos::DeleteMethod::NsFileManager);
    t.delete(path).is_ok()
}

fn main() {
    let Some(home) = std::env::var_os("BLATTWERK_HOME").map(PathBuf::from).filter(|h| h.is_absolute() && real_home(h) == Some(false)) else {
        eprintln!("This version only runs with a test folder: set BLATTWERK_HOME to one.");
        std::process::exit(1);
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![load, scan, file, save, prefs, pick, place_for_new, set_base, open_folder, locate, shift, stop_move, leave, reveal, compile, last, made, cancel, versions, version_file, add_version, name_version, drop_version, was, tidy_text, grammar_state, setup_grammar, stop_setup, remove_grammar, rest_grammar, check_text, ask, flushed, report])
        .setup(move |app| {
            let (own, parts) = (home.join("Library/Application Support/Blattwerk"), app.path().resource_dir()?);
            let (tools, offline, handle) = (parts.join("tex"), std::env::var_os("BLATTWERK_OFFLINE").is_some(), app.handle().clone());
            std::fs::create_dir_all(&own)?;
            let (changed, heard) = channel();
            let mut disk = Disk::new(home.join("Documents/Blattwerk"), own.clone(), home.clone(), Box::new(trash), changed);
            // Tests may ask for versions more often.
            if let Some(ms) = std::env::var("BLATTWERK_HISTORY_MS").ok().and_then(|x| x.parse().ok()) { disk.every = Duration::from_millis(ms) }
            let settings = own.join("settings.json");
            app.manage(App {
                grammar: Grammar::new(own.join("Grammar"), parts.join("grammar"), offline, Box::new(move |s| if let Some(w) = handle.get_webview_window("main") { tell(&w, "grammar", s) })),
                keeper: disk.keeper.clone(), asking: AtomicBool::new(false), halt: disk.halt.clone(), disk: Mutex::new(disk), spots: Mutex::default(), choosing: Mutex::default(),
                prefs: Mutex::new(taken(&std::fs::read(&settings).ok().and_then(|x| serde_json::from_slice(&x).ok()).unwrap_or_default())), settings,
                tex: Tex { bin: tools.join("bin"), packages: tools.join("packages"), support: tools.join("support"), work: home.join("Library/Caches/Blattwerk"), hide: home.clone(),
                    offline, busy: Mutex::new(false), turn: AtomicU64::new(0), leash: Mutex::new(None) },
                home,
            });
            // Without this menu macOS knows no ⌘C and ⌘V. The usual end would not wait for the last save.
            let quit = MenuItem::with_id(app, "quit", "Quit", true, Some("Cmd+Q"))?;
            let menu = MenuBuilder::new(app).item(&SubmenuBuilder::new(app, "Blattwerk").item(&quit).build()?).item(&SubmenuBuilder::new(app, "Edit").cut().copy().paste().select_all().build()?).build()?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, _| { if let Some(w) = app.get_webview_window("main") { let _ = w.close(); } });
            let mut script = include_str!("../../dist-tauri/bridge.js").to_string();
            if cfg!(feature = "measure") { if let Some(f) = std::env::var_os("BLATTWERK_SCRIPT") { script += &std::fs::read_to_string(f)? } }
            let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into())).title("Blattwerk").inner_size(1360.0, 880.0).min_inner_size(480.0, 400.0)
                .background_color(Color(0x1b, 0x22, 0x2c, 255))
                // macOS draws nothing in a window behind others, and a check would wait for ever.
                .always_on_top(cfg!(feature = "measure")).visible_on_all_workspaces(cfg!(feature = "measure")).focused(!cfg!(feature = "measure")).disable_drag_drop_handler().initialization_script(script)
                .on_navigation(|u| { let own = u.scheme() == "tauri" && u.host_str() == Some("localhost"); if !own { outside(u) } own })
                .on_new_window(|u, _| { outside(&u); NewWindowResponse::Deny }).build()?;
            let page = w.clone();
            w.on_window_event(move |e| if let WindowEvent::CloseRequested { api, .. } = e { api.prevent_close(); page.state::<App>().halt.store(true, SeqCst); tell(&page, "flush", Value::Null) });
            // Many changes in a row are told once. A drive that comes or goes tells nobody, so that is looked for.
            std::thread::spawn(move || loop {
                let app = w.state::<App>();
                if let Ok(mut d) = app.disk.try_lock() { d.keep(false) }
                app.grammar.rest();
                match heard.recv_timeout(Duration::from_secs(5)) {
                    Ok(()) => while heard.recv_timeout(Duration::from_millis(300)).is_ok() {},
                    Err(RecvTimeoutError::Timeout) => if !app.disk.try_lock().is_ok_and(|d| d.peek()) { continue },
                    Err(_) => return,
                }
                tell(&w, "change", Value::Null);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the window could not be opened");
}
