//! What only Windows needs: clicks for the page, and the windows of the system.
use super::*;
use std::os::windows::{ffi::OsStrExt, process::CommandExt};
use webview2_com::{CoTaskMemPWSTR, ProcessFailedEventHandler, Microsoft::Web::WebView2::Win32::ICoreWebView2};
use windows_sys::Win32::Globalization::GetUserDefaultUILanguage;
use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::*};

fn wide(x: impl AsRef<std::ffi::OsStr>) -> Vec<u16> { x.as_ref().encode_wide().chain([0]).collect() }
fn page(w: &WebviewWindow, job: impl FnOnce(ICoreWebView2) + Send + 'static) {
    // SAFETY: Tauri calls this in the main thread, where the page belongs.
    let _ = w.with_webview(move |v| if let Ok(p) = unsafe { v.controller().CoreWebView2() } { job(p) });
}
pub fn begin(_: &AppHandle) {}
pub fn answer(_: bool) {}
/// The usual way to run a script does not count as a click, and then the page may not open a file window.
pub fn run(w: &WebviewWindow, script: String) {
    ask(w, "Runtime.evaluate", json!({ "expression": script, "userGesture": true }));
}
/// Does what the page may not do by itself, where the cursor is.
pub fn edit(w: &WebviewWindow, name: &str) { ask(w, "Input.dispatchKeyEvent", json!({ "type": "rawKeyDown", "commands": [name] })) }
fn ask(w: &WebviewWindow, what: &'static str, args: Value) {
    page(w, move |p| {
        let (name, args) = (CoTaskMemPWSTR::from(what), CoTaskMemPWSTR::from(args.to_string().as_str()));
        // SAFETY: both texts live until the call is over.
        let _ = unsafe { p.CallDevToolsProtocolMethod(*name.as_ref().as_pcwstr(), *args.as_ref().as_pcwstr(), None) };
    });
}
/// Without its process the page is only an empty window. What was stored comes back.
pub fn watch(w: &WebviewWindow) {
    page(w, |p| {
        let again = ProcessFailedEventHandler::create(Box::new(|p, _| { if let Some(p) = p { let _ = unsafe { p.Reload() }; } Ok(()) }));
        let mut token = 0;
        // SAFETY: the page keeps the handler as long as it needs it.
        let _ = unsafe { p.add_ProcessFailed(&again, &mut token) };
    });
}
/// Whichever program the person uses for it.
pub fn open(what: &Path) -> bool {
    let (verb, what) = (wide("open"), wide(what));
    // SAFETY: both texts end with a zero. An answer above 32 means that it worked.
    unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), what.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) as usize > 32 }
}
/// The Explorer always says that it failed. A path can not hold the sign that ends it here.
pub fn reveal(dir: &Path) -> bool { std::process::Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", dir.display())).spawn().is_ok() }
/// Windows only lets a program forward that the person has just used, and that is the second one.
pub fn let_others_forward() {
    // SAFETY: only says which programs may come forward.
    unsafe { AllowSetForegroundWindow(ASFW_ANY) };
}
pub fn alert(title: &str, text: &str) {
    let (title, text) = (wide(title), wide(text));
    // SAFETY: both texts end with a zero.
    unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_ICONERROR | MB_OK) };
}
/// Only a click on the risky button is a yes. The first button is the one of the return key. The dialog plugin can not tell: it reports a dialog that was closed as its second button.
pub fn confirm(w: &WebviewWindow, [title, text, safe, risky]: [&str; 4]) -> bool {
    rfd::MessageDialog::new().set_description(text).set_title(title).set_level(rfd::MessageLevel::Warning).set_parent(w).set_buttons(rfd::MessageButtons::OkCancelCustom(safe.into(), risky.into())).show() == rfd::MessageDialogResult::Custom(risky.into())
}
/// For checks: ends an open dialog without a click.
pub fn dismiss(w: &WebviewWindow) {
    let Ok(own) = w.hwnd() else { return };
    // SAFETY: only asks for the dialog in front of the open window and closes it.
    unsafe {
        let d = GetWindow(own.0, GW_ENABLEDPOPUP);
        if !d.is_null() && d != own.0 { println!("{{\"at\":\"dismissed\"}}"); PostMessageW(d, WM_CLOSE, 0, 0); }
    }
}
pub fn german() -> bool { unsafe { GetUserDefaultUILanguage() & 0x3ff == 7 } }
