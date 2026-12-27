//! Which folders may hold projects, and which never, and which names the disk can hold. Like electron/where.ts and src/names.ts.
use std::fs;
use std::path::{Component, Path, PathBuf};
use unicode_normalization::UnicodeNormalization;

/// As on most disks, upper and lower case and the two ways to write an umlaut count as the same.
pub fn fold(s: &str) -> String { s.nfc().collect::<String>().to_lowercase() }
fn parts(p: &Path) -> Vec<String> { p.components().map(|c| fold(&c.as_os_str().to_string_lossy())).collect() }
pub fn alike(a: &Path, b: &Path) -> bool { parts(a) == parts(b) }
/// Is it this folder or something below it? Both have to be real paths.
pub fn inside(dir: &Path, top: &Path) -> bool { parts(dir).starts_with(&parts(top)) }
/// Is the folder there, at exactly this place and not behind a link?
pub fn reachable(dir: &Path) -> bool { fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir()) && fs::canonicalize(dir).is_ok_and(|r| alike(&r, dir)) }

const SYSTEM: &[&str] = &["/System", "/Library", "/Applications", "/usr", "/bin", "/sbin", "/etc", "/dev", "/opt", "/cores", "/private/etc", "/private/var", "/boot", "/lib", "/lib64", "/proc", "/sys", "/run", "/root", "/var", "/snap", "/lost+found", "/efi", "/nix"];
const EXACT: &[&str] = &["/Volumes", "/private", "/private/tmp", "/tmp", "/media", "/mnt", "/Network", "/home", "/srv"];

/// `home` and `own` (the app's own folder) have to be real paths as well.
// shortcut: only the rules of macOS, add those of electron/where.ts for Linux and Windows together with these systems.
pub fn forbidden(dir: &Path, home: &Path, own: &Path) -> Option<&'static str> {
    if alike(dir, home) { return Some("home") }
    if dir.parent().is_none() || inside(home, dir) || inside(dir, own) || SYSTEM.iter().any(|x| inside(dir, Path::new(x))) || EXACT.iter().any(|x| alike(dir, Path::new(x))) { return Some("system") }
    // Hidden folders and the insides of programs and photo libraries.
    let shut = |n: &str| n.starts_with('.') || [".app", ".framework", ".bundle", ".photoslibrary"].iter().any(|x| n.ends_with(x));
    if dir.components().any(|c| matches!(c, Component::Normal(n) if shut(&n.to_string_lossy().to_lowercase()))) { return Some("system") }
    // iCloud Drive, Dropbox and others lie in the person's Library, but belong to their documents.
    let library = home.join("Library");
    let cloud = ["Mobile Documents", "CloudStorage"].map(|x| library.join(x)).iter().any(|x| inside(dir, x) && !alike(dir, x));
    (inside(dir, &library) && !cloud).then_some("system")
}

/// Files the app never shows: they belong to the system or are its own unfinished ones.
pub fn hidden(n: &str) -> bool { matches!(n, ".DS_Store" | ".localized" | "Icon\r") || n.starts_with("._") || n.starts_with(".blattwerk-") }
/// What the app calls something unfinished. Nothing else has such a name.
pub fn unfinished(n: &str) -> bool { n.strip_prefix(".blattwerk-").is_some_and(|x| { let x = x.strip_suffix(".tmp").unwrap_or(x); x.len() == 36 && uuid::Uuid::try_parse(x).is_ok() }) }
/// The way of a file inside its project: no steps upwards, no hidden folders, nothing the app would not show.
pub fn good(name: &str) -> bool {
    let all: Vec<&str> = name.split('/').collect();
    !name.contains('\0') && all.iter().enumerate().all(|(i, x)| !x.trim().is_empty() && !matches!(*x, "." | "..") && x.len() <= 240 && if i + 1 < all.len() { !x.starts_with('.') } else { !hidden(x) })
}
pub fn base(p: &Path) -> String { p.file_name().unwrap_or_default().to_string_lossy().into_owned() }
pub fn up(p: &Path) -> PathBuf { p.parent().unwrap_or(p).into() }

#[test]
fn only_folders_of_the_person() {
    let home = Path::new("/Users/a");
    for (dir, want) in [("/", Some("system")), ("/Users", Some("system")), ("/Users/a", Some("home")), ("/users/A", Some("home")), ("/Users/a/Library/Mail", Some("system")), ("/Users/a/Library/Mobile Documents/com~apple~CloudDocs/Uni", None),
        ("/Users/a/Library/Mobile Documents", Some("system")), ("/Users/a/.ssh", Some("system")), ("/System/x", Some("system")), ("/Volumes", Some("system")), ("/Volumes/Stick/Uni", None), ("/Users/a/Documents/Arbeit", None),
        ("/Users/a/X.app/Contents", Some("system")), ("/Users/ab", None)] { assert_eq!(forbidden(Path::new(dir), home, &home.join("Library/Application Support/Blattwerk")), want, "{dir}") }
    for bad in ["", ".", "..", "a/../b", "/a", "a//b", ".git/x", ".DS_Store", ".blattwerk-x", "a\0b", " /b"] { assert!(!good(bad), "{bad}") }
    for fine in ["main.tex", ".latexmkrc", "teil/Größe 1.tex"] { assert!(good(fine), "{fine}") }
}
