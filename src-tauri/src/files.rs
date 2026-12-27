//! The projects as normal folders, like electron/disk.ts: a file is always either old or new, one that another program changed is never
//! touched, and the page can only name a project it was told about and a file inside of it.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Error, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Entry {
    pub name: String,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
}
#[derive(Serialize)]
pub struct Project {
    pub id: String,
    title: String,
    created: u64,
    modified: u64,
    files: Vec<Entry>,
}

const TEXT: &[&str] = &["tex", "bib", "txt", "md", "sty", "cls", "bst", "csv", "json", "cfg", "def", "tikz", "log", "yml", "yaml"];
const LARGEST: u64 = 200 << 20;

pub fn key(s: &str) -> String {
    Sha256::digest(s).iter().take(16).map(|b| format!("{b:02x}")).collect()
}
fn hidden(n: &str) -> bool {
    matches!(n, ".DS_Store" | ".localized" | "Icon\r") || n.starts_with("._") || n.starts_with(".blattwerk-")
}
/// All files below a folder. Links are left out: they could lead anywhere.
pub fn walk(dir: &Path) -> io::Result<Vec<String>> {
    fn go(dir: &Path, before: &str, depth: u8, out: &mut Vec<String>) -> io::Result<()> {
        for d in fs::read_dir(dir)? {
            let (d, kind) = { let d = d?; let k = d.file_type()?; (d, k) };
            let Ok(n) = d.file_name().into_string() else { continue };
            if kind.is_dir() && !n.starts_with('.') && depth < 12 {
                go(&d.path(), &format!("{before}{n}/"), depth + 1, out)?;
            } else if kind.is_file() && !hidden(&n) && out.len() < 5000 {
                out.push(format!("{before}{n}"));
            }
        }
        Ok(())
    }
    let mut out = vec![];
    go(dir, "", 0, &mut out)?;
    out.sort();
    Ok(out)
}

fn mime(end: &str) -> &'static str {
    match end { "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif", "webp" => "image/webp", "svg" => "image/svg+xml", "pdf" => "application/pdf", _ => "application/octet-stream" }
}
/// The file as the page knows it, and whether its lines end as on Windows. Text in another encoding would be damaged by saving it, so it stays what it is.
fn decode(name: &str, raw: Vec<u8>) -> (Entry, bool) {
    let end = name.rsplit('.').next().unwrap_or("").to_lowercase();
    let text = TEXT.contains(&end.as_str()) || (mime(&end) == "application/octet-stream" && raw.len() < 1 << 20 && !raw.contains(&0));
    match String::from_utf8(raw) {
        Ok(s) if text => {
            let plain = s.replace("\r\n", "\n");
            let crlf = s.contains("\r\n") && s.matches('\n').count() == s.matches("\r\n").count();
            (Entry { name: name.into(), content: if crlf { plain } else { s }, data: None }, crlf)
        }
        other => {
            let raw = other.map_or_else(|e| e.into_bytes(), String::into_bytes);
            (Entry { name: name.into(), content: String::new(), data: Some(format!("data:{};base64,{}", mime(&end), STANDARD.encode(raw))) }, false)
        }
    }
}
fn encode(f: &Entry, crlf: bool) -> io::Result<Vec<u8>> {
    match &f.data {
        None if crlf => Ok(f.content.replace("\r\n", "\n").replace('\n', "\r\n").into()),
        None => Ok(f.content.clone().into()),
        Some(d) => d.split_once(";base64,").and_then(|(_, b)| STANDARD.decode(b).ok()).ok_or_else(|| Error::new(ErrorKind::InvalidInput, "data")),
    }
}
fn millis(t: io::Result<std::time::SystemTime>) -> u64 {
    t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}
fn read(path: &Path) -> io::Result<Vec<u8>> {
    let mut raw = vec![];
    if File::open(path)?.take(LARGEST + 1).read_to_end(&mut raw)? as u64 > LARGEST { return Err(Error::other("too large")) }
    Ok(raw)
}

/// The folders directly below `root`, each with its id.
fn folders(root: &Path) -> io::Result<Vec<(String, String, PathBuf)>> {
    let mut out = vec![];
    for d in fs::read_dir(root)? {
        let d = d?;
        let Ok(n) = d.file_name().into_string() else { continue };
        if d.file_type()?.is_dir() && !n.starts_with('.') { out.push((key(&n), n, d.path())) }
    }
    Ok(out)
}
pub fn folder(root: &Path, id: &str) -> io::Result<PathBuf> {
    folders(root)?.into_iter().find(|f| f.0 == id).map(|f| f.2).ok_or_else(|| ErrorKind::NotFound.into())
}
pub fn load(root: &Path) -> io::Result<Vec<Project>> {
    folders(root)?.into_iter().map(|(id, title, dir)| {
        let mut modified = 0;
        let files = walk(&dir)?.into_iter().map(|n| {
            let path = dir.join(&n);
            modified = modified.max(millis(fs::metadata(&path)?.modified()));
            Ok(decode(&n, read(&path)?).0)
        }).collect::<io::Result<_>>()?;
        Ok(Project { id, title, created: millis(fs::metadata(&dir)?.created()), modified, files })
    }).collect()
}

/// Where a file lies. Makes the folders on the way, and refuses any way out of the project.
fn place(dir: &Path, name: &str) -> io::Result<PathBuf> {
    let parts: Vec<&str> = name.split('/').collect();
    let (last, ups) = parts.split_last().unwrap();
    if name.contains('\0') || hidden(last) || ["", ".", ".."].contains(last) || ups.iter().any(|x| x.is_empty() || x.starts_with('.')) { return Err(ErrorKind::InvalidInput.into()) }
    let mut at = dir.to_path_buf();
    for x in ups {
        at.push(x);
        match look(&at)? { None => fs::create_dir(&at)?, Some(m) if m.is_dir() => {} _ => return Err(ErrorKind::InvalidInput.into()) }
    }
    Ok(at.join(last))
}
fn look(path: &Path) -> io::Result<Option<Metadata>> {
    match fs::symlink_metadata(path) { Ok(m) => Ok(Some(m)), Err(e) if e.kind() == ErrorKind::NotFound => Ok(None), Err(e) => Err(e) }
}
/// Writes a file if the disk still holds what the page thinks it does; otherwise nothing happens and the answer is `false`.
pub fn write(root: &Path, id: &str, was: Option<Entry>, now: Entry) -> io::Result<bool> {
    if was.as_ref().is_some_and(|w| w.name != now.name) { return Err(ErrorKind::InvalidInput.into()) }
    let path = place(&folder(root, id)?, &now.name)?;
    let mark = |m: &Option<Metadata>| m.as_ref().map(|m| { use std::os::unix::fs::MetadataExt; (m.ino(), m.size(), m.mtime(), m.mtime_nsec(), m.ctime(), m.ctime_nsec()) });
    let old = look(&path)?;
    if old.as_ref().is_some_and(|m| !m.is_file()) { return Err(ErrorKind::InvalidInput.into()) }
    if old.as_ref().is_some_and(|m| m.permissions().readonly()) { return Err(ErrorKind::PermissionDenied.into()) }
    let (here, crlf) = match old { Some(_) => { let (e, c) = decode(&now.name, read(&path)?); (Some(e), c) } None => (None, false) };
    if here != was { return Ok(false) }
    let up = path.parent().unwrap();
    let part = up.join(format!(".blattwerk-{}.tmp", std::process::id()));
    let done = (|| {
        let raw = encode(&now, crlf)?;
        let _ = fs::remove_file(&part);
        let mut f = OpenOptions::new().write(true).create_new(true).open(&part)?;
        f.write_all(&raw)?;
        if let Some(m) = &old { f.set_permissions(m.permissions())? }
        f.sync_all()?;
        // The last look and the swap follow each other directly.
        if mark(&look(&path)?) != mark(&old) { return Ok(false) }
        fs::rename(&part, &path)?;
        File::open(up)?.sync_all()?;
        Ok(true)
    })();
    if !matches!(done, Ok(true)) { let _ = fs::remove_file(&part); }
    done
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn writes_only_what_it_may() {
        let root = std::env::temp_dir().join(format!("blattwerk-files-{}", std::process::id()));
        let dir = root.join("Balkon");
        fs::create_dir_all(&dir).unwrap();
        fs::write(root.join("secret.txt"), "secret").unwrap();
        fs::write(dir.join("main.tex"), "a\r\nb\r\n").unwrap();
        fs::write(dir.join("bild.png"), [0, 255, 1]).unwrap();
        std::os::unix::fs::symlink(&root, dir.join("out")).unwrap();
        std::os::unix::fs::symlink(root.join("secret.txt"), dir.join("link.txt")).unwrap();
        let text = |name: &str, content: &str| Entry { name: name.into(), content: content.into(), data: None };
        let all = load(&root).unwrap();
        let (id, files) = (all[0].id.clone(), &all[0].files);
        assert_eq!(files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["bild.png", "main.tex"]);
        assert_eq!(files[1].content, "a\nb\n");
        for bad in ["../secret.txt", "out/secret.txt", "link.txt", "/tmp/x", "", ".", "a/../../secret.txt", ".git/config", "a//b"] {
            assert!(write(&root, &id, None, text(bad, "x")).is_err(), "{bad}");
        }
        assert!(write(&root, "../Balkon", None, text("x.tex", "x")).is_err());
        assert_eq!(fs::read_to_string(root.join("secret.txt")).unwrap(), "secret");
        // Windows line ends stay, new files and folders work, and what someone else wrote is never lost.
        assert!(write(&root, &id, Some(files[1].clone()), text("main.tex", "a\nc\n")).unwrap());
        assert_eq!(fs::read(dir.join("main.tex")).unwrap(), b"a\r\nc\r\n");
        assert!(!write(&root, &id, Some(files[1].clone()), text("main.tex", "lost")).unwrap());
        assert!(!write(&root, &id, None, text("main.tex", "lost")).unwrap());
        assert!(write(&root, &id, None, text("teil/eins.tex", "x")).unwrap());
        assert!(write(&root, &id, None, Entry { name: "zwei.png".into(), ..files[0].clone() }).unwrap());
        assert_eq!(fs::read(dir.join("zwei.png")).unwrap(), [0, 255, 1]);
        assert!(!walk(&dir).unwrap().iter().any(|n| n.contains("blattwerk")));
        fs::remove_dir_all(root).unwrap();
    }
}
