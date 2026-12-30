//! The menu bar, the one window and its end, and the windows of the system.
use crate::sys::{MAC, WIN};
use crate::{disk, place, App};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{atomic::{AtomicBool, AtomicI32, Ordering::SeqCst}, mpsc::{channel, Sender}, Mutex};
use std::time::Duration;
use tauri::menu::{AboutMetadata, IsMenuItem, MenuBuilder, MenuItem, PredefinedMenuItem as Usual, Submenu};
use tauri::webview::{Color, DownloadEvent, NewWindowResponse, WebviewWindowBuilder};
use tauri::{AppHandle, Manager, Theme, Url, WebviewUrl, WebviewWindow, WindowEvent, Wry};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(target_os = "linux")]
pub use linux as own;
#[cfg(windows)]
pub mod windows;
#[cfg(windows)]
pub use windows as own;
#[cfg(target_os = "macos")]
pub use mac as own;

#[derive(Default)]
pub struct Frame {
    /// Every command of the menu bar with its keys.
    items: Mutex<Vec<(MenuItem<Wry>, String)>>,
    /// What stands behind the # in the page's address, and whether the open file is one that can be formatted. Only the page knows.
    at: Mutex<(String, bool)>,
    zoom: AtomicI32,
    closing: AtomicBool,
    quitting: AtomicBool,
    pub flushed: Mutex<Option<Sender<bool>>>,
    /// Files the page has made, on their way: where they lie for now and what they are called.
    coming: Mutex<HashMap<String, (PathBuf, String)>>,
}

/// Counts as a click in the page, because only a click may open a file window.
fn event(h: &AppHandle, name: &str, detail: Value) { if let Some(w) = h.get_webview_window("main") { own::run(&w, format!("dispatchEvent(new CustomEvent('{name}', {{ detail: {detail} }}))")) } }
pub fn tell(h: &AppHandle, name: &str, detail: Value) { event(h, &format!("blattwerk-{name}"), detail) }
fn outside(url: &Url) { if ["http", "https", "mailto"].contains(&url.scheme()) { own::open(url.as_str().as_ref()); } }

// ---- Windows of the system. A test can not use them; then a file in its folder says what the person chooses.
impl App {
    pub fn chosen(&self) -> Option<Value> { if cfg!(feature = "testing") { std::fs::read(self.home.join("pick.json")).ok().and_then(|x| serde_json::from_slice(&x).ok()) } else { None } }
    /// Asks before something that can go wrong. The return key stands for the safe answer.
    pub fn confirm(&self, w: &WebviewWindow, key: &str, title: &str, text: &str, safe: &str, risky: &str) -> bool {
        if let Some(t) = self.chosen() { return t[key] == true }
        own::confirm(w, [title, text, safe, risky])
    }
    fn complain(&self, w: &WebviewWindow, title: &str, text: &str) {
        if self.chosen().is_some() { eprintln!("{title} {text}") } else { w.dialog().message(text).title(title).kind(MessageDialogKind::Error).parent(w).blocking_show(); }
    }
    /// Asks where to save a finished file and puts a copy there.
    fn hand_out(&self, w: &WebviewWindow, from: &Path, name: &str) {
        let downloads = self.home.join("Downloads");
        let to = if self.chosen().is_some() { Some(downloads.join(name)) } else {
            let end = name.rsplit('.').next().unwrap_or_default();
            w.dialog().file().set_parent(w).set_directory(downloads).set_file_name(name).add_filter(end.to_uppercase(), &[end]).blocking_save_file().and_then(|x| x.into_path().ok())
        };
        if let Some(to) = to { if disk::copy_whole(from, &to).is_err() { self.complain(w, self.say("The file could not be saved.", "Die Datei konnte nicht gesichert werden."), &to.display().to_string()) } }
    }
    pub fn save_pdf(&self, w: &WebviewWindow, id: &str, title: &str, which: &str) {
        let pdf = self.tex.pdf(id, which == "good");
        if !pdf.exists() { return self.complain(w, self.say("There is no PDF yet.", "Es gibt noch kein PDF."), self.say("LaTeX found a mistake in the document. It is shown under “Notes”.", "LaTeX hat im Dokument einen Fehler gefunden. Er steht unter „Hinweise“.")) }
        if which == "old" && !self.confirm(w, "old", self.say("This text could not be turned into a PDF.", "Aus dem jetzigen Text ließ sich kein PDF erstellen."), self.say("The last PDF that worked is older than your text.", "Das letzte funktionierende PDF ist älter als dein Text."), self.say("Cancel", "Abbrechen"), self.say("Save the older PDF", "Älteres PDF sichern")) { return }
        self.hand_out(w, &pdf, &pdf_name(title));
    }
}
fn pdf_name(title: &str) -> String {
    let name: String = title.chars().map(|c| if matches!(c, '/' | ':' | '\\') || c.is_control() { '_' } else { c }).collect::<String>().trim_start_matches('.').chars().take(100).collect();
    place::fit(&format!("{}.pdf", if name.is_empty() { "Blattwerk" } else { &name }))
}

// ---- Menu bar
/// What works everywhere. All the rest needs an open project.
const ALWAYS: &[&str] = &["settings", "new", "openFolder", "export", "restore", "palette", "finder", "undo", "redo", "zoomReset", "zoomIn", "zoomOut", "help", "licenses", "quit", "minimize", "fullscreen"];
fn enabled(name: &str, at: &str, formattable: bool) -> bool {
    let inside = at.strip_prefix("#/project/").is_some_and(|x| !x.is_empty());
    ALWAYS.contains(&name) || match name { "lookup" => inside || at.starts_with("#/library"), "format" => inside && formattable, _ => inside }
}
/// What the page may ask of the menu bar: only these names, because its own menus have no other way to do it.
pub fn from_page(name: &str) -> bool { ["zoomIn", "zoomOut", "zoomReset", "fullscreen", "minimize", "licenses", "quit", "cut", "copy", "paste"].contains(&name) }
/// Whether the new interface is on. Outside of the Mac it has its menus in the page.
fn new_look(app: &App) -> bool { app.prefs.lock().unwrap()["look"] == "new" }
fn refresh(app: &App) { let at = app.frame.at.lock().unwrap().clone(); for (i, _) in app.frame.items.lock().unwrap().iter() { let _ = i.set_enabled(enabled(i.id().as_ref(), &at.0, at.1)); } }
pub fn here(app: &App, hash: String) { app.frame.at.lock().unwrap().0 = hash; refresh(app) }
pub fn formattable(app: &App, on: bool) { app.frame.at.lock().unwrap().1 = on; refresh(app) }

pub fn build_menu(h: &AppHandle) -> tauri::Result<()> {
    let app = h.state::<App>();
    let (mut items, at, say) = (vec![], app.frame.at.lock().unwrap().clone(), |en, de| app.say(en, de));
    // `other`: the German word outside of the Mac.
    let word = |en, de, other| app.say(en, if MAC { de } else { other });
    let mut go = |en, de, name: &str, key: &str| -> tauri::Result<MenuItem<Wry>> {
        let i = MenuItem::with_id(h, name, say(en, de), enabled(name, &at.0, at.1), Some(key).filter(|k| !k.is_empty()))?;
        items.push((i.clone(), key.into()));
        Ok(i)
    };
    let line = Usual::separator(h)?;
    let menu = |label: &str, all: &[&dyn IsMenuItem<Wry>]| Submenu::with_items(h, label, true, all);
    let about = AboutMetadata { name: Some("Blattwerk".into()), version: Some(h.package_info().version.to_string()), copyright: Some(say("Your LaTeX writing space", "Dein Platz für LaTeX-Texte").into()), ..Default::default() };
    let about = Usual::about(h, Some(say("About Blattwerk", "Über Blattwerk")), Some(about))?;
    let settings = go("Settings…", "Einstellungen…", "settings", "CmdOrCtrl+,")?;
    let file = menu(word("File", "Ablage", "Datei"), &[
        &go("New Project…", "Neues Projekt…", "new", "CmdOrCtrl+N")?, &go("New File…", "Neue Datei…", "newFile", "Shift+CmdOrCtrl+N")?, &go("Upload Files…", "Dateien hochladen…", "upload", "CmdOrCtrl+O")?, &go("Version History…", "Versionsverlauf…", "history", "")?, &go("Git: States and GitHub", "Git: Stände und GitHub", "git", "")?, &line,
        &go("Open Folder…", "Ordner öffnen…", "openFolder", "Shift+CmdOrCtrl+O")?, &go("Move Project…", "Projekt verschieben…", "move", "")?, &line,
        &go("Export Backup…", "Backup exportieren…", "export", "")?, &go("Import Backup…", "Backup importieren…", "restore", "")?, &line,
        &go("Save as PDF…", "Als PDF sichern…", "pdf", "CmdOrCtrl+P")?, &go("Save as .zip…", "Als .zip sichern…", "zip", "")?, &line,
        &go(if MAC { "Show in Finder" } else if WIN { "Show in File Explorer" } else { "Show in File Manager" }, if MAC { "Im Finder zeigen" } else if WIN { "Im Explorer zeigen" } else { "Im Dateimanager zeigen" }, "finder", "Shift+CmdOrCtrl+R")?, &line,
    ])?;
    // Elsewhere the app ends with its only window.
    if MAC { file.append(&Usual::close_window(h, Some(say("Close Window", "Fenster schließen")))?)? } else { file.append_items(&[&settings, &line, &go("Exit", "Beenden", "quit", "")?])? }
    let edit = menu(say("Edit", "Bearbeiten"), &[
        &go("Undo", if MAC { "Widerrufen" } else { "Rückgängig" }, "undo", "CmdOrCtrl+Z")?, &go("Redo", "Wiederholen", "redo", "Shift+CmdOrCtrl+Z")?, &line,
        &Usual::cut(h, Some(say("Cut", "Ausschneiden")))?, &Usual::copy(h, Some(say("Copy", "Kopieren")))?, &Usual::paste(h, Some(word("Paste", "Einsetzen", "Einfügen")))?, &Usual::select_all(h, Some(say("Select All", "Alles auswählen")))?, &line,
        &go("Find and Replace…", "Suchen und ersetzen…", "find", "CmdOrCtrl+F")?, &go("Search All Files…", "Alle Dateien durchsuchen…", "searchAll", "Shift+CmdOrCtrl+F")?, &line,
        &go("Comment", "Kommentieren", "comment", "Shift+CmdOrCtrl+M")?, &go("Comments", "Kommentare", "comments", "")?, &go("Add Source by DOI or ISBN…", "Quelle per DOI oder ISBN hinzufügen…", "lookup", "")?, &go("Count Words…", "Wörter zählen…", "words", "")?, &go("Grammar Check", "Grammatikprüfung", "grammar", "")?,
    ])?;
    if new_look(&app) { edit.append_items(&[&line, &go("Search…", "Suchen…", "palette", "CmdOrCtrl+K")?])? }
    let format = menu("Format", &[&go("Format Code", "Code formatieren", "format", "Shift+CmdOrCtrl+I")?])?;
    let view = menu(word("View", "Darstellung", "Ansicht"), &[
        &go("Create PDF", "PDF erstellen", "compile", "CmdOrCtrl+S")?, &go("Stop", "Abbrechen", "cancel", "")?, &line,
        &go("Show PDF", "PDF zeigen", "real", "")?, &go("Show Quick Preview", "Schnelle Vorschau zeigen", "quick", "")?, &line,
        &go("Actual Size", "Originalgröße", "zoomReset", "CmdOrCtrl+0")?, &go("Zoom In", "Vergrößern", "zoomIn", "CmdOrCtrl+=")?, &go("Zoom Out", "Verkleinern", "zoomOut", "CmdOrCtrl+-")?, &line,
    ])?;
    let full = ("Toggle Full Screen", "Vollbild ein/aus");
    if MAC { view.append(&Usual::fullscreen(h, Some(say(full.0, full.1)))?)? } else { view.append(&go(full.0, full.1, "fullscreen", "F11")?)? }
    let window = menu(say("Window", "Fenster"), &[])?;
    if MAC { window.append_items(&[&Usual::minimize(h, Some(say("Minimize", "Im Dock ablegen")))?, &Usual::maximize(h, Some(say("Zoom", "Zoomen")))?, &line, &Usual::bring_all_to_front(h, Some(say("Bring All to Front", "Alle nach vorne bringen")))?])? }
    else { window.append(&go("Minimize", "Minimieren", "minimize", "")?)? }
    let help = menu(say("Help", "Hilfe"), &[&go("How It Works", "So funktioniert es", "help", "")?, &go("Licenses", "Lizenzen", "licenses", "")?])?;
    let bar = MenuBuilder::new(h).items(&[&file, &edit, &format, &view, &window, &help]).build()?;
    if MAC {
        bar.prepend(&menu("Blattwerk", &[
            &about, &line, &settings, &line,
            &Usual::services(h, Some(say("Services", "Dienste")))?, &line,
            &Usual::hide(h, Some(say("Hide Blattwerk", "Blattwerk ausblenden")))?, &Usual::hide_others(h, Some(say("Hide Others", "Andere ausblenden")))?, &Usual::show_all(h, Some(say("Show All", "Alle einblenden")))?, &line,
            &Usual::quit(h, Some(say("Quit Blattwerk", "Blattwerk beenden")))?,
        ])?)?;
    } else { help.append_items(&[&line, &about])? }
    // Without a bar there are no keys of the system either. The page then hands on every one, and none can count twice.
    if MAC || !new_look(&app) { h.set_menu(bar)?; } else { h.remove_menu()?; }
    #[cfg(target_os = "macos")]
    { window.set_as_windows_menu_for_nsapp()?; help.set_as_help_menu_for_nsapp()? }
    *app.frame.items.lock().unwrap() = items;
    // The page can have moved on in the meantime.
    refresh(&app);
    Ok(())
}
pub fn picked(h: &AppHandle, name: &str) {
    let (h, name) = (h.clone(), name.to_string());
    match name.as_str() {
        "zoomIn" => zoom(&h, 1), "zoomOut" => zoom(&h, -1), "zoomReset" => zoom(&h, 0),
        "licenses" => { if let Ok(d) = h.path().resource_dir() { own::open(&d.join("licenses")); } }
        "quit" => { finish(&h, true); }
        #[cfg(not(target_os = "macos"))]
        "cut" | "copy" | "paste" => { if let Some(w) = h.get_webview_window("main") { own::edit(&w, &name) } }
        "minimize" => { if let Some(w) = h.get_webview_window("main") { let _ = w.minimize(); } }
        "fullscreen" => { if let Some(w) = h.get_webview_window("main") { let _ = w.set_fullscreen(!w.is_fullscreen().unwrap_or(false)); } }
        // The disk can be busy for long, and the menu must not wait for it.
        "finder" => { std::thread::spawn(move || {
            let (app, at) = (h.state::<App>(), h.state::<App>().frame.at.lock().unwrap().0.clone());
            let d = app.disk.lock().unwrap();
            let (dir, all) = (at.strip_prefix("#/project/").and_then(|id| d.folder_of(id.split('/').next()?)), d.home_for_new().0);
            drop(d);
            match dir { Some(dir) => own::reveal(&dir), None => own::open(&all) }
        }); }
        _ => if h.get_webview_window("main").is_some() { event(&h, "menu-command", json!(name)) } else { open_window(&h) },
    }
}
/// Keys the page did not need. On Windows the menu bar does not hear them while the person writes.
pub fn keys(h: &AppHandle, typed: &str) {
    let (app, at) = (h.state::<App>(), h.state::<App>().frame.at.lock().unwrap().clone());
    let name = app.frame.items.lock().unwrap().iter().find(|(i, k)| k == typed && enabled(i.id().as_ref(), &at.0, at.1)).map(|(i, _)| i.id().0.clone());
    if let Some(n) = name { picked(h, &n) }
}
/// One step larger or smaller, 0 for the usual size.
pub fn zoom(h: &AppHandle, step: i32) {
    let z = &h.state::<App>().frame.zoom;
    let now = if step == 0 { 0 } else { (z.load(SeqCst) + step.signum()).clamp(-6, 8) };
    z.store(now, SeqCst);
    if let Some(w) = h.get_webview_window("main") { let _ = w.set_zoom(1.2f64.powf(now as f64 / 2.0)); }
}

// ---- One window
fn chosen(h: &AppHandle) -> Option<Theme> { match h.state::<App>().prefs.lock().unwrap()["theme"].as_str() { Some("light") => Some(Theme::Light), Some("system") => None, _ => Some(Theme::Dark) } }
pub fn dress(h: &AppHandle) {
    h.set_theme(chosen(h));
}
/// Where the window was, as long as one can still get hold of it there.
fn last_place(h: &AppHandle) -> Option<[f64; 4]> {
    let v = disk::own_file(&h.state::<App>().own.join("window.json"))?;
    let [x, y, width, height] = ["x", "y", "width", "height"].map(|k| v[k].as_f64());
    let (at, seen) = ([x?, y?, width?, height?], h.available_monitors().ok()?);
    seen.iter().any(|m| {
        let (s, a) = (m.scale_factor(), m.work_area());
        let (l, t, w, b) = (a.position.x as f64 / s, a.position.y as f64 / s, a.size.width as f64 / s, a.size.height as f64 / s);
        at[0] < l + w - 80.0 && at[0] + at[2] > l + 80.0 && at[1] >= t - 5.0 && at[1] < t + b - 40.0
    }).then_some(at)
}
fn note_place(w: &WebviewWindow, own: &Path) -> tauri::Result<()> {
    if w.is_fullscreen()? || w.is_minimized()? { return Ok(()) }
    let (s, at, size) = (w.scale_factor()?, w.outer_position()?, w.inner_size()?);
    // Not being able to remember it is no reason to stay open.
    let _ = disk::put_whole(&own.join("window.json"), json!({ "x": at.x as f64 / s, "y": at.y as f64 / s, "width": size.width as f64 / s, "height": size.height as f64 / s }).to_string().as_bytes());
    Ok(())
}
pub fn open_window(h: &AppHandle) {
    if let Some(w) = h.get_webview_window("main") { let _ = w.unminimize().and_then(|()| w.show()).and_then(|()| w.set_focus()); return }
    if let Err(e) = new_window(h) { eprintln!("The window could not be opened: {e}") }
}
fn new_window(h: &AppHandle) -> tauri::Result<()> {
    let mut script = include_str!("../../dist-tauri/bridge.js").to_string();
    if let Some(f) = crate::sys::switch("BLATTWERK_SCRIPT") { script += &std::fs::read_to_string(f)? }
    let mut b = WebviewWindowBuilder::new(h, "main", WebviewUrl::App("index.html".into())).title("Blattwerk").inner_size(1360.0, 880.0).min_inner_size(480.0, 400.0)
        .background_color(Color(0x18, 0x18, 0x19, 255))
        // macOS draws nothing in a window behind others, and a check would wait for ever.
        .always_on_top(cfg!(feature = "testing")).visible_on_all_workspaces(cfg!(feature = "testing")).focused(!cfg!(feature = "testing")).disable_drag_drop_handler().initialization_script(script)
        // On Linux a file the page has made itself comes here too, before it becomes a download.
        .on_navigation(|u| { let own = (u.scheme(), u.host_str()) == if WIN { ("http", Some("tauri.localhost")) } else { ("tauri", Some("localhost")) }; if !own { outside(u) } own || cfg!(target_os = "linux") && u.scheme() == "blob" })
        .on_new_window(|u, _| { outside(&u); NewWindowResponse::Deny })
        .on_download(|w, e| {
            let h = w.app_handle().clone();
            match e {
                // Only what the page has made itself. It waits in the app's own folder until the person has said where to put it.
                DownloadEvent::Requested { url, destination } if url.scheme() == "blob" => {
                    let (app, name) = (h.state::<App>(), destination.file_name().unwrap_or_default().to_string_lossy().into_owned());
                    *destination = app.tex.work.join(format!("download-{}", uuid::Uuid::new_v4()));
                    app.frame.coming.lock().unwrap().insert(url.to_string(), (destination.clone(), name));
                    std::fs::create_dir_all(&app.tex.work).is_ok()
                }
                DownloadEvent::Finished { url, success, .. } => {
                    std::thread::spawn(move || {
                        let app = h.state::<App>();
                        let come = app.frame.coming.lock().unwrap().remove(url.as_str());
                        let (Some((file, name)), Some(w)) = (come, h.get_webview_window("main")) else { return };
                        if success { app.hand_out(&w, &file, &name) } else { app.complain(&w, app.say("The file could not be saved.", "Die Datei konnte nicht gesichert werden."), &name) }
                        let _ = std::fs::remove_file(file);
                    });
                    true
                }
                _ => false,
            }
        });
    // Its own find, print and reload would come before the app's. Copying, pasting and moving around stay.
    if !MAC { b = b.data_directory(h.state::<App>().tex.work.join("Page")).browser_accelerator_keys(false) }
    // Nothing is shown before the page has turned out to be shielded.
    if cfg!(target_os = "linux") { b = b.visible(false) }
    if let Some([x, y, width, height]) = last_place(h) { b = b.position(x, y).inner_size(width, height) }
    let w = b.build()?;
    own::watch(&w);
    // On Windows the menu bar begins with the colours of the system.
    dress(h);
    h.state::<App>().frame.zoom.store(0, SeqCst);
    let h = h.clone();
    w.on_window_event(move |e| match e {
        WindowEvent::CloseRequested { api, .. } => { api.prevent_close(); finish(&h, false); }
        // Comes after every `dress`, and with a change of the system even when the person has chosen something else here.
        #[cfg(target_os = "linux")]
        WindowEvent::ThemeChanged(now) => match chosen(&h) { Some(c) if c != *now => dress(&h), c => own::dress(c.is_some() || *now == Theme::Dark) },
        _ => {}
    });
    Ok(())
}

// ---- Closing only after everything is stored
/// `quit`: the whole app ends. Otherwise, as usual on the Mac, it stays in the Dock. Runs in the main thread. Says whether something has to be stored first.
pub fn finish(h: &AppHandle, quit: bool) -> bool {
    let (h, app) = (h.clone(), h.state::<App>());
    let Some(w) = h.get_webview_window("main") else { return false };
    if quit { app.frame.quitting.store(true, SeqCst) }
    if app.frame.closing.swap(true, SeqCst) { return true }
    app.halt.store(true, SeqCst);
    let (done, heard) = channel();
    *app.frame.flushed.lock().unwrap() = Some(done);
    tell(&h, "flush", Value::Null);
    std::thread::spawn(move || {
        let app = h.state::<App>();
        let go = heard.recv_timeout(Duration::from_secs(15)).unwrap_or(false) || app.confirm(&w, "close", app.say("Not everything is saved yet.", "Es ist noch nicht alles gespeichert."), app.say("If you close now, the latest changes are lost.", "Wenn du jetzt schließt, gehen die letzten Änderungen verloren."), app.say("Go back", "Zurück"), app.say("Close anyway", "Trotzdem schließen"));
        if go {
            // The last state of every project that was worked on. A slow disk does not keep the window open for ever.
            if let Ok(mut d) = app.disk.lock() { d.keep(true) }
            app.keeper.ask(Duration::from_secs(10), |_| ());
            app.grammar.end();
            let _ = note_place(&w, &app.own);
        }
        // In the main thread, where ⌘Q comes in too, so that macOS always gets exactly one answer.
        let main = h.clone();
        let _ = h.run_on_main_thread(move || {
            let frame = &main.state::<App>().frame;
            frame.closing.store(false, SeqCst);
            if frame.quitting.swap(false, SeqCst) && MAC { own::answer(go) } else if go { let _ = w.destroy(); }
        });
        if go { here(&app, String::new()) }
    });
    true
}

#[cfg(target_os = "macos")]
pub mod mac {
    use super::*;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{class, ffi::class_addMethod, msg_send, sel, MainThreadMarker};
    use objc2_app_kit::{NSAlert, NSAlertFirstButtonReturn, NSAlertStyle, NSApplication, NSWindow};
    use objc2_foundation::{NSDictionary, NSLocale, NSNumber, NSString, NSUserDefaults};
    use std::process::Command;
    use std::sync::OnceLock;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    pub fn begin(h: &AppHandle) { typing(); ask_before_the_end(h) }
    pub fn open(what: &Path) -> bool { Command::new("/usr/bin/open").arg(what).status().is_ok_and(|s| s.success()) }
    pub fn reveal(dir: &Path) -> bool { Command::new("/usr/bin/open").arg("-R").arg(dir).status().is_ok_and(|s| s.success()) }
    pub fn run(w: &WebviewWindow, script: String) { let _ = w.eval(script); }
    /// Tauri tells by itself when the page has lost its process.
    pub fn watch(_: &WebviewWindow) {}
    extern "C-unwind" fn should_end(_: &AnyObject, _: Sel, _: *mut AnyObject) -> usize {
        // Later, as soon as everything is stored; or now. A no at this point would also stop a logout.
        if APP.get().is_some_and(|h| finish(h, true)) { 2 } else { 1 }
    }
    /// What macOS is waiting for since `should_end`. Only in the main thread.
    pub fn answer(yes: bool) {
        if let Some(m) = MainThreadMarker::new() { NSApplication::sharedApplication(m).replyToApplicationShouldTerminate(yes) }
    }
    /// Only a click on the risky button is a yes. The dialog plugin can not tell: macOS reports a dialog that ended without a click as its second button,
    /// so the risky one has to be the first here. The return key still stands for the safe one.
    pub fn confirm(w: &WebviewWindow, words: [&str; 4]) -> bool {
        let ([title, text, safe, risky], (tell, heard), window) = (words.map(String::from), channel(), w.clone());
        let _ = w.run_on_main_thread(move || {
            let (Some(m), Ok(parent)) = (MainThreadMarker::new(), window.ns_window()) else { return };
            let alert = NSAlert::new(m);
            alert.setAlertStyle(NSAlertStyle::Warning);
            alert.setMessageText(&NSString::from_str(&title));
            alert.setInformativeText(&NSString::from_str(&text));
            for (label, key) in [(risky, ""), (safe, "\r")] { alert.addButtonWithTitle(&NSString::from_str(&label)).setKeyEquivalent(&NSString::from_str(key)) }
            // It has to live until it was answered.
            let shown = alert.clone();
            let done = block2::RcBlock::new(move |answer| { let _ = (&shown, tell.send(answer == NSAlertFirstButtonReturn)); });
            // SAFETY: the window is open, and this is the main thread.
            alert.beginSheetModalForWindow_completionHandler(unsafe { &*(parent as *const NSWindow) }, Some(&done));
        });
        heard.recv().unwrap_or(false)
    }
    /// For checks: ends an open dialog without a click.
    pub fn dismiss(w: &WebviewWindow) {
        let window = w.clone();
        let _ = w.run_on_main_thread(move || if let Ok(p) = window.ns_window() {
            // SAFETY: the window is open, and this is the main thread.
            let p = unsafe { &*(p as *const NSWindow) };
            if let Some(sheet) = p.attachedSheet() { println!("{{\"at\":\"dismissed\"}}"); p.endSheet(&sheet) }
        });
    }
    /// The Dock, the menu bar and logging out would end the app at once. Tauri has no way to be asked first, so it is taught here.
    fn ask_before_the_end(h: &AppHandle) {
        let _ = APP.set(h.clone());
        // SAFETY: runs in the main thread, after the delegate was set. The function has the form of applicationShouldTerminate:, and nothing else has a method of that name.
        unsafe {
            let app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            let delegate: *mut AnyObject = msg_send![app, delegate];
            let Some(d) = delegate.as_ref() else { return };
            let f = std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> usize, Imp>(should_end);
            class_addMethod(d.class() as *const AnyClass as *mut AnyClass, sel!(applicationShouldTerminate:), f, c"Q@:@".as_ptr());
            // It looks only once at what its delegate can do.
            let _: () = msg_send![app, setDelegate: std::ptr::null_mut::<AnyObject>()];
            let _: () = msg_send![app, setDelegate: delegate];
        }
    }
    /// macOS checks the spelling, but never changes what was typed: LaTeX needs its straight quotes and its --.
    fn typing() {
        let keys = ["WebContinuousSpellCheckingEnabled", "WebAutomaticQuoteSubstitutionEnabled", "WebAutomaticDashSubstitutionEnabled", "WebAutomaticTextReplacementEnabled", "WebAutomaticSpellingCorrectionEnabled", "WebAutomaticLinkDetectionEnabled", "NSAutomaticQuoteSubstitutionEnabled", "NSAutomaticDashSubstitutionEnabled", "NSAutomaticPeriodSubstitutionEnabled", "NSAutomaticTextReplacementEnabled", "NSAutomaticSpellingCorrectionEnabled", "NSAutomaticCapitalizationEnabled"];
        let (names, values): (Vec<_>, Vec<_>) = keys.iter().enumerate().map(|(i, k)| (NSString::from_str(k), NSNumber::new_bool(i == 0))).unzip();
        let all = NSDictionary::<NSString, AnyObject>::from_slices(&names.iter().map(|x| &**x).collect::<Vec<_>>(), &values.iter().map(|x| -> &AnyObject { x }).collect::<Vec<_>>());
        // SAFETY: names with numbers, as macOS expects them.
        unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&all) }
    }
    pub fn let_others_forward() {}
    pub fn alert(title: &str, text: &str) {
        let Some(m) = MainThreadMarker::new() else { return };
        let a = NSAlert::new(m);
        a.setMessageText(&NSString::from_str(title));
        a.setInformativeText(&NSString::from_str(text));
        a.runModal();
    }
    pub fn german() -> bool { NSLocale::preferredLanguages().firstObject().is_some_and(|l| l.to_string().starts_with("de")) }
}

#[test]
fn names_and_menu() {
    for (title, want) in [("Größe: 1/2", "Größe_ 1_2.pdf"), ("..", "Blattwerk.pdf"), ("a\nb", "a_b.pdf")] { assert_eq!(pdf_name(title), want) }
    for (name, at, f, want) in [("new", "", false, true), ("palette", "#/", false, true), ("pdf", "#/", false, false), ("pdf", "#/project/a", false, true), ("pdf", "#/project/", false, false), ("format", "#/project/a", false, false), ("format", "#/project/a", true, true), ("lookup", "#/library", false, true)] { assert_eq!(enabled(name, at, f), want, "{name} {at}") }
    // Every command of the menu is one the page knows.
    let (own, page) = (include_str!("window.rs"), [include_str!("../../src/Editor.tsx"), include_str!("../../src/Projects.tsx"), include_str!("../../src/NewProject.tsx"), include_str!("../../src/Finder.tsx"), include_str!("../../src/Places.tsx"), include_str!("../../src/Backup.tsx"), include_str!("../../src/Pages.tsx"), include_str!("../../src/Shell.tsx")].concat());
    let names: Vec<&str> = own.split(" go(\"").flat_map(|x| x.split("&go(\"")).skip(1).filter_map(|x| match x.split('"').collect::<Vec<_>>()[..] { [_, ", ", _, ", ", name, ..] => Some(name), _ => None }).collect();
    // The keys the page shows are the ones that work.
    let shown = include_str!("../../src/mac.ts").split("const KEYS = {").nth(1).unwrap().split('}').next().unwrap();
    let mut real: Vec<(&str, String)> = own.split("go(").skip(1).filter_map(|x| { let x: Vec<_> = x.split(")?").next()?.split('"').collect(); match x[..] { [.., name, ", ", key, _] if key.contains("CmdOrCtrl") => Some((name, key.replace("CmdOrCtrl+", ""))), _ => None } }).collect();
    real.sort();
    let mut said: Vec<(&str, String)> = shown.split(", ").filter_map(|x| x.trim().split_once(": ")).map(|(n, k)| (n, k.trim_matches('\'').into())).filter(|(n, _)| !["bold", "italic", "cut", "copy", "paste"].contains(n)).collect();
    said.sort();
    assert!(real.len() > 12); assert_eq!(said, real);
    assert!(names.len() > 25, "{names:?}");
    for n in names { assert!(page.contains(&format!("useCommand('{n}'")) || ["finder", "licenses", "help", "zoomIn", "zoomOut", "zoomReset", "quit", "minimize", "fullscreen"].contains(&n), "{n}") }
}
#[test]
fn the_page_has_only_known_names() {
    for name in ["zoomIn", "zoomOut", "zoomReset", "fullscreen", "minimize", "licenses", "quit", "cut", "copy", "paste"] { assert!(from_page(name)) }
    for name in ["", "finder", "pdf", "Quit", "quit ", "/etc/passwd", "../licenses", "licenses/..", "https://example.com", "report"] { assert!(!from_page(name), "{name}") }
}
