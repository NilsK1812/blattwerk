//! Makes PDFs with Tectonic and biber, with these rules: LaTeX works on a copy and never sees the project folder,
//! a document can not start programs, read the person's files or write outside of its own folder, and the last good PDF stays until a new one is there.
use crate::disk::{encode, hex, key, Entry};
#[cfg(windows)]
use crate::format::started;
use crate::place::hidden;
use crate::sys::{self, bare, clear, place, protect, real, EXE, MAC, WIN};
use crate::wall::{self, Doors, Wall};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, BufReader, Error, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::{atomic::{AtomicU64, Ordering::SeqCst}, mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

/// A test knows it word for word, so that it never changes by accident.
const WALL: &str = r#"(version 1)
(allow default)
(deny process-exec*)
(allow process-exec* (literal (param "TECTONIC")) (literal (param "BIBER")) (subpath (param "UNPACKED")))
(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath (param "HOME")) (subpath (param "HIDE")))
(allow file-read-data (subpath (param "BIN")) (subpath (param "PACKAGES")) (subpath (param "UNPACKED")) (subpath (param "SRC")) (subpath (param "OUT")) (subpath (param "TMP")) (subpath (param "FONTS")))
(deny file-write*)
(allow file-write* (subpath (param "PACKAGES")) (subpath (param "OUT")) (subpath (param "TMP")) (literal (param "LOCK")) (literal "/dev/null"))
(deny network*)"#;
const NET: &str = r#"(allow network* (process-path (param "TECTONIC")))"#;
/// The channel that ends the whole group when the app lets go of it comes in as the input.
#[cfg(unix)]
const SHELL: &str = r#"exec 3<&0 </dev/null; ulimit -t 1200; ulimit -f 4194304; { read -r x; kill -9 0; } <&3 >/dev/null 2>&1 & exec "$@" 3<&-"#;
/// On Linux: fonts, and what a connection needs. What does not start with a line lies in the home folder.
const MORE: &[&str] = if WIN { &[] } else { &["/etc/fonts", "/usr/share/fonts", "/usr/local/share/fonts", "/usr/share/fontconfig", "/var/cache/fontconfig", ".fonts", ".local/share/fonts"] };
const ONLINE: &[&str] = if WIN { &[] } else { &["/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf", "/etc/ssl", "/etc/pki", "/etc/ca-certificates", "/usr/share/ca-certificates"] };
const BIBER: &str = "biber-2.17";
/// What LaTeX notes for its next run: with the notes of the last one it needs fewer. Nothing else, or a file that a document writes itself would never change again.
const NOTES: &[&str] = &[".aux", ".toc", ".lof", ".lot", ".lol", ".out", ".bbl", ".run.xml", ".nav", ".snm"];
pub const QUIET: Duration = Duration::from_secs(180);
const LONGEST: Duration = Duration::from_secs(1200);

/// Whoever lets go of it ends the run with everything it has started, so biber too.
#[cfg(unix)]
pub type Leash = std::process::ChildStdin;
#[cfg(unix)]
fn leash(child: &mut Child, _walled: bool) -> io::Result<Leash> { child.stdin.take().ok_or(ErrorKind::BrokenPipe.into()) }
/// The wall of Windows takes everything with it. Without a wall the system's own tool does that; it gets the number of the process.
#[cfg(windows)]
pub struct Leash(std::os::windows::io::OwnedHandle, Option<u32>);
#[cfg(windows)]
fn leash(child: &mut Child, walled: bool) -> io::Result<Leash> { Ok(Leash(std::os::windows::io::AsHandle::as_handle(child).try_clone_to_owned()?, (!walled).then(|| child.id()))) }
#[cfg(windows)]
impl Drop for Leash {
    fn drop(&mut self) {
        use std::os::windows::io::AsRawHandle;
        // SAFETY: the process stays known as long as this handle is open, even after it has ended.
        let over = unsafe { windows_sys::Win32::System::Threading::WaitForSingleObject(self.0.as_raw_handle(), 0) } == 0;
        if over { return }
        if let Some(id) = self.1 { let _ = bare(&PathBuf::from(std::env::var_os("SystemRoot").unwrap_or("C:\\Windows".into())).join("System32/taskkill.exe")).args(["/pid", &id.to_string(), "/t", "/f"]).stdout(Stdio::null()).stderr(Stdio::null()).status(); }
        // SAFETY: as above.
        unsafe { windows_sys::Win32::System::Threading::TerminateProcess(self.0.as_raw_handle(), 1) };
    }
}
pub struct Tex {
    pub wall: Arc<Wall>,
    pub packages: PathBuf,
    pub support: PathBuf,
    pub work: PathBuf,
    /// Closed to LaTeX like the home folder; for tests the folder that stands in for it.
    pub hide: PathBuf,
    pub offline: bool,
    /// Held by the one run there can be. Says whether the packages have been laid out since the start.
    pub busy: Mutex<bool>,
    /// Counts up with every run and every stop, so a run knows when it is no longer wanted.
    pub turn: AtomicU64,
    pub leash: Mutex<Option<Leash>>,
    /// So long LaTeX may say nothing.
    pub quiet: Duration,
}
#[derive(Default, Serialize)]
pub struct Made { pub state: &'static str, kind: Option<&'static str>, pub said: String, log: String, sources: String, src: PathBuf, /** There are mistakes in the text, and LaTeX went on in spite of them. */ wrong: bool, /** The bibliography as LaTeX has read it, to find the source of a mistake. */ list: String, /** There is an older PDF without mistakes. */ good: bool }
#[derive(Deserialize, Serialize)]
struct Last { main: String, mark: String, src: PathBuf, #[serde(default)] wrong: bool }
#[derive(Serialize)]
pub struct Known { main: String, src: PathBuf, fresh: bool, wrong: bool, good: bool }
enum End { Code(Option<i32>, String), Stopped, Late }

/// What LaTeX gets to see of a project. `more`: sources from the app's library, which stand in for a file or join the others, only in the copy.
pub struct Job { pub dir: PathBuf, pub files: BTreeMap<String, [u8; 32]>, pub main: String, pub more: Option<Entry> }
impl Job {
    /// Changes whenever the PDF would have to be made again.
    fn mark(&self) -> String {
        let mut h = Sha256::new_with_prefix(&self.main);
        for (f, x) in &self.files { h.update(format!("\0{f}\0")); h.update(x) }
        if let Some(m) = &self.more { h.update(format!("\0{}\0{}", m.name, m.content)) }
        hex(&h.finalize())
    }
}

fn walk(dir: &Path) -> io::Result<Vec<String>> {
    fn go(dir: &Path, before: &str, out: &mut Vec<String>) -> io::Result<()> {
        for d in fs::read_dir(dir)? {
            let d = d?;
            let Ok(n) = d.file_name().into_string() else { continue };
            if d.file_type()?.is_dir() { go(&d.path(), &format!("{before}{n}/"), out)? } else if !hidden(&n) { out.push(format!("{before}{n}")) }
        }
        Ok(())
    }
    let mut out = vec![];
    go(dir, "", &mut out)?;
    Ok(out)
}
/// Tectonic's own notes stay writable; packages do not, so that no document can change them for the others.
fn open(f: &str) -> bool { f.ends_with(".lock") || f.ends_with(".prefetch") || f.starts_with("bundles/hashes/") }
/// Without a package, or the internet to get it, going on only leads to hundreds of mistakes that are none.
fn hopeless(said: &str) -> bool {
    said.lines().any(|l| l.starts_with("error:") && [".sty' not found", ".cls' not found"].iter().any(|x| l.contains(x))) || ["failed to download", "failure fetching", "failed to lookup address", "error sending request", "dns error", "please check your network"].iter().any(|x| said.contains(x))
}
fn text(p: PathBuf) -> String { fs::read(p).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default() }

/// Copies a file of the project without ever following a link, not even one that took the place of the project, a folder or the file a moment ago.
#[cfg(unix)]
fn copy_inside(dir: &Path, name: &str, to: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::{fd::{AsRawFd, FromRawFd}, unix::fs::OpenOptionsExt};
    let mut at = File::from(OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_DIRECTORY).open(dir)?);
    let mut parts = name.split('/').peekable();
    while let Some(part) = parts.next() {
        if matches!(part, "" | "." | "..") { return Err(ErrorKind::InvalidInput.into()) }
        // Not waiting, because a pipe in the place of the file would never answer.
        let flags = libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC | if parts.peek().is_some() { libc::O_DIRECTORY } else { libc::O_NONBLOCK };
        let part = CString::new(part)?;
        // SAFETY: the folder is open and the name ends with a zero; a file that was opened belongs to nobody else yet.
        at = unsafe { match libc::openat(at.as_raw_fd(), part.as_ptr(), flags) { -1 => return Err(Error::last_os_error()), n => File::from_raw_fd(n) } };
    }
    if !at.metadata()?.is_file() { return Err(ErrorKind::InvalidInput.into()) }
    // Shares the space on the disk where that is possible, as fs::copy does.
    #[cfg(target_os = "macos")]
    // SAFETY: the file is open and the path ends with a zero.
    if unsafe { libc::fclonefileat(at.as_raw_fd(), libc::AT_FDCWD, CString::new(std::os::unix::ffi::OsStrExt::as_bytes(to.as_os_str()))?.as_ptr(), 0) } == 0 { return Ok(()) }
    io::copy(&mut at, &mut File::create_new(to)?).map(|_| ())
}
/// Windows can not open a path step by step, but it says where an open file really lies. Any link on the way leads to another place.
#[cfg(windows)]
fn copy_inside(dir: &Path, name: &str, to: &Path) -> io::Result<()> {
    if name.split('/').any(|x| matches!(x, "" | "." | "..")) { return Err(ErrorKind::InvalidInput.into()) }
    let mut at = File::open(dir.join(name))?;
    if !at.metadata()?.is_file() || !crate::place::alike(&sys::path_of(&at)?, &dir.join(name)) { return Err(ErrorKind::InvalidInput.into()) }
    io::copy(&mut at, &mut File::create_new(to)?).map(|_| ())
}
impl Tex {
    fn dir(&self, id: &str) -> PathBuf { self.work.join("build").join(key(id)) }
    pub fn cancel(&self) { self.turn.fetch_add(1, SeqCst); *self.leash.lock().unwrap() = None }
    /// `good`: the last one without mistakes, which is only kept as long as the newest has some.
    pub fn pdf(&self, id: &str, good: bool) -> PathBuf { self.dir(id).join(if good { "good.pdf" } else { "last.pdf" }) }
    pub fn made(&self, id: &str, sync: bool) -> io::Result<Vec<u8>> { fs::read(self.dir(id).join(if sync { "last.synctex.gz" } else { "last.pdf" })) }
    pub fn last(&self, id: &str, job: &Job) -> Option<Known> {
        let l: Last = serde_json::from_slice(&fs::read(self.dir(id).join("last.json")).ok()?).ok()?;
        Some(Known { fresh: l.mark == job.mark(), main: l.main, src: l.src, wrong: l.wrong, good: self.pdf(id, true).exists() })
    }

    /// Copies of projects that are gone for good are not kept.
    pub fn tidy(&self, ids: &[String]) {
        let keep: HashSet<PathBuf> = ids.iter().map(|x| self.dir(x)).collect();
        for d in fs::read_dir(self.work.join("build")).into_iter().flatten().flatten() { if !keep.contains(&d.path()) { let _ = clear(&d.path()); } }
    }

    /// Saving texts comes first: LaTeX never takes the last space on the disk.
    fn room(&self) -> io::Result<()> {
        fs::create_dir_all(&self.work)?;
        let ready = self.work.join("packages/formats").exists() && self.work.join(BIBER).exists();
        if fs4::available_space(&self.work)? < if ready { 100_000_000 } else { 600_000_000 } { Err(ErrorKind::StorageFull.into()) } else { Ok(()) }
    }
    /// Copies the packages that came with the app to where Tectonic can add more. On a Mac such copies take no extra space.
    fn seed(&self) -> io::Result<()> {
        let to = self.work.join("packages");
        fs::create_dir_all(&to)?;
        self.settle(None)?;
        let all = walk(&self.packages)?;
        let one = |f: &String| -> io::Result<()> {
            let (a, b) = (self.packages.join(f), to.join(f));
            if fs::symlink_metadata(&b).is_ok_and(|d| d.is_file() && (open(f) || fs::metadata(&a).is_ok_and(|s| s.len() == d.len()))) { return Ok(()) }
            fs::create_dir_all(b.parent().unwrap())?;
            let part = PathBuf::from(format!("{}.part", b.display()));
            let _ = fs::remove_file(&part);
            fs::copy(a, &part)?;
            protect(&part, !open(f))?;
            // Windows does not replace a protected file.
            if WIN && b.exists() { protect(&b, false)? }
            place(&part, &b)
        };
        std::thread::scope(|s| {
            let runs: Vec<_> = all.chunks(all.len() / 8 + 1).map(|c| s.spawn(move || c.iter().try_for_each(one))).collect();
            runs.into_iter().try_for_each(|r| r.join().unwrap())
        })
    }
    /// Protects packages that were just downloaded, and removes what is unfinished or not a package.
    fn settle(&self, fresh: Option<&HashSet<String>>) -> io::Result<()> {
        let dir = self.work.join("packages");
        for f in walk(&dir)?.iter().filter(|f| !open(f)) {
            let path = dir.join(f);
            if fs::symlink_metadata(&path)?.permissions().readonly() { continue }
            if fresh.is_some_and(|x| f.ends_with(".index") || x.contains(f.rsplit('/').next().unwrap())) { protect(&path, true)? } else { fs::remove_file(path)? }
        }
        Ok(())
    }
    /// biber unpacks itself once. That happens aside, so that a half unpacked one is never used.
    fn unpack(&self, mine: u64) -> io::Result<()> {
        let to = self.work.join(BIBER);
        if to.exists() { return Ok(()) }
        let part = self.work.join("biber.part");
        clear(&part)?;
        fs::create_dir(&part)?;
        let args = [self.wall.bin.join(format!("biber{EXE}")).into_os_string(), "--version".into()];
        match self.start(mine, &args, &part, &[("PATH", &self.wall.bin), ("HOME", &part), ("TMPDIR", &part), ("PAR_GLOBAL_TEMP", &part)], |_| {})? {
            End::Code(Some(0), _) => {}
            End::Code(..) | End::Late => return Err(Error::other("biber")),
            End::Stopped => return Ok(()),
        }
        // Written at every start, so it has to be there before the wall names it.
        OpenOptions::new().append(true).create(true).open(part.join("inc.lock"))?;
        place(&part, &to)
    }

    /// Unpacks biber before anyone needs it, because that takes longer than a whole PDF. A PDF that is wanted meanwhile comes first.
    pub fn ahead(&self) {
        let mine = self.turn.load(SeqCst);
        let _busy = self.busy.lock().unwrap_or_else(|e| e.into_inner());
        if self.room().is_ok() { let _ = self.unpack(mine); }
    }

    fn start(&self, mine: u64, line: &[OsString], cwd: &Path, env: &[(&str, &Path)], mut heard: impl FnMut(&str)) -> io::Result<End> {
        let mut held = self.leash.lock().unwrap();
        if self.turn.load(SeqCst) != mine { return Ok(End::Stopped) }
        #[cfg(unix)]
        let mut run = { let mut c = bare(Path::new("/bin/sh")); std::os::unix::process::CommandExt::process_group(c.args(["-c", SHELL, "sh"]).args(line).stdin(Stdio::piped()), 0); c };
        #[cfg(windows)]
        let mut run = { let mut c = started(line); c.stdin(Stdio::null()); c };
        let mut child = run.current_dir(cwd).env("LANG", "en_US.UTF-8").envs(env.iter().copied()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
        *held = Some(leash(&mut child, Path::new(&line[0]) == self.wall.tool())?);
        drop(held);
        let (tell, all) = mpsc::channel();
        for from in [Box::new(child.stdout.take().unwrap()) as Box<dyn Read + Send>, Box::new(child.stderr.take().unwrap())] {
            let tell = tell.clone();
            std::thread::spawn(move || {
                let mut from = BufReader::new(from);
                let mut raw = vec![];
                // A line without an end must not fill the memory.
                while from.by_ref().take(1 << 20).read_until(b'\n', &mut raw).is_ok_and(|n| n > 0) {
                    if tell.send(String::from_utf8_lossy(&raw).into_owned()).is_err() { break }
                    raw.clear();
                }
            });
        }
        drop(tell);
        let (began, mut said) = (Instant::now(), String::new());
        let late = loop {
            match all.recv_timeout(self.quiet) {
                Ok(_) if began.elapsed() > LONGEST => break true,
                Ok(l) => { heard(l.trim_end()); if said.len() < 20_000_000 { said += &l } }
                Err(e) => break e == mpsc::RecvTimeoutError::Timeout,
            }
        };
        if late { *self.leash.lock().unwrap() = None }
        let code = child.wait()?.code();
        *self.leash.lock().unwrap() = None;
        Ok(if self.turn.load(SeqCst) != mine { End::Stopped } else if late { End::Late } else { End::Code(code, said) })
    }

    /// `step` hears what LaTeX is doing.
    pub fn compile(&self, id: &str, job: &Job, step: impl Fn(&str, Option<&str>)) -> Made {
        // Only the open project is of interest. A run that is no longer wanted ends first.
        self.cancel();
        let mine = self.turn.fetch_add(1, SeqCst) + 1;
        let mut seeded = self.busy.lock().unwrap_or_else(|e| e.into_inner());
        let mut fresh = HashSet::new();
        step("prepare", None);
        let made = self.wall.held().and_then(|held| { self.room()?; if *seeded {} else { self.seed()? } *seeded = true;
            let made = self.make(mine, id, job, held, true, &step, &mut fresh)?;
            // Old notes can be the mistake themselves, for example when a package is gone that they need. So only a run without them counts.
            // That one goes on after a mistake, so that there is a PDF anyway. The notes from before stay for when the text is right again.
            if made.state != "failed" || made.kind.is_some() || hopeless(&made.said) { return Ok(made) }
            clear(&self.dir(id).join("out"))?;
            let again = self.make(mine, id, job, held, false, &step, &mut fresh)?;
            // Going on can end in a circle. Then the mistake it began with says more.
            Ok(if again.kind.is_some() { made } else { again })
        });
        let stopped = self.turn.load(SeqCst) != mine;
        let _ = self.settle((!stopped).then_some(&fresh));
        let _ = clear(&self.dir(id).join("tmp"));
        // The notes of a run that was stopped are not whole; those from before it still are.
        if stopped || !made.as_ref().is_ok_and(|m| m.state == "done" && !m.wrong) { let _ = clear(&self.dir(id).join("out")); }
        // Too long or too much: that may come from the notes, so the next run starts afresh.
        if made.as_ref().is_ok_and(|m| matches!(m.kind, Some("time" | "big"))) { let _ = clear(&self.dir(id).join("notes")); }
        made.unwrap_or_else(|e| if stopped { Made { state: "cancelled", ..Made::default() } } else {
            Made { state: "failed", kind: Some(if e.to_string() == wall::NONE { "nowall" } else if e.kind() == ErrorKind::StorageFull { "full" } else { "start" }), said: e.to_string(), ..Made::default() }
        })
    }
    /// `strict`: with the notes of the run before, and the first mistake ends it. Otherwise without them, and LaTeX goes on as long as it can.
    fn make(&self, mine: u64, id: &str, job: &Job, held: bool, strict: bool, step: &impl Fn(&str, Option<&str>), fresh: &mut HashSet<String>) -> io::Result<Made> {
        let (main, files) = (job.main.as_str(), &job.files);
        let (dir, mark) = (self.dir(id), job.mark());
        let [src, out, tmp, notes] = ["src", "out", "tmp", "notes"].map(|x| dir.join(x));
        if out.exists() { clear(&notes)?; let _ = fs::rename(&out, &notes); }
        for d in [&src, &out, &tmp] { clear(d)?; fs::create_dir_all(d)? }
        for f in files.keys() { let to = src.join(f); fs::create_dir_all(to.parent().unwrap())?; copy_inside(&job.dir, f, &to)?; }
        if let Some(m) = &job.more {
            let to = src.join(&m.name);
            fs::create_dir_all(to.parent().unwrap())?;
            let _ = fs::remove_file(&to);
            fs::write(to, encode(m, false).map_err(|e| Error::other(e.kind()))?)?;
        }
        // Tectonic does not start when Windows can not name the folders of the person. Behind the wall the real ones are closed, so it gets empty ones.
        // In a container Windows takes the folder of that container for the local one; its name comes from wall/windows.c.
        if WIN { for d in ["Roaming", "Local/Packages/Blattwerk.tectonic/AC"] { fs::create_dir_all(tmp.join("AppData").join(d))? } }
        // What Tectonic gives biber as input instead of the device NUL, see tools/fetch.mjs. A file of the project with this name is as good.
        if WIN { OpenOptions::new().append(true).create(true).open(src.join("empty.0"))?; }
        // The app's own support for Unicode text lies next to the main file, unless the project has a file of that name.
        let beside = src.join(main).parent().unwrap().to_path_buf();
        for n in walk(&self.support)? { if !beside.join(&n).exists() { fs::copy(self.support.join(&n), beside.join(&n))?; } }
        if strict && notes.exists() {
            let notes = real(&notes)?;
            for n in walk(&notes)?.iter().filter(|n| NOTES.iter().any(|x| n.ends_with(x))) {
                let to = beside.join(n);
                // Without one of them it only takes longer.
                if !to.exists() && fs::create_dir_all(to.parent().unwrap()).is_ok() { let _ = copy_inside(&notes, n, &to); }
            }
        }
        if files.keys().filter(|f| [".tex", ".sty", ".cls"].iter().any(|x| f.to_lowercase().ends_with(x))).any(|f| text(src.join(f)).contains("biblatex")) { self.unpack(mine)? }

        let (bin, work, src, out, tmp) = (real(&self.wall.bin)?, real(&self.work)?, real(&src)?, real(&out)?, real(&tmp)?);
        let home = real(&sys::home().ok_or(ErrorKind::NotFound)?)?;
        let (packages, unpacked, tectonic, biber) = (work.join("packages"), work.join(BIBER), bin.join(format!("tectonic{EXE}")), bin.join(format!("biber{EXE}")));
        let lock = unpacked.join("inc.lock");
        // Behind the wall of Linux and Windows, LaTeX finds a stand-in for biber, which first takes away the internet.
        let beside = if MAC || !held { bin.clone() } else { bin.join("path") };
        let from = sys::below(&src, main);
        let mut args: Vec<OsString> = vec!["-X".into(), "compile".into(), from.into(), "--outdir".into(), out.clone().into()];
        args.extend(["--untrusted", "--keep-logs", "--keep-intermediates", "--synctex"].map(Into::into));
        if !strict { args.extend(["-Z", "continue-on-errors"].map(Into::into)) }
        let line = if MAC {
            let mut line = vec!["/usr/bin/sandbox-exec".into()];
            for (k, v) in [("OUT", &out), ("TMP", &tmp), ("UNPACKED", &unpacked), ("PACKAGES", &packages), ("LOCK", &lock), ("BIN", &bin), ("SRC", &src),
                ("HOME", &home), ("HIDE", &real(&self.hide)?), ("FONTS", &home.join("Library/Fonts")), ("TECTONIC", &tectonic), ("BIBER", &biber)] {
                let mut d = OsString::from(format!("{k}="));
                d.push(v);
                line.extend(["-D".into(), d]);
            }
            line.extend(["-p".into(), if self.offline { WALL.into() } else { format!("{WALL}\n{NET}").into() }, tectonic.into()]);
            line.extend(args);
            line
        } else {
            let read = std::iter::once(src.clone()).chain(MORE.iter().chain(if self.offline { &[] } else { ONLINE }).map(|x| home.join(x))).collect();
            let inner = if WIN { bin.join("inner/biber.exe") } else { biber.clone() };
            let run = vec![tectonic.clone(), inner.clone(), beside.join(format!("biber{EXE}")), unpacked.clone()];
            self.wall.line(Doors { read, write: vec![packages.clone(), out.clone(), tmp.clone(), lock], run, net: !self.offline, biber: Some(inner) }, &tectonic, args)?
        };
        step("tex", None);
        let mut env = vec![("HOME", tmp.as_path()), ("PATH", &beside), ("TMPDIR", &tmp), ("TECTONIC_CACHE_DIR", &packages), ("TECTONIC_UNTRUSTED_MODE", Path::new("1")), ("PAR_GLOBAL_TEMP", &unpacked)];
        if !MAC { env.extend([("BLATTWERK_BIBER", biber.as_path()), ("TEMP", &tmp), ("TMP", &tmp)]) }
        if WIN { env.push(("USERPROFILE", &tmp)) }
        let end = self.start(mine, &line, &src, &env, |l| {
            if let Some(n) = l.strip_prefix("note: downloading ") { fresh.insert(n.trim().into()); step("download", Some(n.trim())) }
            else if l.starts_with("note: Running external tool") || l.starts_with("note: Running BibTeX") { step("sources", None) }
            else if l.starts_with("note: Running xdvipdfmx") { step("pdf", None) }
            else if l.starts_with("note: Running TeX") || l.starts_with("note: Rerunning TeX") { step("tex", None) }
        })?;
        let failed = Made { state: "failed", ..Made::default() };
        let said = match end {
            End::Stopped => return Ok(Made { state: "cancelled", ..Made::default() }),
            End::Late => return Ok(Made { kind: Some("time"), ..failed }),
            End::Code(None, said) => return Ok(Made { kind: Some("big"), said, ..failed }),
            End::Code(Some(0), said) => said,
            End::Code(_, said) => return Ok(Made { said, ..failed }),
        };
        let made = |end: &str| out.join(Path::new(main).file_name().unwrap()).with_extension(end);
        if !made("pdf").exists() { return Ok(Made { said, ..failed }) }
        let (wrong, good) = (!strict && said.contains("errors were issued by the TeX engine"), self.pdf(id, true));
        if !wrong { let _ = fs::remove_file(&good); }
        else if fs::read(dir.join("last.json")).ok().and_then(|x| serde_json::from_slice::<Last>(&x).ok()).is_some_and(|l| !l.wrong) { let _ = place(&dir.join("last.pdf"), &good); }
        // Without its notes the PDF counts as old, so a crash in between does no harm.
        let _ = fs::remove_file(dir.join("last.json"));
        let _ = fs::remove_file(dir.join("last.synctex.gz"));
        place(&made("pdf"), &dir.join("last.pdf"))?;
        let _ = place(&made("synctex.gz"), &dir.join("last.synctex.gz"));
        fs::write(dir.join("last.json"), serde_json::to_vec(&Last { main: main.into(), mark, src: src.clone(), wrong })?)?;
        Ok(Made { state: "done", kind: None, said, log: text(made("log")), sources: text(made("blg")), src, wrong, list: if wrong { text(made("bbl")) } else { String::new() }, good: good.exists() })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::format::tests::{probe, vendor};
    use std::process::Command;

    /// Two of the tests start programs of the same names, and one of them counts what is running.
    static ALONE: Mutex<()> = Mutex::new(());
    fn tex(wall: Arc<Wall>, top: &Path, offline: bool) -> Tex {
        Tex { wall, packages: top.join("none"), support: top.join("none"), work: top.join("work"), hide: sys::home().unwrap(), offline, busy: Mutex::new(false), turn: AtomicU64::new(0), leash: Mutex::new(None), quiet: QUIET }
    }
    fn job(dir: &Path) -> Job { Job { dir: dir.into(), files: walk(dir).unwrap().into_iter().map(|f| (f, [0; 32])).collect(), main: "main.tex".into(), more: None } }
    /// Everything is swapped after the app has read the project, just before LaTeX gets its copy.
    #[test]
    fn no_links_into_the_copy() {
        use crate::disk::check::elsewhere;
        let top = sys::temp("links");
        let (project, other, to) = (top.join("Balkon"), top.join("other"), top.join("copy"));
        for d in [project.join("a/b"), other.join("b"), top.join("bin"), top.join("none")] { fs::create_dir_all(d).unwrap() }
        for (f, x) in [(project.join("a/b/x.tex"), "mine"), (other.join("b/x.tex"), "secret"), (other.join("x.tex"), "secret")] { fs::write(f, x).unwrap() }
        let copy = |dir: &Path, name: &str| { let _ = fs::remove_file(&to); copy_inside(dir, name, &to).map(|()| fs::read_to_string(&to).unwrap()) };
        assert_eq!(copy(&project, "a/b/x.tex").unwrap(), "mine");
        elsewhere(&other, &project.join("folder"));
        elsewhere(&other, &top.join("Link"));
        let mut bad = vec![(project.clone(), "folder/x.tex"), (project.clone(), "folder/b/x.tex"), (top.join("Link"), "x.tex"), (project.clone(), "../other/x.tex"), (project.clone(), "a")];
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(other.join("x.tex"), project.join("file.tex")).unwrap();
            assert!(Command::new("mkfifo").arg(project.join("pipe.tex")).status().unwrap().success());
            bad.extend([(project.clone(), "file.tex"), (project.clone(), "pipe.tex")]);
        }
        // The computers of GitHub may make links to files; a person's Windows usually may not.
        #[cfg(windows)]
        if std::os::windows::fs::symlink_file(other.join("x.tex"), project.join("file.tex")).is_ok() { bad.push((project.clone(), "file.tex")) } else { assert!(std::env::var_os("CI").is_none(), "no link to a file could be made") }
        for (dir, name) in bad {
            assert!(copy(&dir, name).is_err(), "{name}");
            assert!(!to.exists(), "{name}");
        }
        // The same through a whole run, with the list from before the swap.
        fs::write(project.join("main.tex"), "x").unwrap();
        let mut job = job(&project);
        job.files = ["main.tex", "folder/x.tex"].map(|f| (f.into(), [0; 32])).into();
        let tex = tex(Arc::new(Wall { bin: top.join("bin"), ask: Box::new(|_| false), missing: false, held: Mutex::new(Some(Ok(true))) }), &top, true);
        assert_eq!(tex.compile("one", &job, |_, _| {}).state, "failed");
        assert!(tex.dir("one").join("src").exists() && !tex.dir("one").join("src/folder/x.tex").exists());
        clear(&top).unwrap();
    }
    #[test]
    fn same_wall() { if !WIN { crate::format::tests::same(&format!("{WALL}{NET}{MORE:?}{ONLINE:?}"), "4aec3da5e5d5777a08b2f0024d7d9e514c2a7a54f0cbc8cde8743c923b3a0a6e") } }
    /// In the place of LaTeX and biber stands a program that only wants to get out.
    #[test]
    fn nothing_gets_out() {
        let _alone = ALONE.lock();
        let p = probe("wall-check");
        let (project, other) = (p.top.join("Balkon"), p.top.join("work/build/other/src/main.tex"));
        for d in [&project, &p.top.join("none")] { fs::create_dir(d).unwrap() }
        fs::create_dir_all(other.parent().unwrap()).unwrap();
        fs::write(&other, "other").unwrap();
        fs::write(project.join("main.tex"), "biblatex").unwrap();
        if !MAC { assert_eq!(tex(Wall::test(p.bin.clone(), true, false), &p.top, true).compile("one", &job(&project), |_, _| {}).kind, Some("nowall")) }
        let wall = Wall::test(p.bin.clone(), false, false);
        assert!(wall.held().unwrap(), "There is no wall here.");
        let mut closed = vec![format!("read {}", other.display()), "write main.tex".into()];
        // It would find the real biber beside itself and give it its own internet.
        if WIN { closed.extend(["biber.exe", "inner/biber.exe"].map(|x| format!("read {}", p.bin.join(x).display()))) }
        fs::write(project.join("biber.txt"), format!("{}read main.tex\nwrite main.tex\n", p.tries)).unwrap();
        fs::write(project.join("tectonic.txt"), format!("{}{}\nread main.tex\nwrite ../out/new.txt\nchild biber\n", p.tries, closed.join("\n"))).unwrap();
        for offline in [true, false] {
            let said = tex(wall.clone(), &p.top, offline).compile("one", &job(&project), |_, _| {}).said.replace("\r\n", "\n");
            // A container of Windows never reaches this computer itself, not even with the internet.
            p.closed("tectonic", &said, !offline && !WIN);
            p.closed("biber", &said, false);
            for t in &closed { assert!(said.contains(&format!("tectonic {t}: no\n")), "{t}\n{said}") }
            for x in ["tectonic read main.tex: yes", "tectonic write ../out/new.txt: yes", "biber read main.tex: yes", "biber write main.tex: no"] { assert!(said.contains(&format!("{x}\n")), "{x}\n{said}") }
        }
        // Once in the strict run, and once more in the one that goes on after a mistake. Only with the internet.
        assert_eq!(p.calls(), if WIN { 0 } else { 2 });

        // Stopping takes everything along.
        fs::write(project.join("tectonic.txt"), "child biber\n").unwrap();
        fs::write(project.join("biber.txt"), "sleep 60\n").unwrap();
        let probe = p.bin.join("tectonic").display().to_string();
        let alive = || {
            let mut list = if WIN { let mut c = Command::new("tasklist"); c.args(["/fo", "csv"]); c } else { let mut c = Command::new("ps"); c.args(["-axo", "args"]); c };
            // Only this check runs programs with these two names.
            String::from_utf8_lossy(&list.output().unwrap().stdout).lines().filter(|l| if WIN { l.starts_with("\"tectonic.exe\"") || l.starts_with("\"biber.exe\"") } else { l.trim().ends_with("biber x") || l.trim().starts_with(&probe) }).count()
        };
        // There the stand-in for biber stays too.
        let all = if WIN { 3 } else { 2 };
        let tex = Arc::new(tex(wall, &p.top, true));
        let run = { let (tex, project) = (tex.clone(), project.clone()); std::thread::spawn(move || tex.compile("two", &job(&project), |_, _| {}).state) };
        let began = Instant::now();
        while alive() < all { assert!(began.elapsed() < Duration::from_secs(20), "biber never started"); std::thread::sleep(Duration::from_millis(50)) }
        tex.cancel();
        assert_eq!(run.join().unwrap(), "cancelled");
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(alive(), 0, "something is still running");
        clear(&p.top).unwrap();
    }
    /// When LaTeX fails with the notes of the run before.
    #[test]
    fn old_notes() {
        let _alone = ALONE.lock();
        let p = probe("notes-check");
        let project = p.top.join("Balkon");
        for d in [&project, &p.top.join("none")] { fs::create_dir(d).unwrap() }
        fs::write(project.join("main.tex"), "x").unwrap();
        let t = Tex { quiet: Duration::from_secs(2), ..tex(Wall::test(p.bin.clone(), false, false), &p.top, true) };
        let (kept, used) = (t.dir("one").join("notes/main.aux"), t.dir("one").join("src/main.aux"));
        // What LaTeX does, what the app says, how often it tries, and whether the notes stay.
        for (does, kind, tries, stay) in [("sleep 60", Some("time"), 1, false), ("crash now", if WIN { None } else { Some("big") }, if WIN { 2 } else { 1 }, WIN), ("read main.tex", None, 2, true)] {
            fs::create_dir_all(kept.parent().unwrap()).unwrap();
            fs::write(&kept, "old").unwrap();
            fs::write(project.join("tectonic.txt"), format!("{does}\n")).unwrap();
            let seen = Mutex::new(vec![]);
            let made = t.compile("one", &job(&project), |s, _| if s == "tex" { seen.lock().unwrap().push(used.exists()) });
            assert_eq!((made.state, made.kind, seen.into_inner().unwrap(), kept.exists()), ("failed", kind, [true, false][..tries].to_vec(), stay), "{does}: {}", made.said);
        }
        clear(&p.top).unwrap();
    }
    /// Loads a package, so it only runs when asked for: cargo test -- --ignored
    #[test]
    #[ignore]
    fn real_latex_with_the_internet() {
        let _alone = ALONE.lock();
        let top = sys::temp("latex");
        let project = top.join("Größe");
        fs::create_dir_all(&project).unwrap();
        fs::write(project.join("main.tex"), "\\documentclass{article}\n\\usepackage[backend=biber]{biblatex}\\addbibresource{q.bib}\\usepackage{cooking-units}\n\\begin{document}\nGröße \\cite{a} \\cunum{1}{g}\n\\printbibliography\n\\end{document}\n").unwrap();
        fs::write(project.join("q.bib"), "@book{a, author = {Muster, Mia}, title = {Balkon}, year = {2024}}\n").unwrap();
        let t = Tex { packages: vendor().join("../packages"), support: Path::new(env!("CARGO_MANIFEST_DIR")).join("support"), ..tex(Wall::test(vendor(), false, false), &top, false) };
        t.ahead();
        assert!(t.work.join(BIBER).exists());
        let (loaded, sources) = (std::cell::Cell::new(false), std::cell::Cell::new(false));
        let made = t.compile("one", &job(&project), |s, _| { loaded.set(loaded.get() || s == "download"); sources.set(sources.get() || s == "sources") });
        assert_eq!(made.state, "done", "{}", made.said);
        assert!(loaded.get() && sources.get() && t.made("one", false).unwrap().starts_with(b"%PDF-"), "{}", made.said);
        // With the notes of the run before it takes fewer runs, and the PDF is the one of a fresh start. Notes that no longer fit do no harm.
        let runs = |id: &str| { let n = std::cell::Cell::new(0); let made = t.compile(id, &job(&project), |s, _| n.set(n.get() + (s == "tex") as u32)); assert_eq!(made.state, "done", "{}", made.said); n.get() };
        let page = "\\documentclass{article}\n\\usepackage[backend=biber]{biblatex}\\addbibresource{q.bib}\\usepackage{hyperref}\n\\begin{document}\n\\tableofcontents\\section{Eins}\\label{x}\\ref{x} \\cite{a}\n\\printbibliography\n\\end{document}\n";
        fs::write(project.join("main.tex"), page).unwrap();
        runs("two");
        fs::write(project.join("main.tex"), page.replace("Eins", "Zwei")).unwrap();
        let (again, new) = (runs("two"), runs("three"));
        assert!(again < new, "{again} runs instead of {new}");
        // A run that is stopped does not cost the next one its notes.
        fs::write(project.join("main.tex"), page.replace("Eins", "Drei")).unwrap();
        assert_eq!(t.compile("two", &job(&project), |s, _| if s == "tex" { t.turn.fetch_add(1, SeqCst); }).state, "cancelled");
        assert_eq!(runs("two"), again);
        runs("three");
        let notes = |id: &str| [".aux", ".toc", ".out", ".bbl"].map(|x| text(t.dir(id).join(format!("out/main{x}"))));
        assert!(notes("two") == notes("three") && notes("two")[1].contains("Drei"));
        fs::write(project.join("main.tex"), "\\documentclass{article}\n\\begin{document}\n\\tableofcontents\\section{Vier}\n\\end{document}\n").unwrap();
        runs("two");
        // After a mistake there is a PDF anyway, the one without mistakes stays, and nothing is left for the next run.
        let (bad, clean) = ("\\documentclass{article}\n\\begin{document}\nx \\nichtda\n\\end{document}\n", t.made("two", false).unwrap());
        fs::write(project.join("main.tex"), bad).unwrap();
        for _ in 0..2 {
            let made = t.compile("two", &job(&project), |_, _| {});
            assert_eq!((made.state, made.wrong, made.good), ("done", true, true), "{}", made.said);
            assert!(!t.dir("two").join("out").exists() && fs::read(t.pdf("two", true)).unwrap() == clean && t.last("two", &job(&project)).unwrap().wrong);
        }
        // Without a package it does not go on.
        fs::write(project.join("main.tex"), bad.replace("\\begin{document}", "\\usepackage{gibtsnicht}\\begin{document}")).unwrap();
        assert_eq!(t.compile("two", &job(&project), |_, _| {}).state, "failed");
        // The notes from before it still are there: with the mistake gone it is as fast as without it.
        fs::write(project.join("main.tex"), page).unwrap();
        runs("four");
        fs::write(project.join("main.tex"), page.replace("Eins", "\\nichtda")).unwrap();
        assert!(t.compile("four", &job(&project), |_, _| {}).wrong);
        fs::write(project.join("main.tex"), page).unwrap();
        assert_eq!(runs("four"), again);
        assert!(!t.pdf("four", true).exists());
        // Only the sources change, with biber and with BibTeX.
        let old = page.replace("[backend=biber]{biblatex}\\addbibresource{q.bib}", "{url}").replace("\\printbibliography", "\\bibliographystyle{plain}\\bibliography{q}");
        for (page, id, new) in [(page, "four", "five"), (&old, "six", "seven")] {
            fs::write(project.join("main.tex"), page).unwrap();
            let book = |x: &str| fs::write(project.join("q.bib"), format!("@book{{a, author = {{Muster, Mia}}, title = {{{x}}}, publisher = {{Verlag}}, year = {{2024}}}}\n")).unwrap();
            book("Balkon");
            runs(id);
            book("Garten");
            runs(id);
            runs(new);
            assert!(notes(id) == notes(new) && notes(id)[3].contains("Garten"), "{id}: {}", notes(id)[3]);
        }
        for f in walk(&t.work.join("packages")).unwrap().iter().filter(|f| !open(f)) { protect(&t.work.join("packages").join(f), false).unwrap() }
        clear(&top).unwrap();
    }
}
