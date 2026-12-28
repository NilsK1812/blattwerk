//! The grammar check, like electron/grammar.ts: LanguageTool on a small Java of its own.
//! Nothing is downloaded before the person asks for it, and nothing is used whose SHA-256 is not the one in grammar/parts.json;
//! texts go to the program over its standard input and come back over its standard output, there is no port and no file with them;
//! a wall around it leaves nothing but its own folder and the system's libraries: no internet, no projects, no other programs.
use crate::disk::{hash_file, hex};
use crate::format::{behind, started};
use crate::net::closed;
use crate::sys::{bare, clear, place, real, wait, MAC, WIN};
use crate::wall::{Doors, Wall};
use reqwest::Client;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::future::Future;
use std::io::{self, BufRead, BufReader, Error, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::pin::pin;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{atomic::{AtomicBool, AtomicU64, Ordering::SeqCst}, mpsc::{channel, Sender}, Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

const HOSTS: &[&str] = &["repo1.maven.org", "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"];
pub const LANGS: &[&str] = &["de-DE", "de-AT", "de-CH", "en-US", "en-GB"];
/// Word for word the wall of electron/grammar.ts, but for the folders above; a test compares them.
const WALL: [&str; 2] = [r#"(version 1)
(deny default)
(allow process-exec (literal (param "JAVA")))
(allow file-read* (literal "/") (subpath (param "HOME")) (subpath (param "BRIDGE")) (subpath "/usr/lib") (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes") (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/null"))
(allow file-read-metadata "#, r#")
(allow file-write* (subpath (param "TMP")))
(allow sysctl-read)"#];
/// Without a byte for this long a download counts as cut off. Starting with German takes about ten seconds, on a slow Mac longer.
const SILENT: Duration = Duration::from_secs(30);
const LONGEST: Duration = Duration::from_secs(120);
/// Ends within this time count together. It has to be longer than a few texts that each take LONGEST.
const CRASHES: Duration = Duration::from_secs(15 * 60);
/// Java can not load them out of their archives behind the wall of Windows, so they are unpacked before.
const NATIVE: &[(&str, &str)] = if WIN { &[("jna-", "com/sun/jna/win32-x86-64"), ("hunspell-", "win32-x86-64")] } else { &[] };
/// After this long without a new text the program ends and gives its memory back.
const REST: Duration = Duration::from_secs(120);

#[derive(Deserialize)]
struct Java { url: String, size: u64, sha256: String, program: String }
#[derive(Deserialize)]
struct Systems { systems: HashMap<String, Java> }
#[derive(Deserialize)]
struct Jar { path: String, size: u64, sha256: String }
#[derive(Deserialize)]
struct List { version: String, from: String, java: Systems, parts: Vec<Jar> }
struct Part { url: String, name: String, size: u64, sha256: String }
struct All { version: String, java: Option<Java>, parts: Vec<Part>, total: u64, /** Another set of parts gets another folder, so an update never runs with a mixture. */ set: String }
static ALL: LazyLock<All> = LazyLock::new(|| {
    let mut l: List = serde_json::from_str(include_str!("../../electron/grammar/parts.json")).unwrap();
    let java = l.java.systems.remove(match (std::env::consts::OS, std::env::consts::ARCH) { ("macos", "aarch64") => "darwin-arm64", ("linux", "x86_64") => "linux-x64", ("windows", "x86_64") => "win32-x64", _ => "" });
    let mut parts: Vec<Part> = java.iter().map(|j| Part { url: j.url.clone(), name: "java.tar.gz".into(), size: j.size, sha256: j.sha256.clone() }).collect();
    parts.extend(l.parts.into_iter().map(|p| Part { url: format!("{}{}", l.from, p.path), name: p.path.rsplit('/').next().unwrap().into(), size: p.size, sha256: p.sha256 }));
    let sums = parts.iter().map(|p| p.sha256.as_str()).collect::<Vec<_>>().join(",");
    All { set: format!("{}-{}", l.version, &hex(&Sha256::digest(sums))[..12]), total: parts.iter().map(|p| p.size).sum(), version: l.version, java, parts }
});

type Answer = Result<String, &'static str>;
struct Running { turn: u64, child: Child, to: ChildStdin }
#[derive(Default)]
struct Run {
    now: Option<Running>,
    turn: u64,
    last: u64,
    waiting: HashMap<u64, (u64, Sender<Answer>)>,
    crashes: Vec<Instant>,
    /// Two languages did not fit, so from now on there is only one at a time.
    tight: bool,
    idle: Option<Instant>,
}
pub struct Grammar {
    dir: PathBuf,
    bridge: PathBuf,
    wall: Arc<Wall>,
    offline: bool,
    tell: Box<dyn Fn(Value) + Send + Sync>,
    /// Whether it is being set up, and why the last time did not work.
    load: Mutex<(bool, Option<&'static str>)>,
    stop: AtomicBool,
    done: AtomicU64,
    run: Mutex<Run>,
}
fn kind(e: Error) -> &'static str { if matches!(e.kind(), ErrorKind::StorageFull | ErrorKind::QuotaExceeded) { "full" } else { "other" } }
/// Every system Blattwerk runs on brings a tar that can do this. What is in the archives is fixed by their checksums.
fn unpack(dir: &Path, args: &[&str]) -> Result<(), &'static str> {
    let tar = if WIN { PathBuf::from(std::env::var_os("SystemRoot").unwrap_or("C:\\Windows".into())).join("System32/tar.exe") } else { ["/usr/bin/tar", "/bin/tar"].iter().map(PathBuf::from).find(|x| x.exists()).ok_or("other")? };
    let mut run = bare(&tar);
    // For an archive with gzip, tar on Linux starts that program.
    if !WIN { run.env("PATH", "/usr/bin:/bin"); }
    if run.args(args).current_dir(dir).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map_err(kind)?.success() { Ok(()) } else { Err("other") }
}

impl Grammar {
    pub fn new(dir: PathBuf, bridge: PathBuf, wall: Arc<Wall>, offline: bool, tell: Box<dyn Fn(Value) + Send + Sync>) -> Arc<Self> {
        Arc::new(Grammar { dir, bridge, wall, offline, tell, load: Mutex::default(), stop: AtomicBool::new(false), done: AtomicU64::new(0), run: Mutex::default() })
    }
    fn home(&self) -> PathBuf { self.dir.join(&ALL.set) }
    pub fn state(&self) -> Value {
        let (on, no) = *self.load.lock().unwrap();
        let state = if ALL.java.is_none() { "unsupported" } else if on { "loading" } else if self.home().exists() { "ready" } else { "none" };
        let mut out = json!({ "state": state, "done": self.done.load(SeqCst), "total": ALL.total, "java": ALL.java.as_ref().map_or(0, |j| j.size), "version": ALL.version });
        if let Some(no) = no { out["no"] = json!(no) }
        out
    }
    fn say(&self) { (self.tell)(self.state()) }

    // ---- Setting up and removing
    pub fn setup(self: &Arc<Self>) {
        { let mut l = self.load.lock().unwrap(); if l.0 || ALL.java.is_none() { return } *l = (true, None) }
        self.stop.store(false, SeqCst);
        self.done.store(0, SeqCst);
        self.say();
        let me = self.clone();
        std::thread::spawn(move || {
            let got = tauri::async_runtime::block_on(me.bring());
            let stopped = me.stop.load(SeqCst);
            if stopped { let _ = clear(&me.dir.join("part")); }
            *me.load.lock().unwrap() = (false, got.err().filter(|_| !stopped));
            me.say();
        });
    }
    async fn bring(&self) -> Result<(), &'static str> {
        let (part, java) = (self.dir.join("part"), ALL.java.as_ref().ok_or("other")?);
        fs::create_dir_all(&part).map_err(kind)?;
        if fs4::available_space(&part).map_err(kind)? < ALL.total * 4 { return Err("full") }
        let line = closed(HOSTS).map_err(|_| "other")?;
        for p in &ALL.parts { self.fetch(&line, p, &part.join(&p.name)).await? }
        clear(&part.join("java")).map_err(kind)?;
        fs::create_dir(part.join("java")).map_err(kind)?;
        // For Windows Java comes as .zip, which its tar knows too.
        unpack(&part, &[if WIN { "-xf" } else { "-xzf" }, "java.tar.gz", "-C", "java", "--strip-components", "1"])?;
        for (name, what) in NATIVE {
            fs::create_dir_all(part.join("native")).map_err(kind)?;
            unpack(&part, &["-xf", &ALL.parts.iter().find(|p| p.name.starts_with(name)).ok_or("other")?.name, "-C", "native", what])?;
        }
        if !part.join("java").join(&java.program).exists() { return Err("other") }
        fs::remove_file(part.join("java.tar.gz")).map_err(kind)?;
        if self.stop.load(SeqCst) { return Err("stopped") }
        self.end();
        clear(&self.home()).map_err(kind)?;
        // Only a complete set gets its real name.
        place(&part, &self.home()).map_err(kind)?;
        for d in fs::read_dir(&self.dir).map_err(kind)?.flatten() { if d.file_name() != ALL.set.as_str() { let _ = clear(&d.path()); } }
        Ok(())
    }
    pub fn stop(&self) { self.stop.store(true, SeqCst) }
    pub fn remove(&self) -> io::Result<()> {
        self.stop();
        while self.load.lock().unwrap().0 { std::thread::sleep(Duration::from_millis(50)) }
        self.end();
        self.load.lock().unwrap().1 = None;
        let done = clear(&self.dir);
        self.say();
        done
    }
    /// Waits for the internet, but not after it was silent for too long or the person has stopped it.
    async fn patient<T>(&self, job: impl Future<Output = reqwest::Result<T>>) -> Result<T, &'static str> {
        let (mut job, end) = (pin!(job), Instant::now() + SILENT);
        loop {
            if self.stop.load(SeqCst) { return Err("stopped") }
            if let Ok(got) = tokio::time::timeout(Duration::from_millis(200), &mut job).await { return got.map_err(|_| "offline") }
            if Instant::now() > end { return Err("offline") }
        }
    }
    /// One part, checked while it comes in. What is there already after a lost connection is not fetched again.
    async fn fetch(&self, line: &Client, p: &Part, to: &Path) -> Result<(), &'static str> {
        if hash_file(to, &self.stop, false).is_ok_and(|h| hex(&h) == p.sha256) { self.done.fetch_add(p.size, SeqCst); return Ok(()) }
        if self.offline { return Err("offline") }
        let mut r = self.patient(line.get(&p.url).send()).await?;
        if !r.status().is_success() { return Err("other") }
        let (mut file, mut sum, mut size, mut shown) = (File::create(to).map_err(kind)?, Sha256::new(), 0, Instant::now());
        while let Some(x) = self.patient(r.chunk()).await? {
            size += x.len() as u64;
            if size > p.size { break }
            sum.update(&x);
            file.write_all(&x).map_err(kind)?;
            self.done.fetch_add(x.len() as u64, SeqCst);
            if shown.elapsed() > Duration::from_millis(200) { shown = Instant::now(); self.say() }
        }
        if size == p.size && hex(&sum.finalize()) == p.sha256 { return Ok(()) }
        let _ = fs::remove_file(to);
        Err("wrong")
    }

    // ---- Checking
    /// Has one text read; the answer is a line for readAnswer in src/latex/prose.ts. Starts the program with the first text. `keep`: the languages the document really needs.
    /// 'gone': the program ended in the middle of it. 'too big': this text needs more memory or time than there is, so another try is useless. 'failed': it ends again and again.
    pub fn check(self: &Arc<Self>, lang: &str, text: &str, keep: &[String]) -> Answer {
        if self.state()["state"] != "ready" { return Err("not set up") }
        // Asked for before anything is held, because the person may take their time.
        self.wall.held().map_err(|_| crate::wall::NONE)?;
        let (id, answer) = {
            let mut r = self.run.lock().unwrap();
            r.crashes.retain(|t| t.elapsed() < CRASHES);
            if r.crashes.len() > 3 { return Err("failed") }
            if r.now.is_none() { self.start(&mut r)? }
            r.last += 1;
            r.idle = None;
            let ((tell, heard), id, keep) = (channel(), r.last, if r.tight { lang.into() } else { keep.join(",") });
            let now = r.now.as_mut().unwrap();
            // One line is one text. Every letter keeps its place. Should the program just have ended, the thread that listens says so.
            let _ = now.to.write_all(format!("{id}\t{lang}\t{keep}\t{}\n", text.replace(|c| c < ' ' || matches!(c, '\u{2028}' | '\u{2029}'), " ")).as_bytes());
            let turn = now.turn;
            r.waiting.insert(id, (turn, tell));
            (id, heard)
        };
        match answer.recv_timeout(LONGEST) {
            Ok(got) => got,
            Err(_) => { let mut r = self.run.lock().unwrap(); if let Some((turn, _)) = r.waiting.remove(&id) { if let Some(n) = r.now.as_mut().filter(|n| n.turn == turn) { let _ = n.child.kill(); } } Err("too big") }
        }
    }
    fn command(&self) -> io::Result<Command> {
        let (home, bridge) = (real(&self.home())?, real(&self.bridge)?);
        let (tmp, java) = (home.join("tmp"), home.join("java").join(&ALL.java.as_ref().ok_or(ErrorKind::Unsupported)?.program));
        clear(&tmp)?;
        fs::create_dir(&tmp)?;
        let mut above: Vec<&Path> = [&home, &bridge].into_iter().flat_map(|p| p.ancestors().skip(1)).filter(|p| p.parent().is_some()).collect();
        above.sort();
        above.dedup();
        let wall = format!("{}{}{}", WALL[0], (0..above.len()).map(|i| format!("(literal (param \"UP{i}\"))")).collect::<Vec<_>>().join(" "), WALL[1]);
        let mut places: Vec<(String, &Path)> = above.into_iter().enumerate().map(|(i, p)| (format!("UP{i}"), p)).collect();
        places.extend([("JAVA", &java), ("HOME", &home), ("BRIDGE", &bridge), ("TMP", &tmp)].map(|(k, p)| (k.to_string(), p.as_path())));
        // Every path is seen from its own folder: Java and hunspell only understand umlauts in them if the system's old character set has them.
        let both = home.components().zip(bridge.components()).take_while(|(a, b)| a == b).count();
        // Two drives of Windows have nothing in common.
        let near: PathBuf = if both == 0 { bridge.clone() } else { home.components().skip(both).map(|_| std::path::Component::ParentDir).chain(bridge.components().skip(both)).collect() };
        let near = near.to_str().ok_or(ErrorKind::InvalidFilename)?;
        let parts = std::iter::once(near).chain(WIN.then_some("native")).chain(ALL.parts.iter().map(|p| p.name.as_str()).filter(|n| *n != "java.tar.gz")).collect::<Vec<_>>().join(if WIN { ";" } else { ":" });
        let mut c = if MAC { behind(&wall, &places, &java) } else { started(&self.wall.line(Doors { read: vec![home.clone(), bridge.clone()], write: vec![tmp.clone()], run: vec![java.clone()], ..Doors::default() }, &java, [])?) };
        if !MAC && !WIN { c.env("LANG", "C.UTF-8"); }
        // Measured with long texts: the simple collector needs 60 MB less for itself than G1, and with a small space for new things its peak is lower too.
        c.args(["-Xmx512m", "-Xmn32m", "-XX:+UseSerialGC", "-XX:TieredStopAtLevel=1", "-XX:+ExitOnOutOfMemoryError", "-XX:MaxHeapFreeRatio=20", "-XX:MinHeapFreeRatio=10", "-XX:-UsePerfData", "-Djava.awt.headless=true", "-Djava.io.tmpdir=tmp", "-Duser.home=tmp"])
            .arg(format!("-Dparts={parts}")).args(["-cp", near, "Bridge"]).current_dir(&home).env("HOME", &tmp).stdin(Stdio::piped()).stdout(Stdio::piped());
        Ok(c)
    }
    fn start(self: &Arc<Self>, r: &mut Run) -> Result<(), &'static str> {
        let mut run = self.command().map_err(|_| "gone")?;
        r.turn += 1;
        let ((give, got), me, turn) = (channel(), self.clone(), r.turn);
        std::thread::spawn(move || {
            // Here, because Linux ends the program together with the thread that has started it.
            let Ok(mut child) = wait(|| run.spawn()) else { return };
            let (to, from) = (child.stdin.take().unwrap(), BufReader::new(child.stdout.take().unwrap()));
            if give.send(Running { turn, child, to }).is_err() { return }
            for l in from.lines().map_while(Result::ok) {
                let mut r = me.run.lock().unwrap();
                if let Some((_, tell)) = l.split('\x1e').next().and_then(|x| x.parse().ok()).and_then(|id: u64| r.waiting.remove(&id)) { let _ = tell.send(Ok(l)); }
                if r.waiting.is_empty() { r.idle = Some(Instant::now()) }
            }
            me.over(turn);
        });
        r.now = Some(got.recv().map_err(|_| "gone")?);
        Ok(())
    }
    /// The program has ended, by itself or not.
    fn over(&self, turn: u64) {
        let mut r = self.run.lock().unwrap();
        let mut full = false;
        if let Some(mut n) = r.now.take_if(|n| n.turn == turn) {
            // Java says with a 3 that its memory was full. The first time a second language may have been too much, so the text gets another try without it.
            full = n.child.wait().is_ok_and(|s| s.code() == Some(3));
            r.crashes.push(Instant::now());
        }
        let why = if full && r.tight { "too big" } else { "gone" };
        r.tight |= full;
        r.waiting.retain(|_, (t, tell)| { let mine = *t == turn; if mine { let _ = tell.send(Err(why)); } !mine });
    }
    /// Ends the program and frees its memory. Should Blattwerk itself be gone, its closed input ends it.
    pub fn end(&self) {
        let mut r = self.run.lock().unwrap();
        r.crashes.clear();
        r.idle = None;
        if let Some(mut n) = r.now.take() { let _ = n.child.kill(); let _ = n.child.wait(); }
    }
    /// Its memory is only taken while someone writes. Called every few seconds.
    pub fn rest(&self) { if self.run.lock().unwrap().idle.is_some_and(|t| t.elapsed() > REST) { self.end() } }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::format::tests::{probe, vendor};
    use std::io::Read;

    #[test]
    fn nothing_gets_out() {
        let ts = include_str!("../../electron/grammar.ts");
        assert!(WALL.iter().all(|w| ts.contains(w)));
        let p = probe("grammar-check");
        fs::create_dir(p.top.join("none")).unwrap();
        let new = |missing| Grammar::new(p.top.join("Grammar"), p.top.join("none"), Wall::test(p.bin.clone(), missing, false), true, Box::new(|_| {}));
        let g = new(false);
        assert_eq!(g.check("de-DE", "x", &[]), Err("not set up"));
        let (home, java) = (g.home(), g.home().join("java").join(&ALL.java.as_ref().unwrap().program));
        fs::create_dir_all(java.parent().unwrap()).unwrap();
        fs::copy(p.bin.join(format!("tectonic{}", crate::sys::EXE)), &java).unwrap();
        fs::write(home.join("part.jar"), "x").unwrap();
        if !MAC { assert_eq!(new(true).check("de-DE", "x", &[]), Err(crate::wall::NONE)) }
        assert!(g.wall.held().unwrap(), "There is no wall here.");
        let mut child = g.command().unwrap().spawn().unwrap();
        let (jar, new) = (home.join("part.jar").display().to_string(), home.join("tmp/new").display().to_string());
        child.stdin.take().unwrap().write_all(format!("{}write {jar}\nread {jar}\nwrite {new}\n", p.tries).as_bytes()).unwrap();
        let mut said = String::new();
        child.stdout.take().unwrap().read_to_string(&mut said).unwrap();
        child.wait().unwrap();
        p.closed("java", &said, false);
        assert_eq!(p.calls(), 0);
        for (t, want) in [(format!("write {jar}"), "no"), (format!("read {jar}"), "yes"), (format!("write {new}"), "yes")] { assert!(said.contains(&format!("java {t}: {want}")), "{t}\n{said}") }
        // A program that ends at every text is not started for ever.
        fs::remove_file(&java).unwrap();
        for want in ["gone", "gone", "gone", "gone", "failed"] { assert_eq!(g.check("de-DE", "x", &[]), Err(want)) }
        // Without the internet nothing is there afterwards.
        g.remove().unwrap();
        g.setup();
        while g.state()["state"] == "loading" { std::thread::sleep(Duration::from_millis(10)) }
        assert_eq!((g.state()["state"].as_str(), g.state()["no"].as_str()), (Some("none"), Some("offline")));
        clear(&p.top).unwrap();
    }
    /// Loads everything, so it only runs when asked for: cargo test -- --ignored. The folder stays for the next time.
    #[test]
    #[ignore]
    fn with_the_internet() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let g = Grammar::new(root.join("target/Größe"), root.join("../electron/grammar/classes"), Wall::test(vendor(), false, false), false, Box::new(|_| {}));
        let (line, jar, to) = (closed(HOSTS).unwrap(), ALL.parts.iter().min_by_key(|p| p.size).unwrap(), root.join("target/one.jar"));
        let bad = |sha256: &str, size, url: &str| Part { url: url.into(), name: String::new(), size, sha256: sha256.into() };
        for (p, want) in [(bad(&"0".repeat(64), jar.size, &jar.url), "wrong"), (bad(&jar.sha256, jar.size - 1, &jar.url), "wrong"), (bad(&jar.sha256, jar.size, "https://github.com/tauri-apps/tauri/archive/refs/tags/tauri-v2.0.0.tar.gz"), "offline")] {
            assert_eq!(tauri::async_runtime::block_on(g.fetch(&line, &p, &to)), Err(want), "{}", p.url);
            assert!(!to.exists());
        }
        if g.state()["state"] != "ready" { g.setup(); while g.state()["state"] == "loading" { std::thread::sleep(Duration::from_millis(100)) } }
        assert_eq!(g.state()["state"], "ready", "{}", g.state());
        let check = |lang: &str, text: &str| g.check(lang, text, &["de-DE".into(), "en-US".into()]);
        for (lang, wrong, right) in [("de-DE", "Das ist ein Feler und das Haus was ist groß.", "Das ist ein guter Satz."), ("en-US", "This are a mistakke.", "This is a good sentence.")] {
            assert!(check(lang, wrong).unwrap().contains('\x1e'), "{lang}");
            assert!(!check(lang, right).unwrap().contains('\x1e'), "{lang}");
        }
        // It ends in the middle of a text, and the next one starts it again.
        let waiting = { let g = g.clone(); std::thread::spawn(move || g.check("de-DE", &"Das ist ein langer Satz mit Feler. ".repeat(500), &[])) };
        std::thread::sleep(Duration::from_millis(60));
        let _ = g.run.lock().unwrap().now.as_mut().unwrap().child.kill();
        assert_eq!(waiting.join().unwrap(), Err("gone"));
        assert!(check("en-US", "This are wrong.").unwrap().contains('\x1e'));
        g.end();
        // The catalogues
        let ask = |c, x| tauri::async_runtime::block_on(crate::net::ask(c, x));
        assert!(ask("crossref", "10.1038/nature14539").unwrap().unwrap().contains("Deep learning"));
        assert_eq!(ask("crossref", "10.1038/gibtesnicht0"), Ok(None));
        assert!(ask("dnb", "9783161484100").unwrap().is_some() && ask("openlibrary", "9780140328721").unwrap().unwrap().contains("Fox"));
    }
}
