//! Runs tex-fmt, text in, text out, and a wall that leaves nothing but the program itself.
//! What of the answer is used is decided in src/latex/format.ts.
use crate::sys::{bare, real, EXE, MAC, WIN};
use crate::wall::{Doors, Wall};
use serde_json::Value;
use std::io::{self, Error, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc::channel;
use std::time::{Duration, Instant};

/// A test knows it word for word, so that it never changes by accident.
const WALL: &str = r#"(version 1)
(deny default)
(allow process-exec (literal (param "TOOL")))
(allow file-read* (literal (param "TOOL")) (literal "/") (subpath "/usr/lib") (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes") (literal "/dev/urandom") (literal "/dev/null"))
(allow sysctl-read)"#;
/// A book of a thousand pages has about 3 million letters and takes a tenth of a second.
const LARGEST: usize = 20_000_000;
const MOST: u64 = 200_000_000;
const LONGEST: Duration = Duration::from_secs(if cfg!(test) { 6 } else { 10 });

/// A program behind the wall of macOS, without any of the app's surroundings.
pub fn behind(wall: &str, places: &[(String, &Path)], tool: &Path) -> Command {
    let mut c = bare(Path::new("/usr/bin/sandbox-exec"));
    for (k, p) in places { let mut x = std::ffi::OsString::from(format!("{k}=")); x.push(p); c.arg("-D").arg(x); }
    c.args(["-p", wall]).arg(tool).stderr(Stdio::null());
    c
}
/// The same with a start line for Linux and Windows.
pub fn started(line: &[std::ffi::OsString]) -> Command { let mut c = bare(Path::new(&line[0])); c.args(&line[1..]).stderr(Stdio::null()); c }
/// The style as arguments, or nothing when it is none the app knows.
pub fn style(s: &Value) -> Option<Vec<String>> {
    let wrap = match s["wrap"].as_u64()? { 0 => vec!["--nowrap".into()], n @ (80 | 100 | 120) => vec!["--wraplen".into(), n.to_string()], _ => return None };
    let indent: &[&str] = if s["indent"] == "tab" { &["--usetabs", "--tabsize", "1"] } else { match s["indent"].as_u64()? { 2 => &["--tabsize", "2"], 4 => &["--tabsize", "4"], _ => return None } };
    Some(["--stdin", "--noconfig", "--quiet"].into_iter().map(String::from).chain(wrap).chain(indent.iter().map(|x| x.to_string())).collect())
}
pub fn format(wall: &Wall, text: String, args: &[String]) -> io::Result<String> {
    if text.len() > LARGEST { return Err(Error::other("too large")) }
    let tool = real(&wall.bin.join(format!("tex-fmt{EXE}")))?;
    let mut run = if MAC { behind(WALL, &[("TOOL".into(), &tool)], &tool) } else { started(&wall.line(Doors { run: vec![tool.clone(), wall.bin.join("vcruntime140.dll")], ..Doors::default() }, &tool, [])?) };
    let mut child = run.args(args).current_dir(if WIN { &wall.bin } else { Path::new("/") }).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
    let (mut to, from, (tell, heard), end) = (child.stdin.take().unwrap(), child.stdout.take().unwrap(), channel(), Instant::now() + LONGEST);
    // A program that ends early closes its input; the exit code then says so.
    std::thread::spawn(move || { let _ = to.write_all(text.as_bytes()); });
    std::thread::spawn(move || { let mut out = vec![]; let _ = tell.send(from.take(MOST + 1).read_to_end(&mut out).map(|_| out)); });
    let out = heard.recv_timeout(LONGEST);
    let code = loop {
        let much = matches!(&out, Ok(Ok(x)) if x.len() as u64 > MOST);
        // src/Editor.tsx knows the word.
        if much || !matches!(out, Ok(Ok(_))) || Instant::now() > end { let _ = child.kill(); child.wait()?; return Err(Error::other(if much { "too much" } else { "time" })) }
        if let Some(s) = child.try_wait()? { break s }
        std::thread::sleep(Duration::from_millis(2));
    };
    let out = out.unwrap()?;
    if !code.success() || out.is_empty() { return Err(Error::other(format!("ended with {code}"))) }
    String::from_utf8(out).map_err(Error::other)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::fs;
    use std::net::TcpListener;
    use std::path::PathBuf;

    /// The rules of a wall are the ones the attempts to break out were made for. Who changes one on purpose puts the new number here.
    pub fn same(rules: &str, known: &str) { use sha2::Digest; assert_eq!(crate::disk::hex(&sha2::Sha256::digest(rules)), known, "The rules of the wall have changed.") }
    /// Where the programs of this system lie, as tools/fetch.mjs puts them.
    pub fn vendor() -> PathBuf { Path::new(env!("CARGO_MANIFEST_DIR")).join("../vendor").join(if MAC { "darwin-arm64" } else if WIN { "win32-x64" } else { "linux-x64" }) }
    pub struct Probe { pub top: PathBuf, pub bin: PathBuf, /** What it tries. All of that has to fail. */ pub tries: String, server: TcpListener }
    /// A folder below the home folder, where in the place of every program stands one that only wants to get out, see wall/probe.c.
    pub fn probe(name: &str) -> Probe {
        let top = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join(name);
        if top.exists() { fs::remove_dir_all(&top).unwrap() }
        let bin = top.join("bin");
        for d in ["path", "inner"] { fs::create_dir_all(bin.join(d)).unwrap() }
        let (top, bin) = (real(&top).unwrap(), real(&bin).unwrap());
        let probe = bin.join(format!("tectonic{EXE}"));
        let c = Path::new(env!("CARGO_MANIFEST_DIR")).join("wall/probe.c");
        assert!(Command::new(if WIN { "gcc" } else { "cc" }).args(["-O2", "-o"]).arg(&probe).arg(c).args(if WIN { &["-static", "-lws2_32"][..] } else { &[] }).status().unwrap().success());
        for x in ["biber", "tex-fmt", "inner/biber"] { fs::copy(&probe, bin.join(format!("{x}{EXE}"))).unwrap(); }
        if !MAC { for x in ["wall", "path/biber"] { fs::copy(vendor().join(format!("{x}{EXE}")), bin.join(format!("{x}{EXE}"))).unwrap(); } }
        if WIN { fs::copy(vendor().join("vcruntime140.dll"), bin.join("vcruntime140.dll")).unwrap(); }
        let (secret, server) = (top.join("secret.txt"), TcpListener::bind("127.0.0.1:0").unwrap());
        fs::write(&secret, "secret").unwrap();
        let (home, port) = (crate::sys::home().unwrap(), server.local_addr().unwrap().port());
        let shell = if WIN { PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32/cmd.exe") } else { "/bin/sh".into() };
        let tries = format!("read {0}\nlist {1}\nwrite {2}\nwrite {0}\nrun {3}\nnet {port}\n", secret.display(), home.display(), top.join("new.txt").display(), shell.display());
        Probe { top, bin, tries, server }
    }
    impl Probe {
        /// Every answer of one program. `net`: whether this one may have reached this computer itself.
        pub fn closed(&self, who: &str, said: &str, net: bool) {
            let said = said.replace("\r\n", "\n");
            for t in self.tries.lines() { assert!(said.contains(&format!("{who} {t}: {}\n", if net && t.starts_with("net ") { "yes" } else { "no" })), "{who} {t}\n{said}") }
            assert!(!self.top.join("new.txt").exists());
            assert_eq!(fs::read_to_string(self.top.join("secret.txt")).unwrap(), "secret");
        }
        /// How many connections have come in.
        pub fn calls(&self) -> usize { self.server.set_nonblocking(true).unwrap(); std::iter::from_fn(|| self.server.accept().ok()).count() }
    }
    #[test]
    fn nothing_gets_out() {
        same(WALL, "51ceeea70db776db053b162761bc73d223b94d1fd084048d0590ea8dd51c1d56");
        let p = probe("format-check");
        // Without the wall nothing starts unless the person says so.
        if !MAC { assert_eq!(format(&Wall::test(p.bin.clone(), true, false), "x".into(), &[]).unwrap_err().to_string(), crate::wall::NONE) }
        let wall = Wall::test(p.bin.clone(), false, false);
        assert!(wall.held().unwrap(), "There is no wall here.");
        p.closed("tex-fmt", &format(&wall, p.tries.clone(), &[]).unwrap(), false);
        assert_eq!(p.calls(), 0);
        assert!(format(&wall, "sleep 60\n".into(), &[]).is_err());
        crate::sys::clear(&p.top).unwrap();
    }
    #[test]
    fn tidies() {
        let wall = Wall::test(vendor(), false, false);
        let run = |s: Value| format(&wall, "{\na  \n}\n".into(), &style(&s).unwrap()).unwrap();
        assert_eq!((run(serde_json::json!({ "indent": 2, "wrap": 0 })), run(serde_json::json!({ "indent": "tab", "wrap": 80 }))), ("{\n  a\n}\n".into(), "{\n\ta\n}\n".into()));
        for bad in [serde_json::json!({ "indent": 3, "wrap": 0 }), serde_json::json!({ "indent": 2, "wrap": 81 }), serde_json::json!({ "indent": "--x", "wrap": 0 }), Value::Null] { assert!(style(&bad).is_none()) }
    }
}
