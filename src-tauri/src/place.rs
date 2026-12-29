//! Which folders may hold projects, and which never, and which names the disk can hold. The names are those of src/names.ts.
use crate::sys::{self, MAC, WIN};
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

/// As on most disks, upper and lower case and the two ways to write an umlaut count as the same.
pub fn fold(s: &str) -> String { s.nfc().collect::<String>().to_lowercase() }
fn parts(p: &Path) -> Vec<String> { p.components().map(|c| fold(&c.as_os_str().to_string_lossy())).collect() }
pub fn alike(a: &Path, b: &Path) -> bool { parts(a) == parts(b) }
/// Is it this folder or something below it? Both have to be real paths.
pub fn inside(dir: &Path, top: &Path) -> bool { parts(dir).starts_with(&parts(top)) }
/// Is the folder there, at exactly this place and not behind a link?
pub fn reachable(dir: &Path) -> bool { sys::look(dir).is_ok_and(|m| m.is_dir()) && sys::real(dir).is_ok_and(|r| alike(&r, dir)) }

static SYSTEM: LazyLock<Vec<PathBuf>> = LazyLock::new(|| {
    let mut all: Vec<PathBuf> = if WIN { ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData"].iter().filter_map(std::env::var_os).filter(|x| !x.is_empty()).map(PathBuf::from).collect() } else { UNIX.iter().map(PathBuf::from).collect() };
    // The app's own program: an update or the uninstaller empties this folder.
    if !MAC { all.extend(std::env::current_exe().ok().and_then(|x| sys::real(&x).ok()).map(|x| up(&x))) }
    all
});
const UNIX: &[&str] = &["/System", "/Library", "/Applications", "/usr", "/bin", "/sbin", "/etc", "/dev", "/opt", "/cores", "/private/etc", "/private/var", "/boot", "/lib", "/lib64", "/proc", "/sys", "/run", "/root", "/var", "/snap", "/lost+found", "/efi", "/nix"];
const EXACT: &[&str] = &["/Volumes", "/private", "/private/tmp", "/tmp", "/media", "/mnt", "/Network", "/home", "/srv"];

/// `home` and `own` (the app's own folder) have to be real paths as well.
pub fn forbidden(dir: &Path, home: &Path, own: &Path) -> Option<&'static str> {
    if alike(dir, home) { return Some("home") }
    let steps = parts(dir);
    // Some systems put sticks and drives here.
    if !WIN && steps.len() > 4 && steps[1..3] == ["run", "media"] { return None }
    if dir.parent().is_none() || inside(home, dir) || inside(dir, own) || SYSTEM.iter().any(|x| inside(dir, x)) || EXACT.iter().any(|x| alike(dir, Path::new(x))) { return Some("system") }
    // Hidden folders and the insides of programs and photo libraries.
    let shut = |n: &str| n.starts_with('.') || [".app", ".framework", ".bundle", ".photoslibrary"].iter().any(|x| n.ends_with(x));
    if dir.components().any(|c| matches!(c, Component::Normal(n) if shut(&n.to_string_lossy().to_lowercase()))) { return Some("system") }
    // The insides of every drive, and ways past the usual names.
    if WIN { return (dir.to_string_lossy().starts_with(r"\\?\") || dir.to_string_lossy().starts_with(r"\\.\") || inside(dir, &home.join("AppData")) || steps.iter().any(|x| x.starts_with('$') || matches!(x.as_str(), "system volume information" | "recovery" | "config.msi"))).then_some("system") }
    if !MAC { return inside(dir, &home.join("snap")).then_some("system") }
    // iCloud Drive, Dropbox and others lie in the person's Library, but belong to their documents.
    let library = home.join("Library");
    let cloud = ["Mobile Documents", "CloudStorage"].map(|x| library.join(x)).iter().any(|x| inside(dir, x) && !alike(dir, x));
    (inside(dir, &library) && !cloud).then_some("system")
}

/// The comments of a project, see src/remarks.ts. They are no part of the document.
pub const COMMENTS: &str = "blattwerk-comments.jsonl";
/// Which sources come from Zotero, see src/links.ts. No part of the document either.
pub const LINKS: &str = "blattwerk-zotero.jsonl";
/// Files the app never shows: they belong to the system or to Git, or are its own unfinished ones.
pub fn hidden(n: &str) -> bool {
    let low = n.to_lowercase();
    if low == ".git" { return true }
    let n = if MAC { n } else { &low };
    n.starts_with("._") || n.starts_with(".blattwerk-") || if MAC { matches!(n, ".DS_Store" | ".localized" | "Icon\r") } else { matches!(n, ".ds_store" | ".localized" | "desktop.ini" | "thumbs.db" | ".directory") }
}
/// Windows refuses some signs and names, and any name that ends with a dot or a space.
pub fn for_windows(x: &str) -> String {
    let mut out: String = x.chars().map(|c| if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' | '\0'..='\x1f') { '_' } else { c }).collect();
    let end = out.trim_end_matches(['.', ' ']).len();
    out = format!("{}{}", &out[..end], "_".repeat(out.len() - end));
    let stem = out.split('.').next().unwrap().trim_end();
    let (low, at) = (stem.to_lowercase(), stem.len());
    let port = low.strip_prefix("com").or(low.strip_prefix("lpt")).is_some_and(|n| n.chars().count() == 1 && n.contains(|c: char| c.is_ascii_digit() || "¹²³".contains(c)));
    if port || matches!(low.as_str(), "con" | "prn" | "aux" | "nul" | "conin$" | "conout$") { out.insert(at, '_') }
    out
}
pub fn fit(x: &str) -> String { if WIN { for_windows(x) } else { x.into() } }
/// What the app calls something unfinished. Nothing else has such a name.
pub fn unfinished(n: &str) -> bool { n.strip_prefix(".blattwerk-").is_some_and(|x| { let x = x.strip_suffix(".tmp").unwrap_or(x); x.len() == 36 && uuid::Uuid::try_parse(x).is_ok() }) }
/// The way of a file inside its project: no steps upwards, no hidden folders, nothing the app would not show.
pub fn good(name: &str) -> bool {
    let all: Vec<&str> = name.split('/').collect();
    !name.contains('\0') && all.iter().enumerate().all(|(i, x)| !x.trim().is_empty() && !matches!(*x, "." | "..") && x.len() <= 240 && fit(x) == *x && if i + 1 < all.len() { !x.starts_with('.') } else { !hidden(x) })
}
pub fn base(p: &Path) -> String { p.file_name().unwrap_or_default().to_string_lossy().into_owned() }
pub fn up(p: &Path) -> PathBuf { p.parent().unwrap_or(p).into() }

#[test]
fn only_folders_of_the_person() {
    const NO: Option<&str> = Some("system");
    const HOME: Option<&str> = Some("home");
    let (home, own, cases): (&str, &str, &[(&str, Option<&str>)]) = if MAC { ("/Users/a", "Library/Application Support/Blattwerk", &[("/", NO), ("/Users", NO), ("/Users/a", HOME), ("/users/A", HOME), ("/Users/a/Library/Mail", NO), ("/Users/a/Library/Mobile Documents/com~apple~CloudDocs/Uni", None),
        ("/Users/a/Library/Mobile Documents", NO), ("/Users/a/.ssh", NO), ("/System/x", NO), ("/Volumes", NO), ("/Volumes/Stick/Uni", None), ("/Users/a/Documents/Arbeit", None), ("/Users/a/X.app/Contents", NO), ("/Users/ab", None)]) }
    else if WIN { (r"C:\Users\a", r"AppData\Roaming\Blattwerk", &[(r"C:\", NO), (r"D:\", NO), (r"D:\Uni", None), (r"C:\Users", NO), (r"C:\Users\a", HOME), (r"c:\users\A", HOME), (r"C:\Users\a\AppData\Local\x", NO), (r"C:\Users\a\OneDrive\Dokumente\Arbeit", None), (r"C:\Users\a\.ssh", NO),
        (r"C:\Windows\System32", NO), (r"C:\Program Files", NO), (r"D:\$RECYCLE.BIN\x", NO), (r"D:\System Volume Information", NO), (r"\\server\share\", NO), (r"\\server\share\Uni", None), (r"\\?\C:\Uni", NO), (r"C:\Users\ab", None)]) }
    else { ("/home/a", ".config/Blattwerk", &[("/", NO), ("/home", NO), ("/home/a", HOME), ("/home/a/.config/x", NO), ("/home/a/snap/x", NO), ("/home/a/Dokumente/Arbeit", None), ("/home/a/Library/x", None), ("/etc/x", NO), ("/media", NO), ("/media/a/Stick/Uni", None), ("/run/media/a/Stick", None), ("/run/media/a", NO), ("/run/user/1000", NO), ("/usr/share/x", NO), ("/home/ab", None)]) };
    for (dir, want) in cases { assert_eq!(forbidden(Path::new(dir), Path::new(home), &Path::new(home).join(own)), *want, "{dir}") }
    if !MAC { assert_eq!(forbidden(&up(&sys::real(&std::env::current_exe().unwrap()).unwrap()), Path::new(home), &Path::new(home).join(own)), NO) }
}
#[test]
fn names() {
    for bad in ["", ".", "..", "a/../b", "/a", "a//b", ".git/x", ".git", "a/.GIT", ".DS_Store", ".blattwerk-x", "a\0b", " /b"] { assert!(!good(bad), "{bad}") }
    for fine in ["main.tex", ".latexmkrc", "teil/Größe 1.tex"] { assert!(good(fine), "{fine}") }
    for (x, want) in [("main.tex", "main.tex"), ("Größe 1.tex", "Größe 1.tex"), ("a:b?.tex", "a_b_.tex"), (r"a\b", "a_b"), ("nul.tex", "nul_.tex"), ("COM1", "COM1_"), ("com¹.x", "com¹_.x"), ("console.tex", "console.tex"), ("Ende. ", "Ende__"), ("CON .txt", "CON_ .txt")] { assert_eq!(for_windows(x), want, "{x}") }
    for x in ["teil/aux.tex", r"..\x", "C:x", "a. "] { assert_eq!(good(x), !WIN, "{x}") }
    for x in ["desktop.ini", "THUMBS.DB", ".ds_store"] { assert_eq!(good(x), MAC, "{x}") }
}
