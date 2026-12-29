//! Saves states of a project with the Git that is installed, and brings them to GitHub and back. These rules hold everywhere:
//! a folder may come from anywhere, so before every call its settings are read anew, and one that is not known to be harmless ends it;
//! Git itself never changes a file of a project, only this app does, one by one and never one that is not as expected;
//! what takes several steps is written down first, so that after a crash it is brought to its end or taken back;
//! nothing Git says is handed on, because it may hold passwords. The page gets one of a few words, and maybe the name of a file or a setting.
use crate::disk::{decode, encode, hex, key, put_whole, Disk, Entry};
use crate::history::plain;
use crate::place::{alike, fold, hidden, unfinished, up};
use crate::sys::{self, bare, look, MAC, WIN};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::ffi::OsString;
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::{atomic::{AtomicBool, Ordering::SeqCst}, Mutex};
use std::time::{Duration, Instant};

/// Why something did not work, in the words of `GitNo` in src/mac.ts.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct No { pub kind: &'static str, #[serde(skip_serializing_if = "String::is_empty")] pub what: String }
type Done<T = ()> = Result<T, No>;
fn no<T>(kind: &'static str) -> Done<T> { Err(No { kind, what: String::new() }) }
fn about<T>(kind: &'static str, what: &str) -> Done<T> { Err(No { kind, what: what.into() }) }
impl From<std::io::Error> for No { fn from(e: std::io::Error) -> Self { crate::disk::Trouble::from(e).into() } }
impl From<crate::disk::Trouble> for No { fn from(e: crate::disk::Trouble) -> Self { No { kind: e.kind(), what: String::new() } } }

/// GitHub takes no file above this, and refuses everything that comes with it.
pub const BIG: u64 = 100_000_000;
const TESTS: bool = cfg!(any(test, feature = "testing"));

// ---- Settings
/// Settings in the folder itself that can neither start a program nor lead somewhere else. `*` stands for a name in the middle, and at the end for all of a group in which Git knows nothing dangerous.
const HARMLESS: &[&str] = &[
    "core.repositoryformatversion", "core.filemode", "core.logallrefupdates", "core.ignorecase", "core.precomposeunicode", "core.symlinks", "core.autocrlf", "core.eol", "core.safecrlf", "core.quotepath", "core.abbrev",
    "core.compression", "core.loosecompression", "core.bigfilethreshold", "core.untrackedcache", "core.preloadindex", "core.longpaths", "core.hidedotfiles", "core.whitespace", "core.commentchar", "core.fscache", "core.sharedrepository",
    "core.checkstat", "core.trustctime", "core.commitgraph", "core.multipackindex", "core.fsync", "core.fsyncmethod", "core.fsyncobjectfiles", "core.deltabasecachelimit",
    "extensions.objectformat", "extensions.preciousobjects", "extensions.relativeworktrees", "extensions.worktreeconfig",
    "user.name", "user.email", "user.signingkey", "user.useconfigonly", "commit.gpgsign", "commit.verbose", "commit.status", "commit.cleanup", "tag.gpgsign", "tag.sort", "tag.forcesignannotated", "gpg.format", "init.defaultbranch",
    "pull.rebase", "pull.ff", "push.default", "push.followtags", "push.autosetupremote", "push.useforceifincludes", "fetch.prune", "fetch.prunetags", "fetch.parallel", "fetch.output", "fetch.writecommitgraph", "fetch.showforcedupdates",
    "merge.ff", "merge.conflictstyle", "merge.renames", "merge.renamelimit", "merge.stat", "merge.log", "merge.autostash", "merge.verbosity", "merge.directoryrenames", "rerere.enabled", "rerere.autoupdate",
    "diff.algorithm", "diff.renames", "diff.renamelimit", "diff.colormoved", "diff.colormovedws", "diff.context", "diff.interhunkcontext", "diff.mnemonicprefix", "diff.noprefix", "diff.indentheuristic", "diff.submodule", "diff.wserrorhighlight", "diff.ignoresubmodules",
    "rebase.autosquash", "rebase.autostash", "rebase.updaterefs", "rebase.stat", "rebase.missingcommitscheck", "log.date", "log.decorate", "log.follow", "log.abbrevcommit", "log.showroot", "log.mailmap",
    "gc.auto", "gc.autopacklimit", "gc.autodetach", "gc.pruneexpire", "gc.reflogexpire", "gc.reflogexpireunreachable", "gc.worktreepruneexpire", "gc.packrefs", "gc.bigpackthreshold", "gc.writecommitgraph", "gc.cruftpacks", "gc.aggressivewindow", "gc.aggressivedepth",
    "maintenance.auto", "maintenance.strategy", "maintenance.*.enabled", "maintenance.*.schedule", "maintenance.*.auto", "http.postbuffer", "http.version", "http.lowspeedlimit", "http.lowspeedtime",
    "remote.*.url", "remote.*.fetch", "remote.*.tagopt", "remote.*.prune", "remote.*.prunetags", "remote.*.skipdefaultupdate", "remote.*.skipfetchall", "remote.*.followremotehead", "remote.*.gh-resolved",
    "submodule.*.url", "submodule.*.active", "submodule.*.branch", "submodule.*.ignore", "lfs.repositoryformatversion", "lfs.*.access", "lfs.*.locksverify",
    // Programs like VS Code write notes of their own below the name of a branch.
    "branch.*", "color.*", "pack.*", "index.*", "status.*", "i18n.*", "advice.*", "gui.*",
];
const YES_NO: &[&str] = &["true", "false", "yes", "no", "on", "off", "1", "0", ""];
fn harmless(name: &str, value: &str) -> bool {
    let (group, last) = (name.split('.').next().unwrap(), name.rsplit('.').next().unwrap());
    let middle = name.get(group.len() + 1..name.len() - last.len()).filter(|x| !x.is_empty()).map(|x| &x[..x.len() - 1]);
    let short = middle.map_or_else(|| name.to_string(), |_| format!("{group}.*.{last}"));
    let off = matches!(value.to_lowercase().as_str(), "false" | "no" | "off" | "0");
    match short.as_str() {
        // With another value than yes or no this is a program.
        "core.fsmonitor" => return YES_NO.contains(&value.to_lowercase().as_str()),
        "core.bare" | "core.sparsecheckout" | "core.sparsecheckoutcone" => return off,
        // Where fetched states are noted. Anywhere else they could take the place of the person's own ones.
        "remote.*.fetch" => return value.split_once(':').is_some_and(|(from, to)| from.trim_start_matches('+').starts_with("refs/") && (to.starts_with("refs/remotes/") || to.starts_with("refs/tags/"))),
        _ => {}
    }
    HARMLESS.contains(&short.as_str()) || HARMLESS.contains(&format!("{group}.*").as_str())
}
/// The name of a setting as it may be shown. The middle can be an address, and that can hold a password.
fn shown(name: &str) -> String {
    let (a, z) = (name.split('.').next().unwrap(), name.rsplit('.').next().unwrap());
    let middle = &name[a.len()..name.len() - z.len()];
    if middle.len() > 1 && middle.contains(['/', '@', ':']) { format!("{a}.….{z}") } else { name.chars().filter(|c| !c.is_control()).take(100).collect() }
}

// ---- Addresses
/// The parts of an address: how, who, where and what. Nothing if it is no address the app uses.
fn parts(url: &str) -> Option<(&'static str, &str, &str, &str)> {
    if url.len() > 1000 || url.chars().any(|c| c.is_whitespace() || c.is_control() || matches!(c, '\\' | '"' | '\'' | '`')) { return None }
    let low = url.to_ascii_lowercase();
    let (how, rest) = if low.starts_with("https://") { ("https", &url[8..]) } else if low.starts_with("ssh://") { ("ssh", &url[6..]) } else if url.contains("://") || url.contains("::") { return None } else {
        // name@place:path, the short form of ssh. A drive of Windows looks alike.
        let (host, path) = url.split_once(':')?;
        if host.contains('/') || !host.contains('@') { return None }
        let (who, host) = host.rsplit_once('@')?;
        return fine(who, host, path).then_some(("ssh", who, host, path));
    };
    let (host, path) = rest.split_once('/')?;
    let (who, host) = host.rsplit_once('@').unwrap_or(("", host));
    return fine(who, host, path).then_some((how, who, host, path));
    fn fine(who: &str, host: &str, path: &str) -> bool {
        let name = host.split_once(':').map_or(host, |(h, port)| if port.parse::<u16>().is_ok() { h } else { "" });
        !name.is_empty() && !name.starts_with(['-', '.']) && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.')) && !who.starts_with('-') && !path.trim_matches('/').is_empty() && !path.starts_with('-')
    }
}
/// An address the person has typed. Nothing in it may be a password, and what stands alone before the @ of a web address may be one as well.
pub fn address(url: &str) -> Done<String> {
    let url = url.trim();
    let Some((how, who, _, path)) = parts(url) else { return if TESTS && Path::new(url).is_absolute() { Ok(url.into()) } else { no("address") } };
    if path.contains(['?', '#', '@']) || (how == "https" && !who.is_empty()) || who.contains(':') { return no("secret") }
    Ok(url.into())
}
/// An address as it may be shown, without anything that could be a password.
fn label(url: &str) -> Option<String> {
    if TESTS && (Path::new(url).is_absolute() || url.starts_with("http://")) { return Some(crate::place::base(Path::new(url))) }
    let (_, _, host, path) = parts(url)?;
    let path = path.split(['?', '#']).next().unwrap().trim_matches('/');
    if path.contains('@') { return Some(host.into()) }
    Some(format!("{host}/{}", path.strip_suffix(".git").unwrap_or(path)))
}

// ---- Names
/// Files that LaTeX and its helpers write. What the folder already keeps of them stays in it.
const MADE: &[&str] = &["aux", "log", "toc", "lof", "lot", "lol", "loa", "out", "bbl", "bcf", "blg", "run.xml", "fls", "fdb_latexmk", "synctex", "synctex.gz", "synctex(busy)", "nav", "snm", "vrb", "idx", "ilg", "ind", "glo", "gls", "glg", "acn", "acr", "alg", "xdv", "dvi", "thm", "auxlock"];
fn made(name: &str, texts: &HashSet<String>) -> bool {
    let low = fold(name);
    MADE.iter().any(|x| low.strip_suffix(x).is_some_and(|y| y.ends_with('.') && y.len() > 1)) || low.strip_suffix(".pdf").is_some_and(|x| texts.contains(x))
}
/// Can this way from someone else be written inside the project? Never anything Git or a system would take for the folder of Git itself.
fn writable(name: &str) -> bool {
    name.split('/').all(|x| {
        let core: String = x.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_lowercase();
        let git = core == "git" && x.to_lowercase() != "git" || (core.starts_with("git") && core[3..].bytes().all(|b| b.is_ascii_digit()) && x.contains('~'));
        !x.trim().is_empty() && !matches!(x, "." | "..") && !git && !x.contains('\0') && x.len() <= 240 && crate::place::fit(x) == x && !unfinished(x) && !(WIN && x.contains('\\'))
    })
}
fn state_name(x: &str) -> bool { matches!(x.len(), 40 | 64) && x.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) }
/// A name or an address of a person, as it stands in the states.
pub fn person(x: &str) -> bool { let x = x.trim(); !x.is_empty() && x.len() <= 200 && !x.starts_with('-') && !x.chars().any(|c| c.is_control() || matches!(c, '<' | '>')) }

// ---- What the page gets
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Change { pub name: String, pub state: &'static str, #[serde(skip_serializing_if = "Option::is_none")] pub plus: Option<u32>, #[serde(skip_serializing_if = "Option::is_none")] pub minus: Option<u32> }
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Left { pub name: String, pub why: &'static str }
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Saved { pub id: String, pub at: i64, pub name: String, pub who: String }
/// A branch and the newest state in it. `there`: as it was on the other side when that was last looked at.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Tip { pub name: String, pub id: String, pub there: bool }
/// A state among all of them. `from`: the states it was made of. `there`: it is known to be on the other side. `files`: only what a search has looked at.
#[derive(Clone, Debug, Serialize)]
pub struct Past { #[serde(flatten)] pub saved: Saved, pub from: Vec<String>, pub there: bool, #[serde(skip_serializing_if = "Vec::is_empty")] pub files: Vec<Change> }
/// `ends`: where the next page has to begin again, so that nothing shifts when a state comes in between. `all`: how many there are, of those searched for.
#[derive(Debug, Serialize)]
pub struct Page { pub ends: Vec<String>, pub head: Option<String>, pub tips: Vec<Tip>, pub remote: bool, pub all: usize, pub states: Vec<Past> }
#[derive(Debug, Serialize)]
pub struct Shown {
    /// `none`: no Git here. `own`: the project has its own. `above`: it lies in a larger folder that has one.
    pub found: &'static str,
    pub on: bool,
    /// Why nothing can be changed right now. The list may still be there.
    pub no: Option<No>,
    pub changes: Vec<Change>,
    pub left: Vec<Left>,
    pub states: Vec<Saved>,
    pub remote: Option<String>,
    /// States only here, and states known to be only there.
    pub ahead: u32,
    pub behind: u32,
    /// The state of this branch that is known to be there.
    pub there: Option<String>,
    /// The newest state of this branch that is known to be there in any branch.
    pub near: Option<String>,
    /// The branch the folder is on, also while Git is off, and all branches here if they are known.
    pub branch: Option<String>,
    pub names: Option<Vec<String>>,
    pub who: Option<[String; 2]>,
    /// The person's Git wants signed states, which the app does not make.
    pub signs: bool,
}
#[derive(Debug, Serialize)]
pub struct Upload { pub to: String, pub head: String, pub first: bool, /** The branch over there, and whether it is a new one. */ pub branch: String, pub fresh: bool, /** Files of the app that no branch over there has had yet. */ pub news: Vec<String>, pub count: usize, pub files: Vec<String>, pub old: Vec<String>, pub who: Vec<String>, pub signs: bool }
/// A file both sides have changed. Nothing stands for a side on which it is gone.
#[derive(Debug, Serialize)]
pub struct Ask { pub name: String, pub base: Option<Entry>, pub mine: Option<Entry>, pub theirs: Option<Entry> }
#[derive(Debug, Serialize)]
pub struct News { pub token: String, /** States that come in. */ pub count: usize, pub files: Vec<Change>, pub asks: Vec<Ask> }
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Answer { pub name: String, pub pick: String, #[serde(default)] pub text: String }

// ---- What is written down before something takes several steps
/// `was` and `now` are the names under which Git keeps the exact contents. Nothing stands for no file.
#[derive(Clone, Debug, Deserialize, Serialize)]
struct Move { name: String, was: Option<String>, now: Option<String>, run: bool }
#[derive(Clone, Debug, Deserialize, Serialize)]
struct Job { id: String, branch: String, old: Option<String>, new: String, moves: Vec<Move> }

/// Mode and name of a file in a state.
type Item = (String, String);
struct Plan { head: Option<String>, theirs: String, ahead: bool, moves: Vec<(String, Option<Vec<u8>>, Option<Item>)>, asks: Vec<(Ask, Option<Vec<u8>>, Option<Item>)>, files: Vec<Change>, gone: Vec<String>, fit: HashMap<String, String>, count: usize, token: String }
/// The files with rules for the ends of lines, by their way.
type Rules = Vec<(String, Vec<u8>)>;
/// Way, how it was and how it is.
type Row = (String, Option<Item>, Option<Item>);
/// `gone`: files that only change upper and lower case, by the name both share. `all`: the exact contents.
struct Differ { changed: Vec<Row>, ours: HashMap<String, Item>, gone: HashMap<String, (String, Item)>, all: HashMap<String, Vec<u8>> }

/// The folder of a project and the Git that belongs to it.
pub struct Repo { dir: PathBuf, top: PathBuf, meta: PathBuf, before: String }
struct Seen { head: Option<String>, branch: Option<String>, changes: Vec<Change>, left: Vec<Left>, staged: Option<String>, torn: bool }
pub struct Git {
    program: Mutex<Option<PathBuf>>,
    own: PathBuf,
    home: PathBuf,
    /// Settings that were found harmless, by their contents. They are read anew every time, but only new ones are taken apart.
    fine: Mutex<HashMap<[u8; 32], Vec<(String, String)>>>,
    turn: Mutex<()>,
    halt: AtomicBool,
    /// What was there when the person last looked, by folder, with the address.
    looked: Mutex<HashMap<PathBuf, (String, BTreeSet<String>)>>,
    #[cfg(test)]
    pub steps: std::sync::atomic::AtomicUsize,
}
#[derive(Default)]
struct Call<'a> { input: Vec<u8>, index: Option<&'a Path>, net: bool, who: Option<&'a [String; 2]>, soft: bool }

impl Git {
    pub fn new(own: PathBuf, home: PathBuf) -> Self {
        Git { program: Mutex::default(), own, home, fine: Mutex::default(), turn: Mutex::default(), halt: AtomicBool::new(false), looked: Mutex::default(), #[cfg(test)] steps: usize::MAX.into() }
    }
    /// Ends what is loading up or down.
    pub fn stop(&self) { self.halt.store(true, SeqCst) }
    /// Where a check pretends that the app was ended by force.
    #[cfg(test)]
    fn step(&self) -> Done { if self.steps.fetch_sub(1, SeqCst) == 0 { no("crash") } else { Ok(()) } }
    #[cfg(not(test))]
    fn step(&self) -> Done { Ok(()) }

    // ---- The program
    /// Looks for the installed Git, and never where a project could have put one.
    fn program(&self) -> Done<PathBuf> {
        let mut known = self.program.lock().unwrap();
        if let Some(p) = known.as_ref().filter(|p| p.is_file()) { return Ok(p.clone()) }
        if sys::switch("BLATTWERK_NO_GIT").is_some() { return no("missing") }
        let p = places().into_iter().find(|p| p.is_absolute() && p.is_file()).ok_or(No { kind: "missing", what: String::new() })?;
        let out = bare(&p).arg("--version").current_dir(up(&p)).stdin(Stdio::null()).stderr(Stdio::null()).output()?;
        let said = String::from_utf8_lossy(&out.stdout).into_owned();
        let mut n = said.split_whitespace().nth(2).unwrap_or_default().split('.').map(|x| x.parse::<u32>().unwrap_or(0));
        // Older ones do not understand what keeps foreign settings away.
        if (n.next().unwrap_or(0), n.next().unwrap_or(0)) < (2, 31) { return no("old") }
        *known = Some(p.clone());
        Ok(p)
    }
    /// Everything Git gets to know of the outside. The settings below win over those of the person and of the folder.
    fn command(&self, args: &[&str], call: &Call) -> Done<std::process::Command> {
        let program = self.program()?;
        let mut c = bare(&program);
        for k in ["SSH_AUTH_SOCK", "XDG_CONFIG_HOME", "XDG_RUNTIME_DIR", "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR", "TMPDIR",
            "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "COMSPEC", "PATHEXT"] { if let Some(v) = std::env::var_os(k) { c.env(k, v); } }
        // Never a way that depends on the current folder: there a project could have put a program.
        let mut ways: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).filter(|x| x.is_absolute()).collect()).unwrap_or_default();
        if MAC { ways.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from)) }
        c.env("PATH", std::env::join_paths(ways).unwrap_or_default());
        c.env("HOME", &self.home).env("LC_ALL", "C").env("LANGUAGE", "C");
        let protocols = if TESTS { "https:ssh:file:http" } else { "https:ssh" };
        for (k, v) in [("GIT_TERMINAL_PROMPT", "0"), ("GCM_INTERACTIVE", "auto"), ("GIT_ALLOW_PROTOCOL", protocols), ("GIT_PROTOCOL_FROM_USER", "0"), ("GIT_LITERAL_PATHSPECS", "1"), ("GIT_NO_LAZY_FETCH", "1"), ("GIT_NO_REPLACE_OBJECTS", "1"), ("GIT_OPTIONAL_LOCKS", "0"), ("GIT_PAGER", "cat"), ("GIT_EDITOR", ":"), ("GIT_ATTR_NOSYSTEM", "1")] { c.env(k, v); }
        // The checks neither read nor change the settings of whoever runs them.
        if TESTS { c.env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_CONFIG_GLOBAL", self.home.join(".gitconfig")); }
        if let Some([name, mail]) = call.who { for x in ["AUTHOR", "COMMITTER"] { c.env(format!("GIT_{x}_NAME"), name).env(format!("GIT_{x}_EMAIL"), mail); } }
        if let Some(i) = call.index { c.env("GIT_INDEX_FILE", i); }
        let nowhere = self.own.join("no-hooks").to_string_lossy().into_owned();
        // Without the long paths Git for Windows leaves out what lies deep in folders, and hardly says so.
        let mut set: Vec<(String, &str)> = [("core.hooksPath", nowhere.as_str()), ("core.fsmonitor", "false"), ("core.quotePath", "false"), ("core.longPaths", "true"), ("core.fsync", "all"), ("commit.gpgSign", "false"), ("push.gpgSign", "false"), ("log.showSignature", "false"), ("gc.auto", "0"), ("maintenance.auto", "false"),
            ("submodule.recurse", "false"), ("fetch.recurseSubmodules", "false"), ("push.recurseSubmodules", "no"), ("transfer.bundleURI", "false"), ("fetch.writeCommitGraph", "false")].map(|(k, v)| (k.to_string(), v)).into();
        // A file of the folder can ask for one of the person's own filters, for example Git LFS. None of them runs.
        for f in self.filters(&program)? { for (k, v) in [("clean", ""), ("smudge", ""), ("process", ""), ("required", "false")] { set.push((format!("filter.{f}.{k}"), v)) } }
        c.env("GIT_CONFIG_COUNT", set.len().to_string());
        for (i, (k, v)) in set.iter().enumerate() { c.env(format!("GIT_CONFIG_KEY_{i}"), k).env(format!("GIT_CONFIG_VALUE_{i}"), v); }
        c.args(args).current_dir(up(&program)).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        // Without a terminal nothing can wait for an answer there, and all of it can be ended at once.
        #[cfg(unix)]
        // SAFETY: only this one call happens between the two processes.
        unsafe { std::os::unix::process::CommandExt::pre_exec(&mut c, || { libc::setsid(); Ok(()) }); }
        Ok(c)
    }
    /// The filters the person has set up for all folders. Those of the folder itself are not harmless, so there are none.
    fn filters(&self, program: &Path) -> Done<BTreeSet<String>> {
        let mut c = bare(program);
        for k in ["XDG_CONFIG_HOME", "PROGRAMDATA", "PROGRAMFILES"] { if let Some(v) = std::env::var_os(k) { c.env(k, v); } }
        if TESTS { c.env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_CONFIG_GLOBAL", self.home.join(".gitconfig")); }
        // A folder that is not there: the settings of none are read.
        let out = c.env("HOME", &self.home).env("GIT_DIR", self.own.join("none")).args(["config", "--name-only", "-z", "--get-regexp", "^filter\\."]).current_dir(up(program)).stdin(Stdio::null()).stderr(Stdio::null()).output()?;
        Ok(String::from_utf8_lossy(&out.stdout).split('\0').filter_map(|x| Some(x.strip_prefix("filter.")?.rsplit_once('.')?.0.to_string())).collect())
    }
    /// Runs Git once. Before that the folder is checked, every time.
    fn call(&self, r: &Repo, args: &[&str], call: Call) -> Done<Vec<u8>> {
        self.check(r)?;
        let mut c = self.command(args, &call)?;
        c.env("GIT_DIR", &r.meta).env("GIT_WORK_TREE", &r.top).current_dir(&r.top);
        let (ok, out, mut said) = self.run(c, call.input, call.net)?;
        // What was refused when sending stands in the answer itself.
        if call.net { said += &String::from_utf8_lossy(&out) }
        if ok || call.soft { Ok(out) } else { Err(reason(&said)) }
    }
    fn git(&self, r: &Repo, args: &[&str]) -> Done<Vec<u8>> { self.call(r, args, Call::default()) }
    fn run(&self, mut c: std::process::Command, input: Vec<u8>, net: bool) -> Done<(bool, Vec<u8>, String)> {
        let mut child = c.spawn()?;
        let mut into = child.stdin.take().unwrap();
        // It may end without reading all of it.
        std::thread::spawn(move || { let _ = into.write_all(&input); });
        fn all(mut x: impl Read + Send + 'static) -> std::thread::JoinHandle<Vec<u8>> { std::thread::spawn(move || { let mut out = vec![]; let _ = x.read_to_end(&mut out); out }) }
        let (out, said) = (all(child.stdout.take().unwrap()), all(child.stderr.take().unwrap()));
        // shortcut: what does not load gets ten minutes, more than any project of texts needs; raise it when someone keeps many gigabytes.
        let (began, mut pause) = (Instant::now(), 1);
        let done = loop {
            if let Some(s) = child.try_wait()? { break s }
            if net && self.halt.load(SeqCst) { end(&mut child); return no("stopped") }
            if !net && began.elapsed() > Duration::from_secs(600) { end(&mut child); return no("slow") }
            std::thread::sleep(Duration::from_millis(pause));
            pause = (pause * 2).min(50);
        };
        Ok((done.success(), out.join().unwrap_or_default(), String::from_utf8_lossy(&said.join().unwrap_or_default()).into_owned()))
    }

    // ---- The folder
    /// Finds the Git of a project: its own, or that of a larger folder. The home folder and what is above it do not count.
    pub fn find(&self, dir: &Path) -> Option<Repo> {
        let mut top = dir.to_path_buf();
        loop {
            if alike(&top, &self.home) { return None }
            let meta = top.join(".git");
            if look(&meta).is_ok() {
                let before: String = dir.strip_prefix(&top).ok()?.components().map(|c| format!("{}/", c.as_os_str().to_string_lossy())).collect();
                return Some(Repo { dir: dir.into(), meta, before, top });
            }
            if !top.pop() { return None }
        }
    }
    /// Nothing here may start a program or lead out of the folder.
    fn check(&self, r: &Repo) -> Done<Vec<(String, String)>> {
        let meta = &r.meta;
        // A file or a link in place of the folder leads somewhere else.
        if !look(meta)?.is_dir() { return no("elsewhere") }
        let plain = |p: &Path| look(p).map_or(true, |m| m.is_file() || m.is_dir());
        for x in ["HEAD", "config", "config.worktree", "index", "packed-refs", "objects", "refs", "logs", "info"] { if !plain(&meta.join(x)) { return no("elsewhere") } }
        for x in ["commondir", "objects/info/alternates", "objects/info/http-alternates"] { if look(&meta.join(x)).is_ok() { return no("elsewhere") } }
        if look(&meta.join("shallow")).is_ok() { return no("partial") }
        if look(&meta.join("reftable")).is_ok() { return about("setting", "extensions.refstorage") }
        let mut left = vec![(meta.join("refs"), 0), (meta.join("logs"), 0), (meta.join("info"), 0), (meta.join("objects"), 9)];
        while let Some((d, depth)) = left.pop() {
            for x in fs::read_dir(&d).into_iter().flatten().flatten() {
                let kind = x.file_type()?;
                if !kind.is_dir() && !kind.is_file() { return no("elsewhere") }
                if kind.is_dir() && depth < 9 { left.push((x.path(), depth + 1)) }
            }
        }
        let mut all = vec![];
        for x in ["config", "config.worktree"] {
            let raw = match sys::open(&meta.join(x), OpenOptions::new().read(true)) { Err(e) if e.kind() == ErrorKind::NotFound => continue, f => { let mut raw = vec![]; f?.take(1 << 20).read_to_end(&mut raw)?; raw } };
            let mark: [u8; 32] = Sha256::digest(&raw).into();
            let known = self.fine.lock().unwrap().get(&mark).cloned();
            let list = match known { Some(l) => l, None => { let l = self.settings(raw)?; self.fine.lock().unwrap().insert(mark, l.clone()); l } };
            all.extend(list);
        }
        Ok(all)
    }
    /// Has Git take the settings apart, so that both understand the same. It gets them as mere text and looks into no folder.
    fn settings(&self, raw: Vec<u8>) -> Done<Vec<(String, String)>> {
        let program = self.program()?;
        let mut c = bare(&program);
        c.env("HOME", &self.own).env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_DIR", self.own.join("none")).args(["config", "--file", "-", "--no-includes", "--list", "-z"]).current_dir(up(&program)).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let (ok, out, _) = self.run(c, raw, false)?;
        if !ok { return about("setting", "config") }
        let text = String::from_utf8(out).map_err(|_| No { kind: "setting", what: "config".into() })?;
        text.split('\0').filter(|x| !x.is_empty()).map(|x| {
            let (name, value) = x.split_once('\n').unwrap_or((x, ""));
            if harmless(name, value) { Ok((name.to_string(), value.to_string())) } else { about("setting", &shown(name)) }
        }).collect()
    }
    /// Makes the project a Git of its own, in one step.
    pub fn begin(&self, dir: &Path) -> Done {
        let _one = self.turn.lock().unwrap();
        if self.find(dir).is_some() { return Ok(()) }
        self.clean(dir);
        let half = dir.join(format!(".blattwerk-{}", uuid::Uuid::new_v4()));
        let made = (|| -> Done {
            fs::create_dir(&half)?;
            let mut c = self.command(&["init", "--quiet", "--template="], &Call::default())?;
            c.env("GIT_CONFIG_NOSYSTEM", "1").current_dir(&half);
            if !self.run(c, vec![], false)?.0 { return no("other") }
            fs::write(half.join(".git/HEAD"), "ref: refs/heads/main\n")?;
            self.step()?;
            let r = Repo { dir: dir.into(), top: half.clone(), meta: half.join(".git"), before: String::new() };
            self.check(&r)?;
            sys::place(&r.meta, &dir.join(".git"))?;
            Ok(())
        })();
        if !crashed(&made) { let _ = sys::clear(&half); }
        made
    }
    /// What a crash has left behind. Nothing else has such names.
    fn clean(&self, dir: &Path) { for d in fs::read_dir(dir).into_iter().flatten().flatten() { if unfinished(&d.file_name().to_string_lossy()) && d.file_type().is_ok_and(|t| t.is_dir()) { let _ = sys::clear(&d.path()); } } }

    // ---- Looking
    /// What has changed since the last state, only inside the project.
    fn seen(&self, r: &Repo) -> Done<Seen> {
        let mut args = vec!["status", "--porcelain=v2", "--branch", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=all"];
        if !r.before.is_empty() { args.extend(["--", &r.before]) }
        let out = self.git(r, &args)?;
        let mut s = Seen { head: None, branch: None, changes: vec![], left: vec![], staged: None, torn: false };
        let texts: HashSet<String> = tex_files(&r.dir);
        let (mut found, mut staged): (BTreeMap<String, &'static str>, Vec<String>) = Default::default();
        for line in out.split(|b| *b == 0).filter(|x| !x.is_empty()) {
            let Ok(line) = std::str::from_utf8(line) else { continue };
            if let Some(x) = line.strip_prefix("# branch.oid ") { s.head = state_name(x).then(|| x.into()); continue }
            if let Some(x) = line.strip_prefix("# branch.head ") { s.branch = (x != "(detached)").then(|| x.into()); continue }
            if line.starts_with('#') { continue }
            if line.starts_with("u ") { s.torn = true; continue }
            let (kind, name) = if let Some(x) = line.strip_prefix("? ") {
                let Some(x) = x.strip_prefix(&r.before) else { continue };
                // A folder at the end is another Git inside this one.
                let shut = x.split('/').rev().skip(1).any(|p| p.starts_with('.'));
                if x.ends_with('/') || shut || hidden(x.rsplit('/').next().unwrap()) || made(x, &texts) { continue }
                ("new", x)
            } else {
                let f: Vec<&str> = line.splitn(9, ' ').collect();
                let [_, xy, _, _, _, now, was, _, x] = f[..] else { continue };
                let Some(x) = x.strip_prefix(&r.before) else { continue };
                // Something else than the file on the disk was made ready in another program.
                if xy.starts_with(|c| c != '.') && !xy.ends_with('.') { staged.push(x.into()) }
                (if was.bytes().all(|b| b == b'0') { "new" } else if now == "000000" { "gone" } else { "changed" }, x)
            };
            if found.insert(name.into(), kind).is_some() { staged.push(name.into()) }
        }
        let stay: Vec<&String> = found.iter().filter(|(_, k)| **k != "gone").map(|x| x.0).collect();
        let filtered = self.filtered(r, &stay, None)?;
        // Without its program such a file always seems to differ from what was made ready. It is not saved here anyway, so nothing of it can get lost.
        s.staged = staged.into_iter().find(|x| !filtered.contains(x));
        for (name, state) in found {
            let why = if state == "gone" { None } else {
                match look(&r.dir.join(&name)) { Ok(m) if !m.is_file() => Some("link"), Ok(m) if m.len() > BIG => Some("big"), _ => filtered.contains(&name).then_some("filter") }
            };
            match why { Some(why) => s.left.push(Left { name, why }), None => s.changes.push(Change { name, state, plus: None, minus: None }) }
        }
        Ok(s)
    }
    /// Files that belong to an additional program, for example Git LFS or one that encrypts. Without it they would be saved in a wrong form. `index`: asks what another list of files says about them.
    fn filtered(&self, r: &Repo, names: &[&String], index: Option<&Path>) -> Done<HashSet<String>> {
        if names.is_empty() { return Ok(HashSet::new()) }
        let input: Vec<u8> = names.iter().flat_map(|n| format!("{}{n}\0", r.before).into_bytes()).collect();
        let out = self.call(r, if index.is_some() { &["check-attr", "--cached", "-z", "--stdin", "filter"] } else { &["check-attr", "-z", "--stdin", "filter"] }, Call { input, index, ..Call::default() })?;
        let all: Vec<_> = out.split(|b| *b == 0).map(String::from_utf8_lossy).collect();
        Ok(all.chunks_exact(3).filter(|x| !matches!(&*x[2], "unspecified" | "unset")).filter_map(|x| Some(x[0].strip_prefix(&r.before)?.to_string())).collect())
    }
    /// How many files have changed, for the overview.
    pub fn count(&self, dir: &Path) -> Option<usize> { let r = self.find(dir)?; let _one = self.turn.lock().unwrap(); Some(self.seen(&r).ok()?.changes.len()) }
    pub fn show(&self, dir: &Path, on: bool) -> Shown {
        let mut out = Shown { found: "none", on, no: None, changes: vec![], left: vec![], states: vec![], remote: None, ahead: 0, behind: 0, there: None, near: None, branch: None, names: None, who: None, signs: false };
        let r = self.find(dir);
        if let Some(r) = &r { out.found = if r.before.is_empty() { "own" } else { "above" }; out.branch = on_branch(r) }
        if let Err(e) = self.program() { out.no = Some(e); return out }
        let Some(r) = r.filter(|_| on) else { return out };
        let _one = self.turn.lock().unwrap();
        out.no = self.fill(&r, &mut out).err();
        out
    }
    fn fill(&self, r: &Repo, out: &mut Shown) -> Done {
        let s = self.seen(r)?;
        (out.changes, out.left) = (s.changes.clone(), s.left.clone());
        self.lines(r, &s, &mut out.changes)?;
        (out.who, out.signs) = (self.who(r)?, self.signs(r)?);
        if s.head.is_some() {
            let mut args = vec!["log", "-z", "--max-count=30", SAVED, "HEAD"];
            if !r.before.is_empty() { args.extend(["--", &r.before]) }
            out.states = saved(&self.git(r, &args)?);
        }
        out.names = Some(self.branch_list(r, "refs/heads/")?.into_iter().map(|b| b.name).collect());
        if r.before.is_empty() {
            if let Some((name, url)) = self.remote(r, s.branch.as_deref())? {
                out.remote = Some(label(&url).unwrap_or_default());
                if let (Some(b), Some(_)) = (&s.branch, &s.head) {
                    let theirs = self.theirs(r, &name, b)?;
                    out.ahead = self.ahead(r, "HEAD", &name, theirs.as_deref())?;
                    if let Some(t) = &theirs { out.behind = self.many(r, &[t, "^HEAD"])? }
                    out.near = match &theirs { Some(t) => Some(t.clone()), None if out.ahead == 0 => s.head.clone(), None => String::from_utf8_lossy(&self.git(r, &["rev-list", "--boundary", "HEAD", "--not", &format!("--remotes={name}")])?).lines().find_map(|x| x.strip_prefix('-')).map(Into::into) };
                    out.there = theirs;
                }
            }
        }
        self.calm(r, &s)
    }
    fn many(&self, r: &Repo, args: &[&str]) -> Done<u32> { Ok(String::from_utf8_lossy(&self.git(r, &[&["rev-list", "--count"], args].concat())?).trim().parse().unwrap_or(0)) }
    /// How many states are not there yet. A branch that is new there only brings what no other branch there has.
    fn ahead(&self, r: &Repo, state: &str, remote: &str, theirs: Option<&str>) -> Done<u32> { match theirs { Some(t) => self.many(r, &[state, &format!("^{t}")]), None => self.many(r, &[state, "--not", &format!("--remotes={remote}")]) } }
    /// May something be changed here now? Not while another program is at work or something was left open.
    fn calm(&self, r: &Repo, s: &Seen) -> Done {
        if s.torn || ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "rebase-merge", "rebase-apply", "sequencer"].iter().any(|x| look(&r.meta.join(x)).is_ok()) { return no("open") }
        let Some(b) = &s.branch else { return no("branch") };
        // Others only take a moment. What stays longer may be left over, but only its owner can know.
        let held = || [String::from("index.lock"), "HEAD.lock".into(), "config.lock".into(), "packed-refs.lock".into(), format!("refs/heads/{b}.lock")].into_iter().find(|x| look(&r.meta.join(x)).is_ok());
        for _ in 0..20 { if held().is_none() { break } std::thread::sleep(Duration::from_millis(100)) }
        if let Some(x) = held() { return about("busy", &format!(".git/{x}")) }
        if let Some(x) = &s.staged { return about("staged", x) }
        Ok(())
    }
    /// Counts the lines that came and went.
    fn lines(&self, r: &Repo, s: &Seen, all: &mut [Change]) -> Done {
        let mut known: HashMap<String, (Option<u32>, Option<u32>)> = HashMap::new();
        if s.head.is_some() && !all.is_empty() {
            let mut args = vec!["diff", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", "HEAD"];
            if !r.before.is_empty() { args.extend(["--", &r.before]) }
            for x in String::from_utf8_lossy(&self.git(r, &args)?).split('\0') {
                let f: Vec<&str> = x.splitn(3, '\t').collect();
                if let [a, b, n] = f[..] { if let Some(n) = n.strip_prefix(&r.before) { known.insert(n.into(), (a.parse().ok(), b.parse().ok())); } }
            }
        }
        for c in all {
            (c.plus, c.minus) = known.get(&c.name).copied().unwrap_or_default();
            if c.plus.is_some() || c.state != "new" { continue }
            let path = r.dir.join(&c.name);
            if look(&path).is_ok_and(|m| m.is_file() && m.len() < 1 << 20) {
                let f = decode(&c.name, crate::disk::read(&path)?.0).0;
                if f.data.is_none() { (c.plus, c.minus) = (Some(f.content.lines().count() as u32), Some(0)) }
            }
        }
        Ok(())
    }
    fn one(&self, r: &Repo, args: &[&str]) -> Done<Option<String>> { let out = self.call(r, args, Call { soft: true, ..Call::default() })?; Ok(Some(String::from_utf8_lossy(&out).trim().to_string()).filter(|x| !x.is_empty())) }
    fn who(&self, r: &Repo) -> Done<Option<[String; 2]>> { Ok(self.one(r, &["config", "--get", "user.name"])?.zip(self.one(r, &["config", "--get", "user.email"])?).map(|(a, b)| [a, b]).filter(|x| x.iter().all(|y| person(y)))) }
    /// Would the person's Git sign states? Asked without the settings that switch it off.
    fn signs(&self, r: &Repo) -> Done<bool> {
        self.check(r)?;
        let mut c = self.command(&["config", "--type=bool", "--get", "commit.gpgsign"], &Call::default())?;
        c.env("GIT_CONFIG_COUNT", "0").env("GIT_DIR", &r.meta).current_dir(&r.top);
        Ok(self.run(c, vec![], false)?.1.starts_with(b"true"))
    }
    /// The place states are sent to, with its real address: the person's Git may have rules that change it.
    fn remote(&self, r: &Repo, branch: Option<&str>) -> Done<Option<(String, String)>> {
        let all = self.check(r)?;
        let names: BTreeSet<&str> = all.iter().filter_map(|(k, _)| k.strip_prefix("remote.")?.strip_suffix(".url")).filter(|n| !n.is_empty() && !n.starts_with(['-', '.']) && n.chars().all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))).collect();
        let wanted = branch.and_then(|b| all.iter().rev().find(|(k, _)| *k == format!("branch.{b}.remote"))).map(|x| x.1.as_str());
        let Some(name) = wanted.filter(|w| names.contains(w)).or(names.get("origin").copied()).or(names.first().copied()) else { return Ok(None) };
        let url = self.one(r, &["remote", "get-url", "--push", name])?.unwrap_or_default();
        Ok(Some((name.into(), url)))
    }
    /// The branch over there that belongs to this one. Nothing for one that was begun here and never sent: the same name there is then only a coincidence.
    fn partner(&self, r: &Repo, branch: &str) -> Done<Option<String>> {
        let all = self.check(r)?;
        let get = |k: &str| all.iter().rev().find(|(x, _)| *x == format!("branch.{branch}.{k}")).map(|x| x.1.as_str());
        let Some(m) = get("merge") else { return Ok(get(NEW).is_none().then(|| branch.into())) };
        let goal = m.strip_prefix("refs/heads/").filter(|x| !x.starts_with('-') && !x.contains([':', '*', '+']) && get("remote") != Some("."));
        // Git can write down for a new branch where the one goes that it was begun from. That stays with the branch of this name.
        Ok(match goal { Some(g) if g != branch && self.at(r, &format!("refs/heads/{g}"))?.is_some() => None, g => g.map(Into::into) })
    }
    fn at(&self, r: &Repo, name: &str) -> Done<Option<String>> { Ok(self.one(r, &["rev-parse", "--verify", "--quiet", "--end-of-options", &format!("{name}^{{commit}}")])?.filter(|x| state_name(x))) }
    fn theirs(&self, r: &Repo, remote: &str, branch: &str) -> Done<Option<String>> { match self.partner(r, branch)? { Some(p) => self.at(r, &format!("refs/remotes/{remote}/{p}")), None => Ok(None) } }

    // ---- Earlier states
    /// What differs between a state and the one before it, or between a state and now.
    pub fn rows(&self, dir: &Path, state: &str, now: bool) -> Done<Vec<Change>> {
        let r = self.find(dir).ok_or(No { kind: "other", what: String::new() })?;
        if !state_name(state) { return no("other") }
        let _one = self.turn.lock().unwrap();
        let before = if now { None } else { self.one(&r, &["rev-parse", "--verify", "--quiet", &format!("{state}^1")])?.filter(|x| state_name(x)) };
        let nothing = self.nothing(&r)?;
        let mut args = if now { vec!["diff", "--raw", "--no-abbrev", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", state] } else { vec!["diff-tree", "-r", "-z", "--no-renames", before.as_deref().unwrap_or(&nothing), state] };
        if !r.before.is_empty() { args.extend(["--", &r.before]) }
        let mut out: Vec<Change> = raw(&self.git(&r, &args)?).into_iter().filter(|(_, a, b)| [a, b].iter().all(|x| x.as_ref().is_none_or(|x| x.0.starts_with("100")))).filter_map(|(n, a, b)| Some(Change { name: n.strip_prefix(&r.before)?.into(), state: if a.is_none() { "new" } else if b.is_none() { "gone" } else { "changed" }, plus: None, minus: None })).collect();
        // Files no state knows yet are missing in what Git says about now.
        if now { for c in self.seen(&r)?.changes.into_iter().filter(|c| c.state == "new") { if !out.iter().any(|x| x.name == c.name) { out.push(c) } } }
        Ok(out)
    }
    /// A file as it was in a state.
    /// `before`: as it was one state earlier.
    pub fn file(&self, dir: &Path, state: &str, before: bool, name: &str) -> Done<Entry> {
        let r = self.find(dir).ok_or(No { kind: "other", what: String::new() })?;
        if !state_name(state) || !writable(name) { return no("other") }
        let _one = self.turn.lock().unwrap();
        Ok(decode(name, self.git(&r, &["cat-file", "blob", &format!("{state}{}:{}{name}", if before { "^1" } else { "" }, r.before)])?).0)
    }
    /// All states of all branches this computer knows, newest first, one page at a time. Nothing is loaded from anywhere.
    /// `ends`: those of the first page, or none for that one. `find`: only states with this in their note, name or files.
    pub fn past(&self, dir: &Path, ends: Vec<String>, skip: usize, find: &str) -> Done<Page> {
        const PAGE: usize = 200;
        let r = self.find(dir).ok_or(No { kind: "other", what: String::new() })?;
        if !ends.iter().all(|x| state_name(x)) { return no("other") }
        let _one = self.turn.lock().unwrap();
        let below = |args: &[&'static str]| -> Vec<String> { let mut a: Vec<String> = args.iter().map(|x| x.to_string()).collect(); if !r.before.is_empty() { a.extend(["--".into(), r.before.clone()]) } a };
        let ask = |args: Vec<String>, input: &[String]| self.call(&r, &args.iter().map(String::as_str).collect::<Vec<_>>(), Call { input: input.iter().flat_map(|x| format!("{x}\n").into_bytes()).collect(), ..Call::default() });
        let mut out = Page { ends, head: None, tips: vec![], remote: false, all: 0, states: vec![] };
        // Only the place states are sent to counts as the other side. Others are shown under their whole name.
        let branch = self.one(&r, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
        let far = self.remote(&r, branch.as_deref())?.map(|x| format!("refs/remotes/{}/", x.0));
        out.remote = far.is_some();
        for x in String::from_utf8_lossy(&self.git(&r, &["for-each-ref", "--format=%(objecttype)%00%(symref)%00%(objectname)%00%(refname)", "refs/heads", "refs/remotes"])?).lines() {
            let ["commit", "", id, name] = x.split('\0').collect::<Vec<_>>()[..] else { continue };
            let there = far.as_deref().and_then(|f| name.strip_prefix(f));
            if let Some(n) = there.or(name.strip_prefix("refs/heads/")).or(name.strip_prefix("refs/remotes/")) { out.tips.push(Tip { name: n.into(), id: id.into(), there: there.is_some() }) }
        }
        let head = self.one(&r, &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])?.filter(|x| state_name(x));
        if out.ends.is_empty() { out.ends = out.tips.iter().map(|t| t.id.clone()).chain(head.clone()).collect::<BTreeSet<_>>().into_iter().collect() }
        if out.ends.is_empty() { return Ok(out) }
        let known: Vec<&Tip> = out.tips.iter().filter(|t| t.there).collect();
        // Without anything known over there, everything is only here.
        let here: Option<HashSet<String>> = if known.is_empty() { None } else {
            let input: Vec<String> = out.ends.iter().cloned().chain(known.iter().map(|t| format!("^{}", t.id))).collect();
            Some(String::from_utf8_lossy(&ask(vec!["rev-list".into(), "--stdin".into()], &input)?).lines().map(Into::into).collect())
        };
        // In a larger folder the newest state of a branch may have nothing to do with the project. Then the one before it counts that does.
        // shortcut: asks once for each branch; ask for all at once when someone has more than some dozens in such a folder.
        out.head = head;
        if !r.before.is_empty() {
            let near = |id: &str| -> Done<Option<String>> { Ok(Some(String::from_utf8_lossy(&self.git(&r, &["rev-list", "--max-count=1", id, "--", &r.before])?).trim().to_string()).filter(|x| state_name(x))) };
            if let Some(h) = out.head.take() { out.head = near(&h)? }
            let mut tips = vec![];
            for t in out.tips.drain(..) { if let Some(id) = near(&t.id)? { tips.push(Tip { id, ..t }) } }
            out.tips = tips;
        }
        let (find, page) = (fold(find.trim()), [format!("--skip={skip}"), format!("--max-count={PAGE}")]);
        // `--parents`: where states are left out, those around them are joined.
        let mut args = below(&["log", "--stdin", "--date-order", "--parents", "--no-follow", "--root", "-z", "--format=%x1e%H%x1f%P%x1f%ct%x1f%an%x1f%s"]);
        if find.is_empty() {
            out.all = String::from_utf8_lossy(&ask(below(&["rev-list", "--stdin", "--count", "--parents"]), &out.ends)?).trim().parse().unwrap_or(0);
            args.splice(1..1, page);
        } else { args.splice(1..1, ["--name-status", "--no-renames", "--diff-merges=first-parent", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all"].map(String::from)); }
        let text = ask(args, &out.ends)?;
        let mut parts = text.split(|b| *b == 0).map(String::from_utf8_lossy);
        while let Some(x) = parts.next() {
            let x = x.trim_start_matches('\n');
            if let Some(x) = x.strip_prefix('\x1e') {
                let f: Vec<&str> = x.splitn(5, '\x1f').collect();
                let [id, from, at, who, name] = f[..] else { continue };
                out.states.push(Past { saved: Saved { id: id.into(), at: at.parse::<i64>().unwrap_or(0) * 1000, name: name.into(), who: who.into() }, from: from.split(' ').filter(|x| !x.is_empty()).map(Into::into).collect(), there: here.as_ref().is_some_and(|h| !h.contains(id)), files: vec![] });
            } else if !x.is_empty() {
                let (Some(name), Some(s)) = (parts.next(), out.states.last_mut()) else { continue };
                if let Some(n) = name.strip_prefix(&r.before) { s.files.push(Change { name: n.into(), state: match x { "A" => "new", "D" => "gone", _ => "changed" }, plus: None, minus: None }) }
            }
        }
        if !find.is_empty() {
            let hit = |x: &str| fold(x).contains(&find);
            out.states.retain(|s| hit(&s.saved.name) || hit(&s.saved.who) || s.files.iter().any(|f| hit(&f.name)));
            out.all = out.states.len();
            out.states = out.states.into_iter().skip(skip).take(PAGE).collect();
            // Only a few are shown, and first those that were looked for.
            for s in &mut out.states { s.files.sort_by_key(|f| !hit(&f.name)); s.files.truncate(5) }
        }
        Ok(out)
    }
    fn nothing(&self, r: &Repo) -> Done<String> { Ok(String::from_utf8_lossy(&self.call(r, &["hash-object", "-t", "tree", "--stdin"], Call::default())?).trim().into()) }

    // ---- Saving
    /// Remembers the person for this project alone.
    pub fn name(&self, dir: &Path, name: &str, mail: &str) -> Done {
        let r = self.find(dir).ok_or(No { kind: "other", what: String::new() })?;
        if !person(name) || !person(mail) || !mail.contains('@') { return no("who") }
        let _one = self.turn.lock().unwrap();
        for (k, v) in [("user.name", name), ("user.email", mail)] { self.git(&r, &["config", "--local", "--replace-all", k, v.trim()])?; }
        Ok(())
    }
    /// Keeps everything that has changed as a new state. The disk is only read.
    pub fn save(&self, id: &str, disk: &Mutex<Disk>, note: &str) -> Done {
        let note = note.trim();
        if note.is_empty() || note.len() > 5000 || note.contains('\0') { return no("other") }
        // Always in this order, so that nobody waits for the other.
        let (_one, disk) = (self.turn.lock().unwrap(), &mut *disk.lock().unwrap());
        let r = disk.folder_of(id).and_then(|d| self.find(&d)).ok_or(No { kind: "away", what: String::new() })?;
        self.finish(id, disk, &r)?;
        let s = self.seen(&r)?;
        self.calm(&r, &s)?;
        if s.changes.is_empty() { return no("nothing") }
        let Some(who) = self.who(&r)? else { return no("who") };
        self.with_index(|index| {
            self.fresh(&r, index, s.head.as_deref())?;
            // What goes makes room first: a file can take the place of a folder, and the other way round.
            for (gone, how) in [(true, "--force-remove"), (false, "--add")] {
                let input: Vec<u8> = s.changes.iter().filter(|c| (c.state == "gone") == gone).flat_map(|c| format!("{}{}\0", r.before, c.name).into_bytes()).collect();
                if input.is_empty() { continue }
                self.call(&r, &["update-index", how, "-z", "--stdin"], Call { input, index: Some(index), ..Call::default() })?;
            }
            self.step()?;
            let tree = self.tree(&r, index)?;
            let new = self.commit(&r, &tree, s.head.iter().map(String::as_str), note, &who)?;
            self.carry(disk, &r, Job { id: id.into(), branch: s.branch.clone().unwrap(), old: s.head.clone(), new, moves: vec![] })
        })
    }
    /// A list of files that nobody else sees. That of the person stays as it is.
    fn with_index<T>(&self, job: impl FnOnce(&Path) -> Done<T>) -> Done<T> {
        fs::create_dir_all(&self.own)?;
        let index = self.own.join(format!("index-{}", uuid::Uuid::new_v4()));
        let done = job(&index);
        let _ = fs::remove_file(&index);
        done
    }
    fn fresh(&self, r: &Repo, index: &Path, head: Option<&str>) -> Done { self.call(r, &["read-tree", head.unwrap_or("--empty")], Call { index: Some(index), ..Call::default() }).map(|_| ()) }
    fn text(out: Vec<u8>) -> Done<String> { let x = String::from_utf8_lossy(&out).trim().to_string(); if state_name(&x) { Ok(x) } else { no("other") } }
    fn tree(&self, r: &Repo, index: &Path) -> Done<String> { Self::text(self.call(r, &["write-tree"], Call { index: Some(index), ..Call::default() })?) }
    fn commit<'a>(&self, r: &Repo, tree: &str, parents: impl Iterator<Item = &'a str>, note: &str, who: &[String; 2]) -> Done<String> {
        let mut args = vec!["commit-tree", tree, "-F", "-"];
        for p in parents { args.extend(["-p", p]) }
        Self::text(self.call(r, &args, Call { input: note.into(), who: Some(who), ..Call::default() })?)
    }
    fn keep(&self, r: &Repo, raw: &[u8]) -> Done<String> { Self::text(self.call(r, &["hash-object", "-w", "--no-filters", "--stdin"], Call { input: raw.into(), ..Call::default() })?) }

    // ---- Several steps that belong together
    fn paper(&self, id: &str) -> PathBuf { self.own.join(format!("{}.json", key(id))) }
    /// Writes down what is to be done, and does it.
    fn carry(&self, disk: &mut Disk, r: &Repo, job: Job) -> Done {
        self.step()?;
        put_whole(&self.paper(&job.id), &serde_json::to_vec(&job).map_err(std::io::Error::from)?)?;
        self.step()?;
        self.go(disk, r, &job)
    }
    /// Does what is written down, or the rest of it. A file that is neither as before nor as wanted is left alone.
    fn go(&self, disk: &mut Disk, r: &Repo, job: &Job) -> Done {
        let branch = format!("refs/heads/{}", job.branch);
        let here = self.one(r, &["symbolic-ref", "--quiet", "HEAD"])?.as_deref() == Some(&branch);
        let at = self.one(r, &["rev-parse", "--verify", "--quiet", "--end-of-options", &branch])?;
        let paper = self.paper(&job.id);
        let forth = here && (at == job.old || at.as_ref() == Some(&job.new));
        let all = self.contents(r, job.moves.iter().flat_map(|m| [&m.was, &m.now]).flatten())?;
        let write = |disk: &mut Disk, forth: bool| self.write(disk, r, &job.moves, &all, forth, true);
        // Someone else has gone on in the meantime: then this never happened.
        if !forth { write(disk, false)?; fs::remove_file(paper)?; return Ok(()) }
        // The state comes after all files, so if it is there, they were as well.
        let done = if at.as_ref() == Some(&job.new) { Ok(()) } else { write(disk, true) }.and_then(|()| {
            self.step()?;
            if at == job.old { let none = "0".repeat(job.new.len()); self.git(r, &["update-ref", "-m", "Blattwerk", &branch, &job.new, job.old.as_deref().unwrap_or(&none)])?; }
            Ok(())
        });
        if let Err(e) = done {
            if e.kind != "crash" && write(disk, false).is_ok() { fs::remove_file(paper)?; }
            return Err(e);
        }
        self.step()?;
        // From here on the state exists. If the list of the person's other programs can not follow now, it does the next time.
        if self.follow(r, job.old.as_deref(), &job.new).is_ok() { self.step()?; fs::remove_file(paper)?; }
        Ok(())
    }
    /// Turns all files into how they shall be, or back. `trash`: what goes is not surely in a state, so it goes to the trash.
    fn write(&self, disk: &mut Disk, r: &Repo, moves: &[Move], all: &HashMap<String, Vec<u8>>, forth: bool, trash: bool) -> Done {
        // Back in the opposite order, because what went had made room.
        let order: Vec<&Move> = if forth { moves.iter().collect() } else { moves.iter().rev().collect() };
        for m in order {
            self.step()?;
            let [was, now] = [&m.was, &m.now].map(|x| x.as_ref().map(|x| all[x].as_slice()));
            let (was, now) = if forth { (was, now) } else { (now, was) };
            // Someone has written in it a moment ago. Then the others go back as well, and this one stays.
            if !disk.swap(&r.dir, &m.name, was, now, m.run, trash)? && forth { return no("moved") }
        }
        Ok(())
    }
    /// Brings the list other programs use up to the new state. What was made ready there stays.
    fn follow(&self, r: &Repo, old: Option<&str>, new: &str) -> Done {
        let nothing = self.nothing(r)?;
        let changed = raw(&self.git(r, &["diff-tree", "-r", "-z", "--no-renames", old.unwrap_or(&nothing), new])?);
        let now = self.listed(r)?;
        self.enter(r, None, new.len(), changed.iter().filter(|(n, a, _)| now.get(n) == a.as_ref()).map(|(n, _, b)| (n.as_str(), b.as_ref())))
    }
    /// Changes a list of files. Git takes out by itself what a new one has no room beside. `long`: the length of the names of states here.
    fn enter<'a>(&self, r: &Repo, index: Option<&Path>, long: usize, items: impl Iterator<Item = (&'a str, Option<&'a Item>)>) -> Done {
        let input: String = items.map(|(n, x)| match x { Some((mode, id)) => format!("{mode} {id}\t{n}\0"), None => format!("0 {}\t{n}\0", "0".repeat(long)) }).collect();
        if input.is_empty() { Ok(()) } else { self.call(r, &["update-index", "-z", "--index-info"], Call { input: input.into(), index, ..Call::default() }).map(|_| ()) }
    }

    // ---- The same file on the disk and in a state
    /// A folder and a list of files only for one question, in which Git itself says how it treats them.
    fn apart<T>(&self, r: &Repo, rules: &Rules, held: &[(&str, &Item)], job: impl FnOnce(&Repo, &Path) -> Done<T>) -> Done<T> {
        self.with_index(|index| {
            let dir = self.own.join(format!("files-{}", uuid::Uuid::new_v4()));
            let at = Repo { dir: dir.clone(), top: dir.clone(), meta: r.meta.clone(), before: String::new() };
            let done = (|| { fs::create_dir_all(&dir)?; for (n, x) in rules { lay(&dir, n, x)? } self.enter(&at, Some(index), 40, held.iter().map(|(n, x)| (*n, Some(*x))))?; job(&at, index) })();
            let _ = sys::clear(&dir);
            done
        })
    }
    /// The rules that count for these files: as they lie on the disk, except for those `new` knows better.
    fn rules<'a>(&self, r: &Repo, names: impl Iterator<Item = &'a String>, new: impl Fn(&str) -> Option<Option<Vec<u8>>>) -> Rules {
        let dirs: BTreeSet<&str> = names.flat_map(|n| n.match_indices('/').map(|(i, _)| &n[..=i]).chain([""])).collect();
        dirs.into_iter().filter_map(|d| { let n = format!("{d}.gitattributes"); let x = new(&n).unwrap_or_else(|| crate::disk::inner(&r.dir, &n).ok().flatten())?; Some((n, x)) }).collect()
    }
    /// How a state would hold these files. `held`: how the one they are compared with does, because Git leaves the ends of lines alone if they are like that there.
    fn cleaned(&self, r: &Repo, rules: &Rules, held: &[(&str, &Item)], files: &[(&str, &[u8])]) -> Done<HashMap<String, String>> {
        if files.is_empty() { return Ok(HashMap::new()) }
        self.apart(r, rules, held, |at, index| {
            for (n, x) in files { lay(&at.dir, n, x)? }
            let input = files.iter().flat_map(|x| format!("{}\0", x.0).into_bytes()).collect();
            self.call(at, &["-c", "core.safecrlf=false", "update-index", "--add", "-z", "--stdin"], Call { input, index: Some(index), ..Call::default() })?;
            Ok(items(&self.call(at, &["ls-files", "--stage", "-z"], Call { index: Some(index), ..Call::default() })?, |f| (f[0], f[1])).into_iter().map(|(n, x)| (n, x.1)).collect())
        })
    }
    /// Which files on the disk Git takes for the same as in the current state, with what that holds. Names in `gone` are written differently there.
    fn unchanged<'a>(&self, r: &Repo, d: &Differ, files: impl Iterator<Item = (&'a String, &'a Option<Vec<u8>>)>) -> Done<HashMap<String, String>> {
        let (mut fit, mut ask) = (HashMap::new(), vec![]);
        for (n, mine) in files {
            let old = if d.ours.contains_key(n) { n } else if let Some(x) = d.gone.get(&fold(n)) { &x.0 } else { continue };
            let (Some(item), Some(m)) = (d.ours.get(old), mine) else { continue };
            if d.all.get(&item.1) == Some(m) { fit.insert(n.clone(), item.1.clone()); } else { ask.push((n, old.as_str(), item, m.as_slice())) }
        }
        let held: Vec<_> = ask.iter().map(|x| (x.1, x.2)).collect();
        let now = self.cleaned(r, &self.rules(r, ask.iter().map(|x| x.0), |_| None), &held, &ask.iter().map(|x| (x.1, x.3)).collect::<Vec<_>>())?;
        fit.extend(ask.iter().filter(|x| now.get(x.1) == Some(&x.2.1)).map(|x| (x.0.clone(), x.2.1.clone())));
        Ok(fit)
    }
    /// How files of a state are to lie on this disk: as they already do if that is the same to Git, else with the ends of lines they have here if that is, and else as Git writes them.
    fn dressed(&self, r: &Repo, rules: &Rules, all: &HashMap<String, Vec<u8>>, fit: &HashMap<String, String>, files: &[(&String, &Option<Vec<u8>>, &Item)]) -> Done<HashMap<String, Vec<u8>>> {
        if files.is_empty() { return Ok(HashMap::new()) }
        let held: Vec<(&str, &Item)> = files.iter().map(|x| (x.0.as_str(), x.2)).collect();
        let mut out: HashMap<String, Vec<u8>> = self.apart(r, rules, &held, |at, index| {
            let input = held.iter().flat_map(|x| format!("{}\0", x.0).into_bytes()).collect();
            self.call(at, &["checkout-index", "--force", "-z", "--stdin"], Call { input, index: Some(index), ..Call::default() })?;
            held.iter().map(|x| Ok((x.0.to_string(), fs::read(at.dir.join(x.0))?))).collect()
        })?;
        let mut own = vec![];
        for (n, mine, item) in files {
            let Some(m) = mine else { continue };
            let x = if fit.get(*n) == Some(&item.1) { m.clone() } else { ended(n, mine, all[&item.1].clone())? };
            if out.get(*n) != Some(&x) { own.push((n.as_str(), x)) }
        }
        let now = self.cleaned(r, rules, &held, &own.iter().map(|x| (x.0, x.1.as_slice())).collect::<Vec<_>>())?;
        for (n, x) in own { if held.iter().any(|h| h.0 == n && now.get(n) == Some(&h.1.1)) { out.insert(n.into(), x); } }
        Ok(out)
    }
    /// Files that are in no state must not be where something is to come.
    fn room<'a>(&self, r: &Repo, go: impl Iterator<Item = &'a String>, come: impl Iterator<Item = &'a String>) -> Done {
        let going: HashSet<String> = go.map(|n| one(n)).collect();
        for n in come {
            if let Some(p) = n.match_indices('/').map(|(i, _)| &n[..i]).find(|p| look(&r.dir.join(p)).is_ok_and(|m| m.is_file()) && !going.contains(&one(p))) { return about("inway", p) }
            let mut left = vec![n.clone()];
            while let Some(d) = left.pop() {
                if !look(&r.dir.join(&d)).is_ok_and(|m| m.is_dir()) { continue }
                for x in fs::read_dir(r.dir.join(&d))? { let x = x?; let name = format!("{d}/{}", x.file_name().to_string_lossy()); if x.file_type()?.is_dir() { left.push(name) } else if !going.contains(&one(&name)) { return about("inway", &name) } }
            }
        }
        Ok(())
    }
    fn listed(&self, r: &Repo) -> Done<HashMap<String, Item>> { Ok(items(&self.git(r, &["ls-files", "--stage", "-z"])?, |f| (f[0], f[1]))) }
    fn held(&self, r: &Repo, state: &str) -> Done<HashMap<String, Item>> { Ok(items(&self.git(r, &["ls-tree", "-r", "-z", "--full-tree", state])?, |f| (f[0], f[2]))) }
    /// The exact contents of files in states, all in one go.
    fn contents<'a>(&self, r: &Repo, ids: impl Iterator<Item = &'a String>) -> Done<HashMap<String, Vec<u8>>> {
        let ids: BTreeSet<&String> = ids.collect();
        let mut all = HashMap::new();
        if ids.is_empty() { return Ok(all) }
        let out = self.call(r, &["cat-file", "--batch"], Call { input: ids.iter().map(|x| format!("{x}\n")).collect::<String>().into(), ..Call::default() })?;
        let mut left = &out[..];
        while let Some(n) = left.iter().position(|b| *b == b'\n') {
            let head = String::from_utf8_lossy(&left[..n]).into_owned();
            let [id, "blob", size] = head.split(' ').collect::<Vec<_>>()[..] else { return no("other") };
            let size: usize = size.parse().map_err(|_| No { kind: "other", what: String::new() })?;
            all.insert(id.to_string(), left.get(n + 1..n + 1 + size).ok_or(No { kind: "other", what: String::new() })?.to_vec());
            left = left.get(n + size + 2..).unwrap_or_default();
        }
        if all.len() == ids.len() { Ok(all) } else { no("other") }
    }
    /// Is something written down for this project that was cut off? Then it comes to its end now.
    fn finish(&self, id: &str, disk: &mut Disk, r: &Repo) -> Done {
        let Ok(raw) = fs::read(self.paper(id)) else { return Ok(()) };
        if let Ok(turn) = serde_json::from_slice::<branch::Turn>(&raw) { if turn.id == id { return self.over(disk, r, &turn) } }
        match serde_json::from_slice::<Job>(&raw) { Ok(job) if job.id == id => self.go(disk, r, &job), _ => Ok(crate::disk::aside(&self.paper(id))?) }
    }
    /// The same for all projects, when the app starts. Says whether there was something to do.
    pub fn recover(&self, disk: &Mutex<Disk>) -> bool {
        let (_one, disk) = (self.turn.lock().unwrap(), &mut *disk.lock().unwrap());
        let mut some = false;
        for f in fs::read_dir(&self.own).into_iter().flatten().flatten() {
            let name = f.file_name().to_string_lossy().into_owned();
            if name.starts_with("index-") || unfinished(&name) { let _ = fs::remove_file(f.path()); }
            if name.starts_with("files-") { let _ = sys::clear(&f.path()); }
            if !name.ends_with(".json") || name.contains("-damaged-") { continue }
            let id = fs::read(f.path()).ok().and_then(|x| serde_json::from_slice::<Value>(&x).ok()).and_then(|j| Some(j["id"].as_str()?.to_string()));
            // A project that is away right now is done when it is back.
            if let Some((id, r)) = id.and_then(|id| { let r = self.find(&disk.folder_of(&id)?)?; Some((id, r)) }) { some = true; let _ = self.finish(&id, disk, &r); }
        }
        some
    }

    // ---- GitHub
    pub fn connect(&self, dir: &Path, url: &str) -> Done {
        let r = self.alone(dir)?;
        let url = address(url)?;
        let _one = self.turn.lock().unwrap();
        let s = self.seen(&r)?;
        self.calm(&r, &s)?;
        match self.remote(&r, s.branch.as_deref())? {
            None => { self.git(&r, &["remote", "add", "origin", &url])?; }
            Some((name, _)) => {
                // What was known about the old place says nothing about the new one.
                self.forget(&r, &name, |_| true)?;
                self.git(&r, &["remote", "set-url", &name, &url])?;
            }
        }
        Ok(())
    }
    /// In a larger folder everything of it would be sent, not only the project.
    fn alone(&self, dir: &Path) -> Done<Repo> { match self.find(dir) { Some(r) if r.before.is_empty() => Ok(r), Some(_) => no("above"), None => no("other") } }
    fn way(&self, r: &Repo, s: &Seen) -> Done<(String, String, String)> {
        let b = s.branch.as_deref().ok_or(No { kind: "branch", what: String::new() })?;
        let Some((name, url)) = self.remote(r, Some(b))? else { return no("noremote") };
        let to = label(&url).ok_or(No { kind: "address", what: String::new() })?;
        Ok((name, self.partner(r, b)?.unwrap_or_else(|| b.into()), to))
    }
    /// Says that this project was sent to its place before. It lies with the app: a folder from a stranger can not claim it.
    fn sent(&self, r: &Repo, branch: Option<&str>) -> Done<PathBuf> { let url = self.remote(r, branch)?.map(|x| x.1).unwrap_or_default(); Ok(self.own.join(format!("{}.sent", key(&format!("{}\0{url}", r.dir.display()))))) }
    /// What an upload would send, before anything is sent.
    pub fn upload_plan(&self, dir: &Path) -> Done<Upload> {
        let r = self.alone(dir)?;
        let _one = self.turn.lock().unwrap();
        let s = self.seen(&r)?;
        self.calm(&r, &s)?;
        let (name, branch, to) = self.way(&r, &s)?;
        let first = !self.sent(&r, s.branch.as_deref())?.exists();
        let Some(head) = s.head else { return no("nothing") };
        let theirs = self.theirs(&r, &name, s.branch.as_deref().unwrap())?;
        let not = theirs.as_ref().map_or_else(|| vec!["--not".into(), format!("--remotes={name}")], |t| vec![format!("^{t}")]);
        let since = |args: &[&'static str]| -> Done<Vec<u8>> { let mut a = args.to_vec(); a.push(&head); a.extend(not.iter().map(String::as_str)); self.git(&r, &a) };
        if let Some(t) = &theirs { if !self.git(&r, &["rev-list", "--max-count=1", t, &format!("^{head}")])?.is_empty() { return no("newer") } }
        let count = String::from_utf8_lossy(&since(&["rev-list"])?).lines().count();
        if count == 0 && theirs.is_some() { return no("nothing") }
        let ids = since(&["rev-list", "--objects"])?;
        let sizes = self.call(&r, &["cat-file", "--batch-check=%(objecttype) %(objectsize) %(rest)"], Call { input: ids, ..Call::default() })?;
        let (mut names, sizes) = (BTreeSet::new(), String::from_utf8_lossy(&sizes).into_owned());
        for x in sizes.lines() {
            let f: Vec<&str> = x.splitn(3, ' ').collect();
            let ["blob", size, name] = f[..] else { continue };
            if size.parse::<u64>().unwrap_or(0) > BIG { return about("big", name) }
            names.insert(name.to_string());
        }
        let mut files: Vec<String> = self.held(&r, &head)?.into_keys().collect();
        files.sort();
        names.retain(|n| files.binary_search(n).is_err());
        let who: BTreeSet<String> = String::from_utf8_lossy(&since(&["log", "--format=%an <%ae>%n%cn <%ce>"])?).lines().map(Into::into).collect();
        let mut news = vec![];
        for n in [crate::place::COMMENTS, crate::place::LINKS] { if (files.iter().any(|x| x == n) || names.contains(n)) && self.git(&r, &["log", "--max-count=1", "--format=%H", &format!("--remotes={name}"), "--", n])?.is_empty() { news.push(n.into()) } }
        Ok(Upload { to, head, first, branch, fresh: theirs.is_none(), news, count, files, old: names.into_iter().collect(), who: who.into_iter().collect(), signs: self.signs(&r)? })
    }
    /// Sends exactly the state the person has seen. Never over something newer.
    pub fn upload(&self, dir: &Path, head: &str) -> Done {
        self.halt.store(false, SeqCst);
        if self.upload_plan(dir)?.head != head { return no("moved") }
        let r = self.alone(dir)?;
        let _one = self.turn.lock().unwrap();
        let s = self.seen(&r)?;
        let (name, partner, _) = self.way(&r, &s)?;
        let b = s.branch.clone().unwrap();
        let begun = self.partner(&r, &b)?.is_none();
        let mut lease = String::from("--no-force-with-lease");
        if self.theirs(&r, &name, &b)?.is_none() {
            // Someone may have used the name there since the last look. Then nothing goes out.
            let there = self.visit(&r, Some(&b))?;
            if let Some(x) = there.iter().find(|x| begun && branch::clash(x, &partner)) { return about("there", x) }
            match self.theirs(&r, &name, &b)? {
                Some(t) => if self.many(&r, &[&t, &format!("^{head}")])? > 0 { return no("newer") },
                // And not if it happens in this moment: only a branch that does not exist may be made.
                None => lease = format!("--force-with-lease=refs/heads/{partner}:"),
            }
        }
        self.call(&r, &["push", "--porcelain", "--no-verify", "--no-follow-tags", "--no-signed", &lease, "--recurse-submodules=no", &name, &format!("{head}:refs/heads/{partner}")], Call { net: true, ..Call::default() })?;
        self.git(&r, &["update-ref", &format!("refs/remotes/{name}/{partner}"), head])?;
        fs::write(self.sent(&r, Some(&b))?, "")?;
        // So that other programs know as well where this belongs.
        for (k, v) in [("remote", name), ("merge", format!("refs/heads/{partner}"))] { let k = format!("branch.{b}.{k}"); if begun || self.one(&r, &["config", "--local", "--get", &k])?.is_none() { self.git(&r, &["config", "--local", "--replace-all", &k, &v])?; } }
        Ok(())
    }
    fn load(&self, r: &Repo, remote: &str, branches: &[&str]) -> Done {
        let input = branches.iter().map(|b| format!("+refs/heads/{b}:refs/remotes/{remote}/{b}\n")).collect::<String>().into();
        self.call(r, &["fetch", "--quiet", "--no-tags", "--no-prune", "--no-prune-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance", "--refmap=", "--stdin", remote], Call { input, net: true, ..Call::default() }).map(|_| ())
    }
    /// Loads what is new there and says what it would change. Nothing in the project is touched yet.
    pub fn fetch(&self, id: &str, disk: &Mutex<Disk>, dir: &Path) -> Done<News> {
        self.halt.store(false, SeqCst);
        let r = self.alone(dir)?;
        let _one = self.turn.lock().unwrap();
        self.finish(id, &mut disk.lock().unwrap(), &r)?;
        let s = self.seen(&r)?;
        self.calm(&r, &s)?;
        let (name, partner, _) = self.way(&r, &s)?;
        if self.partner(&r, s.branch.as_deref().unwrap())?.is_none() { return no("unsent") }
        self.load(&r, &name, &[&partner])?;
        Ok(self.plan(&r, None)?.into())
    }
    /// What differs between two states, if all of it can be brought to this disk.
    fn differ(&self, r: &Repo, s: &Seen, from: Option<&str>, to: &str) -> Done<Differ> {
        let nothing = self.nothing(r)?;
        let ours = match &s.head { Some(h) => self.held(r, h)?, None => HashMap::new() };
        let listed = self.listed(r)?;
        let mut changed = raw(&self.git(r, &["diff-tree", "-r", "-z", "--no-renames", from.unwrap_or(&nothing), to])?);
        let mut gone: HashMap<String, (String, Item)> = HashMap::new();
        // On most disks a name that only differs in upper and lower case is the same file: it changes, and does not go.
        if MAC || WIN {
            let come: HashSet<String> = changed.iter().filter(|x| x.2.is_some()).map(|x| fold(&x.0)).collect();
            for (n, a, b) in &changed { if let (Some(a), None) = (a, b) { gone.insert(fold(n), (n.clone(), a.clone())); } }
            let mut taken: HashMap<String, &String> = HashMap::new();
            for n in ours.keys().filter(|n| gone.get(&fold(n)).is_none_or(|x| x.0 != **n)).chain(changed.iter().filter(|x| x.2.is_some()).map(|x| &x.0)) { if taken.insert(fold(n), n).is_some_and(|x| x != n) { return about("names", n) } }
            changed.retain(|x| x.2.is_some() || !come.contains(&fold(&x.0)));
            gone.retain(|n, _| come.contains(n));
        }
        for (n, a, b) in &changed {
            if !writable(n) { return about("names", n) }
            if [a, b].into_iter().flatten().any(|x| !x.0.starts_with("100")) { return about("link", n) }
            // Something else was made ready for it in another program.
            if listed.get(n) != ours.get(n) { return about("staged", n) }
        }
        // Both as the files here say it and as those of the other side do.
        let names: Vec<&String> = changed.iter().map(|x| &x.0).collect();
        let theirs = self.with_index(|index| { self.fresh(r, index, Some(to))?; self.filtered(r, &names, Some(index)) })?;
        if let Some(n) = self.filtered(r, &names, None)?.into_iter().chain(theirs).next() { return about("filter", &n) }
        let all = self.contents(r, changed.iter().flat_map(|x| [&x.1, &x.2]).flatten().chain(gone.values().map(|x| &x.1)).map(|x| &x.1))?;
        for (n, _, b) in &changed { if b.as_ref().is_some_and(|b| all[&b.1].starts_with(b"version https://git-lfs.github.com/")) { return about("filter", n) } }
        Ok(Differ { changed, ours, gone, all })
    }
    /// Compares file by file what both sides have done since they last were the same. `other`: another branch here, or none for the one on GitHub.
    fn plan(&self, r: &Repo, other: Option<&str>) -> Done<Plan> {
        let s = self.seen(r)?;
        self.calm(r, &s)?;
        let theirs = match other { Some(b) => self.at(r, &format!("refs/heads/{b}"))?.ok_or(No { kind: "gone", what: String::new() })?, None => { let (name, _, _) = self.way(r, &s)?; let Some(t) = self.theirs(r, &name, s.branch.as_deref().unwrap())? else { return no("empty") }; t } };
        let base = match &s.head { Some(h) => self.one(r, &["merge-base", h, &theirs])?, None => None };
        if base.as_ref() == Some(&theirs) { return no(if other.is_some() { "inside" } else { "current" }) }
        if !s.changes.is_empty() { return no("unsaved") }
        let d = self.differ(r, &s, base.as_deref(), &theirs)?;
        let mines = d.changed.iter().map(|(n, ..)| crate::disk::inner(&r.dir, n).map_err(|e| No { what: n.clone(), ..e.into() })).collect::<Done<Vec<_>>>()?;
        let fit = self.unchanged(r, &d, d.changed.iter().map(|x| &x.0).zip(&mines))?;
        let Differ { changed, all, ours, gone } = d;
        let count = match &s.head { Some(h) => self.many(r, &[&theirs, &format!("^{h}")])?, None => self.many(r, &[&theirs])? } as usize;
        let mut p = Plan { ahead: base.as_ref() != s.head.as_ref(), head: s.head, theirs, moves: vec![], asks: vec![], files: vec![], gone: gone.values().map(|x| x.0.clone()).filter(|n| ours.contains_key(n)).collect(), fit, count, token: String::new() };
        let mut mark = Sha256::new();
        for ((n, a, b), mine) in changed.into_iter().zip(mines) {
            let a = a.or_else(|| gone.get(&fold(&n)).map(|x| x.1.clone()));
            let [was, now] = [&a, &b].map(|x| x.as_ref().map(|x| &all[&x.1]));
            let same = |x: &Option<Item>| x.as_ref().is_some_and(|x| p.fit.get(&n) == Some(&x.1)) || same(&n, &mine, x.as_ref().map(|x| &all[&x.1]));
            mark.update(format!("{n}\0{}\0", mine.as_ref().map(|m| hex(&Sha256::digest(m))).unwrap_or_default()));
            let state = if a.is_none() { "new" } else if b.is_none() { "gone" } else { "changed" };
            p.files.push(Change { name: n.clone(), state, plus: None, minus: None });
            if same(&b) || same(&a) { p.moves.push((n, mine, b)); continue }
            let entry = |x: Option<&Vec<u8>>| x.map(|x| decode(&n, x.clone()).0);
            p.asks.push((Ask { base: entry(was), theirs: entry(now), mine: entry(mine.as_ref()), name: n.clone() }, mine, b));
        }
        mark.update(format!("{:?}\0{}", p.head, p.theirs));
        p.token = hex(&mark.finalize());
        Ok(p)
    }
    /// Brings in what is new, with an answer for every file both sides have changed. All of it or nothing.
    pub fn take(&self, id: &str, disk: &Mutex<Disk>, other: Option<&str>, token: &str, answers: Vec<Answer>, note: &str) -> Done {
        let (_one, disk) = (self.turn.lock().unwrap(), &mut *disk.lock().unwrap());
        let r = self.alone(&disk.folder_of(id).ok_or(No { kind: "away", what: String::new() })?)?;
        let p = self.plan(&r, other)?;
        if p.token != token { return no("moved") }
        let mut answers: HashMap<String, Answer> = answers.into_iter().map(|a| (a.name.clone(), a)).collect();
        // Name, how it is on the disk, how it shall be there, and how the new state holds it.
        let mut all: Vec<(String, Option<Vec<u8>>, Option<Vec<u8>>, Option<Item>)> = vec![];
        let held = self.contents(&r, p.moves.iter().map(|m| &m.2).chain(p.asks.iter().map(|a| &a.2)).flatten().map(|x| &x.1))?;
        for (n, mine, b) in p.moves { all.push((n, mine, None, b)) }
        // What the person has put together or keeps under a name of its own. How a state holds it is up to Git.
        let mut made: Vec<(String, Vec<u8>, Option<Item>, String)> = vec![];
        let ours: HashMap<String, Item> = match &p.head { Some(h) => self.held(&r, h)?, None => HashMap::new() };
        let mut taken: HashSet<String> = ours.keys().chain(all.iter().map(|x| &x.0)).chain(p.asks.iter().map(|x| &x.0.name)).map(|n| fold(n)).collect();
        for (ask, mine, b) in p.asks {
            let a = answers.remove(&ask.name).ok_or(No { kind: "moved", what: String::new() })?;
            let n = ask.name;
            let mode = || b.as_ref().or(ours.get(&n)).map_or("100644".into(), |x| x.0.clone());
            match a.pick.as_str() {
                "theirs" => all.push((n, mine, None, b)),
                "mine" | "both" if mine.is_none() || (a.pick == "mine") || b.is_none() => {
                    // Kept as it is. A file of which there is only one side stays either way.
                    if mine.is_none() && a.pick == "both" { all.push((n, mine, None, b)); continue }
                    let item = mine.as_ref().and(ours.get(&n)).cloned();
                    if let (Some(m), None) = (&mine, &item) { made.push((n.clone(), m.clone(), None, mode())) }
                    all.push((n, mine.clone(), mine, item));
                }
                "both" => {
                    let (stem, end) = match n.rfind('.').filter(|i| *i > n.rfind('/').map_or(0, |s| s + 1)) { Some(i) => n.split_at(i), None => (n.as_str(), "") };
                    let mut free = String::new();
                    for i in 2.. { free = format!("{stem}-{i}{end}"); if !taken.contains(&fold(&free)) && look(&r.dir.join(&free)).is_err() { break } }
                    taken.insert(fold(&free));
                    made.push((free.clone(), mine.clone().unwrap(), ours.get(&n).cloned(), mode()));
                    all.push((free, None, mine.clone(), None));
                    all.push((n, mine, None, b));
                }
                "text" if [&ask.mine, &ask.theirs].iter().all(|x| x.as_ref().is_some_and(|x| x.data.is_none())) => {
                    let f = Entry { name: n.clone(), content: a.text, data: None };
                    // The state keeps the line ends it had.
                    let raw = encode(&f, decode(&n, held[&b.as_ref().unwrap().1].clone()).1)?;
                    made.push((n.clone(), raw, b.clone(), mode()));
                    all.push((n, mine, None, None));
                }
                _ => return no("other"),
            }
        }
        if !answers.is_empty() { return no("moved") }
        let rules = self.rules(&r, all.iter().map(|x| &x.0), |n| match (made.iter().find(|x| x.0 == n), all.iter().find(|x| x.0 == n)) { (Some(x), _) => Some(Some(x.1.clone())), (None, Some((_, mine, _, item))) => Some(item.as_ref().and_then(|x| held.get(&x.1).or(mine.as_ref()).cloned())), _ => None });
        let base: Vec<(&str, &Item)> = made.iter().filter_map(|x| Some((x.0.as_str(), x.2.as_ref()?))).collect();
        let ids = self.cleaned(&r, &rules, &base, &made.iter().map(|x| (x.0.as_str(), x.1.as_slice())).collect::<Vec<_>>())?;
        for x in &mut all { if let Some(m) = made.iter().find(|m| m.0 == x.0) { x.3 = Some((m.3.clone(), ids[&m.0].clone())) } }
        let blobs = self.contents(&r, all.iter().filter_map(|x| Some(&x.3.as_ref()?.1)))?;
        let mut now = self.dressed(&r, &rules, &blobs, &p.fit, &all.iter().filter(|x| x.2.is_none()).filter_map(|x| Some((&x.0, &x.1, x.3.as_ref()?))).collect::<Vec<_>>())?;
        for x in &mut all { if x.2.is_none() { x.2 = now.remove(&x.0) } }
        let touched: HashSet<&String> = all.iter().map(|x| &x.0).chain(&p.gone).collect();
        astride(ours.keys().filter(|n| !touched.contains(n)).chain(all.iter().filter(|x| x.3.is_some()).map(|x| &x.0)))?;
        self.room(&r, all.iter().filter(|x| x.3.is_none()).map(|x| &x.0).chain(&p.gone), all.iter().filter(|x| x.3.is_some()).map(|x| &x.0))?;
        let new = self.with_index(|index| {
            self.fresh(&r, index, p.head.as_deref())?;
            self.enter(&r, Some(index), p.theirs.len(), p.gone.iter().map(|n| (n.as_str(), None)).chain(all.iter().map(|x| (x.0.as_str(), x.3.as_ref()))))?;
            self.tree(&r, index)
        })?;
        // If only the other side has gone on, its state is simply the next one here.
        let new = if !p.ahead && Self::text(self.git(&r, &["rev-parse", &format!("{}^{{tree}}", p.theirs)])?)? == new { p.theirs } else {
            let Some(who) = self.who(&r)? else { return no("who") };
            let head = p.head.as_deref().filter(|_| p.ahead);
            self.commit(&r, &new, head.into_iter().chain([p.theirs.as_str()]), note.trim(), &who)?
        };
        let mut moves = vec![];
        for (name, was, now, item) in all {
            let run = item.is_some_and(|x| x.0 == "100755");
            if was == now && !(now.is_some() && !WIN && ours.get(&name).is_some_and(|x| (x.0 == "100755") != run)) { continue }
            let id = |x: Option<Vec<u8>>| x.map(|x| self.keep(&r, &x)).transpose();
            moves.push(Move { was: id(was)?, now: id(now)?, name, run });
        }
        // What goes makes room for what comes.
        moves.sort_by_key(|m| m.now.is_some());
        let branch = self.seen(&r)?.branch.ok_or(No { kind: "branch", what: String::new() })?;
        self.carry(disk, &r, Job { id: id.into(), branch, old: p.head, new, moves })
    }
}

/// A branch that was begun here carries this below its name in the settings, until it is sent.
const NEW: &str = "blattwerk";
const SAVED: &str = "--format=%H%x1f%ct%x1f%an%x1f%s";
/// States as Git lists them in the form above.
fn saved(out: &[u8]) -> Vec<Saved> {
    String::from_utf8_lossy(out).split('\0').filter_map(|x| { let f: Vec<&str> = x.trim_start_matches('\n').splitn(4, '\x1f').collect(); if let [id, at, who, name] = f[..] { Some(Saved { id: id.into(), at: at.parse::<i64>().unwrap_or(0) * 1000, name: name.into(), who: who.into() }) } else { None } }).collect()
}
/// Which branch the folder is on, without starting Git.
fn on_branch(r: &Repo) -> Option<String> {
    if !look(&r.meta).ok()?.is_dir() { return None }
    let mut x = String::new();
    sys::open(&r.meta.join("HEAD"), OpenOptions::new().read(true)).ok()?.take(2000).read_to_string(&mut x).ok()?;
    Some(x.strip_prefix("ref: refs/heads/")?.trim().to_string()).filter(|x| !x.is_empty())
}
/// On most disks a name is the same in upper and lower case.
fn one(n: &str) -> String { if MAC || WIN { fold(n) } else { n.into() } }
/// Nothing can be a file and a folder at once.
fn astride<'a>(names: impl Iterator<Item = &'a String>) -> Done {
    let all: HashMap<String, &String> = names.map(|n| (one(n), n)).collect();
    match all.keys().flat_map(|n| n.match_indices('/').map(|(i, _)| &n[..i])).find_map(|p| all.get(p)) { Some(n) => about("folder", n), None => Ok(()) }
}
fn lay(dir: &Path, name: &str, x: &[u8]) -> Done { let p = dir.join(name); fs::create_dir_all(up(&p))?; Ok(fs::write(p, x)?) }
/// The same text, however its lines end.
fn same(n: &str, mine: &Option<Vec<u8>>, x: Option<&Vec<u8>>) -> bool { match (mine, x) { (None, None) => true, (Some(m), Some(x)) => m == x || plain(n, m.clone()) == plain(n, x.clone()), _ => false } }
/// The same lines, ended as on this disk.
fn ended(n: &str, mine: &Option<Vec<u8>>, new: Vec<u8>) -> Done<Vec<u8>> { let windows = mine.as_ref().is_some_and(|m| decode(n, m.clone()).1); if windows { let f = decode(n, new.clone()).0; if f.data.is_none() { return Ok(encode(&f, true)?) } } Ok(new) }
impl From<Plan> for News { fn from(p: Plan) -> Self { News { token: p.token, count: p.count, files: p.files, asks: p.asks.into_iter().map(|x| x.0).collect() } } }

fn crashed<T>(x: &Done<T>) -> bool { cfg!(test) && matches!(x, Err(e) if e.kind == "crash") }
/// All .tex files below a folder, without their ends.
fn tex_files(dir: &Path) -> HashSet<String> {
    let (mut out, mut left) = (HashSet::new(), vec![(dir.to_path_buf(), String::new(), 0)]);
    while let Some((d, before, depth)) = left.pop() {
        for x in fs::read_dir(d).into_iter().flatten().flatten() {
            let (n, Ok(kind)) = (x.file_name().to_string_lossy().into_owned(), x.file_type()) else { continue };
            if kind.is_dir() { if depth < 12 && !n.starts_with('.') { left.push((x.path(), format!("{before}{n}/"), depth + 1)) } }
            else if let Some(x) = fold(&format!("{before}{n}")).strip_suffix(".tex") { out.insert(x.into()); }
        }
    }
    out
}
/// Mode and name of each file in a list of Git, by its way.
fn items(out: &[u8], pick: impl for<'a> Fn(&[&'a str]) -> (&'a str, &'a str)) -> HashMap<String, Item> {
    String::from_utf8_lossy(out).split('\0').filter_map(|x| { let (head, name) = x.split_once('\t')?; let f: Vec<&str> = head.split(' ').collect(); let (a, b) = pick(&f); Some((name.to_string(), (a.to_string(), b.to_string()))) }).collect()
}
/// What Git says about differences: the way of each file, how it was, and how it is.
fn raw(out: &[u8]) -> Vec<(String, Option<Item>, Option<Item>)> {
    let text = String::from_utf8_lossy(out);
    let mut it = text.split('\0');
    let mut all = vec![];
    while let (Some(head), Some(name)) = (it.next().filter(|x| x.starts_with(':')), it.next()) {
        let f: Vec<&str> = head[1..].split(' ').collect();
        let item = |mode: &str, id: &str| (mode != "000000").then(|| (mode.to_string(), id.to_string()));
        all.push((name.to_string(), item(f[0], f[2]), item(f[1], f[3])));
    }
    all
}
/// Ends a program and everything it has started. Asked first, so that it can clear away its own things.
fn end(child: &mut Child) {
    #[cfg(unix)]
    for how in [libc::SIGTERM, libc::SIGKILL] {
        // SAFETY: it leads a group of its own and was not waited for yet, so the number still belongs to it.
        unsafe { libc::kill(-(child.id() as i32), how); }
        for _ in 0..60 { if !matches!(child.try_wait(), Ok(None)) { return } std::thread::sleep(Duration::from_millis(50)) }
    }
    #[cfg(windows)]
    let _ = bare(&PathBuf::from(std::env::var_os("SystemRoot").unwrap_or("C:\\Windows".into())).join("System32/taskkill.exe")).args(["/pid", &child.id().to_string(), "/t", "/f"]).stdout(Stdio::null()).stderr(Stdio::null()).status();
    let _ = child.kill();
    let _ = child.wait();
}
/// Where Git may be. On a Mac the one in /usr/bin only opens a window of Apple if there is none, so it is never started.
fn places() -> Vec<PathBuf> {
    if MAC {
        let chosen = bare(Path::new("/usr/bin/xcode-select")).arg("-p").stdin(Stdio::null()).stderr(Stdio::null()).output().ok().filter(|o| o.status.success()).map(|o| PathBuf::from(String::from_utf8_lossy(&o.stdout).trim()).join("usr/bin/git"));
        return chosen.into_iter().chain(["/Library/Developer/CommandLineTools/usr/bin/git", "/opt/homebrew/bin/git", "/usr/local/bin/git"].map(PathBuf::from)).collect();
    }
    let name = format!("git{}", sys::EXE);
    let mut all: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).map(|d| d.join(&name)).collect()).unwrap_or_default();
    let at = |k: &str, x: &str| std::env::var_os(k).map(|d: OsString| PathBuf::from(d).join(x));
    if WIN { all.extend([at("ProgramFiles", r"Git\cmd\git.exe"), at("LOCALAPPDATA", r"Programs\Git\cmd\git.exe")].into_iter().flatten()) }
    all
}
/// What went wrong, told by what Git says about it. Its own words stay here.
fn reason(said: &str) -> No {
    let low = said.to_lowercase();
    let has = |all: &[&str]| all.iter().any(|x| low.contains(x));
    let kind = if has(&[".lock': file exists", "another git process"]) { "busy" }
        else if has(&["file size limit", "gh001"]) { "big" }
        else if has(&["gh007", "private email"]) { "private" }
        else if has(&["fetch first", "non-fast-forward", "stale info", "cannot lock ref"]) { "newer" }
        else if has(&["protected branch", "gh006", "gh013", "pre-receive hook declined", "remote rejected"]) { "refused" }
        else if has(&["couldn't find remote ref"]) { "empty" }
        else if has(&["host key verification failed"]) { "host" }
        else if has(&["authentication failed", "could not read username", "could not read password", "terminal prompts disabled", "permission denied (", "permission to ", "invalid username", "returned error: 401", "returned error: 403"]) { "login" }
        else if has(&["repository not found", "does not appear to be a git repository", "returned error: 404", "does not exist"]) || (low.contains("repository '") && low.contains("' not found")) { "notfound" }
        else if has(&["ssl certificate", "certificate problem", "tls"]) { "certificate" }
        else if has(&["could not resolve", "failed to connect", "couldn't connect", "could not connect", "connection refused", "network is", "timed out", "no route to host", "connection reset"]) { "offline" }
        else if has(&["no space left", "disk quota"]) { "full" }
        else if has(&["permission denied", "read-only file system", "insufficient permission"]) { "denied" }
        else { "other" };
    No { kind, what: String::new() }
}
/// For the page: what came of it, or why not.
pub fn told<T: Serialize>(x: Done<T>) -> Value { match x { Ok(x) => json!({ "ok": x }), Err(e) => json!({ "no": e }) } }

#[path = "git_branch.rs"]
mod branch;
#[cfg(test)]
#[path = "git_check.rs"]
mod check;
