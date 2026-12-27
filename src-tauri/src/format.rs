//! Runs tex-fmt, like electron/format.ts: text in, text out, and a wall that leaves nothing but the program itself.
//! What of the answer is used is decided in src/latex/format.ts.
use serde_json::Value;
use std::fs;
use std::io::{self, Error, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc::channel;
use std::time::{Duration, Instant};

/// Word for word the wall of electron/format.ts; a test compares them.
const WALL: &str = r#"(version 1)
(deny default)
(allow process-exec (literal (param "TOOL")))
(allow file-read* (literal (param "TOOL")) (literal "/") (subpath "/usr/lib") (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes") (literal "/dev/urandom") (literal "/dev/null"))
(allow sysctl-read)"#;
/// A book of a thousand pages has about 3 million letters and takes a tenth of a second.
const LARGEST: usize = 20_000_000;
const MOST: u64 = 200_000_000;
const LONGEST: Duration = Duration::from_secs(if cfg!(test) { 2 } else { 10 });

/// A program behind a wall, without any of the app's surroundings.
pub fn behind(wall: &str, places: &[(String, &Path)], tool: &Path) -> Command {
    let mut c = Command::new("/usr/bin/sandbox-exec");
    for (k, p) in places { let mut x = std::ffi::OsString::from(format!("{k}=")); x.push(p); c.arg("-D").arg(x); }
    c.args(["-p", wall]).arg(tool).env_clear().stderr(Stdio::null());
    c
}
/// The style as arguments, or nothing when it is none the app knows.
pub fn style(s: &Value) -> Option<Vec<String>> {
    let wrap = match s["wrap"].as_u64()? { 0 => vec!["--nowrap".into()], n @ (80 | 100 | 120) => vec!["--wraplen".into(), n.to_string()], _ => return None };
    let indent: &[&str] = if s["indent"] == "tab" { &["--usetabs", "--tabsize", "1"] } else { match s["indent"].as_u64()? { 2 => &["--tabsize", "2"], 4 => &["--tabsize", "4"], _ => return None } };
    Some(["--stdin", "--noconfig", "--quiet"].into_iter().map(String::from).chain(wrap).chain(indent.iter().map(|x| x.to_string())).collect())
}
pub fn format(bin: &Path, text: String, args: &[String]) -> io::Result<String> {
    if text.len() > LARGEST { return Err(Error::other("too large")) }
    let tool = fs::canonicalize(bin.join("tex-fmt"))?;
    let mut child = behind(WALL, &[("TOOL".into(), &tool)], &tool).args(args).current_dir("/").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn()?;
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
    use std::net::TcpListener;
    use std::path::PathBuf;

    /// A folder below the home folder with the program that only wants to get out, and what it tries. All of that has to fail.
    pub fn probe(name: &str) -> (PathBuf, PathBuf, String, TcpListener) {
        let top = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join(name);
        if top.exists() { fs::remove_dir_all(&top).unwrap() }
        fs::create_dir_all(&top).unwrap();
        let probe = top.join("probe");
        assert!(Command::new("cc").args(["-O2", "-o"]).arg(&probe).arg(concat!(env!("CARGO_MANIFEST_DIR"), "/../electron/wall/probe.c")).status().unwrap().success());
        let (secret, server) = (top.join("secret.txt"), TcpListener::bind("127.0.0.1:0").unwrap());
        fs::write(&secret, "secret").unwrap();
        let tries = format!("read {0}\nlist {1}\nwrite {2}\nwrite {0}\nrun /bin/sh\nnet {3}\n", secret.display(), std::env::var("HOME").unwrap(), top.join("new.txt").display(), server.local_addr().unwrap().port());
        (top, probe, tries, server)
    }
    #[test]
    fn nothing_gets_out() {
        assert!(include_str!("../../electron/format.ts").contains(WALL));
        let (top, probe, tries, _server) = probe("format-check");
        fs::rename(probe, top.join("tex-fmt")).unwrap();
        let said = format(&top, tries.clone(), &[]).unwrap();
        for t in tries.lines() { assert!(said.contains(&format!("tex-fmt {t}: no\n")), "{t}\n{said}") }
        assert!(format(&top, "sleep 60\n".into(), &[]).is_err());
        fs::remove_dir_all(top).unwrap();
    }
    #[test]
    fn tidies() {
        let bin = Path::new(env!("CARGO_MANIFEST_DIR")).join("../electron/vendor/darwin-arm64");
        let run = |s: Value| format(&bin, "{\na  \n}\n".into(), &style(&s).unwrap()).unwrap();
        assert_eq!((run(serde_json::json!({ "indent": 2, "wrap": 0 })), run(serde_json::json!({ "indent": "tab", "wrap": 80 }))), ("{\n  a\n}\n".into(), "{\n\ta\n}\n".into()));
        for bad in [serde_json::json!({ "indent": 3, "wrap": 0 }), serde_json::json!({ "indent": 2, "wrap": 81 }), serde_json::json!({ "indent": "--x", "wrap": 0 }), Value::Null] { assert!(style(&bad).is_none()) }
    }
}
