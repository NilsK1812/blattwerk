//! Keeps the projects as normal folders. Three rules hold everywhere in this file:
//! a file is written next to its place first and then moved there in one step, so it is always either old or new;
//! a file that is not exactly as this app last saw it is never touched;
//! nothing is deleted, only put in the Trash.
//! What the files say is not kept here, only a mark of it: the page gets every text once and holds the only copy.
use crate::place::{alike, base, fit, fold, forbidden, good, hidden, inside, reachable, unfinished, up};
use crate::history::{From, Keeper, Now};
use crate::sys::{self, busy, look, place, protect, real, sync_dir, writable, Meta, MAC, WIN};
use base64::{engine::general_purpose::STANDARD, Engine};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Read, Write};
#[cfg(unix)]
use sys::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{atomic::{AtomicBool, Ordering::SeqCst}, mpsc::Sender, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Entry { pub name: String, pub content: String, #[serde(default, skip_serializing_if = "Option::is_none")] pub data: Option<String> }
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Tag { id: String, name: String, color: String }
/// A collection of the library. It stands in collections.json next to the library, and its name goes nowhere else.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Collection { id: String, name: String, keys: Vec<String> }

pub type Hash = [u8; 32];
pub type Stamp = (u64, u64, i64, i64, i64, i64);
/// `kept` and `size` are those of its text with plain line ends, as earlier versions hold it.
struct Known { stamp: Option<Stamp>, hash: Hash, crlf: bool, kept: Hash, size: u64 }
/// What a folder can not say about itself, as it stands in projects.json. `on`: in the list, even while the folder is missing. `off`: taken out of it by the person.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
struct Listed {
    id: String,
    folder: String,
    /// Only there for projects outside of the usual folder.
    #[serde(default, skip_serializing_if = "Option::is_none")] path: Option<PathBuf>,
    #[serde(default)] ino: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] born: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")] on: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")] off: bool,
    title: String,
    #[serde(default)] created: f64,
    #[serde(default)] modified: f64,
    #[serde(default)] archived: bool,
    #[serde(default)] trashed: bool,
    /// The person has switched Git on for it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")] git: bool,
    /// The collections it uses. Not there: nothing was chosen yet. Empty: none, on purpose.
    #[serde(default, skip_serializing_if = "Option::is_none")] shelves: Option<Vec<String>>,
    /// Cited sources of other collections that nobody has to be told about any more.
    #[serde(default, skip_serializing_if = "Vec::is_empty")] quiet: Vec<String>,
    tags: Vec<String>,
}
/// `fresh`: known from the list, but not read yet.
#[derive(Default)]
struct Project { at: Listed, away: bool, fresh: bool, known: BTreeMap<String, Known>, watcher: Option<RecommendedWatcher> }

/// A project as the page knows it, without its files.
#[derive(Debug, Serialize)]
pub struct Shown { pub id: String, pub title: String, created: f64, modified: f64, pub archived: bool, trashed: bool, pub tags: Vec<String>, #[serde(skip_serializing_if = "Option::is_none")] pub shelves: Option<Vec<String>>, #[serde(skip_serializing_if = "Vec::is_empty")] pub quiet: Vec<String>, #[serde(skip_serializing_if = "Option::is_none")] pub place: Option<String>, #[serde(skip_serializing_if = "Option::is_none")] pub away: Option<bool> }
/// What came of something. `files`: only what the page does not know yet; nothing stands for a file that is gone. `wrote`: what of its changes is on the disk now.
#[derive(Debug, Default, Serialize)]
pub struct Outcome {
    pub projects: Vec<Shown>,
    pub files: HashMap<String, BTreeMap<String, Option<Entry>>>,
    pub wrote: Vec<(String, String)>,
    /// Large files that are new. The page asks for each with `file`, because all in one answer would fill the memory several times over.
    pub later: Vec<(String, String)>,
    tags: Vec<Tag>,
    pub library: String,
    pub collections: Vec<Collection>,
    #[serde(skip_serializing_if = "Option::is_none")] pub problem: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")] pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub no: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")] pub left: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Added { id: String, title: String, created: f64, modified: f64, #[serde(default)] archived: bool, #[serde(default)] trashed: bool, #[serde(default)] shelves: Option<Vec<String>>, #[serde(default)] quiet: Vec<String>, tags: Vec<String>, files: Vec<Entry>, into: Option<String> }
#[derive(Deserialize)]
pub struct Change { name: String, was: Option<Entry>, now: Option<Entry> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed { id: String, meta: Map<String, Value>, tags_on: Vec<String>, tags_off: Vec<String>, files: Vec<Change> }
#[derive(Default, Deserialize)]
pub struct Patch { added: Vec<Added>, gone: Vec<String>, changed: Vec<Changed>, tags: Option<Vec<Tag>>, library: Option<String>, #[serde(default)] collections: Option<Vec<Collection>> }
impl Patch { pub fn fewer(&self) -> bool { !self.gone.is_empty() } }

/// Why something did not work, in the words of `Problem` and `No` in src/mac.ts.
#[derive(Debug)]
pub enum Trouble { Io(io::Error), Why(&'static str) }
impl std::convert::From<io::Error> for Trouble { fn from(e: io::Error) -> Self { Trouble::Io(e) } }
impl Trouble {
    pub fn kind(&self) -> &'static str {
        match self {
            Trouble::Why(w) => w,
            Trouble::Io(e) => match e.kind() { ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem | ErrorKind::ResourceBusy => "denied", ErrorKind::StorageFull | ErrorKind::QuotaExceeded => "full", _ if busy(e) => "denied", _ => "other" },
        }
    }
    fn gone(&self) -> bool { matches!(self, Trouble::Io(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory)) }
}
type Done<T = ()> = Result<T, Trouble>;

const MB: u64 = 1 << 20;
const TEXT: &[&str] = &["tex", "bib", "txt", "md", "sty", "cls", "bst", "csv", "json", "jsonl", "cfg", "def", "tikz", "log", "yml", "yaml"];

pub fn key(s: &str) -> String { hex(&Sha256::digest(s)[..16]) }
pub fn hex(b: &[u8]) -> String { b.iter().map(|b| format!("{b:02x}")).collect() }
fn hash(raw: &[u8]) -> Hash { Sha256::digest(raw).into() }
fn new_id() -> String { uuid::Uuid::new_v4().to_string() }
fn good_id(x: &str) -> bool { (1..=200).contains(&x.len()) && x.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') }
pub fn stamp(m: &Meta) -> Stamp { (m.ino(), m.len(), m.mtime(), m.mtime_nsec(), m.ctime(), m.ctime_nsec()) }
fn millis(t: io::Result<SystemTime>) -> f64 { t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0.0, |d| d.as_millis() as f64) }
fn mark(m: &Meta) -> (String, Option<String>) { (m.ino().to_string(), m.created().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_nanos().to_string())) }
/// The very same folder, wherever it lies now. Older lists do not know the time it was made.
fn same(e: &Listed, m: &(String, Option<String>)) -> bool { e.ino == m.0 && (e.born.is_none() || e.born == m.1) }
fn stat(p: &Path) -> io::Result<Option<Meta>> { match look(p) { Ok(m) => Ok(Some(m)), Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => Ok(None), Err(e) => Err(e) } }
/// What older versions of macOS leave behind for a file that is only in iCloud.
fn clouded(n: &str) -> Option<&str> { if MAC { n.strip_prefix('.')?.strip_suffix(".icloud").filter(|x| !x.is_empty()) } else { None } }
/// Only in iCloud or OneDrive: it has a size but takes no space. Windows keeps very small files elsewhere, so there they do not count.
pub fn hollow(m: &Meta) -> bool { m.blocks() == 0 && if MAC { m.len() > 0 } else { WIN && m.len() > 4096 } }
/// Writes a new file completely, down to the disk.
fn put(path: &Path, raw: &[u8]) -> io::Result<()> {
    let mut f = File::create_new(path)?;
    f.write_all(raw)?;
    f.sync_all()
}
fn temp(dir: &Path) -> PathBuf { dir.join(format!(".blattwerk-{}.tmp", new_id())) }
/// Replaces one of the app's own files in a single step.
pub fn put_whole(path: &Path, raw: &[u8]) -> io::Result<()> {
    let t = temp(&up(path));
    put(&t, raw).and_then(|()| place(&t, path)).inspect_err(|_| { let _ = fs::remove_file(&t); })?;
    sync_dir(&up(path))
}

/// What the app does not understand is put aside, so that nothing is ever written over it: an older or newer version may still need it.
pub fn aside(file: &Path) -> io::Result<()> {
    let end = |x: Option<&std::ffi::OsStr>| x.unwrap_or_default().to_string_lossy().into_owned();
    fs::rename(file, file.with_file_name(format!("{}-damaged-{}.{}", end(file.file_stem()), millis(Ok(SystemTime::now())), end(file.extension()))))
}
/// A small file of the app itself, as long as it makes sense.
pub fn own_file(file: &Path) -> Option<Value> {
    match fs::read(file) {
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        x => x.ok().and_then(|x| serde_json::from_slice::<Value>(&x).ok()).filter(Value::is_object).or_else(|| { let _ = aside(file); None }),
    }
}

/// Puts a copy of a finished file in its place in a single step.
pub fn copy_whole(from: &Path, to: &Path) -> io::Result<()> {
    let t = temp(&up(to));
    fs::copy(from, &t).and_then(|_| OpenOptions::new().write(true).open(&t)?.sync_all()).and_then(|()| place(&t, to)).inspect_err(|_| { let _ = fs::remove_file(&t); })
}
fn mime(end: &str) -> &'static str {
    match end { "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif", "webp" => "image/webp", "svg" => "image/svg+xml", "pdf" => "application/pdf", _ => "application/octet-stream" }
}
/// The file as the page knows it, and whether its lines end as on Windows. Text in another encoding would be damaged by saving it, so it stays what it is.
pub fn decode(name: &str, raw: Vec<u8>) -> (Entry, bool) {
    let end = name.rsplit('.').next().unwrap_or("").to_lowercase();
    let text = (name.contains('.') && TEXT.contains(&end.as_str())) || (mime(&end) == "application/octet-stream" && (raw.len() as u64) < MB && !raw.contains(&0));
    match String::from_utf8(raw) {
        Ok(s) if text => {
            let crlf = s.contains("\r\n") && s.matches('\n').count() == s.matches("\r\n").count();
            (Entry { name: name.into(), content: if crlf { s.replace("\r\n", "\n") } else { s }, data: None }, crlf)
        }
        other => {
            let raw = other.map_or_else(|e| e.into_bytes(), String::into_bytes);
            (Entry { name: name.into(), content: String::new(), data: Some(format!("data:{};base64,{}", mime(&end), STANDARD.encode(raw))) }, false)
        }
    }
}
fn learn(name: &str, raw: Vec<u8>, stamp: Option<Stamp>) -> (Entry, Known) {
    let (hash, size) = (hash(&raw), raw.len() as u64);
    let (file, crlf) = decode(name, raw);
    let (kept, size) = if crlf { (self::hash(file.content.as_bytes()), file.content.len() as u64) } else { (hash, size) };
    (file, Known { stamp, hash, crlf, kept, size })
}
/// The page also makes data addresses that are not base64.
pub fn encode(f: &Entry, crlf: bool) -> Done<Vec<u8>> {
    let Some(d) = &f.data else { return Ok(if crlf { f.content.replace("\r\n", "\n").replace('\n', "\r\n").into() } else { f.content.clone().into() }) };
    let (head, body) = d.split_once(',').ok_or(Trouble::Why("other"))?;
    if head.ends_with(";base64") { return STANDARD.decode(body).map_err(|_| Trouble::Why("other")) }
    let (mut out, mut left) = (vec![], body.as_bytes());
    while let [b, rest @ ..] = left {
        let code = (*b == b'%').then(|| rest.get(..2).and_then(|x| u8::from_str_radix(std::str::from_utf8(x).ok()?, 16).ok())).flatten();
        out.push(code.unwrap_or(*b));
        left = if code.is_some() { &rest[2..] } else { rest };
    }
    Ok(out)
}

pub fn read(path: &Path) -> Done<(Vec<u8>, Stamp)> {
    for n in 0.. {
        let mut f = sys::open(path, OpenOptions::new().read(true))?;
        let a = sys::look_at(&f)?;
        if a.len() > 200 * MB { return Err(Trouble::Why("unread")) }
        let mut raw = Vec::with_capacity(a.len() as usize);
        (&mut f).take(200 * MB + 1).read_to_end(&mut raw)?;
        let b = sys::look_at(&f)?;
        // Someone is writing it right now: read it again.
        if stamp(&a) == stamp(&b) || n > 4 { return Ok((raw, stamp(&b))) }
        std::thread::sleep(Duration::from_millis(60));
    }
    unreachable!()
}

/// Files that lie elsewhere are brought here by programs of their own, so that nothing waits for them.
#[derive(Default)]
struct Cloud { fetching: HashSet<PathBuf>, full: HashSet<Stamp> }

pub struct Disk {
    root: PathBuf,
    own: PathBuf,
    home: PathBuf,
    trash: Box<dyn Fn(&Path) -> bool + Send>,
    /// The helper of the wall, which on Windows also brings files from OneDrive.
    pub helper: PathBuf,
    changed: Sender<()>,
    projects: Vec<Project>,
    /// Projects whose folder is not there right now. If it comes back, for example out of the Trash, so do its tags.
    lost: Vec<Listed>,
    tags: Vec<Tag>,
    library: String,
    collections: Vec<Collection>,
    /// The collections as they are on the disk, and those that belong to the library there.
    sorted: Option<Vec<Collection>>,
    fits: Vec<Collection>,
    /// Where the person wants new projects, if not in the usual folder.
    base: Option<PathBuf>,
    /// Unfinished copies outside of the usual folder, so that a crash does not leave them there for ever.
    half: Vec<PathBuf>,
    real: PathBuf,
    ready: bool,
    first: bool,
    unread: bool,
    cloudy: bool,
    cloud: Arc<Mutex<Cloud>>,
    watcher: Option<RecommendedWatcher>,
    written: Option<String>,
    shelf: Option<String>,
    pub keeper: Keeper,
    /// Projects that have changed since their last version, and since when.
    dirty: HashMap<String, Instant>,
    /// How long after the first change the next version is kept.
    pub every: Duration,
    news: HashMap<String, BTreeMap<String, Option<Entry>>>,
    later: Vec<(String, String)>,
    /// Ends a move that is under way. The original then stays as it is.
    pub halt: Arc<AtomicBool>,
}

impl Disk {
    pub fn new(root: PathBuf, own: PathBuf, home: PathBuf, trash: Box<dyn Fn(&Path) -> bool + Send>, changed: Sender<()>) -> Self {
        let keeper = Keeper::new(own.join("History"));
        Disk { helper: PathBuf::new(), keeper, dirty: HashMap::new(), every: Duration::from_secs(300), root, own, home, trash, changed, projects: vec![], lost: vec![], tags: vec![], library: String::new(), collections: vec![], sorted: None, fits: vec![], base: None, half: vec![], real: PathBuf::new(), ready: false, first: false, unread: false, cloudy: false,
            cloud: Arc::default(), watcher: None, written: None, shelf: None, news: HashMap::new(), later: vec![], halt: Arc::default() }
    }
    fn dir_of(&self, at: &Listed) -> PathBuf { at.path.clone().unwrap_or_else(|| self.real.join(&at.folder)) }
    /// A project directly in the usual folder is known by its name alone, all others by their whole path.
    fn put_at(&self, at: &mut Listed, dir: &Path) { at.folder = base(dir); at.path = (up(dir) != self.real).then(|| dir.into()) }
    fn find(&self, id: &str) -> Option<usize> { self.projects.iter().position(|p| p.at.id == id) }
    pub fn folder_of(&self, id: &str) -> Option<PathBuf> { let p = &self.projects[self.find(id)?]; (!p.away).then(|| self.dir_of(&p.at)) }
    #[cfg(test)]
    pub fn has(&self, id: &str, name: &str) -> bool { self.find(id).is_some_and(|i| self.projects[i].known.contains_key(name)) }
    /// Where a project lies and what is in it, with the marks of its files.
    pub fn files(&self, id: &str) -> Option<(PathBuf, BTreeMap<String, Hash>)> { let p = &self.projects[self.find(id)?]; Some((self.folder_of(id)?, p.known.iter().map(|(n, k)| (n.clone(), k.hash)).collect())) }
    pub fn title(&self, id: &str) -> Option<String> { Some(self.projects[self.find(id)?].at.title.clone()) }
    /// Whether Git is switched on for a project, and with `to` from now on.
    pub fn git(&mut self, id: &str, to: Option<bool>) -> Done<bool> { let i = self.find(id).ok_or(Trouble::Why("other"))?; if let Some(on) = to { self.projects[i].at.git = on; self.write_state()? } Ok(self.projects[i].at.git) }
    pub fn ids(&self) -> Vec<String> { self.projects.iter().map(|p| p.at.id.clone()).collect() }
    /// Does it lie where new projects go? Only there the folder follows the name of the project.
    fn usual(&self, at: &Listed) -> bool { up(&self.dir_of(at)) == *self.base.as_ref().unwrap_or(&self.real) }
    /// A path as it is shown to the person.
    pub fn label(&self, dir: &Path) -> String { if WIN { return dir.display().to_string() } dir.strip_prefix(&self.home).map_or_else(|_| dir.display().to_string(), |x| if x.as_os_str().is_empty() { "~".into() } else { format!("~/{}", x.display()) }) }
    /// Where new projects go. While a chosen folder can not be reached, that is the usual one.
    pub fn home_for_new(&self) -> (PathBuf, bool, bool) {
        let usual = if self.real.as_os_str().is_empty() { &self.root } else { &self.real };
        match &self.base { Some(b) if reachable(b) => (b.clone(), true, false), b => (usual.clone(), b.is_some(), b.is_some()) }
    }
    fn trouble(&self) -> Option<&'static str> { if self.cloudy { Some("cloud") } else if self.unread { Some("unread") } else { None } }
    fn told(&mut self, problem: Option<&'static str>) -> Outcome {
        let projects = self.projects.iter().map(|p| {
            let place = (p.away || !self.usual(&p.at)).then(|| self.label(&self.dir_of(&p.at)));
            Shown { id: p.at.id.clone(), title: p.at.title.clone(), created: p.at.created, modified: p.at.modified, archived: p.at.archived, trashed: p.at.trashed, tags: p.at.tags.clone(), shelves: p.at.shelves.clone(), quiet: p.at.quiet.clone(), place, away: p.away.then_some(true) }
        }).collect();
        Outcome { projects, files: std::mem::take(&mut self.news), later: std::mem::take(&mut self.later), tags: self.tags.clone(), library: self.library.clone(), collections: self.collections.clone(), problem: problem.or(self.trouble()), ..Outcome::default() }
    }

    // ---- Starting
    /// The page starts without any file, so everything is read once more.
    pub fn load(&mut self) -> Outcome {
        self.news.clear();
        self.later.clear();
        for p in &mut self.projects { p.known.clear(); p.fresh = true }
        let first = !self.ready;
        let got = self.scan_all(first).and_then(|()| self.write_state());
        self.told(got.err().map(|e| e.kind()))
    }
    pub fn scan(&mut self) -> Outcome {
        let got = self.scan_all(false).and_then(|()| self.write_state());
        self.told(got.err().map(|e| e.kind()))
    }
    /// Without the old list no new one is ever written over it.
    fn read_state(&mut self) -> Done {
        if self.ready { return Ok(()) }
        fs::create_dir_all(&self.own)?;
        for d in fs::read_dir(&self.own)?.flatten() { if unfinished(&d.file_name().to_string_lossy()) { let _ = fs::remove_file(d.path()); } }
        let file = self.own.join("projects.json");
        let old = |p: &Path| match fs::read(p) { Ok(x) => Ok(Some(x)), Err(e) if e.kind() == ErrorKind::NotFound => Ok(None), Err(e) => Err(e) };
        let raw = old(&file)?;
        let shelf = self.own.join("library.bib");
        self.library = match old(&shelf)?.map(String::from_utf8) { Some(Err(b)) => { aside(&shelf)?; String::from_utf8_lossy(b.as_bytes()).into_owned() } x => x.and_then(Result::ok).unwrap_or_default() };
        let list = self.own.join("collections.json");
        if let Some(raw) = old(&list)? { self.read_collections(&list, &raw)? }
        self.home = real(&self.home)?;
        if let Some(raw) = raw {
            let state = serde_json::from_slice::<Value>(&raw).ok().filter(|s| s["tags"].is_array() && s["projects"].is_array());
            // The projects themselves do not depend on this list. A broken one is put aside, not thrown away, and so is one of which a part would get lost.
            let known = |s: &Value| s["version"] == 1 && Vec::<Tag>::deserialize(&s["tags"]).is_ok() && Vec::<Listed>::deserialize(&s["projects"]).is_ok_and(|all| all.iter().all(|p| good_id(&p.id)));
            if !state.as_ref().is_some_and(known) { aside(&file)? }
            match state {
                Some(s) => {
                    let each = |v: &Value| v.as_array().cloned().unwrap_or_default();
                    self.tags = each(&s["tags"]).into_iter().filter_map(|t| serde_json::from_value(t).ok()).collect();
                    let whole = |v: &Value| v.as_str().map(PathBuf::from).filter(|p| p.is_absolute());
                    let (on, lost): (Vec<Listed>, Vec<Listed>) = each(&s["projects"]).into_iter().filter_map(|p| serde_json::from_value::<Listed>(p).ok()).filter(|p| p.path.as_ref().is_none_or(|x| x.is_absolute()) && !p.folder.contains(if WIN { &['/', '\\'][..] } else { &['/'] })).partition(|p| p.on);
                    self.lost = lost;
                    for mut at in on {
                        if !good_id(&at.id) || self.find(&at.id).is_some() { continue }
                        at.tags.retain(|t| self.tags.iter().any(|x| x.id == *t));
                        self.projects.push(Project { at, away: true, fresh: true, ..Project::default() });
                    }
                    self.base = whole(&s["base"]);
                    for h in each(&s["half"]).iter().filter_map(whole).filter(|h| unfinished(&base(h))) {
                        let _ = sys::clear(&h);
                        // The drive may be gone. Then the rest is cleared away another time.
                        if !reachable(&up(&h)) { self.half.push(h) }
                    }
                }
                None => {}
            }
        }
        self.ready = true;
        Ok(())
    }
    /// A crash may have come before the library was written. Then the collections that belong to it still stand next to the new ones.
    fn read_collections(&mut self, file: &Path, raw: &[u8]) -> Done {
        let state = serde_json::from_slice::<Value>(raw).unwrap_or_default();
        let fine = |v: &Value| Vec::<Collection>::deserialize(v).is_ok_and(|all| all.iter().all(|c| good_id(&c.id)));
        // As with the list of projects: what is broken or from a newer version is put aside, and what makes sense is used.
        if !(state["version"] == 1 && fine(&state["collections"]) && (state["before"].is_null() || fine(&state["before"]["collections"]))) { aside(file)? }
        let sum = json!(hex(&hash(self.library.as_bytes())));
        let before = state["library"] != sum && state["before"]["library"] == sum;
        let list = if before { &state["before"]["collections"] } else { &state["collections"] };
        self.collections = list.as_array().into_iter().flatten().filter_map(|c| Collection::deserialize(c).ok()).filter(|c| good_id(&c.id)).collect();
        self.fits = self.collections.clone();
        if !before && file.exists() { self.sorted = Some(self.collections.clone()) }
        Ok(())
    }
    /// First the collections, then the projects, then the library. The first file fits the old library as well as the new one, so nothing is lost in between.
    fn write_state(&mut self) -> Done {
        if !self.ready { return Err(Trouble::Why("other")) }
        let turned = self.shelf.as_ref().is_some_and(|x| *x != self.library);
        if self.sorted.as_ref().map_or(!self.collections.is_empty() || self.own.join("collections.json").exists(), |x| turned || *x != self.collections) {
            let sum = |x: &str| hex(&hash(x.as_bytes()));
            let mut all = json!({ "version": 1, "library": sum(&self.library), "collections": self.collections });
            if let Some(x) = self.shelf.as_ref().filter(|_| turned) { all["before"] = json!({ "library": sum(x), "collections": self.fits }) }
            put_whole(&self.own.join("collections.json"), all.to_string().as_bytes())?;
            self.sorted = Some(self.collections.clone());
        }
        let all: Vec<Listed> = self.lost.iter().skip(self.lost.len().saturating_sub(500)).cloned().chain(self.projects.iter().map(|p| Listed { on: true, off: false, ..p.at.clone() })).collect();
        let mut state = json!({ "version": 1, "tags": self.tags, "projects": all });
        if let Some(b) = &self.base { state["base"] = json!(b) }
        if !self.half.is_empty() { state["half"] = json!(self.half) }
        let text = serde_json::to_string_pretty(&state).map_err(io::Error::from)?;
        if self.written.as_ref() != Some(&text) { put_whole(&self.own.join("projects.json"), text.as_bytes())?; self.written = Some(text) }
        if self.shelf.as_ref() != Some(&self.library) { put_whole(&self.own.join("library.bib"), self.library.as_bytes())?; self.shelf = Some(self.library.clone()) }
        if self.fits != self.collections { self.fits = self.collections.clone() }
        Ok(())
    }

    // ---- Looking
    fn scan_all(&mut self, first: bool) -> Done {
        (self.unread, self.cloudy) = (false, false);
        self.read_state()?;
        fs::create_dir_all(&self.root)?;
        self.real = real(&self.root)?;
        if self.watcher.is_none() { self.watcher = self.watch(&self.real) }
        let mut here: BTreeMap<String, (String, Option<String>)> = BTreeMap::new();
        for d in fs::read_dir(&self.real)? {
            let (d, n) = { let d = d?; let n = d.file_name(); (d, n) };
            // A name that is no proper text can not be shown or saved.
            let Some(n) = n.to_str() else { self.unread = true; continue };
            if !d.file_type()?.is_dir() { continue }
            // Half-made folders of a run that was cut off. Only this app makes such names, and nothing in them was ever shown.
            if first && unfinished(n) { sys::clear(&d.path())? }
            if !n.starts_with('.') { if let Some(m) = stat(&d.path())? { here.insert(n.into(), mark(&m)); } }
        }
        for p in &mut self.projects { if let Some(x) = &p.at.path { p.away = !reachable(x) } }
        for (n, m) in &here {
            if self.projects.iter().any(|p| p.at.path.is_none() && p.at.folder == *n) { continue }
            // The same folder under a new name is still the same project.
            if let Some(p) = self.projects.iter_mut().find(|p| (if p.at.path.is_some() { p.away && p.at.born.is_some() } else { !here.contains_key(&p.at.folder) }) && same(&p.at, m)) {
                if p.at.path.take().is_none() { p.at.title = n.clone() }
                p.at.folder = n.clone();
                continue;
            }
            if self.lost.iter().any(|e| e.off && e.path.is_none() && same(e, m)) { continue }
            let k = self.lost.iter().position(|e| e.path.is_none() && e.folder == *n).or_else(|| self.lost.iter().position(|e| e.path.is_none() && !here.contains_key(&e.folder) && same(e, m)));
            let old = k.map(|k| self.lost.remove(k));
            let title = old.as_ref().filter(|o| o.folder == *n).map_or(n.clone(), |o| o.title.clone());
            self.take_in(old, Listed { folder: n.clone(), title, ino: m.0.clone(), born: m.1.clone(), ..Listed::default() });
        }
        for i in 0..self.projects.len() {
            let p = &mut self.projects[i];
            if p.at.path.is_none() { p.away = !here.contains_key(&p.at.folder) }
            if p.away { continue }
            let dir = self.dir_of(&self.projects[i].at);
            match stat(&dir) { Ok(Some(m)) => (self.projects[i].at.ino, self.projects[i].at.born) = mark(&m), _ => { self.projects[i].away = true; continue } }
            self.try_one(i, first);
        }
        self.guard();
        Ok(())
    }
    /// A new project in the list, with what was known about it before. The first in the list.
    fn take_in(&mut self, old: Option<Listed>, at: Listed) -> String {
        let id = old.as_ref().map(|o| o.id.clone()).filter(|id| good_id(id) && self.find(id).is_none()).unwrap_or_else(new_id);
        let fresh = old.is_some();
        let mut o = old.unwrap_or_default();
        o.tags.retain(|t| self.tags.iter().any(|x| x.id == *t));
        self.projects.insert(0, Project { fresh, at: Listed { id: id.clone(), created: o.created, modified: o.modified, archived: o.archived, trashed: o.trashed, git: o.git, shelves: o.shelves, quiet: o.quiet, tags: o.tags, ..at }, ..Project::default() });
        id
    }
    /// One folder that can not be read does not hide the others.
    fn try_one(&mut self, i: usize, first: bool) {
        self.first = first;
        if let Err(e) = self.scan_one(i) { if self.projects[i].at.path.is_some() || e.gone() { self.projects[i].away = true } else { self.unread = true } }
        self.first = false;
    }
    /// All files below a folder. Links are left out: they could lead anywhere.
    fn walk(&mut self, dir: &Path, before: &str, depth: u8, out: &mut Vec<String>, clouds: &mut Vec<String>) -> Done {
        let all = match fs::read_dir(dir) { Err(e) if depth > 0 && e.kind() == ErrorKind::NotFound => return Ok(()), x => x? };
        for d in all {
            if out.len() >= 5000 { self.unread = true; return Ok(()) }
            let d = d?;
            let (name, kind) = (d.file_name(), d.file_type()?);
            let Some(n) = name.to_str() else { self.unread = true; continue };
            if kind.is_dir() {
                if n.starts_with('.') { continue }
                if depth < 12 { self.walk(&d.path(), &format!("{before}{n}/"), depth + 1, out, clouds)? } else { self.unread = true }
            } else if kind.is_file() {
                if let Some(x) = clouded(n) { clouds.push(format!("{before}{x}")); self.fetch(&d.path(), None) }
                else if !hidden(n) { out.push(format!("{before}{n}")) }
                // Left behind by a crash in the middle of saving; the file itself is still whole.
                else if self.first && unfinished(n) { let _ = fs::remove_file(d.path()); }
            }
        }
        Ok(())
    }
    fn names(&mut self, dir: &Path) -> Done<(Vec<String>, Vec<String>)> {
        let (mut out, mut clouds) = (vec![], vec![]);
        self.walk(dir, "", 0, &mut out, &mut clouds)?;
        out.sort();
        Ok((out, clouds))
    }
    /// A file that has a size but nothing on the disk is still in iCloud or a similar place. Reading it would wait for the internet.
    fn remote(&self, m: &Meta) -> bool { hollow(m) && !self.cloud.lock().unwrap().full.contains(&stamp(m)) }
    /// Has a file brought to this computer, in a program of its own, so that nothing here waits for it.
    fn fetch(&mut self, path: &Path, hole: Option<Stamp>) {
        self.cloudy = true;
        { let mut c = self.cloud.lock().unwrap(); if c.fetching.len() >= 16 || !c.fetching.insert(path.into()) { return } }
        let (cloud, changed, helper, path) = (self.cloud.clone(), self.changed.clone(), self.helper.clone(), path.to_path_buf());
        std::thread::spawn(move || {
            let mut run = if WIN { let mut c = sys::bare(&helper); c.arg("--fetch"); c } else if hole.is_some() { let mut c = Command::new("/usr/bin/head"); c.args(["-c", "1"]); c } else { let mut c = Command::new("/usr/bin/brctl"); c.arg("download"); c };
            let done = run.arg(&path).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().is_ok_and(|mut child| {
                let began = Instant::now();
                loop {
                    match child.try_wait() { Ok(Some(s)) => return s.success(), Ok(None) if began.elapsed() < Duration::from_secs(600) => std::thread::sleep(Duration::from_millis(50)), _ => { let _ = child.kill(); let _ = child.wait(); return false } }
                }
            });
            // It only asks for the file and is through at once. The same one is not asked for all the time.
            if hole.is_none() { std::thread::sleep(Duration::from_secs(60)) }
            let mut c = cloud.lock().unwrap();
            c.fetching.remove(&path);
            if let Some(s) = hole.filter(|_| done) { c.full.insert(s); let _ = changed.send(()); }
        });
    }
    /// Brings one project up to date with its folder.
    fn scan_one(&mut self, i: usize) -> Done {
        if self.projects[i].away { return Ok(()) }
        let (dir, chosen) = (self.dir_of(&self.projects[i].at), self.projects[i].at.path.is_some());
        let (mut names, mut clouds) = self.names(&dir)?;
        // Some programs remove a file for a moment while they save it.
        if self.projects[i].known.keys().any(|n| names.binary_search(n).is_err() && !clouds.contains(n)) { std::thread::sleep(Duration::from_millis(200)); (names, clouds) = self.names(&dir)? }
        let keep = std::mem::take(&mut self.projects[i].fresh);
        let here: HashSet<&String> = names.iter().chain(&clouds).collect();
        let mut news: BTreeMap<String, Option<Entry>> = self.projects[i].known.keys().filter(|n| !here.contains(n)).map(|n| (n.clone(), None)).collect();
        let (mut newest, mut total, mut later) = (0.0f64, 0, vec![]);
        for n in &names {
            let path = dir.join(n);
            let one = (|| -> Done {
                let Some(m) = stat(&path)? else { news.insert(n.clone(), None); return Ok(()) };
                total += m.len();
                // A chosen folder can hold anything. The page keeps it all in memory, so there is an end to it.
                if chosen && total > 1024 * MB { return Err(Trouble::Why("unread")) }
                let was = self.projects[i].known.get(n);
                if was.is_some_and(|k| k.stamp == Some(stamp(&m))) { return Ok(()) }
                if self.remote(&m) { self.fetch(&path, Some(stamp(&m))); return Ok(()) }
                if (MB + 1..=200 * MB).contains(&m.len()) {
                    File::open(&path)?;
                    later.push((self.projects[i].at.id.clone(), n.clone()));
                    newest = newest.max(millis(m.modified()));
                    return Ok(());
                }
                let (raw, now) = read(&path)?;
                let hash = hash(&raw);
                if let Some(k) = self.projects[i].known.get_mut(n).filter(|k| k.hash == hash) { k.stamp = Some(now); return Ok(()) }
                let (file, known) = learn(n, raw, Some(now));
                self.projects[i].known.insert(n.clone(), known);
                news.insert(n.clone(), Some(file));
                newest = newest.max(millis(m.modified()));
                Ok(())
            })();
            match one { Err(e) if e.gone() => { news.insert(n.clone(), None); } Err(_) => self.unread = true, Ok(()) => {} }
        }
        let p = &mut self.projects[i];
        if news.is_empty() && later.is_empty() && p.at.created > 0.0 { return Ok(()) }
        for (n, f) in &news { if f.is_none() { p.known.remove(n); } }
        let born = if p.at.created > 0.0 { 0.0 } else { fs::metadata(&dir).map_or(0.0, |m| millis(m.created())) };
        if p.at.created == 0.0 { p.at.created = born }
        if !keep { p.at.modified = p.at.modified.max(newest); if p.at.modified == 0.0 { p.at.modified = born } }
        self.news.entry(p.at.id.clone()).or_default().extend(news);
        for x in later { if !self.later.contains(&x) { self.later.push(x) } }
        Ok(())
    }
    /// A large file as it is now, or nothing if it is gone. From here on the app knows it as the page does.
    pub fn file(&mut self, id: &str, name: &str) -> Option<Entry> {
        let (i, dir) = (self.find(id)?, self.folder_of(id)?);
        let got = self.way(&dir, name, false).and_then(|path| read(&path));
        let known = &mut self.projects[i].known;
        let Ok((raw, stamp)) = got else { known.remove(name); return None };
        let (file, new) = learn(name, raw, Some(stamp));
        known.insert(name.into(), new);
        Some(file)
    }
    fn watch(&self, dir: &Path) -> Option<RecommendedWatcher> {
        let (tell, top) = (self.changed.clone(), dir.to_path_buf());
        let mut w = notify::recommended_watcher(move |e: notify::Result<notify::Event>| {
            // Windows also tells that a folder has changed whenever something in it has. What it was comes on its own.
            if WIN && e.as_ref().is_ok_and(|e| e.kind == notify::EventKind::Modify(notify::event::ModifyKind::Any) && e.paths.iter().all(|p| p.is_dir())) { return }
            // An error may mean that something was missed, so it counts as a change.
            if e.is_err() || e.is_ok_and(|e| !e.kind.is_access() && (e.paths.is_empty() || e.paths.iter().any(|p| !p.strip_prefix(&top).unwrap_or(p).components().any(|c| hidden(&c.as_os_str().to_string_lossy()))))) { let _ = tell.send(()); }
        }).ok()?;
        // Without a watcher changes are seen when the window comes to the front.
        w.watch(dir, RecursiveMode::Recursive).ok()?;
        Some(w)
    }
    /// Folders outside of the usual one are watched one by one.
    fn guard(&mut self) {
        for i in 0..self.projects.len() {
            let p = &self.projects[i];
            match &p.at.path {
                Some(dir) if !p.away => if p.watcher.is_none() { self.projects[i].watcher = self.watch(dir) },
                _ => self.projects[i].watcher = None,
            }
        }
    }
    /// A drive that is taken away or comes back tells nobody, so someone has to look for it now and then.
    pub fn peek(&self) -> bool { self.cloudy || self.projects.iter().any(|p| (p.at.path.is_some() || p.away) && reachable(&self.dir_of(&p.at)) == p.away) }

    // ---- Places the person has chosen
    fn act(&mut self, job: impl FnOnce(&mut Self) -> Done<(Option<String>, Option<String>)>) -> Outcome {
        let got = if self.ready && !self.real.as_os_str().is_empty() { Ok(()) } else { self.scan_all(false) }.and_then(|()| job(self));
        let problem = self.write_state().err().map(|e| e.kind());
        let out = self.told(problem);
        match got { Ok((id, left)) => Outcome { id, left, ..out }, Err(e) => Outcome { no: Some(e.kind()), ..out } }
    }
    /// Says why a folder can not be a project, or not hold new ones. `dir` has to be a real path.
    pub fn refuse(&self, dir: &Path, project: bool, except: Option<&str>) -> Done {
        let no = |x| Err(Trouble::Why(x));
        if !reachable(dir) { return no("missing") }
        if let Some(bad) = forbidden(dir, &self.home, &real(&self.own)?) { return no(bad) }
        if project && look(dir)?.dev() != look(&up(dir))?.dev() { return no("drive") }
        for p in self.projects.iter().filter(|p| Some(p.at.id.as_str()) != except) {
            let other = self.dir_of(&p.at);
            if project && alike(&other, dir) { return no("taken") }
            if inside(dir, &other) || (project && inside(&other, dir)) { return no("nested") }
        }
        if project && (inside(&self.real, dir) || self.base.as_ref().is_some_and(|b| inside(b, dir))) { return no("nested") }
        if !writable(dir) { return no("readonly") }
        Ok(())
    }
    /// Is it so much that everything would get slow? Stops counting as soon as that is clear.
    pub fn big(dir: &Path) -> bool {
        let (end, mut files, mut bytes, mut left) = (Instant::now() + Duration::from_secs(3), 0, 0, vec![(dir.to_path_buf(), 0)]);
        while let Some((d, depth)) = left.pop() {
            for x in fs::read_dir(d).into_iter().flatten().flatten() {
                if files > 2000 || bytes > 300 * MB || Instant::now() > end { return true }
                let Ok(kind) = x.file_type() else { continue };
                if kind.is_dir() { if depth < 12 && !x.file_name().to_string_lossy().starts_with('.') { left.push((x.path(), depth + 1)) } }
                else if kind.is_file() { files += 1; bytes += x.metadata().map_or(0, |m| m.len()) }
            }
        }
        files > 2000 || bytes > 300 * MB
    }
    /// Takes a folder into the list. Nothing in it is changed. A folder that was in the list before gets its tags and its history back.
    pub fn open(&mut self, dir: &Path) -> Outcome {
        self.act(|d| {
            if let Some(p) = d.projects.iter().find(|p| alike(&d.dir_of(&p.at), dir)) { return Ok((Some(p.at.id.clone()), None)) }
            d.refuse(dir, true, None)?;
            let m = mark(&look(dir)?);
            let k = d.lost.iter().rposition(|e| e.born.is_some() && same(e, &m)).or_else(|| d.lost.iter().rposition(|e| alike(&d.dir_of(e), dir)));
            let mut old = k.map(|k| d.lost.remove(k));
            if let Some(o) = &mut old { o.trashed = false }
            let mut at = Listed { title: old.as_ref().map_or_else(|| base(dir), |o| o.title.clone()), ino: m.0, born: m.1, ..Listed::default() };
            d.put_at(&mut at, dir);
            let id = d.take_in(old, at);
            d.try_one(0, false);
            d.guard();
            Ok((Some(id), None))
        })
    }
    /// Tells a project where its folder is now.
    pub fn locate(&mut self, id: &str, dir: &Path) -> Outcome {
        self.act(|d| {
            let i = d.find(id).filter(|i| d.projects[*i].away).ok_or(Trouble::Why("other"))?;
            d.refuse(dir, true, Some(id))?;
            let mut at = d.projects[i].at.clone();
            d.put_at(&mut at, dir);
            (at.ino, at.born) = mark(&look(dir)?);
            (d.projects[i].at, d.projects[i].away) = (at, false);
            d.try_one(i, false);
            d.guard();
            Ok((Some(id.into()), None))
        })
    }
    /// Takes projects out of the list and leaves their folders alone. Only for folders the app would not find again by itself.
    pub fn leave(&mut self, ids: &[String]) -> Outcome {
        self.act(|d| {
            for id in ids { if let Some(i) = d.find(id) { if d.projects[i].away || !d.usual(&d.projects[i].at) { d.last(i); d.lose(i, true) } } }
            d.settled();
            Ok((None, None))
        })
    }
    /// What is known about it stays, in case the folder comes back.
    fn lose(&mut self, i: usize, off: bool) {
        let p = self.projects.remove(i);
        self.news.remove(&p.at.id);
        self.lost.push(Listed { on: false, off, archived: p.at.archived && off, trashed: p.at.trashed && off, ..p.at });
    }
    pub fn set_base(&mut self, dir: Option<&Path>) -> Outcome {
        self.act(|d| {
            if let Some(x) = dir { d.refuse(x, false, None)? }
            d.base = dir.filter(|x| **x != d.real).map(Into::into);
            Ok((None, None))
        })
    }
    /// Copies a project completely, compares every file, and only then puts the original in the Trash. `tell` gets how much is done, from 0 to 1.
    pub fn shift(&mut self, id: &str, to: &Path, tell: &(dyn Fn(f64) + Sync)) -> Outcome {
        self.halt.store(false, SeqCst);
        self.settled();
        self.act(|d| {
            let i = d.find(id).filter(|i| !d.projects[*i].away).ok_or(Trouble::Why("away"))?;
            d.refuse(to, false, None)?;
            let from = d.dir_of(&d.projects[i].at);
            if up(&from) == to { return Err(Trouble::Why("same")) }
            let (t, old) = (to.join(format!(".blattwerk-{}", new_id())), d.projects[i].at.clone());
            let copied = d.copy(i, &from, to, &t, tell);
            let list = match copied {
                Ok(list) => list,
                Err(e) => {
                    let why = if d.halt.load(SeqCst) { Trouble::Why("stopped") } else { e };
                    if !t.exists() || sys::clear(&t).is_ok() { d.half.retain(|x| *x != t) }
                    return Err(why);
                }
            };
            d.projects[i].watcher = None;
            // From here on the copy counts. If the original can not go, it stays and the person hears about it.
            let mut left = None;
            if !inventory(&from).is_ok_and(|now| unchanged(&list, &now)) || d.discard(&from).is_err() {
                left = Some(d.label(&from));
                if old.path.is_none() { d.lost.push(Listed { id: new_id(), title: old.folder.clone(), off: true, folder: old.folder, ino: old.ino, born: old.born, ..Listed::default() }) }
            }
            d.try_one(i, false);
            d.guard();
            Ok((Some(id.into()), left))
        })
    }
    fn copy(&mut self, i: usize, from: &Path, to: &Path, t: &Path, tell: &(dyn Fn(f64) + Sync)) -> Done<Vec<Item>> {
        let list = inventory(from)?;
        let total = list.iter().map(|x| x.size).sum::<u64>().max(1);
        if fs4::available_space(to)? < total + 20 * MB { return Err(Trouble::Why("full")) }
        self.half.push(t.into());
        self.write_state()?;
        let halt = self.halt.clone();
        let stopped = || if halt.load(SeqCst) { Err(Trouble::Why("stopped")) } else { Ok(()) };
        let done = if WIN { copy_each(from, t, &list, &stopped, &|n| tell(n as f64 / total as f64 / 2.0))?; true } else {
        // The system's own tools also take along rights, times, tags and other notes.
        let mut run = if MAC { Command::new("/usr/bin/ditto") } else { let mut c = Command::new("cp"); c.args(["-a", "--no-target-directory"]); c };
        let mut child = run.arg(from).arg(t).env("LC_ALL", "C").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
        let mut told = Instant::now();
        loop {
            // Only when it has really ended nothing more gets written.
            if halt.load(SeqCst) { let _ = child.kill(); child.wait()?; break false }
            if let Some(s) = child.try_wait()? { break s.success() }
            if told.elapsed() > Duration::from_millis(400) { told = Instant::now(); if let Ok(x) = inventory(t) { tell(x.iter().map(|y| y.size).sum::<u64>() as f64 / total as f64 / 2.0) } }
            std::thread::sleep(Duration::from_millis(10));
        } };
        stopped()?;
        if !done { return Err(Trouble::Why(if fs4::available_space(to)? < MB { "full" } else { "other" })) }
        let mut read = 0;
        for x in list.iter().filter(|x| !x.name.ends_with(".DS_Store")) {
            stopped()?;
            let (a, b) = (from.join(&x.name), t.join(&x.name));
            let Some(s) = stat(&b)? else { return Err(Trouble::Why("changed")) };
            let fine = match x.kind { 'd' => s.is_dir(), 'l' => s.is_symlink() && fs::read_link(&a)? == fs::read_link(&b)?, _ => s.is_file() && s.len() == x.size && hash_file(&a, &halt, false)? == hash_file(&b, &halt, true)? };
            if !fine { return Err(Trouble::Why("changed")) }
            read += x.size;
            tell(0.5 + read as f64 / total as f64 / 2.0);
        }
        if read == 0 { tell(1.0) }
        sync_dir(t)?;
        // Whatever another program wrote in the meantime must not get lost.
        if !unchanged(&list, &inventory(from)?) { return Err(Trouble::Why("changed")) }
        let end = to.join(free_folder(&self.projects[i].at.folder, "", to)?);
        stopped()?;
        place(t, &end)?;
        let (old, mut at) = (self.projects[i].at.clone(), self.projects[i].at.clone());
        let noted = (|| {
            sync_dir(to)?;
            self.put_at(&mut at, &end);
            (at.ino, at.born) = mark(&look(&end)?);
            self.projects[i].at = at;
            self.half.retain(|x| x != t);
            self.write_state()
        })();
        if let Err(e) = noted { self.projects[i].at = old; self.half.push(t.into()); place(&end, t)?; return Err(e) }
        Ok(list)
    }

    // ---- Earlier versions
    /// The files of a project as the app knows them.
    pub fn now(&self, id: &str) -> Option<Vec<Now>> {
        let p = &self.projects[self.find(id)?];
        let dir = self.dir_of(&p.at);
        Some(p.known.iter().map(|(n, k)| Now { name: n.clone(), hash: k.kept, size: k.size, from: From::Disk(dir.join(n), k.stamp) }).collect())
    }
    /// Keeps the state before the first change, and before a file goes away. `old`: how the files were that change now or already have.
    fn before(&mut self, i: usize, old: Vec<(String, Option<Entry>)>, goes: bool) {
        let id = self.projects[i].at.id.clone();
        let mut all = self.now(&id).unwrap_or_default();
        all.retain(|f| !old.iter().any(|(n, _)| *n == f.name));
        for (name, was) in old { if let Some((raw, was)) = was.and_then(|w| Some((encode(&w, false).ok()?, w))) { all.push(Now { hash: hash(&raw), size: raw.len() as u64, name, from: From::Page(was) }) } }
        if !all.is_empty() && (goes || !self.dirty.contains_key(&id)) { let id = id.clone(); self.keeper.later(move |h| h.auto(&id, all)) }
        self.dirty.entry(id).or_insert_with(Instant::now);
    }
    /// Other programs have changed files. Only the page still knows what was in them.
    pub fn was(&mut self, id: &str, old: Vec<(String, Option<Entry>)>) -> Done {
        if !old.iter().all(|(n, f)| good(n) && f.as_ref().is_none_or(|f| f.name == *n)) { return Err(Trouble::Why("bad request")) }
        let Some(i) = self.find(id) else { return Ok(()) };
        let goes = old.iter().any(|(n, f)| f.is_some() && !self.projects[i].known.contains_key(n));
        self.before(i, old, goes);
        Ok(())
    }
    /// The state of a project someone has worked on, before it leaves the list.
    fn last(&mut self, i: usize) {
        let p = &self.projects[i];
        if self.dirty.remove(&p.at.id).is_some() && !p.away { let (id, all) = (p.at.id.clone(), self.now(&p.at.id).unwrap_or_default()); self.keeper.later(move |h| h.auto(&id, all)) }
    }
    /// Keeps the projects whose time has come, or every one that has changed.
    pub fn keep(&mut self, all: bool) {
        let due: Vec<String> = self.dirty.iter().filter(|(_, t)| all || t.elapsed() >= self.every).map(|(id, _)| id.clone()).collect();
        for id in due { if let Some(i) = self.find(&id) { self.last(i) } else { self.dirty.remove(&id); } }
    }
    /// Waits until everything that was to be kept is kept. A slow disk does not hold up saving for ever.
    fn settled(&self) { self.keeper.ask(Duration::from_secs(30), |_| ()); }

    // ---- Writing
    /// `spots` holds the folders the person has chosen; the page only knows their keys.
    pub fn save(&mut self, patch: Patch, spots: &HashMap<String, PathBuf>) -> Done<Outcome> {
        check(&patch)?;
        let (mut problem, mut wrote) = (None, vec![]);
        // What an earlier version still has to read must not change under it.
        if !patch.changed.is_empty() || !patch.gone.is_empty() { self.settled() }
        if !patch.changed.is_empty() || !patch.added.is_empty() {
            // First take in what other programs did, then write on top of that.
            let missing = !self.ready || self.real.as_os_str().is_empty() || patch.changed.iter().filter_map(|c| self.find(&c.id)).any(|i| self.projects[i].away || !matches!(stat(&self.dir_of(&self.projects[i].at)), Ok(Some(_))));
            let got = if missing { self.scan_all(false) } else { patch.changed.iter().filter_map(|c| self.find(&c.id)).collect::<Vec<_>>().into_iter().try_for_each(|i| self.scan_one(i)) };
            self.note(&mut problem, got, None);
        }
        for p in patch.added { let got = self.create(p, spots); self.note(&mut problem, got, None) }
        for id in patch.gone {
            let Some(i) = self.find(&id) else { continue };
            let dir = self.dir_of(&self.projects[i].at);
            self.last(i);
            self.settled();
            // Windows holds on to a folder that is watched. The next look watches it again if it stays.
            self.projects[i].watcher = None;
            let got = if self.projects[i].away { Ok(()) } else if self.projects[i].at.path.is_some() && !reachable(&dir) { Err(Trouble::Why("away")) } else { self.discard(&dir) };
            if got.is_ok() { self.lose(i, false) }
            self.note(&mut problem, got, None);
        }
        for c in patch.changed {
            let Some(i) = self.find(&c.id) else { continue };
            let mut left = c.files;
            if self.projects[i].away { if !left.is_empty() { problem = problem.or(Some("away")) } left.clear() }
            // What came from outside is told to the page first; it knows how that was before.
            if !left.is_empty() && !self.news.contains_key(&c.id) {
                let old = left.iter().filter(|f| self.agreed(i, &f.name, f.was.as_ref()).unwrap_or(false)).map(|f| (f.name.clone(), f.was.clone())).collect();
                self.before(i, old, left.iter().any(|f| f.now.is_none()));
            }
            // A file that goes and one with the same contents that comes are one that got another name.
            while let Some((a, b)) = left.iter().enumerate().filter(|(_, x)| x.was.is_none()).find_map(|(a, x)| { let n = x.now.as_ref()?; Some((a, left.iter().position(|y| y.now.is_none() && y.was.as_ref().is_some_and(|w| w.content == n.content && w.data == n.data))?)) }) {
                let (from, to) = (left[b].name.clone(), left[a].name.clone());
                let got = self.rename(i, &from, &to, left[b].was.as_ref().unwrap());
                if let Ok(true) = got { wrote.extend([(c.id.clone(), from), (c.id.clone(), to)]) }
                self.note(&mut problem, got.map(|_| ()), Some(i));
                left.remove(a.max(b)); left.remove(a.min(b));
            }
            for f in left {
                let got = match (&f.was, &f.now) { (was, Some(now)) => self.write(i, was.as_ref(), now), (Some(was), None) => self.remove(i, was), _ => Ok(false) };
                if let Ok(true) = got { wrote.push((c.id.clone(), f.name)) }
                self.note(&mut problem, got.map(|_| ()), Some(i));
            }
            let at = &mut self.projects[i].at;
            for (k, v) in &c.meta { match k.as_str() { "title" => at.title = v.as_str().unwrap().into(), "created" => at.created = v.as_f64().unwrap(), "modified" => at.modified = at.modified.max(v.as_f64().unwrap()), "archived" => at.archived = v == &json!(true), "shelves" => at.shelves = serde_json::from_value(v.clone()).ok(), "quiet" => at.quiet = serde_json::from_value(v.clone()).unwrap_or_default(), _ => at.trashed = v == &json!(true) } }
            at.tags.retain(|t| !c.tags_off.contains(t));
            for t in c.tags_on { if !at.tags.contains(&t) { at.tags.push(t) } }
            if c.meta.get("title").is_some_and(|t| t != "") && !self.projects[i].away && self.usual(&self.projects[i].at) { let got = self.name_folder(i); self.note(&mut problem, got, Some(i)) }
        }
        if let Some(t) = patch.tags { self.tags = t }
        if let Some(l) = patch.library { self.library = l }
        if let Some(c) = patch.collections { self.collections = c }
        self.guard();
        let got = self.write_state();
        self.note(&mut problem, got, None);
        Ok(Outcome { wrote, ..self.told(problem) })
    }
    /// Keeps the first thing that went wrong, in words that fit the place.
    fn note(&self, problem: &mut Option<&'static str>, got: Done, i: Option<usize>) {
        let Err(e) = got else { return };
        let chosen = i.and_then(|i| self.projects[i].at.path.as_ref());
        *problem = problem.or(Some(match (chosen, e.kind()) { (Some(p), _) if !reachable(p) => "away", (Some(_), "denied") => "locked", (_, k) => k }));
    }
    /// Windows may need a moment until nobody holds it any more.
    fn discard(&self, path: &Path) -> Done { if (0..if WIN { 20 } else { 1 }).any(|n| { if n > 0 { std::thread::sleep(Duration::from_millis(100)) } (self.trash)(path) }) { Ok(()) } else { Err(Trouble::Why("trash")) } }
    fn name_folder(&mut self, i: usize) -> Done {
        let from = self.dir_of(&self.projects[i].at);
        let dir = up(&from);
        let folder = free_folder(&self.projects[i].at.title, &self.projects[i].at.folder, &dir)?;
        if folder == self.projects[i].at.folder { return Ok(()) }
        // The next look watches the new name.
        self.projects[i].watcher = None;
        place(&from, &dir.join(&folder))?;
        let mut at = self.projects[i].at.clone();
        self.put_at(&mut at, &dir.join(folder));
        self.projects[i].at = at;
        Ok(sync_dir(&dir)?)
    }
    /// Where a file lies. Makes the folders on the way, and refuses any way out of the project.
    fn way(&mut self, dir: &Path, name: &str, make: bool) -> Done<PathBuf> {
        if !good(name) { return Err(Trouble::Why("other")) }
        let path = steps(dir, name, make)?;
        let cloud = up(&path).join(format!(".{}.icloud", base(&path)));
        if MAC && stat(&cloud)?.is_some() { self.fetch(&cloud, None); return Err(Trouble::Why("cloud")) }
        Ok(path)
    }
    /// Turns a file from one content into another, for Git. Says no if it is neither of them, and then leaves it alone. `run`: it is a program. `trash`: what goes shall lie in the trash.
    pub fn swap(&self, dir: &Path, name: &str, was: Option<&[u8]>, now: Option<&[u8]>, run: bool, trash: bool) -> Done<bool> {
        let here = inner(dir, name)?;
        let done = here.as_deref() == now;
        if !done && here.as_deref() != was { return Ok(false) }
        let Some(raw) = now else {
            if !done {
                let path = steps(dir, name, false)?;
                if trash { self.discard(&path)? } else { wait(|| fs::remove_file(&path))? }
                sweep(dir, &path);
            }
            return Ok(true);
        };
        let path = steps(dir, name, true)?;
        // Empty folders of this name make room for the file.
        if stat(&path)?.is_some_and(|m| m.is_dir()) { bare_folder(&path)? }
        let old = stat(&path)?;
        if !done {
            if old.as_ref().is_some_and(|m| m.permissions().readonly()) { return Err(io::Error::from(ErrorKind::PermissionDenied).into()) }
            let t = temp(&up(&path));
            let put = put(&t, raw).and_then(|()| old.map_or(Ok(()), |m| fs::set_permissions(&t, m.permissions())));
            let same = put.map_err(Trouble::from).and_then(|()| inner(dir, name)).map(|x| x == here);
            let moved = same.and_then(|same| if same { place(&t, &path)?; Ok(true) } else { Ok(false) });
            if !matches!(moved, Ok(true)) { let _ = fs::remove_file(&t); return moved }
            sync_dir(&up(&path))?;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path)?.permissions().mode();
            let new = if run { mode | 0o111 } else { mode & !0o111 };
            if new != mode { fs::set_permissions(&path, fs::Permissions::from_mode(new))? }
        }
        #[cfg(not(unix))]
        let _ = run;
        Ok(true)
    }
    /// Is what the page started from still what the app knows?
    fn agreed(&self, i: usize, name: &str, was: Option<&Entry>) -> Done<bool> {
        Ok(match (self.projects[i].known.get(name), was) { (None, None) => true, (Some(k), Some(w)) => hash(&encode(w, k.crlf)?) == k.hash, _ => false })
    }
    /// Is the file on the disk still the one the app knows? If not, the new one is taken in instead.
    fn untouched(&mut self, i: usize, name: &str, path: &Path) -> Done<bool> {
        let (s, k) = (stat(path)?, self.projects[i].known.get(name).map(|k| (k.stamp, k.hash)));
        if s.as_ref().map(|m| Some(stamp(m))) == k.map(|k| k.0) { return Ok(true) }
        if let Some(m) = s.filter(|m| self.remote(m)) { self.fetch(path, Some(stamp(&m))); return Err(Trouble::Why("cloud")) }
        self.scan_one(i)?;
        let (now, after) = (stat(path)?, self.projects[i].known.get(name));
        Ok(matches!((now, k, after), (Some(m), Some(k), Some(a)) if a.hash == k.1 && a.stamp == Some(stamp(&m))))
    }
    fn create(&mut self, p: Added, spots: &HashMap<String, PathBuf>) -> Done {
        if self.find(&p.id).is_some() { return Ok(()) }
        let top = match &p.into {
            Some(k) => { let dir = spots.get(k).ok_or(Trouble::Why("away"))?; self.refuse(dir, false, None).map_err(|_| Trouble::Why("away"))?; dir.clone() }
            None => self.home_for_new().0,
        };
        let dir = top.join(format!(".blattwerk-{}", new_id()));
        if top != self.real { self.half.push(dir.clone()); self.write_state()? }
        let made = (|| -> Done<(PathBuf, BTreeMap<String, Known>)> {
            fs::create_dir(&dir)?;
            let mut known = BTreeMap::new();
            for f in &p.files {
                let (path, raw) = (self.way(&dir, &f.name, true)?, encode(f, false)?);
                put(&path, &raw)?;
                known.insert(f.name.clone(), learn(&f.name, raw, Some(stamp(&look(&path)?))).1);
            }
            sync_dir(&dir)?;
            let end = top.join(free_folder(&p.title, "", &top)?);
            place(&dir, &end)?;
            Ok((end, known))
        })();
        if made.is_ok() || !dir.exists() || sys::clear(&dir).is_ok() { self.half.retain(|x| *x != dir) }
        let (end, known) = made?;
        sync_dir(&top)?;
        let (ino, born) = mark(&look(&end)?);
        let mut at = Listed { id: p.id, title: p.title, created: p.created, modified: p.modified, archived: p.archived, trashed: p.trashed, shelves: p.shelves, quiet: p.quiet, tags: p.tags, ino, born, ..Listed::default() };
        self.put_at(&mut at, &end);
        self.lost.retain(|e| e.id != at.id);
        self.dirty.insert(at.id.clone(), Instant::now());
        self.projects.insert(0, Project { at, known, ..Project::default() });
        Ok(())
    }
    /// The answer of this and the next two says whether it was done. If not, the page hears what is on the disk instead.
    fn write(&mut self, i: usize, was: Option<&Entry>, now: &Entry) -> Done<bool> {
        let name = &now.name;
        if !self.agreed(i, name, was)? { return Ok(false) }
        let path = self.way(&self.dir_of(&self.projects[i].at), name, true)?;
        let old = stat(&path)?;
        if was.is_none() && old.is_some() { return Err(Trouble::Why("other")) }
        // Only asks whether it may be changed; nothing is written this way.
        if let Some(m) = &old { if m.permissions().readonly() { return Err(io::Error::from(ErrorKind::PermissionDenied).into()) } wait(|| sys::open(&path, OpenOptions::new().write(true)))?; }
        let (t, raw) = (temp(&up(&path)), encode(now, self.projects[i].known.get(name).is_some_and(|k| k.crlf))?);
        let done = (|| -> Done<Option<Meta>> {
            put(&t, &raw)?;
            if let Some(m) = &old { fs::set_permissions(&t, m.permissions())? }
            if !self.untouched(i, name, &path)? { return Ok(None) }
            let moved = look(&t)?;
            // The last look and the swap follow each other directly, with nothing in between.
            let swapped = wait(|| if stat(&path)?.map(|m| Some(stamp(&m))) == self.projects[i].known.get(name).map(|k| k.stamp) { fs::rename(&t, &path).map(|()| true) } else { Ok(false) })?;
            if !swapped { self.scan_one(i)?; return Ok(None) }
            Ok(Some(moved))
        })();
        if !matches!(done, Ok(Some(_))) { let _ = fs::remove_file(&t); }
        let Some(moved) = done? else { return Ok(false) };
        let known = learn(name, raw, after(&path, &moved)).1;
        self.projects[i].known.insert(name.clone(), known);
        sync_dir(&up(&path))?;
        Ok(true)
    }
    fn remove(&mut self, i: usize, was: &Entry) -> Done<bool> {
        if !self.agreed(i, &was.name, Some(was))? { return Ok(false) }
        let path = self.way(&self.dir_of(&self.projects[i].at), &was.name, false)?;
        if !self.untouched(i, &was.name, &path)? { return Ok(false) }
        self.discard(&path)?;
        self.projects[i].known.remove(&was.name);
        self.sweep(i, &path);
        Ok(true)
    }
    fn rename(&mut self, i: usize, from: &str, to: &str, was: &Entry) -> Done<bool> {
        if !self.agreed(i, from, Some(was))? || self.projects[i].known.contains_key(to) { return Ok(false) }
        let dir = self.dir_of(&self.projects[i].at);
        let (a, b) = (self.way(&dir, from, false)?, self.way(&dir, to, true)?);
        if !self.untouched(i, from, &a)? { return Ok(false) }
        let moved = look(&a)?;
        // Only upper and lower case may differ, then it is the same file.
        if stat(&b)?.is_some_and(|m| m.ino() != moved.ino()) { return Err(Trouble::Why("other")) }
        place(&a, &b)?;
        let stamp = after(&b, &moved);
        if let Some(k) = self.projects[i].known.remove(from) { self.projects[i].known.insert(to.into(), Known { stamp, ..k }); }
        sync_dir(&up(&b))?;
        self.sweep(i, &a);
        Ok(true)
    }
    /// Takes away folders inside the project that became empty. A folder with anything in it stays.
    fn sweep(&self, i: usize, path: &Path) {
        sweep(&self.dir_of(&self.projects[i].at), path)
    }
}
fn sweep(top: &Path, path: &Path) { let mut dir = up(path); while dir != top && dir.starts_with(top) && fs::remove_dir(&dir).is_ok() { dir = up(&dir) } }

/// Goes down to a file without ever following a link. Makes the folders on the way if wanted.
fn steps(dir: &Path, name: &str, make: bool) -> Done<PathBuf> {
    let mut at = dir.to_path_buf();
    let is_dir = |p: &Path| -> Done<Option<bool>> { Ok(stat(p)?.map(|m| m.is_dir())) };
    if is_dir(&at)? != Some(true) { return Err(Trouble::Why("other")) }
    let (ups, last) = name.rsplit_once('/').unwrap_or(("", name));
    for x in ups.split('/').filter(|x| !x.is_empty()) {
        at.push(x);
        match is_dir(&at)? { Some(true) => {} None if make => fs::create_dir(&at)?, None => return Err(io::Error::from(ErrorKind::NotFound).into()), _ => return Err(Trouble::Why("other")) }
    }
    Ok(at.join(last))
}
/// Takes away folders that hold nothing but folders. One with a file in it stays.
fn bare_folder(dir: &Path) -> io::Result<()> { for x in fs::read_dir(dir)? { let x = x?; if x.file_type()?.is_dir() { bare_folder(&x.path())? } } wait(|| fs::remove_dir(dir)) }
/// What a file inside a folder holds, or nothing if there is none. Neither is there one where a folder has its name, or a file that of a folder on the way.
pub fn inner(dir: &Path, name: &str) -> Done<Option<Vec<u8>>> {
    match steps(dir, name, false) {
        Err(e) if e.gone() => Ok(None),
        Err(Trouble::Why(_)) => {
            let stop = name.match_indices('/').map(|(i, _)| stat(&dir.join(&name[..i]))).find(|m| !matches!(m, Ok(Some(m)) if m.is_dir()));
            if matches!(stop, Some(Ok(Some(m))) if m.is_file()) { Ok(None) } else { Err(Trouble::Why("names")) }
        }
        Err(e) => Err(e),
        Ok(p) => match stat(&p)? { None => Ok(None), Some(m) if m.is_dir() => Ok(None), Some(m) if m.is_file() => Ok(Some(read(&p)?.0)), _ => Err(Trouble::Why("link")) },
    }
}
/// The mark of a file that was just moved to its place. If another program was quicker and put its own there, there is no mark, and the next look reads that file.
fn after(path: &Path, moved: &Meta) -> Option<Stamp> { stat(path).ok().flatten().filter(|m| (m.ino(), m.len(), m.mtime(), m.mtime_nsec()) == (moved.ino(), moved.len(), moved.mtime(), moved.mtime_nsec())).map(|m| stamp(&m)) }
/// Tries again while another program has the file open, which only matters on Windows.
fn wait<T>(job: impl Fn() -> io::Result<T>) -> io::Result<T> {
    for _ in 0..20 { match job() { Err(e) if busy(&e) => std::thread::sleep(Duration::from_millis(100)), x => return x } }
    job()
}
/// Windows copies each file with everything that belongs to it, but has no tool for a whole folder that says reliably what went wrong.
fn copy_each(from: &Path, to: &Path, list: &[Item], stopped: &dyn Fn() -> Done, tell: &dyn Fn(u64)) -> Done {
    fs::create_dir(to)?;
    let mut done = 0;
    for x in list {
        // shortcut: stops between two files, so one of many gigabytes is still copied to its end; copy in pieces if such files turn up in projects.
        stopped()?;
        let (a, b) = (from.join(&x.name), to.join(&x.name));
        match x.kind {
            'd' => fs::create_dir(b)?,
            'l' => link(&fs::read_link(&a)?, &b, fs::metadata(&a).is_ok_and(|m| m.is_dir()))?,
            _ => {
                fs::copy(&a, &b)?;
                // A file can only be written down to the disk by someone who may change it.
                let kept = fs::metadata(&b)?.permissions().readonly();
                if kept { protect(&b, false)? }
                OpenOptions::new().write(true).open(&b)?.sync_all()?;
                if kept { protect(&b, true)? }
                done += x.size;
                tell(done);
            }
        }
    }
    Ok(())
}
#[cfg(unix)]
fn link(to: &Path, at: &Path, _dir: bool) -> io::Result<()> { std::os::unix::fs::symlink(to, at) }
#[cfg(windows)]
fn link(to: &Path, at: &Path, dir: bool) -> io::Result<()> { if dir { std::os::windows::fs::symlink_dir(to, at) } else { std::os::windows::fs::symlink_file(to, at) } }
fn free_folder(title: &str, own: &str, dir: &Path) -> io::Result<String> {
    let mut name: String = title.chars().map(|c| if matches!(c, '/' | ':' | '\\' | '\0'..='\x1f') { '_' } else { c }).collect::<String>().trim_start_matches(|c: char| c == '.' || c.is_whitespace()).trim_end().into();
    while name.len() > 200 { name.pop(); }
    name = if name.is_empty() { "Projekt".into() } else { fit(&name) };
    let taken: HashSet<String> = fs::read_dir(dir)?.flatten().map(|d| d.file_name().to_string_lossy().into_owned()).filter(|x| x != own).map(|x| fold(&x)).collect();
    Ok(std::iter::once(name.clone()).chain((2..).map(|n| format!("{name} {n}"))).find(|x| !taken.contains(&fold(x))).unwrap())
}
/// Reads a file from the disk, piece by piece, however large it is.
pub fn hash_file(path: &Path, halt: &AtomicBool, flush: bool) -> Done<Hash> {
    let mut f = sys::open(path, OpenOptions::new().read(true))?;
    // Windows only writes down what was opened for writing; there the copy has done it.
    if flush && !WIN { f.sync_all()? }
    let (mut sum, mut part) = (Sha256::new(), vec![0; 1 << 16]);
    loop {
        if halt.load(SeqCst) { return Err(Trouble::Why("stopped")) }
        match f.read(&mut part)? { 0 => return Ok(sum.finalize().into()), n => sum.update(&part[..n]) }
    }
}
struct Item { name: String, kind: char, size: u64, stamp: Option<Stamp> }
/// Everything below a folder, also what the app does not show.
fn inventory(dir: &Path) -> Done<Vec<Item>> {
    fn go(dir: &Path, before: &str, out: &mut Vec<Item>) -> Done {
        for d in fs::read_dir(dir)? {
            let d = d?;
            let n = d.file_name().into_string().map_err(|_| Trouble::Why("special"))?;
            let m = stat(&d.path())?.ok_or(Trouble::Why("changed"))?;
            let kind = if m.is_dir() { 'd' } else if m.is_file() { 'f' } else if m.is_symlink() { 'l' } else { return Err(Trouble::Why("special")) };
            if clouded(&n).is_some() || (m.is_file() && hollow(&m)) { return Err(Trouble::Why("cloud")) }
            let name = format!("{before}{n}");
            // The Finder writes its own notes at any time, and with them the time of the folder changes.
            out.push(Item { name: name.clone(), kind, size: if kind == 'f' { m.len() } else { 0 }, stamp: (kind != 'd' && n != ".DS_Store").then(|| stamp(&m)) });
            if kind == 'd' { go(&d.path(), &format!("{name}/"), out)? }
        }
        Ok(())
    }
    let mut out = vec![];
    go(dir, "", &mut out)?;
    Ok(out)
}
fn unchanged(a: &[Item], b: &[Item]) -> bool {
    let all = |x: &[Item]| x.iter().filter(|i| i.name.rsplit('/').next() != Some(".DS_Store")).map(|i| (i.name.clone(), i.stamp)).collect::<BTreeMap<_, _>>();
    all(a) == all(b)
}
/// The page can only send changes of this exact form, and only names, never places on the disk.
fn check(p: &Patch) -> Done {
    let file = |f: &Entry| good(&f.name) && f.data.as_ref().is_none_or(|d| d.starts_with("data:"));
    let ids = |x: &[String]| x.iter().all(|x| good_id(x));
    let fine = p.added.iter().all(|x| good_id(&x.id) && ids(&x.tags) && x.shelves.as_ref().is_none_or(|s| ids(s)) && x.files.iter().all(file) && x.into.as_ref().is_none_or(|k| good_id(k))) && ids(&p.gone)
        && p.changed.iter().all(|c| good_id(&c.id) && ids(&c.tags_on) && ids(&c.tags_off)
            && c.meta.iter().all(|(k, v)| match k.as_str() { "title" => v.is_string(), "created" | "modified" => v.is_number(), "archived" | "trashed" => v.is_boolean() || v.is_null(), "shelves" => v.is_null() || Vec::<String>::deserialize(v).is_ok_and(|x| ids(&x)), "quiet" => v.is_null() || Vec::<String>::deserialize(v).is_ok(), _ => false })
            && c.files.iter().all(|f| [&f.was, &f.now].into_iter().flatten().all(|x| x.name == f.name && file(x))))
        && p.tags.iter().flatten().all(|t| good_id(&t.id)) && p.collections.iter().flatten().all(|c| good_id(&c.id));
    if fine { Ok(()) } else { Err(Trouble::Why("bad request")) }
}

#[cfg(test)]
#[path = "disk_check.rs"]
pub mod check;
