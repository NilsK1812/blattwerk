//! The wall around LaTeX, biber, tex-fmt and LanguageTool on Linux and Windows, like electron/wall.ts. macOS brings its own, see tex.rs, format.rs and grammar.rs.
//! It is a small helper of the app itself, see electron/wall/linux.c and windows.c. Two rules hold everywhere:
//! only what is named here can be used, everything else is closed;
//! where the wall does not hold, nothing runs before the person has been asked.
use crate::sys::{bare, wait, EXE, MAC, WIN};
use std::ffi::OsString;
use std::io::{self, Error, Read};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// `write` includes reading, `run` as well. `biber`: only for Windows, the program LaTeX may have started without the internet. What is not there is left out.
#[derive(Default)]
pub struct Doors { pub read: Vec<PathBuf>, pub write: Vec<PathBuf>, pub run: Vec<PathBuf>, pub net: bool, pub biber: Option<PathBuf> }
/// Libraries of the system, which programs on Linux need before they can do anything. On Windows every container may read them anyway.
const LIBRARIES: &[&str] = if WIN { &[] } else { &["/lib", "/lib64", "/usr/lib", "/usr/lib64", "/etc/ld.so.cache", "/dev/urandom", "/dev/random"] };
const LOADERS: &[&str] = if WIN { &[] } else { &["/lib64/ld-linux-x86-64.so.2", "/lib/ld-linux-aarch64.so.1"] };
/// What an error says when the person did not want to go on without a wall.
pub const NONE: &str = "no wall";

pub struct Wall {
    pub bin: PathBuf,
    /// Tells the person that there is no wall and says whether to go on.
    pub ask: Box<dyn Fn(&str) -> bool + Send + Sync>,
    /// For tests, as if there was none.
    pub missing: bool,
    /// Whether it holds, or whether the person agreed to go on without it. Asked once.
    pub held: Mutex<Option<Result<bool, ()>>>,
}
impl Wall {
    pub fn tool(&self) -> PathBuf { self.bin.join(format!("wall{EXE}")) }
    /// Has to be asked before any of the programs starts: yes if the wall holds, no if the person goes on without it, otherwise an error.
    pub fn held(&self) -> io::Result<bool> {
        self.held.lock().unwrap().get_or_insert_with(|| {
            if MAC { return Ok(true) }
            let Err(why) = (if self.missing { Err("test".into()) } else { self.check() }) else { return Ok(true) };
            eprintln!("wall --check: {why}");
            if (self.ask)(&why) { Ok(false) } else { Err(()) }
        }).map_err(|()| Error::other(NONE))
    }
    /// The helper tries every promise it makes.
    fn check(&self) -> Result<(), String> {
        let mut child = wait(|| bare(&self.tool()).arg("--check").current_dir(&self.bin).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn()).map_err(|e| e.to_string())?;
        let end = Instant::now() + Duration::from_secs(30);
        let code = loop {
            match child.try_wait() { Ok(Some(s)) => break s, Ok(None) if Instant::now() < end => std::thread::sleep(Duration::from_millis(5)), _ => { let _ = child.kill(); let _ = child.wait(); return Err("time".into()) } }
        };
        if code.success() { return Ok(()) }
        let mut said = String::new();
        let _ = child.stderr.take().unwrap().read_to_string(&mut said);
        Err(format!("{} ({code})", said.trim()))
    }
    /// The start line for a program behind the wall, or without it if the person agreed.
    pub fn line(&self, d: Doors, program: &Path, args: impl IntoIterator<Item = OsString>) -> io::Result<Vec<OsString>> {
        let mut out: Vec<OsString> = vec![];
        // The helper on Windows takes names apart at \ and compares them, so no / may be left in them.
        let own = |p: &Path| p.components().collect::<PathBuf>().into_os_string();
        if self.held()? {
            out.extend([self.tool().into(), "--parent".into(), std::process::id().to_string().into()]);
            if d.net { out.push("--net".into()) }
            if let Some(b) = d.biber.filter(|_| WIN) { out.extend(["--biber".into(), own(&b)]) }
            let some = |x: &[&str]| x.iter().map(PathBuf::from).collect::<Vec<_>>();
            for (name, all) in [("--read", [some(LIBRARIES), d.read].concat()), ("--write", d.write), ("--run", [some(LOADERS), d.run].concat())] { for x in all { out.extend([name.into(), own(&x)]) } }
            out.push("--".into());
        }
        out.push(own(program));
        out.extend(args);
        Ok(out)
    }
    #[cfg(test)]
    pub fn test(bin: PathBuf, missing: bool, answer: bool) -> std::sync::Arc<Self> { std::sync::Arc::new(Wall { bin, ask: Box::new(move |_| answer), missing, held: Mutex::default() }) }
}

#[test]
fn asks_once_and_names_everything() {
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
    static ASKED: AtomicUsize = AtomicUsize::new(0);
    let wall = |held| Wall { bin: "/b".into(), ask: Box::new(|_| { ASKED.fetch_add(1, SeqCst); false }), missing: true, held: Mutex::new(held) };
    let doors = || Doors { read: vec!["/r/a".into()], write: vec!["/w".into()], run: vec!["/p".into()], net: true, biber: None };
    let all: Vec<String> = wall(Some(Ok(true))).line(doors(), Path::new("/p"), ["x".into()]).unwrap().into_iter().map(|x| x.into_string().unwrap()).collect();
    let (text, own) = (all.join(" "), |x: &str| if WIN { x.replace('/', "\\") } else { x.into() });
    assert!(all[1..3] == ["--parent".to_string(), std::process::id().to_string()] && text.contains(" --net ") && text.contains(&own(" --read /r/a --write /w ")) && text.ends_with(&own(" --run /p -- /p x")), "{text}");
    assert_eq!(wall(Some(Ok(false))).line(doors(), Path::new("/p"), ["x".into()]).unwrap(), [OsString::from(own("/p")), "x".into()]);
    if MAC { return }
    let none = wall(None);
    for _ in 0..2 { assert_eq!(none.line(doors(), Path::new("/p"), []).unwrap_err().to_string(), NONE) }
    assert_eq!(ASKED.load(SeqCst), 1);
}
