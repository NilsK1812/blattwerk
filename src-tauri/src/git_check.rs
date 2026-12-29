//! What happens to projects with Git. Everything lies in new folders for temporary files; a folder next to the project takes the place of GitHub, and another person is played by plain Git.
use super::*;
use crate::disk::check::elsewhere;
use std::process::Command;
use std::sync::mpsc::channel;

struct Bench { top: PathBuf, home: PathBuf, git: Git, disk: Mutex<Disk>, dir: PathBuf, id: String }
impl Drop for Bench { fn drop(&mut self) { let _ = sys::clear(&self.top); } }
/// A project with a name that is hard to handle.
fn bench() -> Bench { bench_at("Arbeit über Größe") }
fn bench_at(name: &str) -> Bench {
    let top = sys::temp("git");
    let (home, own) = (top.join("home"), sys::below(&top.join("home"), sys::PLACES[0]));
    let (dir, bin) = (home.join("Uni").join(name), top.join("bin"));
    for d in [&dir, &own, &bin] { fs::create_dir_all(d).unwrap() }
    fs::write(home.join(".gitconfig"), "[user]\n\tname = Mia Muster\n\temail = mia@example.com\n[init]\n\tdefaultBranch = anders\n").unwrap();
    let trash = Box::new(move |p: &Path| fs::rename(p, bin.join(uuid::Uuid::new_v4().to_string())).is_ok());
    let mut disk = Disk::new(sys::below(&home, "Documents/Blattwerk"), own.clone(), home.clone(), trash, channel().0);
    disk.load();
    let id = disk.open(&dir).id.unwrap();
    Bench { git: Git::new(own.join("Git"), home.clone()), disk: Mutex::new(disk), top, home, dir, id }
}
fn put(p: PathBuf, x: impl AsRef<[u8]>) { fs::create_dir_all(up(&p)).unwrap(); fs::write(p, x).unwrap() }
fn read(p: PathBuf) -> String { fs::read_to_string(&p).unwrap_or_else(|_| panic!("{p:?}")) }
fn kind<T: std::fmt::Debug>(x: Done<T>) -> (&'static str, String) { let e = x.unwrap_err(); (e.kind, e.what) }
impl Bench {
    /// Git as somebody uses it elsewhere.
    fn plain(&self, dir: &Path, args: &[&str]) -> String {
        let mut c = Command::new(self.git.program().unwrap());
        for (k, _) in std::env::vars_os() { if k.to_string_lossy().starts_with("GIT_") { c.env_remove(k); } }
        let out = c.args(args).current_dir(dir).env("HOME", &self.home).env("GIT_CONFIG_GLOBAL", self.home.join(".gitconfig")).env("GIT_CONFIG_NOSYSTEM", "1").output().unwrap();
        assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap().trim().to_string()
    }
    fn write(&self, name: &str, x: &str) { put(self.dir.join(name), x) }
    fn save(&self, note: &str) -> Done { self.git.save(&self.id, &self.disk, note) }
    fn on(&self) { self.git.begin(&self.dir).unwrap() }
    fn show(&self) -> Shown { self.git.show(&self.dir, true) }
    /// What was meant to go again. That something was sent once is kept on purpose.
    fn rest(&self) -> usize { fs::read_dir(&self.git.own).unwrap().flatten().filter(|x| !x.file_name().to_string_lossy().ends_with(".sent")).count() }
    fn head(&self) -> String { self.plain(&self.dir, &["rev-parse", "HEAD"]) }
    fn names(&self) -> Vec<(String, &'static str)> { let s = self.show(); assert_eq!(s.no, None); s.changes.into_iter().map(|c| (c.name, c.state)).collect() }
    fn fetch(&self) -> Done<News> { self.git.fetch(&self.id, &self.disk, &self.dir) }
    fn take(&self, n: &News, answers: &[(&str, &str, &str)]) -> Done { self.git.take(&self.id, &self.disk, None, &n.token, answers.iter().map(|(n, p, t)| Answer { name: n.to_string(), pick: p.to_string(), text: t.to_string() }).collect(), "Geholt") }
    fn upload(&self) -> Done { let p = self.git.upload_plan(&self.dir)?; self.git.upload(&self.dir, &p.head) }
    /// A place that stands for GitHub, connected, and the folder of someone else who works there as well.
    fn shared(&self, files: &[(&str, &str)]) -> PathBuf {
        let far = self.top.join("fern & weit.git");
        self.plain(&self.top, &["init", "-q", "--bare", "-b", "main", far.to_str().unwrap()]);
        self.on();
        for (n, x) in files { self.write(n, x) }
        self.save("Anfang").unwrap();
        self.git.connect(&self.dir, far.to_str().unwrap()).unwrap();
        self.upload().unwrap();
        let other = self.top.join("other");
        self.plain(&self.top, &["clone", "-q", far.to_str().unwrap(), other.to_str().unwrap()]);
        other
    }
    fn send(&self, other: &Path) { self.plain(other, &["add", "-A"]); self.plain(other, &["commit", "-qm", "Von Ben"]); self.plain(other, &["push", "-q"]); }
    /// Files, the current state, the list of other programs and what is left over: everything that has to be all old or all new.
    fn all(&self) -> Vec<String> {
        let mut out: Vec<String> = fs::read_dir(&self.dir).unwrap().flatten().filter(|x| x.file_name() != ".git").map(|x| format!("{:?} {:?}", x.file_name(), fs::read(x.path()).ok())).collect();
        out.sort();
        out.extend([self.plain(&self.dir, &["rev-parse", "HEAD^{tree}"]), self.plain(&self.dir, &["status", "--porcelain"]), self.plain(&self.dir, &["rev-list", "--count", "HEAD"])]);
        out
    }
}

#[test]
fn saves_and_shows() {
    let b = bench();
    b.write("main.tex", "eins\nzwei\n");
    // Nothing happens before it is wanted.
    assert_eq!((b.git.show(&b.dir, false).found, b.dir.join(".git").exists()), ("none", false));
    b.on();
    assert_eq!(b.git.show(&b.dir, false).changes, []);
    for (n, x) in [("Bilder/Größe 1.txt", "ö\n"), ("main.pdf", "%PDF"), ("bild.pdf", "%PDF"), ("main.aux", ""), ("main.synctex.gz", ""), ("teil/x.LOG", ""), (".blattwerk-x", ""), (".versteckt/x", ""), ("-rf", "x\n"), (".gitignore", "geheim*\n"), ("geheim.txt", "x")] { b.write(n, x) }
    fs::create_dir_all(b.dir.join("innen")).unwrap();
    b.plain(&b.dir.join("innen"), &["init", "-q"]);
    b.write("innen/x.tex", "x");
    assert_eq!(b.names(), ["-rf", ".gitignore", "Bilder/Größe 1.txt", "bild.pdf", "main.tex"].map(|x| (x.to_string(), "new")));
    assert_eq!(b.show().changes[4].plus, Some(2));
    b.save("  Erster \"Stand\"; $(touch x)\n").unwrap();
    assert_eq!((b.names(), b.show().states[0].name.as_str(), b.show().states[0].who.as_str()), (vec![], "Erster \"Stand\"; $(touch x)", "Mia Muster"));
    assert_eq!(b.plain(&b.dir, &["symbolic-ref", "HEAD"]), "refs/heads/main");
    assert_eq!(kind(b.save("x")).0, "nothing");
    assert_eq!(read(b.dir.join(".gitignore")), "geheim*\n");
    // Other programs see the same.
    assert_eq!(b.plain(&b.dir, &["status", "--porcelain", "--untracked-files=no"]), "");
    // Changed, gone and new, and a helper file that is kept already.
    b.plain(&b.dir, &["add", "-f", "main.aux"]);
    b.plain(&b.dir, &["commit", "-qm", "Anderswo"]);
    b.write("main.tex", "eins\nneu\nzwei\n"); b.write("main.aux", "neu"); fs::remove_file(b.dir.join("bild.pdf")).unwrap();
    let s = b.show();
    assert_eq!(s.changes.iter().map(|c| (c.name.as_str(), c.state, c.plus, c.minus)).collect::<Vec<_>>(), [("bild.pdf", "gone", Some(0), Some(1)), ("main.aux", "changed", Some(1), Some(0)), ("main.tex", "changed", Some(1), Some(0))]);
    b.save("Zweiter").unwrap();
    let s = b.show();
    assert_eq!(s.states.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), ["Zweiter", "Anderswo", "Erster \"Stand\"; $(touch x)"]);
    // An earlier state, and one file of it.
    let (new, old) = (&s.states[0].id, &s.states[2].id);
    assert_eq!(b.git.rows(&b.dir, new, false).unwrap().iter().map(|c| (c.name.as_str(), c.state)).collect::<Vec<_>>(), [("bild.pdf", "gone"), ("main.aux", "changed"), ("main.tex", "changed")]);
    b.write("spät.tex", "x");
    assert_eq!(b.git.rows(&b.dir, old, true).unwrap().iter().map(|c| (c.name.as_str(), c.state)).collect::<Vec<_>>(), [("bild.pdf", "gone"), ("main.aux", "new"), ("main.tex", "changed"), ("spät.tex", "new")]);
    assert_eq!(b.git.file(&b.dir, old, false, "main.tex").unwrap().content, "eins\nzwei\n");
    assert_eq!(b.git.file(&b.dir, old, false, "Bilder/Größe 1.txt").unwrap().content, "ö\n");
    for (s, n) in [("HEAD", "main.tex"), ("--help", "main.tex"), (old, "../x"), (old, ".git/config")] { assert_eq!(kind(b.git.file(&b.dir, s, false, n)).0, "other") }
    // A lonely name of a program is kept as one.
    #[cfg(unix)]
    { use std::os::unix::fs::PermissionsExt; b.write("lauf.sh", "x"); fs::set_permissions(b.dir.join("lauf.sh"), fs::Permissions::from_mode(0o755)).unwrap(); b.save("Lauf").unwrap(); assert!(b.plain(&b.dir, &["ls-tree", "HEAD", "lauf.sh"]).starts_with("100755")); }
}
/// Folders in folders, further down than most programs on Windows can go.
#[test]
fn deep_folders() {
    let b = bench();
    let deep = format!("{}main.tex", "ein langer Ordner für Größe/".repeat(12));
    b.on(); b.write(&deep, "x\n");
    assert_eq!(b.names(), [(deep.clone(), "new")]);
    b.save("Tief").unwrap();
    assert_eq!((b.names(), b.plain(&b.dir, &["ls-tree", "-r", "-z", "--name-only", "HEAD"]).trim_end_matches('\0')), (vec![], deep.as_str()));
    fs::remove_file(b.dir.join(&deep)).unwrap();
    assert_eq!(b.names(), [(deep, "gone")]);
}
#[test]
fn who_writes() {
    let b = bench();
    fs::remove_file(b.home.join(".gitconfig")).unwrap();
    b.on(); b.write("a.tex", "x");
    assert_eq!((b.show().who, kind(b.save("x")).0), (None, "who"));
    for (n, m) in [("", "a@b"), ("--unset", "a@b"), ("A", "b"), ("A\nB", "a@b"), ("A <x>", "a@b")] { assert_eq!(kind(b.git.name(&b.dir, n, m)).0, "who") }
    b.git.name(&b.dir, "Özge \"Ö\" #1", "o@example.com").unwrap();
    b.save("x").unwrap();
    assert_eq!(b.plain(&b.dir, &["log", "-1", "--format=%an|%ae|%cn|%ce"]), "Özge \"Ö\" #1|o@example.com|Özge \"Ö\" #1|o@example.com");
    // Only this project knows it.
    assert!(!b.home.join(".gitconfig").exists());
    // A signature is wanted: nothing waits for a password, and it is said.
    fs::write(b.home.join(".gitconfig"), "[commit]\n\tgpgSign = true\n[gpg]\n\tprogram = /does/not/exist\n[log]\n\tshowSignature = true\n[push]\n\tgpgSign = true\n").unwrap();
    b.write("a.tex", "y"); b.save("y").unwrap();
    assert!(b.show().signs);
}

/// Every way the documents of Git name to start a program from a folder. None of them may, and each is named.
const WAYS: &[&str] = &["core.fsmonitor", "core.hooksPath", "core.sshCommand", "core.gitProxy", "core.askPass", "core.editor", "core.pager", "core.worktree", "core.attributesFile", "core.excludesFile", "core.alternateRefsCommand", "core.alternateRefsPrefixes", "credential.helper", "credential.https://example.com.helper", "diff.external", "diff.x.command", "diff.x.textconv",
        "filter.x.clean", "filter.x.smudge", "filter.x.process", "merge.x.driver", "mergetool.x.cmd", "difftool.x.cmd", "gpg.program", "gpg.ssh.program", "gpg.ssh.defaultKeyCommand", "hook.x.command", "alias.status", "pager.status", "sequence.editor", "interactive.diffFilter", "trailer.x.command", "trailer.x.cmd", "browser.x.cmd", "man.x.cmd", "guitool.x.cmd",
        "gc.recentObjectsHook", "gc.repackFilterTo", "uploadpack.packObjectsHook", "remote.x.uploadpack", "remote.x.receivepack", "remote.x.vcs", "remote.x.proxy", "remote.x.pushurl", "remote.x.promisor", "remote.x.partialclonefilter", "submodule.x.update", "url.ext::sh.insteadOf", "url.x.pushInsteadOf", "http.proxy", "http.extraHeader", "http.sslVerify", "http.cookieFile", "http.https://example.com.extraHeader",
        "include.path", "includeIf.gitdir:/.path", "init.templateDir", "protocol.allow", "protocol.ext.allow", "sendemail.toCmd", "web.browser", "help.browser", "commit.template", "extensions.partialClone", "extensions.refStorage", "transfer.bundleURI", "fetch.bundleURI", "lfs.customtransfer.x.path", "unbekannt.x"];
#[test]
fn foreign_folders_start_nothing() { std::thread::scope(|s| for names in WAYS.chunks(WAYS.len().div_ceil(4)) { s.spawn(|| foreign(names)); }) }
fn foreign(names: &[&str]) {
    let b = bench();
    b.write("main.tex", "x"); b.on(); b.save("x").unwrap(); b.write("main.tex", "y");
    let (config, mark) = (b.dir.join(".git/config"), b.top.join("started"));
    let good = read(config.clone());
    let evil = format!("touch '{}'", mark.display());
    let calls = || {
        let s = b.show();
        let state = "0".repeat(40);
        let mut all = vec![s.no.unwrap(), b.save("x").unwrap_err(), b.fetch().unwrap_err(), b.upload().unwrap_err(), b.git.connect(&b.dir, "https://example.com/a").unwrap_err(), b.git.rows(&b.dir, &state, true).unwrap_err(), b.git.file(&b.dir, &state, false, "a").unwrap_err(), b.git.name(&b.dir, "A", "a@b").unwrap_err()];
        assert_eq!(b.git.count(&b.dir), None);
        all.dedup();
        assert_eq!(all.len(), 1, "{all:?}");
        assert!(!mark.exists());
        all.remove(0)
    };
    for name in names {
        fs::write(&config, &good).unwrap();
        b.plain(&b.top, &["config", "--file", config.to_str().unwrap(), name, &evil]);
        let e = calls();
        assert_eq!(e.kind, "setting", "{name}");
        assert_eq!(e.what.to_lowercase().split('.').next(), name.to_lowercase().split('.').next(), "{name}");
        // The same in the second file, which Git only reads with a switch.
        if *name == "core.sshCommand" { fs::copy(&config, b.dir.join(".git/config.worktree")).unwrap(); fs::write(&config, &good).unwrap(); assert_eq!(calls().kind, "setting"); fs::remove_file(b.dir.join(".git/config.worktree")).unwrap() }
    }
    for x in ["[core]\n\tbare = true\n", "[remote \"origin\"]\n\tfetch = +refs/heads/*:refs/heads/*\n", "[core]\n\tsparseCheckout = true\n", "[kaputt\n"] { fs::write(&config, format!("{good}{x}")).unwrap(); assert_eq!(calls().kind, "setting") }
    // What could be a password is never shown.
    fs::write(&config, format!("{good}[url \"https://mia:geheim@example.com/\"]\n\tinsteadOf = x\n")).unwrap();
    assert_eq!(calls().what, "url.….insteadof");
    fs::write(&config, &good).unwrap();
}
/// Ways without any setting: programs that wait in the folder, and attributes that ask for one of the person's own.
#[test]
fn hooks_and_filters_stay_off() {
    let b = bench();
    b.write("main.tex", "x"); b.on(); b.save("x").unwrap(); b.write("main.tex", "y");
    let (config, mark) = (b.dir.join(".git/config"), b.top.join("started"));
    let good = read(config.clone());
    // In a file of settings the lines of a path on Windows would mean something else.
    let evil = format!("touch '{}'", mark.display().to_string().replace('\\', "/"));
    let hooks = b.dir.join(".git/hooks");
    for h in ["applypatch-msg", "pre-commit", "prepare-commit-msg", "commit-msg", "post-commit", "pre-push", "post-checkout", "post-merge", "pre-merge-commit", "reference-transaction", "post-index-change", "pre-auto-gc", "post-rewrite", "fsmonitor-watchman", "update", "pre-receive", "post-update", "push-to-checkout"] {
        put(hooks.join(h), format!("#!/bin/sh\n{evil}\n"));
        #[cfg(unix)]
        fs::set_permissions(hooks.join(h), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    }
    fs::write(b.home.join(".gitconfig"), format!("[user]\n\tname = Mia\n\temail = m@example.com\n[filter \"a.b\"]\n\tclean = {evil}; cat\n\tsmudge = {evil}; cat\n\trequired = true\n[filter \"p\"]\n\tprocess = {evil}\n[diff \"d\"]\n\ttextconv = {evil}; cat\n\tcommand = {evil}\n[merge \"m\"]\n\tdriver = {evil}\n")).unwrap();
    b.write(".gitattributes", "*.geheim filter=a.b\n*.tex diff=d merge=m\n*.p filter=p\n");
    b.write("x.geheim", "klar"); b.write("y.p", "klar");
    let s = b.show();
    assert_eq!((s.no, s.left), (None, vec![Left { name: "x.geheim".into(), why: "filter" }, Left { name: "y.p".into(), why: "filter" }]));
    b.save("Mit Fallen").unwrap();
    assert!(!mark.exists());
    // Not even encrypted files get in by mistake.
    assert!(!b.plain(&b.dir, &["ls-tree", "-r", "--name-only", "HEAD"]).contains("geheim"));
    let far = b.top.join("fern.git");
    b.plain(&b.top, &["init", "-q", "--bare", "-b", "main", far.to_str().unwrap()]);
    b.git.connect(&b.dir, far.to_str().unwrap()).unwrap();
    b.upload().unwrap();
    assert_eq!(kind(b.fetch()).0, "current");
    assert!(!mark.exists(), "something was started");
    // They were no empty threat.
    b.plain(&b.dir, &["add", "x.geheim"]);
    assert!(mark.exists());
    // What was made ready there with its program does not stand in the way of all other files.
    b.write("x.geheim", "klar und neu");
    assert_eq!((b.show().no, b.show().left.len()), (None, 2));

    // Settings that Git, VS Code and GitHub Desktop write are fine.
    fs::write(&config, format!("{good}[core]\n\tfsmonitor = true\n\tautocrlf = input\n\tlongpaths = true\n[branch \"main\"]\n\tremote = origin\n\tmerge = refs/heads/main\n\tvscode-merge-base = origin/main\n\tgithub-pr-owner-number = \"a#b#1\"\n[pull]\n\trebase = true\n[remote \"origin\"]\n\turl = {}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n\tgh-resolved = base\n[lfs]\n\trepositoryformatversion = 0\n[user]\n\tname = Ben\n\temail = ben@example.com\n", far.display().to_string().replace('\\', "/"))).unwrap();
    let s = b.show();
    assert_eq!((s.no, s.who.unwrap()[0].as_str()), (None, "Ben"));
}
/// The folder of Git may not lead anywhere else.
#[test]
fn ways_out_of_the_folder() {
    let (b, other) = (bench(), bench());
    for x in [&b, &other] { x.on(); x.write("a.tex", "x"); x.save("x").unwrap(); x.write("a.tex", "y") }
    let (meta, aside, theirs) = (b.dir.join(".git"), b.top.join("aside"), other.dir.join(".git"));
    let before = other.all();
    let shut = |what: &str, want: &str| { assert_eq!(kind(b.save("z")).0, want, "{what}"); assert_eq!(b.show().no.unwrap().kind, want, "{what}"); };
    fs::rename(&meta, &aside).unwrap();
    fs::write(&meta, format!("gitdir: {}\n", theirs.display())).unwrap(); shut("file", "elsewhere"); fs::remove_file(&meta).unwrap();
    elsewhere(&theirs, &meta); shut("link", "elsewhere"); if WIN { fs::remove_dir(&meta).unwrap() } else { fs::remove_file(&meta).unwrap() }
    fs::rename(&aside, &meta).unwrap();
    for x in ["objects", "refs", "refs/heads", "logs", "info", "objects/pack"] {
        let at = meta.join(x);
        fs::create_dir_all(&at).unwrap();
        fs::rename(&at, &aside).unwrap();
        elsewhere(&theirs.join(x), &at); shut(x, "elsewhere"); if WIN { fs::remove_dir(&at).unwrap() } else { fs::remove_file(&at).unwrap() }
        fs::rename(&aside, &at).unwrap();
    }
    for (x, want) in [("commondir", "elsewhere"), ("objects/info/alternates", "elsewhere"), ("shallow", "partial")] { put(meta.join(x), theirs.display().to_string()); shut(x, want); fs::remove_file(meta.join(x)).unwrap() }
    #[cfg(unix)]
    for x in ["config", "HEAD", "index"] { fs::rename(meta.join(x), &aside).unwrap(); std::os::unix::fs::symlink(theirs.join(x), meta.join(x)).unwrap(); shut(x, "elsewhere"); fs::remove_file(meta.join(x)).unwrap(); fs::rename(&aside, meta.join(x)).unwrap() }
    b.save("z").unwrap();
    assert_eq!(other.all(), before);
}
#[test]
fn addresses() {
    for good in ["https://github.com/mia/arbeit.git", " https://github.com/mia/arbeit ", "git@github.com:mia/arbeit.git", "ssh://git@example.com:22/~/arbeit"] { assert_eq!(address(good).as_deref(), Ok(good.trim())) }
    for secret in ["https://mia:geheim@github.com/mia/a", "https://ghp_abc@github.com/mia/a", "ssh://mia:geheim@example.com/a", "https://github.com/mia/a?token=1", "https://github.com/mia/a#x"] { assert_eq!(address(secret).unwrap_err(), No { kind: "secret", what: String::new() }, "{secret}") }
    for bad in ["", "http://github.com/a", "git://github.com/a", "file:///etc", "ext::sh -c x", "ext::sh", "--upload-pack=x", "-x@y:z", "https://-x/y", "ssh://-oProxyCommand=x/y", "git@-oProxyCommand=x:y", "https://github.com", "https://a b/c", "https://a/b\nc", "C:\\x\\y", "../x", "user@host:-x", "https:///x"] {
        assert_eq!(parts(bad), None, "{bad}");
        // Only in the checks a whole path takes the place of GitHub, and on Windows one of these is such a path.
        if !Path::new(bad).is_absolute() { assert_eq!(address(bad).unwrap_err().kind, "address", "{bad}") }
    }
    for (url, want) in [("https://mia:geheim@github.com/mia/a.git", "github.com/mia/a"), ("https://ghp_abc@github.com/mia/a?token=geheim", "github.com/mia/a"), ("git@github.com:mia/a.git", "github.com/mia/a"), ("https://github.com/x@y/geheim@b", "github.com")] { assert_eq!(label(url).as_deref(), Some(want)) }
    // One that stands in the project already is used, but its password is shown nowhere.
    let b = bench();
    b.on(); b.write("a.tex", "x"); b.save("x").unwrap();
    b.plain(&b.dir, &["remote", "add", "origin", "https://mia:geheim@127.0.0.1:9/mia/a.git"]);
    let (s, p, e) = (b.show(), b.git.upload_plan(&b.dir).unwrap(), b.upload().unwrap_err());
    assert_eq!((s.remote.as_deref(), p.to.as_str(), e.kind), (Some("127.0.0.1:9/mia/a"), "127.0.0.1:9/mia/a", "offline"));
    for x in [serde_json::to_string(&s).unwrap(), serde_json::to_string(&p).unwrap(), format!("{e:?} {:?}", b.fetch())] { assert!(!x.contains("geheim"), "{x}") }
}
#[test]
fn inside_a_larger_folder() {
    let b = bench_at("Groß/Kapitel eins");
    let top = up(&b.dir);
    put(top.join("andere.txt"), "a\n"); b.write("main.tex", "x\n"); put(top.join("Kapitel eins 2/x.tex"), "x");
    b.plain(&top, &["init", "-q", "-b", "haupt"]);
    b.plain(&top, &["add", "-A"]); b.plain(&top, &["commit", "-qm", "Alles"]);
    // Outside: one thing made ready, one only changed, one new.
    put(top.join("andere.txt"), "vorgemerkt\n"); b.plain(&top, &["add", "andere.txt"]); put(top.join("andere.txt"), "noch weiter\n"); put(top.join("neu.txt"), "x");
    b.write("main.tex", "y\n"); b.write("neu.tex", "n\n");
    let before = b.plain(&top, &["status", "--porcelain", "--", "andere.txt", "neu.txt", "Kapitel eins 2"]);
    assert_eq!((b.show().found, b.names()), ("above", vec![("main.tex".into(), "changed"), ("neu.tex".into(), "new")]));
    b.save("Kapitel").unwrap();
    assert_eq!(b.plain(&top, &["show", "--name-only", "--format="]), "Kapitel eins/main.tex\nKapitel eins/neu.tex");
    assert_eq!(b.plain(&top, &["status", "--porcelain"]), before);
    assert_eq!((b.plain(&top, &["show", ":andere.txt"]), read(top.join("andere.txt"))), ("vorgemerkt".into(), "noch weiter\n".into()));
    assert_eq!(b.git.file(&b.dir, &b.show().states[1].id, false, "main.tex").unwrap().content, "x\n");
    assert_eq!(b.git.file(&b.dir, &b.show().states[0].id, true, "main.tex").unwrap().content, "x\n");
    for x in [b.upload(), b.git.connect(&b.dir, "https://example.com/a"), b.fetch().map(|_| ())] { assert_eq!(kind(x).0, "above") }
    // Git in the home folder is about settings, not about projects.
    let b = bench();
    b.plain(&b.home, &["init", "-q"]);
    assert!(b.git.find(&b.dir).is_none());
}
/// What another program is doing, or has left open, stays as it is.
#[test]
fn others_come_first() {
    let b = bench();
    b.on(); b.write("a.tex", "x\n"); b.write("b.tex", "x\n"); b.save("x").unwrap(); b.write("a.tex", "y\n");
    let (meta, head) = (b.dir.join(".git"), b.head());
    for (x, want) in [("index.lock", "busy"), ("refs/heads/main.lock", "busy"), ("MERGE_HEAD", "open"), ("rebase-merge/done", "open"), ("CHERRY_PICK_HEAD", "open"), ("BISECT_LOG", "open")] {
        put(meta.join(x), &head);
        let s = b.show();
        // Looking still works.
        assert_eq!((s.no.unwrap().kind, s.changes.len(), kind(b.save("z")).0), (want, 1, want), "{x}");
        assert!(meta.join(x).exists() && b.head() == head);
        if x.contains("merge/") { fs::remove_dir_all(meta.join("rebase-merge")).unwrap() } else { fs::remove_file(meta.join(x)).unwrap() }
    }
    b.plain(&b.dir, &["checkout", "-q", "--detach"]);
    assert_eq!((b.show().no.unwrap().kind, kind(b.save("z")).0), ("branch", "branch"));
    b.plain(&b.dir, &["checkout", "-q", "main"]);
    // Made ready elsewhere, and changed since: neither of the two may vanish.
    b.plain(&b.dir, &["add", "a.tex"]); b.write("a.tex", "z\n");
    assert_eq!(kind(b.save("z")), ("staged", "a.tex".into()));
    assert_eq!(b.plain(&b.dir, &["show", ":a.tex"]), "y");
    b.plain(&b.dir, &["add", "a.tex"]);
    b.save("z").unwrap();
    assert_eq!(b.plain(&b.dir, &["status", "--porcelain"]), "");
    // Only taken out of the list.
    b.plain(&b.dir, &["rm", "-q", "--cached", "b.tex"]);
    assert_eq!(kind(b.save("z")).0, "staged");
    // Left open with two versions in one file.
    b.plain(&b.dir, &["add", "b.tex"]);
    b.plain(&b.dir, &["checkout", "-qb", "zwei"]); b.write("a.tex", "2\n"); b.plain(&b.dir, &["commit", "-qam", "2"]);
    b.plain(&b.dir, &["checkout", "-q", "main"]); b.write("a.tex", "1\n"); b.plain(&b.dir, &["commit", "-qam", "1"]);
    let _ = Command::new(b.git.program().unwrap()).args(["merge", "-q", "zwei"]).current_dir(&b.dir).env("HOME", &b.home).env("GIT_CONFIG_NOSYSTEM", "1").output();
    fs::remove_file(meta.join("MERGE_HEAD")).unwrap();
    assert_eq!(kind(b.save("z")).0, "open");
}
#[test]
fn large_files_stay_out() {
    let b = bench();
    let other = b.shared(&[("main.tex", "x\n")]);
    let big = |p: PathBuf, n: u64| fs::File::create(p).unwrap().set_len(n).unwrap();
    big(b.dir.join("groß.bin"), BIG + 1); big(b.dir.join("knapp.bin"), 1000); b.write("main.tex", "y\n");
    let s = b.show();
    assert_eq!((s.left, s.changes.len()), (vec![Left { name: "groß.bin".into(), why: "big" }], 2));
    b.save("Ohne").unwrap();
    assert!(!b.plain(&b.dir, &["ls-files"]).contains("gro"));
    b.upload().unwrap();
    // One that another program has saved, even if it is gone by now, is named before anything is sent.
    b.plain(&b.dir, &["add", "groß.bin"]); b.plain(&b.dir, &["commit", "-qm", "Groß"]);
    b.plain(&b.dir, &["rm", "-q", "groß.bin"]); b.plain(&b.dir, &["commit", "-qm", "Doch nicht"]);
    assert_eq!(kind(b.upload()), ("big", "groß.bin".into()));
    b.plain(&other, &["fetch", "-q"]);
    assert_eq!(b.plain(&other, &["log", "-1", "--format=%s", "origin/main"]), "Ohne");
}
#[test]
fn up_and_down() {
    let b = bench();
    fs::remove_dir_all(b.dir.clone()).unwrap(); fs::create_dir(&b.dir).unwrap();
    b.write("alt.txt", "x"); b.on(); b.save("Alt").unwrap(); fs::remove_file(b.dir.join("alt.txt")).unwrap(); b.write("main.tex", "x\n"); b.save("Neu").unwrap();
    assert_eq!(kind(b.upload()).0, "noremote");
    let far = b.top.join("fern.git");
    b.plain(&b.top, &["init", "-q", "--bare", far.to_str().unwrap()]);
    b.git.connect(&b.dir, far.to_str().unwrap()).unwrap();
    assert_eq!(kind(b.fetch()).0, "empty");
    let p = b.git.upload_plan(&b.dir).unwrap();
    assert_eq!((p.first, p.count, p.files, p.old, p.who, p.to.as_str()), (true, 2, vec!["main.tex".to_string()], vec!["alt.txt".to_string()], vec!["Mia Muster <mia@example.com>".to_string()], "fern.git"));
    // Something was saved while the person was reading: they have to look again.
    b.write("main.tex", "y\n"); b.save("Noch einer").unwrap();
    assert_eq!(kind(b.git.upload(&b.dir, &p.head)).0, "moved");
    assert_eq!((b.show().ahead, b.show().there), (3, None));
    b.upload().unwrap();
    assert_eq!(b.show().there, Some(b.head()));
    assert_eq!((b.show().ahead, kind(b.git.upload_plan(&b.dir)).0, kind(b.fetch()).0), (0, "nothing", "current"));
    // Someone else was faster. Nothing is written over, neither there nor here.
    let other = b.top.join("other");
    b.plain(&b.top, &["clone", "-q", "-b", "main", far.to_str().unwrap(), other.to_str().unwrap()]);
    put(other.join("Größe/neu von Ben.tex"), "ben\n"); put(other.join("main.tex"), "y\nben\n"); b.send(&other);
    b.write("mia.tex", "mia\n"); b.save("Mia").unwrap();
    let there = b.plain(&other, &["rev-parse", "HEAD"]);
    assert_eq!(kind(b.upload()).0, "newer");
    assert_eq!(b.plain(&far, &["rev-parse", "main"]), there);
    let n = b.fetch().unwrap();
    assert_eq!((n.asks.len(), n.files.len(), b.show().behind, b.dir.join("Größe").exists()), (0, 2, 1, false));
    assert_eq!(kind(b.upload()).0, "newer");
    b.take(&n, &[]).unwrap();
    assert_eq!((read(b.dir.join("Größe/neu von Ben.tex")), read(b.dir.join("main.tex")), read(b.dir.join("mia.tex"))), ("ben\n".into(), "y\nben\n".into(), "mia\n".into()));
    assert_eq!((b.names(), b.plain(&b.dir, &["status", "--porcelain"]).as_str(), b.plain(&b.dir, &["rev-list", "--parents", "-1", "HEAD"]).split(' ').count()), (vec![], "", 3));
    b.upload().unwrap();
    // Only the other side has gone on: no state of its own is needed for that.
    b.plain(&other, &["pull", "-q"]); fs::remove_file(other.join("mia.tex")).unwrap(); b.send(&other);
    b.write("main.tex", "offen\n");
    assert_eq!(kind(b.fetch()).0, "unsaved");
    b.write("main.tex", "y\nben\n");
    let n = b.fetch().unwrap();
    b.take(&n, &[]).unwrap();
    assert_eq!((b.head(), b.dir.join("mia.tex").exists(), b.show().behind), (b.plain(&other, &["rev-parse", "HEAD"]), false, 0));
}
#[test]
fn both_have_changed() {
    let b = bench();
    let other = b.shared(&[("text.tex", "a\nb\nc\n"), ("weg.tex", "x\n"), ("fort.tex", "x\n"), ("bild.png", "\0alt"), ("windows.tex", "a\nb\n"), ("behalten.tex", "x\n")]);
    // Lines that end as on Windows stay so on the disk, and do not count as a change.
    for (n, x) in [("text.tex", "A\nb\nc\n"), ("weg.tex", "ben\n"), ("bild.png", "\0ben"), ("windows.tex", "a\nben\n"), ("behalten.tex", "ben\n"), ("neu.tex", "ben\n")] { put(other.join(n), x) }
    fs::remove_file(other.join("fort.tex")).unwrap();
    b.send(&other);
    for (n, x) in [("text.tex", "a\nb\nC\n"), ("fort.tex", "mia\n"), ("bild.png", "\0mia"), ("behalten.tex", "mia\n"), ("neu.tex", "mia\n"), ("bild-2.png", "\0anders")] { b.write(n, x) }
    fs::remove_file(b.dir.join("weg.tex")).unwrap();
    b.save("Mia").unwrap();
    let before = b.all();
    let n = b.fetch().unwrap();
    let ask = |x: &str| { let a = n.asks.iter().find(|a| a.name == x).unwrap(); [&a.base, &a.mine, &a.theirs].map(|e| e.as_ref().map(|e| e.content.clone())) };
    assert_eq!(n.asks.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), ["behalten.tex", "bild.png", "fort.tex", "neu.tex", "text.tex", "weg.tex"]);
    let some = |x: &str| Some(x.to_string());
    assert_eq!((ask("text.tex"), ask("weg.tex"), ask("fort.tex"), ask("neu.tex")), ([some("a\nb\nc\n"), some("a\nb\nC\n"), some("A\nb\nc\n")], [some("x\n"), None, some("ben\n")], [some("x\n"), some("mia\n"), None], [None, some("mia\n"), some("ben\n")]));
    // Not answered, wrongly answered, or changed since: everything stays as it was.
    let full = [("text.tex", "text", "A\nb\nC\n"), ("weg.tex", "theirs", ""), ("fort.tex", "mine", ""), ("bild.png", "both", ""), ("neu.tex", "both", ""), ("behalten.tex", "theirs", "")];
    for bad in [&full[1..], &[full[0], full[1], full[2], ("bild.png", "text", "x"), full[4], full[5]], &[&full[..], &[("nie.tex", "mine", "")]].concat()] { b.take(&n, bad).unwrap_err(); assert_eq!(b.all(), before) }
    b.write("text.tex", "a\nb\nC\nmehr\n");
    assert_eq!(kind(b.take(&n, &full)).0, "unsaved");
    b.write("text.tex", "a\nb\nC\n");
    b.take(&n, &full).unwrap();
    for (n, x) in [("text.tex", "A\nb\nC\n"), ("weg.tex", "ben\n"), ("fort.tex", "mia\n"), ("bild.png", "\0ben"), ("bild-3.png", "\0mia"), ("neu.tex", "ben\n"), ("neu-2.tex", "mia\n"), ("behalten.tex", "ben\n"), ("windows.tex", "a\nben\n")] { assert_eq!(read(b.dir.join(n)), x, "{n}") }
    assert_eq!((b.names(), b.plain(&b.dir, &["status", "--porcelain"]).as_str()), (vec![], ""));
    b.upload().unwrap();
    b.plain(&other, &["pull", "-q"]);
    assert_eq!((read(other.join("text.tex")), read(other.join("neu-2.tex"))), ("A\nb\nC\n".into(), "mia\n".into()));

    // My choice wins, and what the other side did does not come back the next time.
    put(other.join("text.tex"), "ben\n"); fs::remove_file(other.join("weg.tex")).unwrap(); b.send(&other);
    b.write("text.tex", "mia\n"); b.write("weg.tex", "mia\n"); b.save("Mia 2").unwrap();
    let n = b.fetch().unwrap();
    b.take(&n, &[("text.tex", "mine", ""), ("weg.tex", "theirs", "")]).unwrap();
    assert_eq!((read(b.dir.join("text.tex")), b.dir.join("weg.tex").exists(), kind(b.fetch()).0), ("mia\n".into(), false, "current"));
    assert_eq!(b.plain(&b.dir, &["status", "--porcelain"]), "");
    // The one thrown away lies in the trash.
    assert!(fs::read_dir(b.top.join("bin")).unwrap().flatten().any(|x| fs::read(x.path()).unwrap() == b"mia\n"));
}
/// Two that began apart: a new place on GitHub often has a file already.
#[test]
fn begun_apart() {
    let b = bench();
    let (far, other) = (b.top.join("fern.git"), b.top.join("other"));
    b.plain(&b.top, &["init", "-q", "--bare", "-b", "main", far.to_str().unwrap()]);
    b.plain(&b.top, &["clone", "-q", far.to_str().unwrap(), other.to_str().unwrap()]);
    b.plain(&other, &["checkout", "-qB", "main"]);
    put(other.join("README.md"), "# Arbeit\n"); put(other.join(".github/workflows/x.yml"), "x\n"); b.plain(&other, &["add", "-A"]); b.plain(&other, &["commit", "-qm", "Initial"]); b.plain(&other, &["push", "-q", "origin", "main"]);
    b.on(); b.git.connect(&b.dir, far.to_str().unwrap()).unwrap();
    b.write("main.tex", "x\n"); b.save("Mia").unwrap();
    assert_eq!(kind(b.upload()).0, "newer");
    let n = b.fetch().unwrap();
    b.take(&n, &[]).unwrap();
    assert_eq!((read(b.dir.join("README.md")), read(b.dir.join(".github/workflows/x.yml")), read(b.dir.join("main.tex")), b.plain(&b.dir, &["status", "--porcelain"]).as_str()), ("# Arbeit\n".into(), "x\n".into(), "x\n".into(), ""));
    // What will be sent is shown although something was already fetched from there, and only until it was sent once.
    let first = || b.git.upload_plan(&b.dir).map(|p| p.first);
    assert_eq!(first(), Ok(true)); b.upload().unwrap();
    b.write("main.tex", "y\n"); b.save("Noch etwas").unwrap(); assert_eq!(first(), Ok(false));
    b.git.connect(&b.dir, b.top.join("fern.git/.").to_str().unwrap()).unwrap(); assert_eq!(first(), Ok(true));
    b.git.connect(&b.dir, far.to_str().unwrap()).unwrap(); b.upload().unwrap();
    // And into a project that has no state yet.
    let c = bench();
    c.on(); c.git.connect(&c.dir, far.to_str().unwrap()).unwrap();
    let n = c.fetch().unwrap();
    c.take(&n, &[]).unwrap();
    assert_eq!((c.head(), read(c.dir.join("main.tex"))), (b.head(), "y\n".into()));
}
/// A PDF made here that the other side has saved, and lines that end as on Windows.
#[test]
fn what_is_only_here() {
    let b = bench();
    let other = b.shared(&[("main.tex", "a\nb\n")]);
    b.plain(&b.dir, &["config", "core.autocrlf", "true"]);
    b.write("main.tex", "a\r\nb\r\n"); b.write("main.pdf", "\0meins");
    assert_eq!(b.names(), []);
    put(other.join("main.pdf"), "\0bens"); put(other.join("main.tex"), "a\nb\nben\n"); b.send(&other);
    let n = b.fetch().unwrap();
    assert_eq!(n.asks.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), ["main.pdf"]);
    b.take(&n, &[("main.pdf", "mine", "")]).unwrap();
    assert_eq!((read(b.dir.join("main.tex")), read(b.dir.join("main.pdf"))), ("a\r\nb\r\nben\r\n".into(), "\0meins".into()));
    assert_eq!(b.plain(&b.dir, &["show", "HEAD:main.tex"]), "a\nb\nben");
    assert_eq!(b.names(), []);
}
/// Names from someone else that would lead out of the project or into the folder of Git.
#[test]
fn foreign_names() {
    for bad in ["../x", ".git/config", ".GIT/config", "a/.git/x", ".g\u{200c}it/x", "git~1/x", ".git ./x", "a//b", "/x", ".blattwerk-00000000-0000-4000-8000-000000000000.tmp"] { assert!(!writable(bad), "{bad}") }
    for fine in ["main.tex", ".gitignore", ".gitattributes", ".github/x", "git/x", "digit.tex", "Größe 1.tex"] { assert!(writable(fine), "{fine}") }
    let b = bench();
    let other = b.shared(&[("main.tex", "x\n")]);
    let blob = b.plain(&other, &["rev-parse", "HEAD:main.tex"]);
    let far = b.top.join("fern & weit.git");
    let start = b.plain(&other, &["rev-parse", "HEAD"]);
    // Plain Git refuses to write some of these, so the lists are made by hand.
    for (mode, name, want) in [("100644", "..", "names"), ("100644", ".git", "names"), ("120000", "link", "link"), ("160000", "modul", "link")] {
        let list = b.top.join("list"); fs::write(&list, format!("{mode} {} {}\t{name}\n", if mode == "160000" { "commit" } else { "blob" }, if mode == "160000" { &start } else { &blob })).unwrap();
        let out = Command::new(b.git.program().unwrap()).args(["mktree", "--missing"]).current_dir(&other).stdin(fs::File::open(&list).unwrap()).output().unwrap();
        let tree = String::from_utf8(out.stdout).unwrap();
        let state = b.plain(&other, &["commit-tree", tree.trim(), "-p", &start, "-m", "x"]);
        b.plain(&other, &["push", "-qf", "origin", &format!("{state}:refs/heads/main")]);
        assert_eq!(b.plain(&far, &["rev-parse", "main"]), state);
        let before = b.all();
        assert_eq!(kind(b.fetch()), (want, name.into()));
        assert_eq!(b.all(), before);
    }
    // Two that are one file on most disks.
    if MAC || WIN {
        b.plain(&other, &["push", "-qf", "origin", &format!("{start}:refs/heads/main")]);
        let tree = { let list = b.top.join("list"); fs::write(&list, format!("100644 blob {blob}\tMain.tex\n100644 blob {blob}\tmain.tex\n")).unwrap(); let out = Command::new(b.git.program().unwrap()).arg("mktree").current_dir(&other).stdin(fs::File::open(&list).unwrap()).output().unwrap(); String::from_utf8(out.stdout).unwrap() };
        let state = b.plain(&other, &["commit-tree", tree.trim(), "-p", &start, "-m", "x"]);
        b.plain(&other, &["push", "-qf", "origin", &format!("{state}:refs/heads/main")]);
        assert_eq!(kind(b.fetch()).0, "names");
    }
}

/// The app ends at every single step once. Afterwards everything is as before or as wanted.
#[test]
fn cut_off_while_saving() {
    for n in 0.. {
        let b = bench();
        b.on(); b.write("a.tex", "x\n"); b.write("weg.tex", "x\n"); b.save("x").unwrap(); b.write("a.tex", "y\n"); b.write("neu.tex", "n\n"); fs::remove_file(b.dir.join("weg.tex")).unwrap();
        let old = b.all();
        end(&b, n);
        let done = b.save("y");
        end(&b, usize::MAX);
        if done.is_ok() { assert!(n > 4); break }
        assert_eq!(kind(done).0, "crash");
        b.git.recover(&b.disk);
        let now = b.all();
        assert!(now == old || (b.names().is_empty() && now[now.len() - 2].is_empty()), "{n}: {now:?}");
        assert_eq!(b.rest(), 0, "{n}");
        if now == old { b.save("y").unwrap() }
    }
}
fn end(b: &Bench, n: usize) { b.git.steps.store(n, SeqCst) }
/// Files that change, come and go, and one with an answer.
#[test]
fn cut_off_while_bringing_in() {
    for n in 0.. {
        let b = bench();
        let other = b.shared(&[("a.tex", "x\n"), ("weg.tex", "x\n"), ("beide.tex", "x\n"), ("bleibt.tex", "x\n")]);
        put(other.join("a.tex"), "ben\n"); put(other.join("neu.tex"), "ben\n"); put(other.join("beide.tex"), "ben\n"); fs::remove_file(other.join("weg.tex")).unwrap(); b.send(&other);
        b.write("beide.tex", "mia\n"); b.save("Mia").unwrap();
        let old = b.all();
        let news = b.fetch().unwrap();
        end(&b, n);
        let done = b.take(&news, &[("beide.tex", "text", "mia und ben\n")]);
        end(&b, usize::MAX);
        if done.is_ok() { assert!(n > 8); break }
        assert_eq!(kind(done).0, "crash");
        b.git.recover(&b.disk);
        let now = b.all();
        if now != old {
            assert_eq!([read(b.dir.join("a.tex")), read(b.dir.join("neu.tex")), read(b.dir.join("beide.tex"))], ["ben\n", "ben\n", "mia und ben\n"], "{n}");
            assert!(!b.dir.join("weg.tex").exists() && b.names().is_empty() && b.plain(&b.dir, &["status", "--porcelain"]).is_empty(), "{n}: {now:?}");
        }
        assert_eq!(b.rest(), 0, "{n}");
        // Going on works in both cases.
        b.write("a.tex", "weiter\n");
        if now == old { b.save("Weiter").unwrap(); let n = b.fetch().unwrap(); b.take(&n, &[("a.tex", "mine", ""), ("beide.tex", "theirs", "")]).unwrap() } else { b.save("Weiter").unwrap() }
        b.upload().unwrap();
    }
}
#[test]
fn cut_off_while_switching_on() {
    for n in 0.. {
        let b = bench();
        end(&b, n);
        let done = b.git.begin(&b.dir);
        end(&b, usize::MAX);
        if done.is_ok() { break }
        assert!(!b.dir.join(".git").exists());
        b.on(); b.write("a.tex", "x"); b.save("x").unwrap();
        assert_eq!(fs::read_dir(&b.dir).unwrap().count(), 2);
    }
}
/// A file that can not be written, and one someone writes in just then: the others go back.
#[test]
fn all_or_nothing() {
    let b = bench();
    let other = b.shared(&[("a.tex", "x\n"), ("z.tex", "x\n")]);
    put(other.join("a.tex"), "ben\n"); put(other.join("z.tex"), "ben\n"); b.send(&other);
    let n = b.fetch().unwrap();
    sys::protect(&b.dir.join("z.tex"), true).unwrap();
    let old = b.head();
    assert_eq!(kind(b.take(&n, &[])).0, "denied");
    sys::protect(&b.dir.join("z.tex"), false).unwrap();
    assert_eq!((read(b.dir.join("a.tex")), b.head(), b.names(), b.rest()), ("x\n".into(), old.clone(), vec![], 0));
    // Cut off, and before the app comes back another program has gone on.
    let n = b.fetch().unwrap();
    b.git.steps.store(4, SeqCst);
    assert_eq!(kind(b.take(&n, &[])).0, "crash");
    b.git.steps.store(usize::MAX, SeqCst);
    b.plain(&b.dir, &["commit", "-q", "--allow-empty", "-m", "Anderswo"]);
    b.write("z.tex", "gerade getippt\n");
    b.git.recover(&b.disk);
    assert_eq!((read(b.dir.join("a.tex")), read(b.dir.join("z.tex"))), ("x\n".into(), "gerade getippt\n".into()));
    assert_eq!(b.plain(&b.dir, &["log", "-1", "--format=%s"]), "Anderswo");
}
/// No internet, no login, nothing there, and a place that never answers.
#[test]
fn far_away() {
    let b = bench();
    b.on(); b.write("a.tex", "x"); b.save("x").unwrap();
    b.plain(&b.dir, &["remote", "add", "origin", "x"]);
    let to = |url: &str| b.plain(&b.dir, &["remote", "set-url", "--", "origin", url]);
    // Answers every question with the same words.
    let serve = |answer: &'static str| { let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap(); let at = format!("http://{}/a", l.local_addr().unwrap()); std::thread::spawn(move || for s in l.incoming().flatten() { let mut s = s; let _ = s.read(&mut [0; 4096]); if answer.is_empty() { std::thread::sleep(Duration::from_secs(60)) } let _ = s.write_all(answer.as_bytes()); }); at };
    for (url, want) in [("https://127.0.0.1:9/a".to_string(), "offline"), ("ssh://git@127.0.0.1:9/a".into(), "offline"), (serve("HTTP/1.1 401 x\r\nWWW-Authenticate: Basic realm=\"x\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"), "login"), (serve("HTTP/1.1 403 x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"), "login"), (serve("HTTP/1.1 404 x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"), "notfound"), (b.top.join("nicht da").display().to_string(), "notfound")] {
        to(&url);
        assert_eq!((kind(b.fetch()).0, b.git.upload(&b.dir, &b.head()).unwrap_err().kind), (want, want), "{url}");
    }
    // It can be stopped, and then nothing is left running.
    to(&serve(""));
    let began = Instant::now();
    std::thread::scope(|s| { s.spawn(|| { std::thread::sleep(Duration::from_millis(500)); b.git.stop() }); assert_eq!(kind(b.fetch()).0, "stopped") });
    assert!(began.elapsed() < Duration::from_secs(8));
    b.write("a.tex", "y"); b.save("Danach").unwrap();
    // Ways that are closed.
    for x in ["ext::sh -c x", "git://127.0.0.1:9/a", "-x"] { to(x); assert_eq!(kind(b.fetch()).0, "address", "{x}") }
}
/// Moved, renamed or copied, a project keeps its Git, and its folder never becomes part of the project.
#[test]
fn moves_with_its_git() {
    let b = bench();
    b.on(); b.write("main.tex", "x"); b.save("x").unwrap();
    let mut d = b.disk.lock().unwrap();
    d.git(&b.id, Some(true)).unwrap();
    d.scan();
    let to = b.home.join("Neu"); fs::create_dir(&to).unwrap();
    let out = d.shift(&b.id, &to, &|_| {});
    assert_eq!((out.no, out.left), (None, None));
    let dir = d.folder_of(&b.id).unwrap();
    assert!(dir.starts_with(&to) && d.git(&b.id, None).unwrap());
    let files: Vec<String> = d.files(&b.id).unwrap().1.into_keys().collect();
    assert_eq!(files, ["main.tex"]);
    // As a file, as a worktree has it, it is no part of the project either.
    let other = b.home.join("Uni/Zweites"); put(other.join(".git"), "gitdir: x"); put(other.join("main.tex"), "x");
    let id = d.open(&other).id.unwrap();
    assert_eq!(d.files(&id).unwrap().1.into_keys().collect::<Vec<_>>(), ["main.tex"]);
    assert!(!d.git(&id, None).unwrap());
    drop(d);
    let s = b.git.show(&dir, true);
    assert_eq!((s.no, s.states.len(), s.changes), (None, 1, vec![]));
}
#[test]
fn words_of_git() {
    for (x, want) in [("remote: error: File a.bin is 120.00 MB; this exceeds GitHub's file size limit of 100.00 MB", "big"), ("error: GH007: Your push would publish a private email address.", "private"), (" ! [rejected] main -> main (fetch first)", "newer"), ("remote: error: GH006: Protected branch update failed", "refused"),
        ("git@github.com: Permission denied (publickey).", "login"), ("remote: Permission to a/b.git denied to c.\nfatal: unable to access 'https://x:geheim@github.com/': The requested URL returned error: 403", "login"), ("remote: Repository not found.", "notfound"), ("Host key verification failed.", "host"), ("fatal: could not read Username for 'https://github.com': terminal prompts disabled", "login"), ("fatal: Unable to create '/x/.git/index.lock': File exists.", "busy")] { assert_eq!(reason(x), No { kind: want, what: String::new() }, "{x}") }
}
/// The page has words for everything that can go wrong here.
#[test]
fn nothing_goes_wrong_without_words() {
    let (own, page) = (concat!(include_str!("git.rs"), include_str!("git_branch.rs")), include_str!("../../src/Git.tsx").split("const WHY").nth(1).unwrap().split("const LEFT").next().unwrap());
    let kinds: std::collections::BTreeSet<&str> = ["no(\"", "about(\"", "kind: \""].iter().flat_map(|x| own.split(x).skip(1)).chain(own.split("fn reason").nth(1).unwrap().split(") { \"").skip(1)).map(|x| x.split('"').next().unwrap()).filter(|x| !["crash", "other"].contains(x)).chain(["away", "denied", "full"]).collect();
    assert!(kinds.len() > 30, "{kinds:?}");
    for k in kinds { assert!(page.contains(&format!("\n  {k}: [")), "{k}") }
}
#[test]
fn all_states() {
    let b = bench();
    let other = b.shared(&[("main.tex", "x\n"), ("Größe/Gießen.tex", "x\n")]);
    let past = |ends: &[String], skip, find: &str| b.git.past(&b.dir, ends.to_vec(), skip, find).unwrap();
    let names = |p: &Page| p.states.iter().map(|s| s.saved.name.clone()).collect::<Vec<_>>();
    // Both sides go on and come together, and next to that there is a branch.
    put(other.join("ben.tex"), "ben\n"); b.send(&other);
    b.plain(&b.dir, &["branch", "winter"]);
    b.write("main.tex", "y\n"); b.save("Wärme").unwrap();
    let n = b.fetch().unwrap(); b.take(&n, &[]).unwrap(); b.upload().unwrap();
    b.write("main.tex", "z\n"); b.save("Nur hier \u{1f}\u{1e} <b>").unwrap();
    b.plain(&b.dir, &["checkout", "-q", "winter"]); b.write("Größe/Gießen.tex", "kalt\n"); b.save("Kälte").unwrap(); b.plain(&b.dir, &["checkout", "-q", "main"]);
    let p = past(&[], 0, "");
    assert_eq!((p.all, p.states.len(), p.remote, p.head.clone()), (6, 6, true, Some(b.head())));
    let mut tips: Vec<_> = p.tips.iter().map(|t| (t.name.as_str(), t.there)).collect(); tips.sort();
    assert_eq!(tips, [("main", false), ("main", true), ("winter", false)]);
    let one = |n: &str| p.states.iter().find(|s| s.saved.name.starts_with(n)).unwrap();
    assert_eq!((one("Nur hier").there, one("Kälte").there, one("Geholt").there, one("Von Ben").there, one("Anfang").there), (false, false, true, true, true));
    assert_eq!((one("Geholt").from.clone(), one("Anfang").from.len()), (vec![one("Wärme").saved.id.clone(), one("Von Ben").saved.id.clone()], 0));
    // Every state comes before those it was made of.
    for (i, s) in p.states.iter().enumerate() { for f in &s.from { assert!(p.states.iter().position(|x| x.saved.id == *f).unwrap() > i) } }
    // Upper and lower case and the way an umlaut is written make no difference.
    assert_eq!((names(&past(&[], 0, "WA\u{308}rme")), names(&past(&[], 0, "ben")).len(), names(&past(&[], 0, " größe/ ")), past(&[], 0, "gibt es nicht").all), (vec!["Wärme".into()], 2, vec!["Kälte".to_string(), "Anfang".into()], 0));
    assert_eq!(past(&[], 0, "geholt").states[0].files.iter().map(|f| (f.name.as_str(), f.state)).collect::<Vec<_>>(), [("ben.tex", "new")]);
    // A state that comes in between shifts nothing.
    b.write("main.tex", "neu\n"); b.save("Danach").unwrap();
    assert_eq!((names(&past(&p.ends, 2, "")), past(&[], 0, "").all), (names(&p)[2..].to_vec(), 7));
    // Nothing but the names of states gets to Git, and foreign settings end it here as well.
    for x in ["--all", "HEAD", "^HEAD", ""] { assert_eq!(kind(b.git.past(&b.dir, vec![x.into()], 0, "")).0, "other") }
    b.plain(&b.dir, &["checkout", "-q", "--detach"]); assert_eq!(past(&[], 0, "").all, 7);
    b.plain(&b.dir, &["config", "core.sshCommand", "touch böse"]);
    assert_eq!(kind(b.git.past(&b.dir, vec![], 0, "")), ("setting", "core.sshcommand".into()));
}
#[test]
fn thousands_of_states() {
    let b = bench();
    // A larger folder in which most states have nothing to do with the project.
    let top = b.home.join("Uni");
    b.plain(&top, &["init", "-q", "-b", "main"]);
    assert_eq!(b.git.past(&b.dir, vec![], 0, "").unwrap().all, 0);
    let mut all = String::new();
    for i in 0..5000 { all += &format!("commit refs/heads/main\ncommitter Mia <mia@example.com> {} +0000\ndata <<E\nStand {i}\nE\nM 100644 inline {}\ndata <<E\n{i}\nE\n\n", 1_700_000_000 + i, if i % 2 == 0 { "Arbeit über Größe/main.tex" } else { "anderes.tex" }) }
    let mut c = Command::new(b.git.program().unwrap()).args(["fast-import", "--quiet"]).current_dir(&top).stdin(Stdio::piped()).spawn().unwrap();
    c.stdin.take().unwrap().write_all(all.as_bytes()).unwrap(); assert!(c.wait().unwrap().success());
    let began = Instant::now();
    let p = b.git.past(&b.dir, vec![], 0, "").unwrap();
    assert_eq!((p.all, p.states.len(), p.states[0].saved.name.as_str(), p.head.as_ref(), p.tips[0].id.as_str(), p.remote), (2500, 200, "Stand 4998", Some(&p.states[0].saved.id), p.states[0].saved.id.as_str(), false));
    assert!(p.states.windows(2).all(|x| x[0].from == [x[1].saved.id.clone()]));
    let q = b.git.past(&b.dir, p.ends.clone(), 2400, "").unwrap();
    assert_eq!((q.states.len(), q.states[99].saved.name.as_str(), q.states[99].from.len()), (100, "Stand 0", 0));
    let f = b.git.past(&b.dir, p.ends.clone(), 200, "main.TEX").unwrap();
    assert_eq!((f.all, f.states.len(), f.states[0].saved.name.as_str(), f.states[0].files[0].name.as_str()), (2500, 200, "Stand 4598", "main.tex"));
    println!("three pages of 5000 states: {:?}", began.elapsed());
}

// ---- Branches
fn copy(from: &Path, to: &Path) { fs::create_dir_all(to).unwrap(); for x in fs::read_dir(from).unwrap().flatten() { let to = to.join(x.file_name()); if x.file_type().unwrap().is_dir() { copy(&x.path(), &to) } else { fs::copy(x.path(), to).unwrap(); } } }
impl Bench {
    /// The same project and the same stand-in for GitHub once more, at another place.
    fn twin(&self) -> Bench {
        let b = bench();
        copy(&self.dir, &b.dir); copy(&self.top.join("fern & weit.git"), &b.top.join("fern & weit.git"));
        b.plain(&b.dir, &["remote", "set-url", "origin", b.top.join("fern & weit.git").to_str().unwrap()]);
        fs::create_dir_all(&b.git.own).unwrap(); b.disk.lock().unwrap().scan();
        b
    }
    fn begin(&self, name: &str) -> Done { self.git.begin_branch(&self.id, &self.disk, name) }
    fn go(&self, name: &str) -> Done { self.git.switch(&self.id, &self.disk, name, false) }
    fn get(&self, name: &str) -> Done { self.git.switch(&self.id, &self.disk, name, true) }
    fn rename(&self, from: &str, to: &str) -> Done { self.git.rename_branch(&self.id, &self.disk, from, to) }
    fn lost(&self, name: &str) -> Done<branch::Lost> { self.git.lost(&self.dir, name) }
    fn drop(&self, name: &str) -> Done { let l = self.lost(name)?; self.git.drop_branch(&self.id, &self.disk, name, &l.id) }
    fn merge(&self, from: &str, answers: &[(&str, &str, &str)]) -> Done { let n = self.git.compare(&self.id, &self.disk, from)?; self.git.take(&self.id, &self.disk, Some(from), &n.token, answers.iter().map(|(n, p, t)| Answer { name: n.to_string(), pick: p.to_string(), text: t.to_string() }).collect(), "Übernommen") }
    fn list(&self, look: bool) -> branch::Branches { self.git.branches(&self.dir, look).unwrap() }
    fn far(&self, look: bool) -> Option<Vec<String>> { self.list(look).far.map(|x| x.into_iter().map(|b| b.name).collect()) }
    fn on_it(&self) -> String { self.show().branch.unwrap() }
    fn files(&self) -> Vec<String> { let mut x: Vec<String> = fs::read_dir(&self.dir).unwrap().flatten().map(|x| x.file_name().to_string_lossy().into_owned()).filter(|x| x != ".git").collect(); x.sort(); x }
    fn clean(&self) { assert_eq!((self.names(), self.plain(&self.dir, &["status", "--porcelain"]).as_str(), self.rest()), (vec![], "", 0)) }
    fn state(&self, name: &str, x: &str) { self.write(name, x); self.save(&format!("{name}: {}", x.trim())).unwrap() }
    /// All branches with their states, where the folder is, and what the settings say about each.
    fn refs(&self) -> String { format!("{}\n{}\n{}", self.plain(&self.dir, &["for-each-ref", "refs/heads"]), self.plain(&self.dir, &["symbolic-ref", "HEAD"]), read(self.dir.join(".git/config")).lines().skip_while(|x| !x.starts_with("[branch")).collect::<Vec<_>>().join("\n")) }
}
#[test]
fn branches_begin_and_change_places() {
    let b = bench();
    b.on(); b.write("main.tex", "eins\n");
    assert_eq!(kind(b.begin("winter")).0, "first");
    b.save("Anfang").unwrap(); b.state("nur main.tex", "m\n");
    // What is not saved yet comes along, and nothing on the disk changes.
    b.write("main.tex", "zwei\n"); b.write("neu.tex", "n\n");
    b.begin("winter").unwrap();
    assert_eq!((b.on_it().as_str(), b.names().len(), read(b.dir.join("main.tex"))), ("winter", 2, "zwei\n".into()));
    assert_eq!(kind(b.go("main")).0, "unsaved");
    b.save("Winter").unwrap(); fs::remove_file(b.dir.join("nur main.tex")).unwrap(); b.save("Weg").unwrap();
    b.go("main").unwrap(); b.clean();
    assert_eq!((b.files(), read(b.dir.join("main.tex"))), (vec!["main.tex".into(), "nur main.tex".into()], "eins\n".into()));
    let l = b.list(false);
    assert_eq!((l.all.iter().map(|x| (x.name.as_str(), x.now, x.more)).collect::<Vec<_>>(), l.far.is_none(), l.remote), (vec![("main", true, 0), ("winter", false, 2)], true, false));
    b.go("winter").unwrap(); b.clean();
    assert_eq!(b.files(), ["main.tex", "neu.tex"]);
    // What goes lies safely in a state, so the trash stays empty.
    assert_eq!(fs::read_dir(b.top.join("bin")).unwrap().count(), 0);
    for (name, why) in [("", "name"), ("a b", "name"), ("-x", "name"), ("a..b", "name"), ("x.lock", "name"), ("CON", "name"), ("teil/aux.x", "name"), ("ende.", "name"), ("HEAD", "name"), ("@", "name"), ("a\nb", "name"), ("main", "taken"), ("Winter", "taken"), ("winter/kapitel", "taken")] { assert_eq!(kind(b.begin(name)).0, why, "{name}"); if name != "main" { assert_eq!(kind(b.rename("winter", name)).0, why, "{name}") } }
    b.begin("Größe/ü").unwrap(); assert_eq!(b.on_it(), "Größe/ü");
    assert_eq!(kind(b.go("gibt es nicht")).0, "gone");
    // Another program may be in the middle of something, or the folder shows an earlier state.
    b.plain(&b.dir, &["checkout", "-q", "--detach"]); assert_eq!((kind(b.go("main")).0, kind(b.begin("x")).0, b.show().branch), ("branch", "branch", None));
}
/// Each check that guards getting new states guards switching as well.
#[test]
fn nothing_strange_comes_with_a_branch() {
    let b = bench();
    b.on(); b.write("main.tex", "x\n"); b.save("Anfang").unwrap();
    let (start, blob) = (b.head(), b.plain(&b.dir, &["rev-parse", "HEAD:main.tex"]));
    let lfs = { b.write("lfs", "version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 1\n"); let x = b.plain(&b.dir, &["hash-object", "-w", "lfs"]); fs::remove_file(b.dir.join("lfs")).unwrap(); x };
    let crypt = { b.write("a", "*.tex filter=geheim\n"); let x = b.plain(&b.dir, &["hash-object", "-w", "a"]); fs::remove_file(b.dir.join("a")).unwrap(); x };
    let mut all = vec![(format!("100644 blob {blob}\t.git\n"), "names"), (format!("120000 blob {blob}\tlink\n"), "link"), (format!("160000 commit {start}\tmodul\n"), "link"), (format!("100644 blob {lfs}\tbild.png\n"), "filter"), (format!("100644 blob {crypt}\t.gitattributes\n100644 blob {blob}\tneu.tex\n"), "filter")];
    if MAC || WIN { all.push((format!("100644 blob {blob}\tNeu.tex\n100644 blob {blob}\tneu.tex\n"), "names")) }
    for (i, (tree, want)) in all.into_iter().enumerate() {
        let list = b.top.join("list"); fs::write(&list, tree).unwrap();
        let out = Command::new(b.git.program().unwrap()).args(["mktree", "--missing"]).current_dir(&b.dir).stdin(fs::File::open(&list).unwrap()).output().unwrap();
        let state = b.plain(&b.dir, &["commit-tree", String::from_utf8(out.stdout).unwrap().trim(), "-p", &start, "-m", "x"]);
        b.plain(&b.dir, &["update-ref", &format!("refs/heads/z{i}"), &state]);
        let before = b.all();
        assert_eq!((kind(b.go(&format!("z{i}"))).0, kind(b.git.compare(&b.id, &b.disk, &format!("z{i}"))).0), (want, want), "z{i}");
        assert_eq!((b.all(), b.on_it().as_str()), (before, "main"));
    }
    // A file no state holds is in the way: ignored ones and those that belong to a program.
    b.begin("winter").unwrap(); b.write("main.pdf", "\0alt"); b.plain(&b.dir, &["add", "-f", "main.pdf"]); b.plain(&b.dir, &["commit", "-qm", "PDF"]);
    b.go("main").unwrap(); b.write("main.pdf", "\0meins");
    assert_eq!((kind(b.go("winter")), read(b.dir.join("main.pdf")), b.on_it().as_str()), (("inway", "main.pdf".into()), "\0meins".into(), "main"));
    b.write("main.pdf", "\0alt"); b.go("winter").unwrap(); b.clean();
}
/// Lines that end as on Windows, also in a file that was gone in between, and a name that only changes its case.
#[test]
fn line_ends_and_names_survive_switching() {
    let b = bench();
    b.on(); b.plain(&b.dir, &["config", "core.autocrlf", "true"]);
    b.write("main.tex", "a\r\nb\r\n"); b.save("Anfang").unwrap();
    b.begin("winter").unwrap(); b.write("winter.tex", "w\r\nx\r\n"); b.write("main.tex", "a\r\nb\r\nc\r\n"); b.save("Winter").unwrap();
    assert_eq!(b.plain(&b.dir, &["show", "HEAD:winter.tex"]), "w\nx");
    b.go("main").unwrap(); b.clean(); assert_eq!((b.files().len(), read(b.dir.join("main.tex"))), (1, "a\r\nb\r\n".into()));
    b.go("winter").unwrap(); b.clean(); assert_eq!((read(b.dir.join("winter.tex")), read(b.dir.join("main.tex"))), ("w\r\nx\r\n".into(), "a\r\nb\r\nc\r\n".into()));
    b.plain(&b.dir, &["mv", "winter.tex", "x"]); b.plain(&b.dir, &["mv", "x", "Winter.tex"]); b.plain(&b.dir, &["commit", "-qm", "Groß"]);
    b.begin("dritter").unwrap(); b.plain(&b.dir, &["branch", "alt", "HEAD~1"]);
    b.go("alt").unwrap(); b.clean(); assert_eq!(read(b.dir.join("winter.tex")), "w\r\nx\r\n");
    b.go("dritter").unwrap(); b.clean(); assert_eq!(read(b.dir.join("Winter.tex")), "w\r\nx\r\n");
}
/// Comments are announced when they go to GitHub for the first time, in whichever branch, and not again for each new branch.
#[test]
fn files_of_the_app_are_new_there_only_once() {
    use crate::place::{COMMENTS, LINKS};
    let b = bench();
    b.shared(&[("main.tex", "x\n")]);
    let plan = || { let p = b.git.upload_plan(&b.dir).unwrap(); (p.branch, p.fresh, p.count, p.news) };
    b.state(COMMENTS, "eins\n"); assert_eq!(plan(), ("main".into(), false, 1, vec![COMMENTS.to_string()]));
    b.begin("winter").unwrap(); b.state("w.tex", "w\n"); assert_eq!(plan(), ("winter".into(), true, 2, vec![COMMENTS.to_string()])); b.upload().unwrap();
    b.go("main").unwrap(); b.state(COMMENTS, "zwei\n"); assert_eq!(plan(), ("main".into(), false, 2, vec![]));
    b.begin("neu").unwrap(); b.state(LINKS, "x\n"); assert_eq!(plan(), ("neu".into(), true, 2, vec![LINKS.to_string()]));
}
/// A name that only changes upper and lower case is one file on most disks. The new state must not hold both.
#[cfg(any(target_os = "macos", windows))]
#[test]
fn only_the_case_of_a_name_changes() {
    let b = bench();
    let other = b.shared(&[("main.tex", "a\nb\nc\n"), ("x.tex", "x\n")]);
    let held = || { b.clean(); b.plain(&b.dir, &["ls-tree", "--name-only", "HEAD"]) };
    let far = |text: &str| { b.plain(&other, &["mv", "main.tex", "t"]); b.plain(&other, &["mv", "t", "Main.tex"]); put(other.join("Main.tex"), text); b.plain(&other, &["commit", "-qam", "Groß"]); b.plain(&other, &["push", "-q"]); };
    far("a\nb\nC\n"); b.state("x.tex", "mein\n");
    // Another branch here with the same, once with an own text and once without
    b.begin("eigen").unwrap(); b.state("main.tex", "A\nb\nc\n"); b.go("main").unwrap();
    let n = b.fetch().unwrap(); assert_eq!((n.asks.len(), n.files.iter().map(|x| (x.name.as_str(), x.state)).collect::<Vec<_>>()), (0, vec![("Main.tex", "changed")]));
    b.take(&n, &[]).unwrap(); assert_eq!((held().as_str(), read(b.dir.join("Main.tex")).as_str()), ("Main.tex\nx.tex", "a\nb\nC\n"));
    b.go("eigen").unwrap(); let n = b.git.compare(&b.id, &b.disk, "main").unwrap(); assert_eq!(n.asks.len(), 1); assert_eq!(n.asks[0].base.as_ref().unwrap().content, "a\nb\nc\n");
    b.merge("main", &[("Main.tex", "text", "A\nb\nC\n")]).unwrap(); assert_eq!((held().as_str(), read(b.dir.join("Main.tex")).as_str()), ("Main.tex\nx.tex", "A\nb\nC\n"));
}
/// The name stays on GitHub after renaming and after deleting. No new branch may be taken for the old one.
#[test]
fn the_same_name_on_github() {
    let b = bench();
    let other = b.shared(&[("main.tex", "x\n")]);
    let far = b.top.join("fern & weit.git");
    let there = |n: &str| b.plain(&far, &["for-each-ref", "--format=%(objectname)", &format!("refs/heads/{n}")]);
    b.begin("winter").unwrap();
    // Nothing of the branch it was begun from is taken over, whatever Git would do.
    assert_eq!((b.show().there, b.show().ahead, kind(b.fetch()).0), (None, 0, "unsent"));
    b.state("main.tex", "winter\n");
    let p = b.git.upload_plan(&b.dir).unwrap();
    assert_eq!((p.first, p.fresh, p.count, p.branch.as_str(), b.show().ahead, b.show().near), (false, true, 1, "winter", 1, Some(there("main"))));
    b.upload().unwrap();
    let (winter, main) = (b.head(), there("main"));
    assert_eq!((there("winter"), b.show().there, b.show().ahead), (winter.clone(), Some(winter.clone()), 0));
    // Renamed: it goes on being sent to the old name, and that one is taken.
    b.rename("winter", "kalt").unwrap();
    assert_eq!((b.on_it().as_str(), b.show().there), ("kalt", Some(winter.clone())));
    for n in ["winter", "Winter", "winter/a"] { assert_eq!(kind(b.begin(n)), ("known", "winter".into())) }
    assert_eq!(kind(b.rename("main", "winter")).0, "known");
    b.state("main.tex", "kalt\n"); b.upload().unwrap();
    assert_eq!((there("winter"), there("kalt"), there("main")), (b.head(), "".into(), main.clone()));
    // Even if what is known about GitHub got lost.
    b.plain(&b.dir, &["update-ref", "-d", "refs/remotes/origin/winter"]);
    assert_eq!(kind(b.begin("winter")), ("known", "winter".into()));
    b.git.branches(&b.dir, true).unwrap();
    // Its own name it can have back.
    b.rename("kalt", "winter").unwrap(); b.go("main").unwrap();
    // Deleted here: the name is still taken.
    b.drop("winter").unwrap();
    assert_eq!((kind(b.begin("winter")).0, there("winter").is_empty(), b.far(true)), ("known", false, Some(vec!["winter".into()])));
    // Gone over there as well: after looking the name is free, and the new branch begins with nothing of the old one.
    b.plain(&far, &["update-ref", "-d", "refs/heads/winter"]);
    assert_eq!(kind(b.begin("winter")).0, "known");
    assert_eq!(b.far(true), Some(vec![]));
    b.begin("winter").unwrap(); b.state("main.tex", "neu\n");
    // In the meantime someone else has used it. Nothing goes out, and nothing of theirs comes in by itself.
    b.plain(&other, &["checkout", "-qb", "winter"]); put(other.join("ben.tex"), "ben\n"); b.plain(&other, &["add", "-A"]); b.plain(&other, &["commit", "-qm", "Ben"]); b.plain(&other, &["push", "-q", "origin", "winter"]);
    let bens = there("winter");
    assert_eq!((kind(b.upload()), there("winter")), (("there", "winter".into()), bens.clone()));
    assert_eq!((b.show().there, b.show().behind, kind(b.fetch()).0, kind(b.get("winter")).0), (None, 0, "unsent", "taken"));
    b.rename("winter", "winter-2").unwrap(); b.upload().unwrap();
    assert_eq!((there("winter"), there("winter-2")), (bens, b.head()));
    // A branch made elsewhere, for which Git has written down where main goes.
    b.plain(&b.dir, &["branch", "--track", "fremd", "origin/main"]); b.go("fremd").unwrap(); b.state("main.tex", "fremd\n"); b.upload().unwrap();
    assert_eq!((there("main"), there("fremd")), (main, b.head()));
}
#[test]
fn branches_only_on_github() {
    let b = bench();
    let other = b.shared(&[("main.tex", "x\n"), ("weg.tex", "x\n")]);
    let push = |name: &str| { b.plain(&other, &["checkout", "-qb", name, "origin/main"]); put(other.join("ben.tex"), format!("{name}\n")); fs::remove_file(other.join("weg.tex")).unwrap(); b.plain(&other, &["add", "-A"]); b.plain(&other, &["commit", "-qm", name]); b.plain(&other, &["push", "-q", "origin", name]); };
    push("quellen"); push("bald-weg");
    // Only after a look, and never what is gone there.
    assert_eq!((b.far(false), b.far(true), b.far(false)), (None, Some(vec!["bald-weg".into(), "quellen".into()]), Some(vec!["bald-weg".into(), "quellen".into()])));
    b.plain(&other, &["push", "-q", "origin", ":bald-weg"]);
    assert_eq!(kind(b.get("bald-weg")).0, "gone"); assert_eq!(b.far(false), Some(vec!["quellen".into()]));
    b.write("main.tex", "offen\n"); assert_eq!(kind(b.get("quellen")).0, "unsaved"); assert!(!b.refs().contains("quellen")); b.write("main.tex", "x\n");
    b.get("quellen").unwrap(); b.clean();
    assert_eq!((b.on_it().as_str(), b.files(), b.show().ahead, b.show().there, b.far(false)), ("quellen", vec!["ben.tex".into(), "main.tex".into()], 0, Some(b.head()), Some(vec![])));
    b.state("main.tex", "y\n"); b.upload().unwrap(); b.plain(&other, &["checkout", "-q", "quellen"]); b.plain(&other, &["pull", "-q", "origin", "quellen"]); assert_eq!(read(other.join("main.tex")), "y\n");
}
#[test]
fn deleting_never_takes_the_only_place() {
    let b = bench();
    b.on(); b.state("main.tex", "x\n"); b.begin("winter").unwrap(); b.state("w.tex", "1\n"); b.state("w.tex", "2\n");
    assert_eq!(kind(b.lost("winter")).0, "here"); b.go("main").unwrap();
    let l = b.lost("winter").unwrap(); assert_eq!((l.only.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), l.count, l.no), (vec!["w.tex: 2", "w.tex: 1"], 2, None));
    let refs = b.refs(); assert_eq!(kind(b.drop("winter")).0, "only"); assert_eq!(b.refs(), refs);
    // On GitHub too, but only if it can be asked right now.
    let far = b.top.join("fern.git"); b.plain(&b.top, &["init", "-q", "--bare", far.to_str().unwrap()]); b.git.connect(&b.dir, far.to_str().unwrap()).unwrap();
    b.go("winter").unwrap(); b.upload().unwrap(); b.go("main").unwrap();
    assert!(b.lost("winter").unwrap().there);
    fs::rename(&far, b.top.join("fort.git")).unwrap();
    let l = b.lost("winter").unwrap(); assert_eq!((l.count, l.there, l.no.is_some(), kind(b.drop("winter")).0), (2, false, true, "only"));
    fs::rename(b.top.join("fort.git"), &far).unwrap();
    // Someone has deleted it there since: what this computer remembers of it does not count.
    b.plain(&far, &["update-ref", "-d", "refs/heads/winter"]); assert_eq!((b.lost("winter").unwrap().count, kind(b.drop("winter")).0), (2, "only"));
    // Changed since the person has looked, open in another folder, and taken over.
    let old = b.lost("winter").unwrap().id; b.merge("winter", &[]).unwrap(); assert_eq!(b.lost("winter").unwrap().by.as_deref(), Some("main"));
    b.go("winter").unwrap(); b.state("w.tex", "3\n"); b.go("main").unwrap(); b.merge("winter", &[]).unwrap(); assert_eq!(kind(b.git.drop_branch(&b.id, &b.disk, "winter", &old)).0, "moved");
    let second = b.top.join("zweiter"); b.plain(&b.dir, &["worktree", "add", "-q", second.to_str().unwrap(), "winter"]);
    assert!(b.list(false).all.iter().any(|x| x.name == "winter" && x.away)); for e in [kind(b.go("winter")), kind(b.drop("winter")), kind(b.rename("winter", "x"))] { assert_eq!(e, ("inuse", "winter".into())) }
    b.plain(&b.dir, &["worktree", "remove", second.to_str().unwrap()]);
    b.drop("winter").unwrap(); assert!(!b.refs().contains("winter"), "{}", b.refs());
}
#[test]
fn branches_come_together() {
    let b = bench();
    b.on(); b.write("a.tex", "eins\nzwei\ndrei\n"); b.write("weg.tex", "x\n"); b.save("Anfang").unwrap();
    b.begin("winter").unwrap(); b.write("a.tex", "EINS\nzwei\ndrei\n"); b.write("w.tex", "w\n"); fs::remove_file(b.dir.join("weg.tex")).unwrap(); b.save("Winter").unwrap(); let winter = b.head(); b.go("main").unwrap();
    // Nothing of its own: the states simply follow.
    b.begin("nach").unwrap(); let n = b.git.compare(&b.id, &b.disk, "winter").unwrap(); assert_eq!((n.count, n.files.len(), n.asks.len()), (1, 3, 0)); b.merge("winter", &[]).unwrap(); assert_eq!(b.head(), winter); b.clean();
    assert_eq!(kind(b.git.compare(&b.id, &b.disk, "winter")).0, "inside"); b.go("main").unwrap();
    b.write("a.tex", "eins\nzwei\nDREI\n"); assert_eq!(kind(b.git.compare(&b.id, &b.disk, "winter")).0, "unsaved"); b.save("Main").unwrap();
    let n = b.git.compare(&b.id, &b.disk, "winter").unwrap(); assert_eq!(n.asks.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), ["a.tex"]);
    b.merge("winter", &[("a.tex", "text", "EINS\nzwei\nDREI\n")]).unwrap(); b.clean();
    assert_eq!((read(b.dir.join("a.tex")), b.files(), b.plain(&b.dir, &["rev-list", "--parents", "-1", "HEAD"]).split(' ').count(), b.plain(&b.dir, &["rev-parse", "winter"])), ("EINS\nzwei\nDREI\n".into(), vec!["a.tex".into(), "w.tex".into()], 3, winter));
}
/// The app ends at every single step of every action once. Afterwards all of it has happened, or nothing.
#[test]
fn cut_off_while_changing_branches() {
    let made = bench();
    { let b = &made;
        let other = b.shared(&[("a.tex", "x\n"), ("weg.tex", "x\n")]);
        b.plain(&other, &["checkout", "-qb", "fern"]); put(other.join("f.tex"), "f\n"); put(other.join("a.tex"), "f\n"); fs::remove_file(other.join("weg.tex")).unwrap(); b.plain(&other, &["add", "-A"]); b.plain(&other, &["commit", "-qm", "Fern"]); b.plain(&other, &["push", "-q", "origin", "fern"]);
        b.begin("alt").unwrap(); b.go("main").unwrap();
        b.begin("winter").unwrap(); b.write("a.tex", "winter\n"); b.write("w.tex", "w\n"); fs::remove_file(b.dir.join("weg.tex")).unwrap(); b.save("Winter").unwrap(); b.upload().unwrap(); b.go("main").unwrap(); b.state("a.tex", "main\n"); }
    let jobs: [(&str, fn(&Bench) -> Done); 7] = [("begin", |b| b.begin("neu")), ("switch", |b| b.go("winter")), ("get", |b| b.get("fern")), ("rename", |b| b.rename("main", "haupt")), ("rename another", |b| b.rename("winter", "kalt")), ("drop", |b| b.drop("alt")), ("merge", |b| b.merge("winter", &[("a.tex", "text", "beide\n")]))];
    std::thread::scope(|s| for (what, job) in jobs { let made = &made; s.spawn(move || for n in 0.. {
        let b = made.twin();
        let old = (b.all(), b.refs());
        end(&b, n); let done = job(&b); end(&b, usize::MAX);
        if done.is_ok() { assert!(n > 3, "{what}"); b.clean(); break }
        assert_eq!(kind(done).0, "crash", "{what} {n}");
        // A new start of the app.
        let app = Git::new(b.git.own.clone(), b.home.clone()); app.recover(&b.disk);
        b.clean();
        let now = (b.all(), b.refs());
        if now != old {
            // The same as if it had never been cut off: nothing half is left, neither in the files nor in the settings.
            let want: &[&str] = match what { "begin" => &["refs/heads/neu"], "get" => &["a.tex", "f.tex"], "switch" => &["a.tex", "w.tex"], _ => &[] };
            if what == "begin" { assert_eq!(format!("refs/heads/{}", b.on_it()), want[0]) } else if !want.is_empty() { assert_eq!(b.files(), want, "{what} {n}") }
            assert!(match what { "rename" => b.on_it() == "haupt" && !b.refs().contains("commit\trefs/heads/main") && !b.refs().contains("\"main\""), "rename another" => !b.refs().contains("winter\"") && b.refs().contains("merge = refs/heads/winter"), "drop" => !b.refs().contains("alt"), "merge" => read(b.dir.join("a.tex")) == "beide\n", _ => true }, "{what} {n}: {}", b.refs());
        } else { job(&b).unwrap_or_else(|e| panic!("{what} {n}: {e:?}")) }
        b.state("a.tex", "weiter\n");
    }); });
}
/// A file that can not be written, someone who writes just then, and another program that goes on after a crash.
#[test]
fn switching_is_all_or_nothing() {
    let b = bench();
    b.on(); b.write("a.tex", "x\n"); b.write("z.tex", "x\n"); b.save("Anfang").unwrap(); b.begin("winter").unwrap(); b.write("a.tex", "w\n"); b.write("z.tex", "w\n"); b.write("n.tex", "w\n"); b.save("Winter").unwrap(); b.go("main").unwrap();
    let old = (b.all(), b.refs());
    sys::protect(&b.dir.join("z.tex"), true).unwrap(); assert_eq!(kind(b.go("winter")).0, "denied"); sys::protect(&b.dir.join("z.tex"), false).unwrap();
    assert_eq!((b.all(), b.refs()), old); b.clean();
    end(&b, 4); assert_eq!(kind(b.go("winter")).0, "crash"); end(&b, usize::MAX); b.write("z.tex", "gerade getippt\n"); b.git.recover(&b.disk);
    assert_eq!((b.on_it().as_str(), read(b.dir.join("a.tex")), read(b.dir.join("z.tex")), b.dir.join("n.tex").exists(), b.rest()), ("main", "x\n".into(), "gerade getippt\n".into(), false, 0));
    b.write("z.tex", "x\n");
    // On a third branch the files belong to whoever went there.
    end(&b, 4); assert_eq!(kind(b.go("winter")).0, "crash"); end(&b, usize::MAX);
    b.plain(&b.dir, &["checkout", "-qf", "-b", "dritter", "winter"]); b.git.recover(&b.disk);
    b.clean(); assert_eq!((b.on_it().as_str(), read(b.dir.join("a.tex"))), ("dritter", "w\n".into()));
}
/// What version 1.0.0 has written down and not finished comes to its end, and it never takes a new paper for one of its own.
#[test]
fn papers_of_the_first_version() {
    let b = bench();
    b.on(); b.state("a.tex", "x\n"); let old = b.head(); b.state("a.tex", "y\n"); let new = b.head();
    let [x, y] = [&old, &new].map(|s| b.plain(&b.dir, &["rev-parse", &format!("{s}:a.tex")]));
    b.plain(&b.dir, &["reset", "-q", "--hard", &old]);
    fs::write(b.git.paper(&b.id), format!(r#"{{"id":"{}","branch":"main","old":"{old}","new":"{new}","moves":[{{"name":"a.tex","was":"{x}","now":"{y}","run":false}}]}}"#, b.id)).unwrap();
    assert!(b.git.recover(&b.disk)); assert_eq!((b.head(), read(b.dir.join("a.tex"))), (new, "y\n".into())); b.clean();
    end(&b, 2); assert_eq!(kind(b.begin("winter")).0, "crash"); end(&b, usize::MAX);
    assert!(serde_json::from_slice::<Job>(&fs::read(b.git.paper(&b.id)).unwrap()).is_err());
}
#[test]
fn branches_stay_shut_in_a_larger_folder() {
    let b = bench(); let top = up(&b.dir);
    b.plain(&top, &["init", "-q", "-b", "gross"]); b.write("a.tex", "x\n"); b.save("x").unwrap();
    assert_eq!((b.on_it().as_str(), b.git.show(&b.dir, false).branch.as_deref()), ("gross", Some("gross")));
    for e in [kind(b.begin("x")), kind(b.go("x")), kind(b.rename("gross", "x")), kind(b.lost("x")), kind(b.git.branches(&b.dir, false)), kind(b.git.compare(&b.id, &b.disk, "x"))] { assert_eq!(e.0, "above") }
}

// ---- The file on the disk and the state, compared as Git does
/// Texts whose lines end in all ways, large ones, and those in another encoding.
fn odd(x: &str) -> Vec<(&'static str, Vec<u8>)> {
    vec![("a.svg", format!("<svg>\n{x}\n</svg>\n").into()), ("gemischt.tex", format!("x\r\n{x}\ny\r\n").into()), ("gross.csv", format!("{x}\n{}", "1;2;3\n".repeat(200_000)).into()), ("alt.tex", [b"Gr\xfc\xdfe\r\nx\n", x.as_bytes(), b"\n"].concat()), ("bild.png", [b"\x89PNG\0\r\n\n", x.as_bytes()].concat())]
}
impl Bench {
    fn odd(&self, x: &str, note: &str) { for (n, raw) in odd(x) { put(self.dir.join(n), raw) } self.save(note).unwrap(); self.clean() }
    /// All files as Git itself would put them on this disk. Where the app keeps the ends of lines a file has here already, only those may differ.
    fn as_git(&self, state: &str) {
        let dir = self.top.join(uuid::Uuid::new_v4().to_string());
        self.plain(&self.top, &["clone", "-q", "--no-checkout", self.dir.to_str().unwrap(), dir.to_str().unwrap()]);
        for k in ["core.autocrlf", "core.eol"] { let v = self.plain(&self.dir, &["config", "--default", "", "--get", k]); if !v.is_empty() { self.plain(&dir, &["config", k, &v]); } }
        self.plain(&dir, &["checkout", "-q", "--detach", &self.plain(&self.dir, &["rev-parse", state])]);
        for n in self.plain(&dir, &["ls-files"]).lines() { let x = [&self.dir, &dir].map(|d| { let mut x = fs::read(d.join(n)).unwrap(); if n != "bild.png" { x.retain(|c| *c != b'\r') } x }); assert!(x[0] == x[1], "{n} in {state}") }
    }
}
/// How Git is told to treat the ends of lines.
const ENDS: [(&str, &str, &str); 4] = [("core.autocrlf", "true", ""), ("core.autocrlf", "input", ""), ("core.eol", "lf", "* text=auto\n"), ("core.eol", "crlf", "* text=auto\n*.svg text\n*.tex text\n")];
#[test]
fn a_clean_file_is_never_in_the_way() {
    std::thread::scope(|all| for (k, v, rules) in ENDS { all.spawn(move || {
        let b = bench();
        b.on(); b.plain(&b.dir, &["config", k, v]); b.write("main.tex", "x\n");
        if !rules.is_empty() { b.write(".gitattributes", rules); b.plain(&b.dir, &["add", ".gitattributes"]); }
        b.save("Anfang").unwrap(); b.begin("w").unwrap(); b.odd("w", "W");
        for _ in 0..2 { b.go("main").unwrap(); b.clean(); assert!(!b.dir.join("a.svg").exists()); b.go("w").unwrap(); b.clean(); b.as_git("w"); assert_eq!(read(b.dir.join("a.svg")).contains('\r'), v == "true" || v == "crlf"); }
        // The same files, changed on the way
        b.begin("z").unwrap(); b.odd("z", "Z");
        for n in ["w", "z", "w"] { b.go(n).unwrap(); b.clean(); b.as_git(n) }
        // What is in no state stays, however its lines end
        b.go("main").unwrap();
        for (n, raw) in [("a.svg", &b"mein\r\n"[..]), ("gemischt.tex", b"mein\r\nx\n"), ("alt.tex", b"mein \xfc\r\n")] { put(b.dir.join(n), raw); assert_eq!(kind(b.go("w")).0, "unsaved"); b.save("Mein").unwrap(); b.go("w").unwrap(); b.go("main").unwrap(); assert_eq!(b.plain(&b.dir, &["show", "HEAD:main.tex"]), "x"); b.clean() }
        b.plain(&b.dir, &["update-index", "--assume-unchanged", "gemischt.tex"]); put(b.dir.join("gemischt.tex"), "heimlich\r\nx\n"); assert_eq!(b.names(), []);
        assert_eq!(kind(b.go("w")), ("inway", "gemischt.tex".into())); assert_eq!(fs::read(b.dir.join("gemischt.tex")).unwrap(), b"heimlich\r\nx\n");
    }); });
}
/// Rules that only the other branch has count for what comes from there.
#[test]
fn rules_come_with_their_branch() {
    let b = bench();
    b.on(); b.write("main.tex", "x\n"); b.write("egal.txt", "a\nb\n"); b.save("Anfang").unwrap(); b.plain(&b.dir, &["branch", "roh"]); b.write("egal.txt", "a\r\nc\r\n");
    b.write(".gitattributes", "*.tex text eol=crlf\n"); b.write("neu.tex", "a\r\nb\n"); b.write("main.tex", "y\r\n"); b.plain(&b.dir, &["add", "-A"]); b.plain(&b.dir, &["commit", "-qm", "Regeln"]); let old = b.plain(&b.dir, &["branch", "--show-current"]);
    for _ in 0..2 { b.go("roh").unwrap(); b.clean(); b.as_git("roh"); assert_eq!(read(b.dir.join("main.tex")), "x\n"); b.go(&old).unwrap(); b.clean(); b.as_git(&old); }
}
/// Nobody is asked about a file that was only changed on the other side, or in the same way on both.
#[test]
fn no_question_because_of_line_ends() {
    std::thread::scope(|all| for (k, v, rules) in ENDS { all.spawn(move || {
        let b = bench();
        let other = b.shared(&[("main.tex", "x\n")]); b.plain(&b.dir, &["config", k, v]); b.plain(&other, &["config", k, v]);
        if !rules.is_empty() { b.write(".gitattributes", rules); b.plain(&b.dir, &["add", ".gitattributes"]); }
        b.odd("eins", "Eins"); b.upload().unwrap(); b.plain(&other, &["pull", "-q"]);
        for (n, raw) in odd("ben") { put(other.join(n), raw) } b.send(&other); b.state("main.tex", "mein\n");
        let n = b.fetch().unwrap(); assert_eq!(n.asks.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), Vec::<&str>::new(), "{k}={v}"); b.take(&n, &[]).unwrap(); b.clean(); b.as_git("HEAD");
        // And between branches; one has the same change already.
        b.begin("w").unwrap(); b.odd("w", "W"); b.go("main").unwrap(); put(b.dir.join("alt.tex"), &odd("w")[3].1); b.state("main.tex", "noch\n");
        b.merge("w", &[]).unwrap(); b.clean(); b.as_git("HEAD"); assert_eq!(read(b.dir.join("main.tex")).trim(), "noch");
        // Kept as two files: neither of them looks changed afterwards
        b.begin("v").unwrap(); b.odd("v", "V"); b.go("main").unwrap(); b.odd("hier", "Hier");
        b.merge("v", &[("a.svg", "mine", ""), ("gemischt.tex", "both", ""), ("gross.csv", "theirs", ""), ("alt.tex", "both", ""), ("bild.png", "mine", "")]).unwrap(); b.clean(); assert!(read(b.dir.join("gemischt-2.tex")).contains("hier"));
    }); });
}
/// The app ends at every step, or something goes wrong there. Then every byte is as before.
#[test]
fn odd_line_ends_come_back_exactly() {
    let made = bench();
    made.shared(&[("main.tex", "x\n")]); made.plain(&made.dir, &["config", "core.autocrlf", "true"]); made.odd("a", "A"); made.begin("w").unwrap(); made.odd("w", "W"); made.go("main").unwrap();
    put(made.dir.join("gemischt.tex"), "x\r\na\ny\r\n"); put(made.dir.join("alt.tex"), b"Gr\xfc\xdfe\r\nx\na\n"); assert_eq!(made.names(), []);
    let old = made.all(); let new = { let b = made.twin(); b.go("w").unwrap(); b.all() }; assert_ne!(old, new);
    std::thread::scope(|all| for part in 0..4 { let (made, old, new) = (&made, &old, &new); all.spawn(move || for n in (part..).step_by(4) {
        let b = made.twin(); end(&b, n); let done = b.go("w"); end(&b, usize::MAX);
        if done.is_ok() { assert_eq!(&b.all(), new); break }
        b.git.recover(&b.disk); assert!([old, new].contains(&&b.all()), "step {n}"); b.clean();
    }); });
    // One file is held fast: the others go back.
    let b = made.twin(); let shut = b.dir.join("gross.csv"); let mut p = fs::metadata(&shut).unwrap().permissions(); p.set_readonly(true); fs::set_permissions(&shut, p).unwrap();
    assert!(b.go("w").is_err()); assert_eq!((b.all(), b.rest()), (old, 0));
}

// ---- A file takes the place of a folder
#[test]
fn a_file_and_a_folder_of_one_name() {
    let b = bench();
    let other = b.shared(&[("main.tex", "x\n"), ("t/b.tex", "b\n"), ("t/u/c.tex", "c\n")]);
    let file = |b: &Bench| { fs::remove_dir_all(b.dir.join("t")).unwrap(); b.write("t", "ich\n") };
    let is = |b: &Bench, file: bool| { b.clean(); assert_eq!(b.plain(&b.dir, &["ls-tree", "-r", "--name-only", "HEAD"]), if file { "main.tex\nt" } else { "main.tex\nt/b.tex\nt/u/c.tex" }); assert_eq!(b.dir.join("t").is_file(), file) };
    // Saving, both ways, and changing between the two
    b.begin("datei").unwrap(); file(&b); b.save("Datei").unwrap(); is(&b, true);
    b.begin("ordner").unwrap(); fs::remove_file(b.dir.join("t")).unwrap(); b.write("t/b.tex", "b\n"); b.write("t/u/c.tex", "c\n"); b.save("Ordner").unwrap(); is(&b, false);
    for _ in 0..2 { b.go("datei").unwrap(); is(&b, true); b.go("main").unwrap(); is(&b, false); }
    // What is in no state stays, also where the page does not show it
    for n in ["t/.geheim", "t/u/main.aux"] { b.write(n, "mein"); if n.ends_with("aux") { b.write("t/u/main.tex", ""); fs::remove_file(b.dir.join("t/u/main.tex")).unwrap(); }
        assert_eq!(kind(b.go("datei")), if n.ends_with("aux") { ("inway", n.into()) } else { ("unsaved", String::new()) }); assert_eq!((read(b.dir.join(n)).as_str(), read(b.dir.join("t/b.tex")).as_str(), b.on_it().as_str(), b.rest()), ("mein", "b\n", "main", 0)); fs::remove_file(b.dir.join(n)).unwrap(); }
    fs::create_dir_all(b.dir.join("t/leer/tief")).unwrap(); b.go("datei").unwrap(); is(&b, true); b.go("main").unwrap();
    // The last file can not be written: all that was done before goes back, the last first.
    b.write("z.tex", "x\n"); b.save("Z").unwrap(); b.begin("fest").unwrap(); file(&b); b.write("z.tex", "y\n"); b.save("Fest").unwrap();
    for (from, to) in [("fest", "main"), ("main", "fest")] { b.go(from).unwrap(); let old = b.all(); sys::protect(&b.dir.join("z.tex"), true).unwrap(); assert_eq!(kind(b.go(to)).0, "denied"); sys::protect(&b.dir.join("z.tex"), false).unwrap(); assert_eq!((b.all(), b.dir.join("t").is_file(), b.rest()), (old, from == "fest", 0)); b.clean() }
    b.go("main").unwrap(); fs::remove_file(b.dir.join("z.tex")).unwrap(); b.save("Ohne Z").unwrap();
    // Every step once
    for (from, to) in [("main", "datei"), ("datei", "main")] { b.go(from).unwrap(); for n in 0.. {
        let c = b.twin(); end(&c, n); let done = c.go(to); end(&c, usize::MAX); if done.is_ok() { is(&c, to == "datei"); break }
        c.git.recover(&c.disk); is(&c, (c.on_it() == to) == (to == "datei"));
    } }
    // Between branches with something of its own, and there and back again
    b.go("main").unwrap(); b.state("main.tex", "mein\n"); b.merge("datei", &[]).unwrap(); is(&b, true); b.merge("ordner", &[]).unwrap(); is(&b, false); b.upload().unwrap();
    // From GitHub, with and without something of its own
    b.plain(&other, &["pull", "-q"]); fs::remove_dir_all(other.join("t")).unwrap(); put(other.join("t"), "ben\n"); b.send(&other); let n = b.fetch().unwrap(); assert_eq!(n.asks.len(), 0); b.take(&n, &[]).unwrap(); is(&b, true);
    fs::remove_file(other.join("t")).unwrap(); put(other.join("t/b.tex"), "b\n"); put(other.join("t/u/c.tex"), "c\n"); b.send(&other); b.state("main.tex", "noch\n"); let n = b.fetch().unwrap(); b.take(&n, &[]).unwrap(); is(&b, false);
}
/// Both can not stay. Nothing happens until the person has decided for one.
#[test]
fn a_file_and_a_folder_on_both_sides() {
    let b = bench();
    b.on(); b.write("t", "x\n"); b.write("main.tex", "x\n"); b.save("Anfang").unwrap();
    b.begin("ordner").unwrap(); fs::remove_file(b.dir.join("t")).unwrap(); b.write("t/b.tex", "b\n"); b.save("Ordner").unwrap(); b.go("main").unwrap();
    let home = b.on_it(); b.state("t", "mein\n"); let old = b.all();
    assert_eq!(kind(b.merge("ordner", &[("t", "mine", "")])).0, "folder"); assert_eq!((&b.all(), b.rest()), (&old, 0));
    // A new one in the folder is kept as well
    b.go("ordner").unwrap(); b.write("t/neu.tex", "neu\n"); b.save("Neu").unwrap(); let old = b.all();
    b.go(&home).unwrap(); b.begin("mitte").unwrap(); b.go("ordner").unwrap(); assert_eq!(b.all(), old);
    assert!(matches!(kind(b.merge("mitte", &[("t", "theirs", "")])).0, "folder" | "moved")); assert_eq!((&b.all(), b.rest()), (&old, 0));
    b.go(&home).unwrap(); b.merge("ordner", &[("t", "theirs", "")]).unwrap(); b.clean(); assert_eq!(read(b.dir.join("t/neu.tex")), "neu\n");
}
