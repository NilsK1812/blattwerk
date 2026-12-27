//! Earlier states of the projects, like electron/history.ts and in the same files. They lie apart from the projects, in the app's own folder.
//! Contents are written before the version that needs them, so a version that exists is always whole;
//! one broken version never touches another one, and while one can not be read, no contents are cleared away;
//! versions with a name are never removed by the app on its own.
use crate::disk::{decode, encode, hex, hollow, key, put_whole, read, stamp, Entry, Hash, Stamp};
use flate2::{read::GzDecoder, write::GzEncoder, Compression};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Error, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Sender};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MB: u64 = 1 << 20;
const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;
/// Automatic versions of one project and of all together.
const LIMITS: (u64, u64) = (200 * MB, 1024 * MB);
const COUNT: usize = 300;
/// Larger files are left out; restoring a project leaves them as they are.
const FILE: u64 = 50 * MB;

/// Where the contents of a file are: on the disk, with the mark the app last saw, or with the page, because the disk already holds something newer.
pub enum From { Disk(PathBuf, Option<Stamp>), Page(Entry) }
/// A file of the state that is to be kept. `hash` and `size` are those of its text with plain line ends.
pub struct Now { pub name: String, pub hash: Hash, pub size: u64, pub from: From }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct OldFile { pub name: String, hash: String, size: u64, #[serde(default, skip_serializing_if = "std::ops::Not::not")] left: bool }
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Version { pub id: String, pub at: i64, pub why: String, #[serde(default, skip_serializing_if = "Option::is_none")] pub name: Option<String>, pub files: Vec<OldFile> }
#[derive(Serialize)]
pub struct Shown { pub versions: Vec<Version>, pub now: Vec<OldFile>, size: u64, pub trouble: bool }

pub struct History { pub dir: PathBuf, limits: (u64, u64), failed: bool, trimmed: Option<Instant> }
/// Does one thing after the other in a thread of its own, so that saving never waits for old states.
#[derive(Clone)]
pub struct Keeper(Sender<Box<dyn FnOnce(&mut History) + Send>>);
impl Keeper {
    pub fn new(dir: PathBuf) -> Self {
        let (tell, heard) = channel::<Box<dyn FnOnce(&mut History) + Send>>();
        std::thread::spawn(move || { let mut h = History { dir, limits: LIMITS, failed: false, trimmed: None }; for job in heard { job(&mut h) } });
        Keeper(tell)
    }
    pub fn later(&self, job: impl FnOnce(&mut History) + Send + 'static) { let _ = self.0.send(Box::new(job)); }
    /// Waits for everything before it as well; nothing when it takes longer than `most`.
    pub fn ask<T: Send + 'static>(&self, most: Duration, job: impl FnOnce(&mut History) -> T + Send + 'static) -> Option<T> {
        let (tell, heard) = channel();
        self.later(move |h| { let _ = tell.send(job(h)); });
        heard.recv_timeout(most).ok()
    }
}

/// The names of versions as the app makes them; the page can send nothing else.
pub fn good_version(x: &str) -> bool { x.split_once('-').is_some_and(|(a, b)| a.len() == 13 && a.bytes().all(|c| c.is_ascii_digit()) && b.len() == 8 && good_hex(b)) }
pub fn good_title(x: &str) -> bool { !x.trim().is_empty() && x.chars().count() <= 200 && !x.chars().any(|c| c.is_ascii_control()) }
fn good_hex(x: &str) -> bool { x.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) }
fn now() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64) }
fn wrong(x: &'static str) -> Error { Error::other(x) }
fn names(dir: &Path) -> io::Result<Vec<String>> {
    match fs::read_dir(dir) { Err(e) if e.kind() == ErrorKind::NotFound => Ok(vec![]), x => Ok(x?.flatten().filter_map(|d| d.file_name().into_string().ok()).collect()) }
}
/// Contents with plain line ends, as versions hold them.
pub fn plain(name: &str, raw: Vec<u8>) -> Vec<u8> { if raw.contains(&b'\r') { let (file, crlf) = decode(name, raw.clone()); if crlf { file.content.into() } else { raw } } else { raw } }
pub fn listed(all: &[Now]) -> Vec<OldFile> {
    let mut out: Vec<_> = all.iter().map(|f| OldFile { name: f.name.clone(), hash: hex(&f.hash), size: f.size, left: f.size > FILE }).collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}
impl Now {
    fn contents(&self) -> io::Result<Vec<u8>> {
        let raw = match &self.from {
            From::Page(f) => encode(f, false).map_err(|_| wrong("broken"))?,
            From::Disk(path, seen) => {
                let m = fs::symlink_metadata(path)?;
                // Gone to iCloud since: reading it would wait for the internet.
                if hollow(&m) && *seen != Some(stamp(&m)) { return Err(wrong("cloud")) }
                plain(&self.name, read(path).map_err(|_| wrong("unread"))?.0)
            }
        };
        if raw.len() as u64 > FILE { Err(wrong("too large")) } else { Ok(raw) }
    }
}

impl History {
    fn home(&self, id: &str) -> PathBuf { self.dir.join(key(id)) }

    // ---- Reading
    fn kept(home: &Path) -> io::Result<(Vec<Version>, bool)> {
        let (dir, mut list, mut broken) = (home.join("versions"), vec![], false);
        for n in names(&dir)? {
            let Some(id) = n.strip_suffix(".json") else { continue };
            let v: Option<Version> = fs::read(dir.join(&n)).ok().and_then(|x| serde_json::from_slice(&x).ok());
            match v { Some(v) if v.id == id && good_version(id) && v.files.iter().all(|f| f.hash.len() == 64 && good_hex(&f.hash)) => list.push(v), _ => broken = true }
        }
        list.sort_by_key(|v| -v.at);
        Ok((list, broken))
    }
    fn sizes(home: &Path) -> io::Result<HashMap<String, u64>> {
        let dir = home.join("blobs");
        Ok(names(&dir)?.into_iter().filter_map(|n| { let s = fs::metadata(dir.join(&n)).ok()?.len(); Some((n, s)) }).collect())
    }
    pub fn list(&self, id: &str, now: Vec<OldFile>) -> io::Result<Shown> {
        let (home, (versions, broken)) = (self.home(id), Self::kept(&self.home(id))?);
        Ok(Shown { versions, now, size: Self::sizes(&home)?.values().sum(), trouble: self.failed || broken })
    }
    fn find(&self, id: &str, version: &str) -> io::Result<Version> { Self::kept(&self.home(id))?.0.into_iter().find(|v| v.id == version).ok_or(wrong("unknown version")) }
    /// One file of a version. Each comes on its own, so that large projects do not fill the memory.
    pub fn file(&self, id: &str, version: &str, name: &str) -> io::Result<Entry> {
        let v = self.find(id, version)?;
        let f = v.files.iter().find(|f| f.name == name && !f.left).ok_or(wrong("unknown file"))?;
        let mut raw = vec![];
        GzDecoder::new(fs::File::open(self.home(id).join("blobs").join(format!("{}.gz", f.hash)))?).take(FILE + 1).read_to_end(&mut raw)?;
        // A damaged file is reported, never handed out as if it were the old one.
        if hex(&Sha256::digest(&raw)) != f.hash { return Err(wrong("damaged")) }
        Ok(decode(name, raw).0)
    }

    // ---- Keeping
    /// What the app keeps on its own. Never takes the last space on the disk.
    pub fn auto(&mut self, id: &str, files: Vec<Now>) {
        let done = fs::create_dir_all(&self.dir).and_then(|()| fs4::available_space(&self.dir)).and_then(|free| if free < 500 * MB { Err(ErrorKind::StorageFull.into()) } else { self.take(id, files, "auto", None) });
        self.failed = done.is_err();
    }
    pub fn take(&mut self, id: &str, mut files: Vec<Now>, why: &str, name: Option<String>) -> io::Result<String> {
        let (home, mut kept) = (self.home(id), listed(&files));
        let newest = Self::kept(&home)?.0.into_iter().next();
        if let Some(v) = newest.as_ref().filter(|v| name.is_none() && v.files.len() == kept.len() && v.files.iter().zip(&kept).all(|(a, b)| a.name == b.name && a.hash == b.hash)) { return Ok(v.id.clone()) }
        for d in ["versions", "blobs"] { fs::create_dir_all(home.join(d))? }
        let mut have: HashSet<String> = Self::sizes(&home)?.into_keys().collect();
        files.sort_by(|a, b| a.name.cmp(&b.name));
        for (f, k) in files.iter().zip(&mut kept) {
            if k.left || have.contains(&format!("{}.gz", k.hash)) { continue }
            // Should it have changed since, the version says what was really kept.
            let raw = f.contents()?;
            (k.hash, k.size) = (hex(&Sha256::digest(&raw)), raw.len() as u64);
            let blob = format!("{}.gz", k.hash);
            if have.contains(&blob) { continue }
            let text = matches!(decode(&f.name, raw.clone()).0.data, None);
            let mut pack = GzEncoder::new(vec![], Compression::new(if text { 6 } else { 1 }));
            pack.write_all(&raw)?;
            put_whole(&home.join("blobs").join(&blob), &pack.finish()?)?;
            have.insert(blob);
        }
        // Never older than the newest one, even when the clock was set back.
        let at = now().max(newest.map_or(0, |v| v.at + 1));
        let v = Version { id: format!("{at:013}-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]), at, why: why.into(), name, files: kept };
        self.put(&home, &v)?;
        let _ = self.thin(&home, &v.id);
        if self.trimmed.is_none_or(|t| t.elapsed() > Duration::from_secs(600)) { self.trimmed = Some(Instant::now()); let _ = self.thin_all(&home, &v.id); }
        Ok(v.id)
    }
    fn put(&self, home: &Path, v: &Version) -> io::Result<()> { put_whole(&home.join("versions").join(format!("{}.json", v.id)), &serde_json::to_vec(v)?) }
    pub fn rename(&self, id: &str, version: &str, name: String) -> io::Result<()> { let v = self.find(id, version)?; self.put(&self.home(id), &Version { name: Some(name), ..v }) }
    pub fn remove(&self, id: &str, version: &str) -> io::Result<()> {
        let home = self.home(id);
        fs::remove_file(home.join("versions").join(format!("{version}.json")))?;
        Self::clear(&home)
    }

    // ---- Making room
    /// All of the last day, one per hour of the last week, then one per day.
    fn thin(&self, home: &Path, keep: &str) -> io::Result<()> {
        let (now, mut slots, mut out, mut n) = (now(), HashSet::new(), vec![], 0);
        for v in Self::kept(home)?.0 {
            if v.name.is_some() || v.id == keep { continue }
            let age = now - v.at;
            let slot = if age < DAY || (v.why == "before" && age < 7 * DAY) { v.id.clone() } else if age < 7 * DAY { format!("h{}", v.at / HOUR) } else { format!("d{}", v.at / DAY) };
            let double = !slots.insert(slot);
            if !double { n += 1 }
            if double || n > COUNT { out.push(v) }
        }
        Self::drop(home, &out)?;
        Self::shrink(home, self.limits.0, keep).map(|_| ())
    }
    fn drop(home: &Path, list: &[Version]) -> io::Result<()> {
        for v in list.iter().filter(|v| v.name.is_none()) { let _ = fs::remove_file(home.join("versions").join(format!("{}.json", v.id))); }
        if list.is_empty() { Ok(()) } else { Self::clear(home) }
    }
    /// Removes the oldest automatic versions until the rest fits, and says how much that is.
    fn shrink(home: &Path, limit: u64, keep: &str) -> io::Result<u64> {
        let (sizes, (list, broken)) = (Self::sizes(home)?, Self::kept(home)?);
        let mut total: u64 = sizes.values().sum();
        if broken || total <= limit { return Ok(total) }
        let used = |v: &Version| v.files.iter().map(|f| f.hash.clone()).collect::<HashSet<_>>();
        let mut uses: HashMap<String, usize> = HashMap::new();
        for h in list.iter().flat_map(used) { *uses.entry(h).or_default() += 1 }
        let mut out = vec![];
        for v in list.into_iter().rev() {
            if total <= limit { break }
            if v.name.is_some() || v.id == keep { continue }
            for h in used(&v) { let left = uses.get_mut(&h).unwrap(); *left -= 1; if *left == 0 { total -= sizes.get(&format!("{h}.gz")).unwrap_or(&0) } }
            out.push(v);
        }
        Self::drop(home, &out)?;
        Ok(total)
    }
    /// All projects together: the ones with the oldest automatic versions give first.
    fn thin_all(&self, current: &Path, keep: &str) -> io::Result<()> {
        let mut homes = vec![];
        for n in names(&self.dir)? {
            if n.len() != 32 || !good_hex(&n) { continue }
            let home = self.dir.join(n);
            homes.push((Self::kept(&home)?.0.iter().rev().find(|v| v.name.is_none()).map_or(i64::MAX, |v| v.at), Self::sizes(&home)?.values().sum::<u64>(), home));
        }
        homes.sort();
        let mut total: u64 = homes.iter().map(|h| h.1).sum();
        for (_, size, home) in homes {
            if total <= self.limits.1 { break }
            total -= size - Self::shrink(&home, size.saturating_sub(total - self.limits.1), if home == current { keep } else { "" })?;
        }
        Ok(())
    }
    /// Removes contents that no version needs any more.
    fn clear(home: &Path) -> io::Result<()> {
        let (list, broken) = Self::kept(home)?;
        if broken { return Ok(()) }
        let used: HashSet<String> = list.iter().flat_map(|v| v.files.iter().map(|f| format!("{}.gz", f.hash))).collect();
        for n in Self::sizes(home)?.into_keys().filter(|n| !used.contains(n)) { let _ = fs::remove_file(home.join("blobs").join(n)); }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(name: &str, x: &str) -> Now { Now { name: name.into(), hash: Sha256::digest(x).into(), size: x.len() as u64, from: From::Page(Entry { name: name.into(), content: x.into(), data: None }) } }
    #[test]
    fn keeps_and_makes_room() {
        let dir = PathBuf::from(format!("/private/tmp/blattwerk-check-{}", uuid::Uuid::new_v4()));
        let mut h = History { dir: dir.clone(), limits: LIMITS, failed: false, trimmed: None };
        // Older versions, as the app with Electron writes them. All with the same contents.
        let one = h.take("p", vec![text("b.tex", "b"), text("a.tex", "ä")], "auto", None).unwrap();
        assert_eq!(h.take("p", vec![text("a.tex", "ä"), text("b.tex", "b")], "auto", None).unwrap(), one);
        let (home, first) = (h.home("p"), h.find("p", &one).unwrap());
        for (n, (days, why, name)) in [(2, "auto", None), (2, "auto", None), (2, "before", None), (20, "auto", None), (20, "before", None), (20, "auto", Some("Abgabe"))].into_iter().enumerate() {
            let at = (now() / DAY - days) * DAY + n as i64;
            fs::write(home.join(format!("versions/{at:013}-0000000{n}.json")), serde_json::json!({ "id": format!("{at:013}-0000000{n}"), "at": at, "why": why, "name": name, "files": first.files }).to_string().replace("\"name\":null,", "")).unwrap();
        }
        let two = h.take("p", vec![text("a.tex", "neu")], "format", None).unwrap();
        let left: Vec<_> = h.list("p", vec![]).unwrap().versions.iter().map(|v| (v.why.clone(), v.name.is_some())).collect();
        let want = [("format", false), ("auto", false), ("before", false), ("auto", false), ("auto", true), ("before", false)].map(|(a, b)| (a.to_string(), b));
        assert_eq!(left, want);
        assert_eq!((h.file("p", &one, "a.tex").unwrap().content, h.file("p", &two, "a.tex").unwrap().content), ("ä".into(), "neu".into()));
        assert!(h.file("p", &two, "b.tex").is_err());
        // Too much: the old ones go, but never one with a name, nor the newest.
        h.limits.0 = 0;
        let three = h.take("p", vec![text("a.tex", "drei")], "auto", None).unwrap();
        let all = h.list("p", vec![]).unwrap();
        assert_eq!(all.versions.iter().map(|v| v.name.as_deref()).collect::<Vec<_>>(), [None, Some("Abgabe")]);
        assert_eq!(fs::read_dir(home.join("blobs")).unwrap().count(), 3);
        // A damaged file is not handed out, and a broken version costs no contents.
        h.limits = LIMITS;
        fs::write(home.join("versions/0000000000001-00000000.json"), "{").unwrap();
        h.rename("p", &three, "Drei".into()).unwrap();
        h.remove("p", &all.versions[1].id).unwrap();
        assert!(h.list("p", vec![]).unwrap().trouble && fs::read_dir(home.join("blobs")).unwrap().count() == 3);
        let blob = home.join("blobs").join(format!("{}.gz", hex(&Sha256::digest("drei"))));
        fs::copy(home.join("blobs").join(format!("{}.gz", hex(&Sha256::digest("b")))), blob).unwrap();
        assert!(h.file("p", &three, "a.tex").is_err());
        for bad in ["../x", "", "0000000000001-0000000G", "1-00000000"] { assert!(!good_version(bad)) }
        assert!(good_version(&three) && good_title("Abgabe 1") && !good_title(" ") && !good_title("a\nb"));
        fs::remove_dir_all(dir).unwrap();
    }
}
