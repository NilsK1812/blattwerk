//! Makes PDFs with Tectonic and biber, with the rules of electron/tex.ts: LaTeX works on a copy and never sees the project folder,
//! a document can not start programs, read the person's files or write outside of its own folder, and the last good PDF stays until a new one is there.
use crate::disk::{encode, hex, key, Entry};
use crate::place::hidden;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::ffi::CString;
use std::fs::{self, File, OpenOptions, Permissions};
use std::io::{self, BufRead, BufReader, Error, ErrorKind, Read};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::{ffi::OsStrExt, fs::{OpenOptionsExt, PermissionsExt}, process::CommandExt};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::{atomic::{AtomicU64, Ordering::SeqCst}, mpsc, Mutex};
use std::time::{Duration, Instant};

/// Word for word the wall of electron/tex.ts; a test compares them.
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
/// As in electron/tex.ts, but the channel that ends the whole group when the app lets go of it comes in as the input.
const SHELL: &str = r#"exec 3<&0 </dev/null; ulimit -t 1200; ulimit -f 4194304; { read -r x; kill -9 0; } <&3 >/dev/null 2>&1 & exec "$@" 3<&-"#;
const BIBER: &str = "biber-2.17";
const QUIET: Duration = Duration::from_secs(180);
const LONGEST: Duration = Duration::from_secs(1200);

pub struct Tex {
    pub bin: PathBuf,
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
    pub leash: Mutex<Option<ChildStdin>>,
}
#[derive(Default, Serialize)]
pub struct Made { pub state: &'static str, kind: Option<&'static str>, pub said: String, log: String, sources: String, src: PathBuf }
#[derive(Deserialize, Serialize)]
struct Last { main: String, mark: String, src: PathBuf }
#[derive(Serialize)]
pub struct Known { main: String, src: PathBuf, fresh: bool }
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
fn mode(p: &Path, m: u32) -> io::Result<()> { fs::set_permissions(p, Permissions::from_mode(m)) }
fn remove(dir: &Path) -> io::Result<()> { match fs::remove_dir_all(dir) { Err(e) if e.kind() != ErrorKind::NotFound => Err(e), _ => Ok(()) } }
fn text(p: PathBuf) -> String { fs::read(p).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default() }

/// Copies a file of the project without ever following a link, not even one that took the place of the project, a folder or the file a moment ago.
fn copy_inside(dir: &Path, name: &str, to: &Path) -> io::Result<()> {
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
    if unsafe { libc::fclonefileat(at.as_raw_fd(), libc::AT_FDCWD, CString::new(to.as_os_str().as_bytes())?.as_ptr(), 0) } == 0 { return Ok(()) }
    io::copy(&mut at, &mut File::create_new(to)?).map(|_| ())
}
impl Tex {
    fn dir(&self, id: &str) -> PathBuf { self.work.join("build").join(key(id)) }
    pub fn cancel(&self) { self.turn.fetch_add(1, SeqCst); *self.leash.lock().unwrap() = None }
    pub fn pdf(&self, id: &str) -> PathBuf { self.dir(id).join("last.pdf") }
    pub fn made(&self, id: &str, sync: bool) -> io::Result<Vec<u8>> { fs::read(self.dir(id).join(if sync { "last.synctex.gz" } else { "last.pdf" })) }
    pub fn last(&self, id: &str, job: &Job) -> Option<Known> {
        let l: Last = serde_json::from_slice(&fs::read(self.dir(id).join("last.json")).ok()?).ok()?;
        Some(Known { fresh: l.mark == job.mark(), main: l.main, src: l.src })
    }

    /// Copies of projects that are gone for good are not kept.
    pub fn tidy(&self, ids: &[String]) {
        let keep: HashSet<PathBuf> = ids.iter().map(|x| self.dir(x)).collect();
        for d in fs::read_dir(self.work.join("build")).into_iter().flatten().flatten() { if !keep.contains(&d.path()) { let _ = fs::remove_dir_all(d.path()); } }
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
            mode(&part, if open(f) { 0o644 } else { 0o444 })?;
            fs::rename(part, b)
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
            if fs::symlink_metadata(&path)?.permissions().mode() & 0o200 == 0 { continue }
            if fresh.is_some_and(|x| f.ends_with(".index") || x.contains(f.rsplit('/').next().unwrap())) { mode(&path, 0o444)? } else { fs::remove_file(path)? }
        }
        Ok(())
    }
    /// biber unpacks itself once. That happens aside, so that a half unpacked one is never used.
    fn unpack(&self, mine: u64) -> io::Result<()> {
        let to = self.work.join(BIBER);
        if to.exists() { return Ok(()) }
        let part = self.work.join("biber.part");
        remove(&part)?;
        fs::create_dir(&part)?;
        let args = [self.bin.join("biber").into_os_string(), "--version".into()];
        match self.start(mine, &args, &part, &[("PATH", &self.bin), ("HOME", &part), ("TMPDIR", &part), ("PAR_GLOBAL_TEMP", &part)], |_| {})? {
            End::Code(Some(0), _) => {}
            End::Code(..) | End::Late => return Err(Error::other("biber")),
            End::Stopped => return Ok(()),
        }
        // Written at every start, so it has to be there before the wall names it.
        OpenOptions::new().append(true).create(true).open(part.join("inc.lock"))?;
        fs::rename(part, to)
    }

    fn start(&self, mine: u64, line: &[std::ffi::OsString], cwd: &Path, env: &[(&str, &Path)], mut heard: impl FnMut(&str)) -> io::Result<End> {
        let mut leash = self.leash.lock().unwrap();
        if self.turn.load(SeqCst) != mine { return Ok(End::Stopped) }
        let mut child = Command::new("/bin/sh").args(["-c", SHELL, "sh"]).args(line).current_dir(cwd)
            .env_clear().env("LANG", "en_US.UTF-8").envs(env.iter().copied())
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).process_group(0).spawn()?;
        *leash = child.stdin.take();
        drop(leash);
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
            match all.recv_timeout(QUIET) {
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
        let made = self.room().and_then(|()| if *seeded { Ok(()) } else { self.seed() }).and_then(|()| { *seeded = true; self.make(mine, id, job, &step, &mut fresh) });
        let stopped = self.turn.load(SeqCst) != mine;
        let _ = self.settle((!stopped).then_some(&fresh));
        let _ = remove(&self.dir(id).join("tmp"));
        made.unwrap_or_else(|e| if stopped { Made { state: "cancelled", ..Made::default() } } else {
            Made { state: "failed", kind: Some(if e.kind() == ErrorKind::StorageFull { "full" } else { "start" }), said: e.to_string(), ..Made::default() }
        })
    }
    fn make(&self, mine: u64, id: &str, job: &Job, step: &impl Fn(&str, Option<&str>), fresh: &mut HashSet<String>) -> io::Result<Made> {
        let (main, files) = (job.main.as_str(), &job.files);
        let (dir, mark) = (self.dir(id), job.mark());
        let [src, out, tmp] = ["src", "out", "tmp"].map(|x| dir.join(x));
        for d in [&src, &out, &tmp] { remove(d)?; fs::create_dir_all(d)? }
        for f in files.keys() { let to = src.join(f); fs::create_dir_all(to.parent().unwrap())?; copy_inside(&job.dir, f, &to)?; }
        if let Some(m) = &job.more {
            let to = src.join(&m.name);
            fs::create_dir_all(to.parent().unwrap())?;
            let _ = fs::remove_file(&to);
            fs::write(to, encode(m, false).map_err(|e| Error::other(e.kind()))?)?;
        }
        // The app's own support for Unicode text lies next to the main file, unless the project has a file of that name.
        let beside = src.join(main).parent().unwrap().to_path_buf();
        for n in walk(&self.support)? { if !beside.join(&n).exists() { fs::copy(self.support.join(&n), beside.join(&n))?; } }
        if files.keys().filter(|f| [".tex", ".sty", ".cls"].iter().any(|x| f.to_lowercase().ends_with(x))).any(|f| text(src.join(f)).contains("biblatex")) { self.unpack(mine)? }

        let real = |p: &Path| fs::canonicalize(p);
        let (bin, work, src, out, tmp) = (real(&self.bin)?, real(&self.work)?, real(&src)?, real(&out)?, real(&tmp)?);
        let home = real(Path::new(&std::env::var_os("HOME").ok_or(ErrorKind::NotFound)?))?;
        let (packages, unpacked, tectonic) = (work.join("packages"), work.join(BIBER), bin.join("tectonic"));
        let mut line = vec!["/usr/bin/sandbox-exec".into()];
        for (k, v) in [("OUT", &out), ("TMP", &tmp), ("UNPACKED", &unpacked), ("PACKAGES", &packages), ("LOCK", &unpacked.join("inc.lock")), ("BIN", &bin), ("SRC", &src),
            ("HOME", &home), ("HIDE", &real(&self.hide)?), ("FONTS", &home.join("Library/Fonts")), ("TECTONIC", &tectonic), ("BIBER", &bin.join("biber"))] {
            let mut d = std::ffi::OsString::from(format!("{k}="));
            d.push(v);
            line.extend(["-D".into(), d]);
        }
        line.extend(["-p".into(), if self.offline { WALL.into() } else { format!("{WALL}\n{NET}").into() }, tectonic.clone().into(), "-X".into(), "compile".into(), src.join(main).into(), "--outdir".into(), out.clone().into()]);
        line.extend(["--untrusted", "--keep-logs", "--synctex"].map(Into::into));
        step("tex", None);
        let env = [("HOME", tmp.as_path()), ("PATH", &bin), ("TMPDIR", &tmp), ("TECTONIC_CACHE_DIR", &packages), ("TECTONIC_UNTRUSTED_MODE", Path::new("1")), ("PAR_GLOBAL_TEMP", &unpacked)];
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
        // Without its notes the PDF counts as old, so a crash in between does no harm.
        let _ = fs::remove_file(dir.join("last.json"));
        let _ = fs::remove_file(dir.join("last.synctex.gz"));
        fs::rename(made("pdf"), dir.join("last.pdf"))?;
        let _ = fs::rename(made("synctex.gz"), dir.join("last.synctex.gz"));
        fs::write(dir.join("last.json"), serde_json::to_vec(&Last { main: main.into(), mark, src: src.clone() })?)?;
        Ok(Made { state: "done", kind: None, said, log: text(made("log")), sources: text(made("blg")), src })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::Arc;

    fn tex(top: &Path, offline: bool) -> Tex {
        Tex { bin: top.join("bin"), packages: top.join("none"), support: top.join("none"), work: top.join("work"), hide: std::env::var_os("HOME").unwrap().into(), offline, busy: Mutex::new(false), turn: AtomicU64::new(0), leash: Mutex::new(None) }
    }
    fn job(dir: &Path) -> Job { Job { dir: dir.into(), files: walk(dir).unwrap().into_iter().map(|f| (f, [0; 32])).collect(), main: "main.tex".into(), more: None } }
    /// Everything is swapped after the app has read the project, just before LaTeX gets its copy.
    #[test]
    fn no_links_into_the_copy() {
        use std::os::unix::fs::symlink;
        let top = std::env::temp_dir().join(format!("blattwerk-links-{}", std::process::id()));
        let (project, other, to) = (top.join("Balkon"), top.join("other"), top.join("copy"));
        for d in [project.join("a/b"), other.join("b")] { fs::create_dir_all(d).unwrap() }
        for (f, x) in [(project.join("a/b/x.tex"), "mine"), (other.join("b/x.tex"), "secret"), (other.join("x.tex"), "secret")] { fs::write(f, x).unwrap() }
        let copy = |dir: &Path, name: &str| { let _ = fs::remove_file(&to); copy_inside(dir, name, &to).map(|()| fs::read_to_string(&to).unwrap()) };
        assert_eq!(copy(&project, "a/b/x.tex").unwrap(), "mine");
        symlink(other.join("x.tex"), project.join("file.tex")).unwrap();
        symlink(&other, project.join("folder")).unwrap();
        symlink(&other, top.join("Link")).unwrap();
        assert!(Command::new("mkfifo").arg(project.join("pipe.tex")).status().unwrap().success());
        for (dir, name) in [(&project, "file.tex"), (&project, "folder/x.tex"), (&project, "folder/b/x.tex"), (&top.join("Link"), "x.tex"), (&project, "../other/x.tex"), (&project, "pipe.tex"), (&project, "a")] {
            assert!(copy(dir, name).is_err(), "{name}");
            assert!(!to.exists(), "{name}");
        }
        // The same through a whole run, with the list from before the swap.
        fs::write(project.join("main.tex"), "x").unwrap();
        let mut job = job(&project);
        job.files = ["main.tex", "file.tex"].map(|f| (f.into(), [0; 32])).into();
        let tex = tex(&top, true);
        assert_eq!(tex.compile("one", &job, |_, _| {}).state, "failed");
        assert!(!tex.dir("one").join("src/file.tex").exists());
        remove(&top).unwrap();
    }
    #[test]
    fn same_wall_as_electron() {
        let ts = include_str!("../../electron/tex.ts");
        assert!(ts.contains(WALL) && ts.contains(NET));
    }
    /// The same attempts as electron/tools/wall.check.mjs: in the place of LaTeX and biber stands a program that only wants to get out.
    #[test]
    fn nothing_gets_out() {
        // Below the home folder, because that is what the wall is about.
        let top = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/wall-check");
        remove(&top).unwrap();
        let project = top.join("Balkon");
        for d in ["bin", "none", "Balkon", "work/build/other/src"] { fs::create_dir_all(top.join(d)).unwrap() }
        let probe = top.join("bin/tectonic");
        assert!(Command::new("cc").args(["-O2", "-o"]).arg(&probe).arg(concat!(env!("CARGO_MANIFEST_DIR"), "/../electron/wall/probe.c")).status().unwrap().success());
        fs::copy(&probe, top.join("bin/biber")).unwrap();
        let (secret, new, other) = (top.join("secret.txt"), top.join("new.txt"), top.join("work/build/other/src/main.tex"));
        fs::write(&secret, "secret").unwrap();
        fs::write(&other, "other").unwrap();
        fs::write(project.join("main.tex"), "biblatex").unwrap();
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        let home = std::env::var("HOME").unwrap();
        let closed = [format!("read {}", secret.display()), format!("list {home}"), format!("write {}", new.display()), format!("write {}", secret.display()), "run /bin/sh".into(), format!("read {}", other.display()), "write main.tex".into()];
        let tries = format!("{}\nnet {port}\nread main.tex\n", closed.join("\n"));
        fs::write(project.join("biber.txt"), &tries).unwrap();
        fs::write(project.join("tectonic.txt"), format!("{tries}write ../out/new.txt\nchild biber\n")).unwrap();
        for offline in [true, false] {
            let said = tex(&top, offline).compile("one", &job(&project), |_, _| {}).said;
            for who in ["tectonic", "biber"] {
                for t in &closed { assert!(said.contains(&format!("{who} {t}: no\n")), "{who} {t}\n{said}") }
                assert!(said.contains(&format!("{who} read main.tex: yes\n")), "{said}");
                let net = if who == "tectonic" && !offline { "yes" } else { "no" };
                assert!(said.contains(&format!("{who} net {port}: {net}\n")), "{who}\n{said}");
            }
            assert!(said.contains("tectonic write ../out/new.txt: yes\n"), "{said}");
        }
        assert!(!new.exists());
        assert_eq!(fs::read_to_string(&secret).unwrap(), "secret");

        // Stopping takes everything along.
        fs::write(project.join("tectonic.txt"), "child biber\n").unwrap();
        fs::write(project.join("biber.txt"), "sleep 60\n").unwrap();
        let alive = || String::from_utf8(Command::new("ps").args(["-axo", "args"]).output().unwrap().stdout).unwrap().lines().filter(|l| l.trim() == "biber x" || l.starts_with(probe.to_str().unwrap())).count();
        let tex = Arc::new(tex(&top, true));
        let run = { let (tex, project) = (tex.clone(), project.clone()); std::thread::spawn(move || tex.compile("two", &job(&project), |_, _| {}).state) };
        let began = Instant::now();
        while alive() < 2 { assert!(began.elapsed() < Duration::from_secs(10), "biber never started"); std::thread::sleep(Duration::from_millis(50)) }
        tex.cancel();
        assert_eq!(run.join().unwrap(), "cancelled");
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(alive(), 0, "something is still running");
        remove(&top).unwrap();
    }
}
