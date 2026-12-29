//! Blattwerk: puts the parts together and answers the page. A build with the feature `testing` only runs with a test folder.
#![cfg_attr(all(windows, not(test)), windows_subsystem = "windows")]
mod disk;
mod format;
mod git;
mod grammar;
mod history;
mod net;
mod place;
mod sys;
mod tex;
mod wall;
mod window;
use disk::{Disk, Entry, Outcome, Patch};
use git::Git;
use grammar::{Grammar, LANGS};
use history::{good_title, good_version, listed, History, Keeper, Shown};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{atomic::{AtomicBool, AtomicU64, Ordering::SeqCst}, mpsc::{channel, RecvTimeoutError}, Arc, Mutex};
use std::time::Duration;
#[cfg(unix)]
use sys::MetadataExt;
use sys::{real, MAC, WIN};
use tauri::{ipc::Response, AppHandle, Manager, RunEvent, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tex::{Job, Known, Made, Tex};
use wall::Wall;
use window::{tell, Frame};

struct App {
    disk: Mutex<Disk>,
    /// Apart from the disk, because that one is busy while a project moves.
    halt: Arc<AtomicBool>,
    tex: Tex,
    grammar: Arc<Grammar>,
    git: Git,
    keeper: Keeper,
    asking: AtomicBool,
    /// Folders the person has chosen. The page gets a key and can never name a folder itself.
    spots: Mutex<HashMap<String, PathBuf>>,
    choosing: Mutex<()>,
    prefs: Mutex<Value>,
    own: PathBuf,
    home: PathBuf,
    frame: Frame,
    /// Held as long as the app runs.
    _lock: std::fs::File,
}
type Answer<T> = Result<T, &'static str>;
const BAD: &str = "bad request";
type Here<'a> = State<'a, App>;

/// Only what the settings know, and only in words they know.
fn taken(p: &Value) -> Value {
    let mut out = json!({});
    for (k, fine) in [("lang", matches!(p["lang"].as_str(), Some("de" | "en"))), ("theme", matches!(p["theme"].as_str(), Some("light" | "dark" | "system"))), ("look", matches!(p["look"].as_str(), Some("classic" | "new"))), ("banner", p["banner"].is_boolean()),
        ("name", p["name"].as_str().is_some_and(|x| x.len() < 500)), ("mail", p["mail"].as_str().is_some_and(|x| x.len() < 500))] { if fine { out[k] = p[k].clone() } }
    out
}
impl App {
    fn say(&self, en: &'static str, de: &'static str) -> &'static str { if self.prefs.lock().unwrap()["lang"] == "de" { de } else { en } }
    fn spot(&self, key: &str) -> Answer<PathBuf> { self.spots.lock().unwrap().get(key).cloned().ok_or(BAD) }
    /// Only a .tex file the project really has can be typeset. What the library adds is only ever a list of sources.
    fn job(&self, id: &str, main: String, more: Option<Entry>) -> Answer<Job> {
        let (dir, mut files) = self.disk.lock().unwrap().files(id).ok_or(BAD)?;
        files.remove(place::COMMENTS);
        files.remove(place::LINKS);
        let fine = files.contains_key(&main) && main.to_lowercase().ends_with(".tex") && more.as_ref().is_none_or(|m| place::good(&m.name) && m.name.to_lowercase().ends_with(".bib") && m.data.is_none());
        if fine { Ok(Job { dir, files, main, more }) } else { Err(BAD) }
    }
}
#[tauri::command(async)]
#[cfg_attr(not(target_os = "linux"), allow(unused_variables))]
fn load(window: WebviewWindow, app: Here) -> (Outcome, Value) {
    // Not a single text goes to a page that could reach the person's files. This never comes back if it is one.
    #[cfg(target_os = "linux")]
    { window::own::shielded(&window); let _ = window.show(); }
    let load = || { let mut d = app.disk.lock().unwrap(); let out = d.load(); (out, d.ids()) };
    let (mut out, mut ids) = load();
    // What a crash has cut off comes to its end before the page sees anything of it.
    if app.git.recover(&app.disk) { (out, ids) = load() }
    if out.problem.is_none() { app.tex.tidy(&ids) }
    (out, app.prefs.lock().unwrap().clone())
}
#[tauri::command(async)]
fn scan(app: Here) -> Outcome { app.disk.lock().unwrap().scan() }
#[tauri::command(async)]
fn file(app: Here, id: &str, name: &str) -> Option<Entry> { app.disk.lock().unwrap().file(id, name) }
#[tauri::command(async)]
fn save(app: Here, patch: Patch) -> Answer<Outcome> {
    let (spots, fewer) = (app.spots.lock().unwrap().clone(), patch.fewer());
    let mut d = app.disk.lock().unwrap();
    let out = d.save(patch, &spots).map_err(|e| e.kind())?;
    // Their PDFs, and with them the pictures in the overview, go at once. Under the lock, so that no new project can come in between.
    if fewer && out.problem.is_none() { app.tex.tidy(&d.ids()) }
    Ok(out)
}
#[tauri::command(async)]
fn prefs(handle: AppHandle, app: Here, prefs: Value) -> Answer<()> {
    let mut new = taken(&prefs);
    // The menu needs one, and the page always has one.
    if new["lang"].is_null() { new["lang"] = app.prefs.lock().unwrap()["lang"].clone() }
    *app.prefs.lock().unwrap() = new.clone();
    let _ = window::build_menu(&handle);
    // Last, because a new menu bar on Windows keeps the colours of this moment, also when it should follow the system.
    window::dress(&handle);
    disk::put_whole(&app.own.join("settings.json"), new.to_string().as_bytes()).map_err(|_| "other")
}

/// Asks for a folder.
#[tauri::command(async)]
fn pick(window: WebviewWindow, app: Here, what: &str, id: Option<&str>) -> Answer<Option<Value>> {
    let (Ok(_one), project) = (app.choosing.try_lock(), what == "project") else { return Err(BAD) };
    if !project && what != "place" { return Err(BAD) }
    let dir = match app.chosen() {
        Some(t) => t["folder"].as_str().map(PathBuf::from),
        None => window.dialog().file().set_parent(&window).set_title(if project { app.say("Choose the folder with your LaTeX files.", "Wähle den Ordner mit deinen LaTeX-Dateien.") } else { app.say("Choose the folder the project folder is put into.", "Wähle den Ordner, in den der Projektordner kommt.") }).blocking_pick_folder().and_then(|x| x.into_path().ok()),
    };
    let Some(dir) = dir.map(|d| real(&d).unwrap_or(d)) else { return Ok(None) };
    let (label, no) = { let d = app.disk.lock().unwrap(); (d.label(&dir), d.refuse(&dir, project, id).err().map(|e| e.kind())) };
    // A folder that is in the list already is simply opened.
    if no.is_some() && (no != Some("taken") || id.is_some()) { return Ok(Some(json!({ "label": label, "no": no }))) }
    if project && no.is_none() && Disk::big(&dir) && !app.confirm(&window, "big", app.say("This folder is very large.", "Dieser Ordner ist sehr groß."), app.say("Blattwerk reads all files in it and can get slow. A folder with only one document is better.", "Blattwerk liest alle Dateien darin und kann langsam werden. Besser ist ein Ordner mit nur einem Dokument."), app.say("Cancel", "Abbrechen"), app.say("Open anyway", "Trotzdem öffnen")) { return Ok(None) }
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
fn shift(handle: AppHandle, app: Here, id: &str, into: &str) -> Answer<Outcome> { let dir = app.spot(into)?; Ok(app.disk.lock().unwrap().shift(id, &dir, &|done| tell(&handle, "moving", json!(done)))) }
#[tauri::command(async)]
fn stop_move(app: Here) { app.halt.store(true, SeqCst) }
#[tauri::command(async)]
fn leave(app: Here, ids: Vec<String>) -> Outcome { let mut d = app.disk.lock().unwrap(); let out = d.leave(&ids); if out.problem.is_none() { app.tex.tidy(&d.ids()) } out }
#[tauri::command(async)]
fn reveal(app: Here, id: &str) -> bool { app.disk.lock().unwrap().folder_of(id).is_some_and(|d| window::own::reveal(&d)) }

#[tauri::command(async)]
fn compile(handle: AppHandle, app: Here, id: &str, main: String, more: Option<Entry>) -> Answer<Made> {
    Ok(app.tex.compile(id, &app.job(id, main, more)?, |step, name| tell(&handle, "step", json!([id, { "step": step, "name": name }]))))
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

// ---- Git. The page names a project, a state and files, never a place on the disk.
impl App {
    fn dir(&self, id: &str) -> Answer<PathBuf> { self.disk.lock().unwrap().folder_of(id).ok_or("away") }
    /// Keeps the current state in the version history, or nothing goes on.
    fn kept(&self, id: &str) -> Result<(), String> { let (id, now) = (id.to_string(), self.disk.lock().unwrap().now(id).ok_or("away")?); self.history(move |h| h.take(&id, now, "before", None)).map(|_| ()) }
}
#[tauri::command(async)]
fn git_show(app: Here, id: &str) -> Answer<git::Shown> { let on = app.disk.lock().unwrap().git(id, None).map_err(|e| e.kind())?; Ok(app.git.show(&app.dir(id)?, on)) }
/// How many files have changed in each project that uses Git.
#[tauri::command(async)]
fn git_counts(app: Here) -> HashMap<String, usize> {
    let all: Vec<(String, PathBuf)> = { let mut d = app.disk.lock().unwrap(); d.ids().into_iter().filter_map(|id| if d.git(&id, None).ok()? { let dir = d.folder_of(&id)?; Some((id, dir)) } else { None }).collect() };
    all.into_iter().filter_map(|(id, dir)| Some((id, app.git.count(&dir)?))).collect()
}
#[tauri::command(async)]
fn git_on(app: Here, id: &str, on: bool) -> Answer<Value> {
    if on { let made = app.git.begin(&app.dir(id)?); if made.is_err() { return Ok(git::told(made)) } }
    app.disk.lock().unwrap().git(id, Some(on)).map_err(|e| e.kind())?;
    Ok(git::told(Ok(())))
}
#[tauri::command(async)]
fn git_name(app: Here, id: &str, name: &str, mail: &str) -> Answer<Value> { Ok(git::told(app.git.name(&app.dir(id)?, name, mail))) }
#[tauri::command(async)]
fn git_save(app: Here, id: &str, note: &str) -> Value { git::told(app.git.save(id, &app.disk, note)) }
#[tauri::command(async)]
fn git_rows(app: Here, id: &str, state: &str, now: bool) -> Answer<Value> { Ok(git::told(app.git.rows(&app.dir(id)?, state, now))) }
#[tauri::command(async)]
fn git_past(app: Here, id: &str, ends: Vec<String>, skip: usize, find: &str) -> Answer<Value> { Ok(git::told(app.git.past(&app.dir(id)?, ends, skip, find))) }
#[tauri::command(async)]
fn git_file(app: Here, id: &str, state: &str, before: bool, name: &str) -> Answer<Value> { Ok(git::told(app.git.file(&app.dir(id)?, state, before, name))) }
#[tauri::command(async)]
fn git_connect(app: Here, id: &str, url: &str) -> Answer<Value> { Ok(git::told(app.git.connect(&app.dir(id)?, url))) }
#[tauri::command(async)]
fn git_plan(app: Here, id: &str) -> Answer<Value> { Ok(git::told(app.git.upload_plan(&app.dir(id)?))) }
#[tauri::command(async)]
fn git_upload(app: Here, id: &str, head: &str) -> Answer<Value> { Ok(git::told(app.git.upload(&app.dir(id)?, head))) }
#[tauri::command(async)]
fn git_fetch(app: Here, id: &str) -> Answer<Value> { Ok(git::told(app.git.fetch(id, &app.disk, &app.dir(id)?))) }
/// Changes files, so the answer also holds what the page does not know yet. The state from before is kept first, or nothing happens.
#[tauri::command(async)]
fn git_take(app: Here, id: String, other: Option<&str>, token: &str, answers: Vec<git::Answer>, note: &str) -> Result<(Outcome, Value), String> {
    app.kept(&id)?;
    let done = git::told(app.git.take(&id, &app.disk, other, token, answers, note));
    Ok((app.disk.lock().unwrap().scan(), done))
}
/// What LaTeX is doing belongs to the branch from before, so it ends, also if it began just now.
#[tauri::command(async)]
fn git_switch(app: Here, id: String, name: &str, far: bool) -> Result<(Outcome, Value), String> {
    app.kept(&id)?;
    app.tex.cancel();
    let done = git::told(app.git.switch(&id, &app.disk, name, far));
    app.tex.cancel();
    Ok((app.disk.lock().unwrap().scan(), done))
}
#[tauri::command(async)]
fn git_branches(app: Here, id: &str, look: bool) -> Answer<Value> { Ok(git::told(app.git.branches(&app.dir(id)?, look))) }
#[tauri::command(async)]
fn git_begin(app: Here, id: &str, name: &str) -> Value { git::told(app.git.begin_branch(id, &app.disk, name)) }
#[tauri::command(async)]
fn git_rename(app: Here, id: &str, from: &str, to: &str) -> Value { git::told(app.git.rename_branch(id, &app.disk, from, to)) }
#[tauri::command(async)]
fn git_lost(app: Here, id: &str, name: &str) -> Answer<Value> { Ok(git::told(app.git.lost(&app.dir(id)?, name))) }
#[tauri::command(async)]
fn git_drop(app: Here, id: &str, name: &str, state: &str) -> Value { git::told(app.git.drop_branch(id, &app.disk, name, state)) }
#[tauri::command(async)]
fn git_compare(app: Here, id: &str, other: &str) -> Value { git::told(app.git.compare(id, &app.disk, other)) }
#[tauri::command(async)]
fn git_stop(app: Here) { app.git.stop() }

#[tauri::command(async)]
fn tidy_text(app: Here, text: String, style: Value) -> Result<String, String> { format::format(&app.tex.wall, text, &format::style(&style).ok_or(BAD)?).map_err(|e| e.to_string()) }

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

/// Reads from the Zotero on this computer. Only a build for the checks may look at another port, where a stand-in answers.
#[tauri::command]
async fn zotero(wish: net::Wish) -> Answer<net::Said> { net::zotero(sys::switch("BLATTWERK_ZOTERO").and_then(|p| p.to_str()?.parse().ok()).unwrap_or(23119), &wish).await }

// ---- The window
/// The page has stored everything, or could not.
#[tauri::command(async)]
fn flushed(app: Here, ok: bool) { if let Some(t) = app.frame.flushed.lock().unwrap().take() { let _ = t.send(ok); } }
/// What the page shows; the menu depends on it.
#[tauri::command(async)]
fn here(app: Here, hash: String) { window::here(&app, hash) }
#[tauri::command(async)]
fn formattable(app: Here, on: bool) { window::formattable(&app, on) }
#[tauri::command(async)]
fn zoom(handle: AppHandle, step: i32) { window::zoom(&handle, step) }
#[tauri::command(async)]
fn keys(handle: AppHandle, typed: &str) { window::keys(&handle, typed) }
#[tauri::command(async)]
fn menu(handle: AppHandle, name: &str) -> Answer<()> { if window::from_page(name) { window::picked(&handle, name); Ok(()) } else { Err(BAD) } }
#[tauri::command(async)]
fn save_pdf(window: WebviewWindow, app: Here, id: &str, old: bool) -> Answer<()> { let title = app.disk.lock().unwrap().title(id).ok_or(BAD)?; app.save_pdf(&window, id, &title, old); Ok(()) }
/// Only for checks: what a script in the page has found out. Some of them also close the window, or a dialog without a click.
#[tauri::command(async)]
fn report(window: WebviewWindow, text: &str) { if cfg!(feature = "testing") { println!("{text}"); if text == r#"{"at":"close"}"# { let _ = window.close(); } if !MAC && text == r#"{"at":"quit"}"# { window::picked(window.app_handle(), "quit") } if text == r#"{"at":"dismiss"}"# { window::own::dismiss(&window) } } }

/// Is it the home folder itself, however its path is written? Nothing when that can not be told.
fn real_home(dir: &Path) -> Option<bool> {
    let [a, b] = [sys::look(&real(dir).ok()?).ok()?, sys::look(&real(&sys::home()?).ok()?).ok()?];
    Some((a.dev(), a.ino()) == (b.dev(), b.ino()))
}
/// Tests must not fill the person's Trash, so they can name a folder in its place.
fn trash(path: &Path) -> bool {
    if let Some(bin) = sys::switch("BLATTWERK_TRASH") { return sys::place(path, &Path::new(&bin).join(uuid::Uuid::new_v4().to_string())).is_ok() }
    #[allow(unused_mut)]
    let mut t = trash::TrashContext::default();
    // The other way asks the Finder, which needs a permission of its own.
    #[cfg(target_os = "macos")]
    trash::macos::TrashContextExtMacos::set_delete_method(&mut t, trash::macos::DeleteMethod::NsFileManager);
    t.delete(path).is_ok()
}

/// There is no app without this. A test can not use the window that says so.
fn give_up([title, text]: [&str; 2]) -> ! {
    eprintln!("{title}\n{text}");
    if !cfg!(feature = "testing") { window::own::alert(title, text) }
    std::process::exit(1)
}
/// Tells the person that nothing can be shielded here, and asks whether to go on. The answer counts until the app ends.
fn without_wall(h: &AppHandle, why: &str) -> bool {
    let (app, Some(w)) = (h.state::<App>(), h.get_webview_window("main")) else { return false };
    let linux = if WIN { "" } else { app.say("It needs Linux 5.13 or newer with Landlock.", "Nötig ist Linux 5.13 oder neuer mit Landlock.") };
    let text = format!("{} {linux}\n\n{}\n\n{}", app.say("Usually LaTeX, the bibliography, formatting and the grammar check run shielded: a document can then neither read your files nor start other programs. That does not work here.", "Normalerweise laufen LaTeX, Literaturverzeichnis, Formatierung und Grammatikprüfung abgeschottet: Ein Dokument kann dann weder deine Dateien lesen noch andere Programme starten. Das geht hier nicht."),
        app.say("Without protection, only open documents you trust completely. Your answer counts until you quit Blattwerk.", "Öffne ohne Schutz nur Dokumente, denen du völlig vertraust. Deine Antwort gilt, bis du Blattwerk beendest."), why.chars().take(300).collect::<String>());
    app.confirm(&w, "open", app.say("This computer can’t shield LaTeX.", "Dieser Computer kann LaTeX nicht abschotten."), &text, app.say("Do not run them", "Nicht ausführen"), app.say("Go on without protection", "Ohne Schutz weitermachen"))
}

fn main() {
    // Before anything else, as long as there is only one thread.
    #[cfg(target_os = "linux")]
    window::own::demand_sandbox();
    let home = if cfg!(feature = "testing") { sys::switch("BLATTWERK_HOME").map(PathBuf::from).filter(|h| real_home(h) == Some(false)) } else { sys::home() };
    let Some(home) = home.filter(|h| h.is_absolute()).and_then(|h| real(&h).ok()) else {
        give_up(if cfg!(feature = "testing") { ["This version only runs with a test folder.", "Set BLATTWERK_HOME to one."] } else if window::own::german() { ["Blattwerk findet deinen Benutzerordner nicht.", "Darin liegen deine Projekte und Einstellungen."] } else { ["Blattwerk can’t find your home folder.", "Your projects and settings lie in it."] })
    };
    // Older versions of Windows do not have it, and the installer could not get it without the internet.
    if WIN && tauri::webview_version().is_err() {
        give_up(if window::own::german() { ["Blattwerk braucht noch einen Baustein von Windows.", "Es fehlt „Microsoft Edge WebView2“. Verbinde den Computer mit dem Internet und starte das Installationsprogramm von Blattwerk noch einmal, es holt den Baustein von Microsoft. Deine Projekte bleiben dabei erhalten."] } else { ["Blattwerk still needs a part of Windows.", "“Microsoft Edge WebView2” is missing. Connect this computer to the internet and run the installer of Blattwerk again, it gets that part from Microsoft. Your projects stay as they are."] })
    }
    let builder = tauri::Builder::default();
    // Without its process the page is only an empty window. What was stored comes back. For the other systems see window::own::watch.
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(|w| { let _ = w.reload(); });
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![load, scan, file, save, prefs, pick, place_for_new, set_base, open_folder, locate, shift, stop_move, leave, reveal, compile, last, made, cancel, versions, version_file, add_version, name_version, drop_version, was, git_show, git_counts, git_on, git_name, git_save, git_rows, git_past, git_file, git_connect, git_plan, git_upload, git_fetch, git_take, git_switch, git_branches, git_begin, git_rename, git_lost, git_drop, git_compare, git_stop, tidy_text, grammar_state, setup_grammar, stop_setup, remove_grammar, rest_grammar, check_text, ask, zotero, flushed, here, formattable, zoom, keys, menu, save_pdf, report])
        .on_menu_event(|h, e| window::picked(h, e.id().as_ref()))
        .setup(move |app| {
            let (own, parts, work) = (sys::below(&home, sys::PLACES[0]), real(&app.path().resource_dir()?)?, sys::below(&home, sys::PLACES[1]));
            let (tools, offline, handle) = (parts.join("tex"), sys::switch("BLATTWERK_OFFLINE").is_some(), app.handle().clone());
            std::fs::create_dir_all(&own)?;
            // Two of them would write over each other's list.
            let lock = std::fs::File::create(own.join("lock"))?;
            let front = own.join("front");
            if lock.try_lock().is_err() {
                eprintln!("Blattwerk is running already.");
                // The Mac does this by itself. Elsewhere the first one looks for this file and comes forward.
                if !MAC { window::own::let_others_forward(); std::fs::write(front, "")? }
                std::process::exit(0)
            }
            #[cfg(target_os = "linux")]
            if !window::own::sandbox_works() { give_up(window::own::NO_SANDBOX[window::own::german() as usize]) }
            for d in std::fs::read_dir(&work).into_iter().flatten().flatten() { if d.file_name().to_string_lossy().starts_with("download-") { let _ = std::fs::remove_file(d.path()); } }
            let (changed, heard) = channel();
            let mut disk = Disk::new(sys::below(&home, "Documents/Blattwerk"), own.clone(), home.clone(), Box::new(trash), changed);
            // Tests may ask for versions more often.
            if let Some(ms) = sys::switch("BLATTWERK_HISTORY_MS").and_then(|x| x.to_str()?.parse().ok()) { disk.every = Duration::from_millis(ms) }
            let mut prefs = taken(&disk::own_file(&own.join("settings.json")).unwrap_or_default());
            if prefs["lang"].is_null() { prefs["lang"] = json!(if window::own::german() { "de" } else { "en" }) }
            let (asker, missing) = (app.handle().clone(), sys::switch("BLATTWERK_NO_WALL").is_some());
            let wall = Arc::new(Wall { bin: tools.join("bin"), ask: Box::new(move |why| without_wall(&asker, why)), missing, held: Mutex::default() });
            disk.helper = wall.tool();
            app.manage(App {
                frame: Frame::default(), _lock: lock,
                grammar: Grammar::new(if WIN { &work } else { &own }.join("Grammar"), parts.join("grammar"), wall.clone(), offline, Box::new(move |s| tell(&handle, "grammar", s))),
                git: Git::new(own.join("Git"), home.clone()),
                keeper: disk.keeper.clone(), asking: AtomicBool::new(false), halt: disk.halt.clone(), disk: Mutex::new(disk), spots: Mutex::default(), choosing: Mutex::default(),
                prefs: Mutex::new(prefs), own,
                tex: Tex { wall, packages: tools.join("packages"), support: tools.join("support"), work, hide: home.clone(),
                    offline, busy: Mutex::new(false), turn: AtomicU64::new(0), leash: Mutex::new(None), quiet: tex::QUIET },
                home,
            });
            let h = app.handle().clone();
            std::thread::spawn({ let h = h.clone(); move || h.state::<App>().tex.ahead() });
            window::own::begin(&h);
            window::dress(&h);
            window::build_menu(&h)?;
            window::open_window(&h);
            if !MAC {
                let _ = std::fs::remove_file(&front);
                let (h, seen) = (h.clone(), front.clone());
                let mut look = notify::recommended_watcher(move |e: notify::Result<notify::Event>| if e.is_ok_and(|e| e.paths.contains(&seen)) && std::fs::remove_file(&seen).is_ok() {
                    let main = h.clone();
                    let _ = h.run_on_main_thread(move || window::open_window(&main));
                })?;
                notify::Watcher::watch(&mut look, front.parent().unwrap(), notify::RecursiveMode::NonRecursive)?;
                // As long as the app runs.
                std::mem::forget(look);
            }
            // Many changes in a row are told once. A drive that comes or goes tells nobody, so that is looked for.
            std::thread::spawn(move || loop {
                let app = h.state::<App>();
                if let Ok(mut d) = app.disk.try_lock() { d.keep(false) }
                app.grammar.rest();
                match heard.recv_timeout(Duration::from_secs(5)) {
                    Ok(()) => while heard.recv_timeout(Duration::from_millis(300)).is_ok() {},
                    Err(RecvTimeoutError::Timeout) => if !app.disk.try_lock().is_ok_and(|d| d.peek()) { continue },
                    Err(_) => return,
                }
                tell(&h, "change", Value::Null);
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Blattwerk could not start");
    app.run(|h, e| match e {
        // As usual on the Mac, the app stays in the Dock when its window is closed, and a click there opens it again. Elsewhere it ends.
        RunEvent::ExitRequested { code: None, api, .. } if MAC => api.prevent_exit(),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => window::open_window(h),
        RunEvent::Exit => { let app = h.state::<App>(); app.tex.cancel(); app.git.stop(); app.grammar.stop(); app.grammar.end() }
        _ => {}
    });
}
#[test]
fn only_known_settings_are_kept() {
    assert_eq!(taken(&json!({ "look": "new", "lang": "de", "theme": "dark" })), json!({ "look": "new", "lang": "de", "theme": "dark" }));
    assert_eq!(taken(&json!({ "look": "../x", "theme": 3, "other": "x" })), json!({}));
}
