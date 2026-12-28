//! What only Linux needs: the sandbox of the page, and the windows of the system.
use super::*;
use gtk::{gio, glib::variant::ToVariant, prelude::*};
// Tauri has one of the same name.
use gtk::prelude::DialogExt;
use std::process::{Command, Stdio};
use webkit2gtk::WebViewExt;

pub const NO_SANDBOX: [[&str; 2]; 2] = [
    ["Blattwerk does not start without its protection.", "Its window runs in the sandbox of WebKitGTK, and this system does not allow it. The packages bubblewrap and xdg-dbus-proxy have to be there. On Ubuntu 24.04 and newer, use the .deb package: it registers Blattwerk with the system."],
    ["Blattwerk startet nicht ohne seinen Schutz.", "Das Fenster läuft im Sandkasten von WebKitGTK, und dieses System lässt ihn nicht zu. Die Pakete bubblewrap und xdg-dbus-proxy müssen da sein. Unter Ubuntu ab 24.04 hilft das .deb-Paket: Es meldet Blattwerk beim System an."],
];
/// WebKitGTK only builds its sandbox when it is asked to. The other names would switch it off again, some only because the app was started from a program that is a Snap.
pub fn demand_sandbox() {
    std::env::set_var("WEBKIT_FORCE_SANDBOX", "1");
    for x in ["WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS", "SNAP", "SNAP_NAME", "SNAP_REVISION"] { std::env::remove_var(x) }
}
/// Tries what WebKitGTK is about to do. It would only end without a word.
pub fn sandbox_works() -> bool {
    Path::new("/usr/bin/xdg-dbus-proxy").exists() && Command::new("/usr/bin/bwrap").args(["--ro-bind", "/", "/", "--proc", "/proc", "--dev", "/dev", "--unshare-all", "--", "/bin/true"]).stdin(Stdio::null()).status().is_ok_and(|s| s.success())
}
/// Whether every process with a page of ours really is shut in: other files and processes around it, and only a part of what a program may ask of the system.
fn shut_in() -> Result<(), String> {
    let (own, mut pages) = (std::process::id(), 0);
    let read = |id: u32, what: &str| std::fs::read_to_string(format!("/proc/{id}/{what}")).unwrap_or_default();
    let line = |text: &str, name: &str| text.lines().find_map(|l| l.strip_prefix(name)).unwrap_or_default().trim().to_string();
    let around = |id: u32, what: &str| std::fs::read_link(format!("/proc/{id}/ns/{what}")).map_err(|e| format!("{what} of {id}: {e}"));
    for id in std::fs::read_dir("/proc").map_err(|e| e.to_string())?.flatten().filter_map(|d| d.file_name().to_str()?.parse::<u32>().ok()) {
        // The system cuts the name off after 15 letters.
        if read(id, "comm").trim() != "WebKitWebProces" { continue }
        let (mut up, mut steps) = (id, 0);
        while up > 1 && up != own && steps < 20 { up = line(&read(up, "status"), "PPid:").parse().unwrap_or(0); steps += 1 }
        if up != own { continue }
        pages += 1;
        for what in ["mnt", "pid"] { if around(id, what)? == around(own, what)? { return Err(format!("{what} of {id} is the usual one")) } }
        let status = read(id, "status");
        for (name, want) in [("Seccomp:", "2"), ("NoNewPrivs:", "1")] { if line(&status, name) != want { return Err(format!("{name} {} of {id}", line(&status, name))) } }
    }
    if pages > 0 { Ok(()) } else { Err("no process of the page was found".into()) }
}
/// Called before the page gets anything. Ends the app if the page is not shielded.
pub fn shielded(w: &WebviewWindow) {
    if let Err(why) = shut_in() { refuse(w.app_handle(), &why); loop { std::thread::park() } }
    if cfg!(feature = "testing") { println!("{{\"at\":\"shielded\"}}") }
    UP.store(true, SeqCst);
}
static UP: AtomicBool = AtomicBool::new(false);
fn refuse(h: &AppHandle, why: &str) {
    eprintln!("The page is not shielded: {why}");
    let _ = h.run_on_main_thread(|| crate::give_up(NO_SANDBOX[german() as usize]));
}

/// Without its page the app would wait for ever, and nobody could see it.
pub fn begin(h: &AppHandle) {
    let h = h.clone();
    // shortcut: a minute is meant for the slowest computer, longer if one ever needs more.
    std::thread::spawn(move || { std::thread::sleep(std::time::Duration::from_secs(60)); if !UP.load(SeqCst) { refuse(&h, &format!("it did not come up in time, {:?}", shut_in())) } });
}
pub fn let_others_forward() {}
pub fn answer(_: bool) {}
pub fn run(w: &WebviewWindow, script: String) { let _ = w.eval(script); }
/// Does what the page may not do by itself, where the cursor is.
pub fn edit(w: &WebviewWindow, name: &str) {
    let name = match name { "cut" => "Cut", "copy" => "Copy", _ => "Paste" };
    let _ = w.with_webview(move |v| v.inner().execute_editing_command(name));
}
/// Many themes have only light or only dark colours, whatever the app asks for. The one inside of GTK has both. Runs in the main thread.
pub fn dress(both: bool) { if let Some(s) = gtk::Settings::default() { if both { s.set_gtk_theme_name(Some("Adwaita")) } else { s.reset_property("gtk-theme-name") } } }
/// Without its process the page is only an empty window. What was stored comes back.
pub fn watch(w: &WebviewWindow) {
    let _ = w.with_webview(|v| {
        v.inner().connect_web_process_terminated(|v, _| v.reload());
        // The window is always dark behind the page, but the words of the menu bar have the colour of the system's theme. So its ground has to come from there too.
        let css = gtk::CssProvider::new();
        if let (Ok(()), Some(screen)) = (css.load_from_data(b"menubar { background-color: @theme_bg_color; }"), gtk::gdk::Screen::default()) { gtk::StyleContext::add_provider_for_screen(&screen, &css, gtk::STYLE_PROVIDER_PRIORITY_APPLICATION) }
    });
}
/// Whichever program the person uses for it.
pub fn open(what: &Path) -> bool { Command::new("xdg-open").arg(what).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().is_ok() }
pub fn reveal(dir: &Path) -> bool {
    let shown = Url::from_file_path(dir).ok().and_then(|u| gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE).ok()?
        .call_sync(Some("org.freedesktop.FileManager1"), "/org/freedesktop/FileManager1", "org.freedesktop.FileManager1", "ShowItems", Some(&(vec![u.as_str()], "").to_variant()), None, gio::DBusCallFlags::NONE, 5000, gio::Cancellable::NONE).ok());
    // Not every file manager can point at something.
    shown.is_some() || dir.parent().is_some_and(open)
}
pub fn alert(title: &str, text: &str) {
    let d = gtk::MessageDialog::new(None::<&gtk::Window>, gtk::DialogFlags::empty(), gtk::MessageType::Error, gtk::ButtonsType::Close, title);
    d.set_secondary_text(Some(text));
    d.run();
}
/// Only a click on the risky button is a yes. The return key stands for the safe one.
pub fn confirm(w: &WebviewWindow, words: [&str; 4]) -> bool {
    let ([title, text, safe, risky], (tell, heard), window) = (words.map(String::from), channel(), w.clone());
    let _ = w.run_on_main_thread(move || {
        let d = gtk::MessageDialog::new(window.gtk_window().ok().as_ref(), gtk::DialogFlags::MODAL, gtk::MessageType::Warning, gtk::ButtonsType::None, &title);
        d.set_secondary_text(Some(&text));
        d.add_button(&safe, gtk::ResponseType::Cancel);
        d.add_button(&risky, gtk::ResponseType::Accept);
        d.set_default_response(gtk::ResponseType::Cancel);
        d.connect_response(move |d, r| {
            let _ = tell.send(r == gtk::ResponseType::Accept);
            // SAFETY: nothing uses the dialog after its answer.
            unsafe { d.destroy() }
        });
        d.show_all();
    });
    heard.recv().unwrap_or(false)
}
/// For checks: ends an open dialog without a click.
pub fn dismiss(w: &WebviewWindow) {
    let _ = w.run_on_main_thread(|| for d in gtk::Window::list_toplevels() { if let Ok(d) = d.downcast::<gtk::MessageDialog>() { println!("{{\"at\":\"dismissed\"}}"); d.close() } });
}
pub fn german() -> bool { ["LC_ALL", "LC_MESSAGES", "LANG"].iter().filter_map(|x| std::env::var(x).ok()).find(|x| !x.is_empty()).is_some_and(|x| x.starts_with("de")) }
