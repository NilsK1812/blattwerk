//! What happens to projects and to folders the person has chosen. Everything lies in a new folder for temporary files.
use super::*;
use std::sync::mpsc::channel;

struct Bench { top: PathBuf, home: PathBuf, root: PathBuf, own: PathBuf, bin: PathBuf, uni: PathBuf, broken: Arc<AtomicBool> }
impl Drop for Bench { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.top); } }
fn bench() -> Bench {
    let top = sys::temp("check");
    let home = top.join("home");
    let b = Bench { root: sys::below(&home, "Documents/Blattwerk"), own: sys::below(&home, sys::PLACES[0]), bin: top.join("bin"), uni: home.join("Uni"), home, top, broken: Arc::default() };
    for d in [&b.root, &b.own, &b.bin, &b.uni] { fs::create_dir_all(d).unwrap() }
    b
}
impl Bench {
    fn open(&self) -> (Disk, Outcome) {
        let (bin, broken) = (self.bin.clone(), self.broken.clone());
        let trash = Box::new(move |p: &Path| !broken.load(SeqCst) && fs::rename(p, bin.join(fs::read_dir(&bin).unwrap().count().to_string())).is_ok());
        let mut d = Disk::new(self.root.clone(), self.own.clone(), self.home.clone(), trash, channel().0);
        let got = d.load();
        (d, got)
    }
    fn state(&self) -> Value { serde_json::from_slice(&fs::read(self.own.join("projects.json")).unwrap()).unwrap() }
    /// What was put aside of a file.
    fn aside(&self, name: &str) -> Vec<Vec<u8>> { fs::read_dir(&self.own).unwrap().flatten().filter(|x| x.file_name().to_string_lossy().starts_with(&format!("{name}-damaged-"))).map(|x| fs::read(x.path()).unwrap()).collect() }
    fn thrown(&self) -> PathBuf { self.bin.join((fs::read_dir(&self.bin).unwrap().count() - 1).to_string()) }
}
fn make(dir: &Path, files: &[(&str, &str)]) { for (n, s) in files { fs::create_dir_all(up(&dir.join(n))).unwrap(); fs::write(dir.join(n), s).unwrap() } }
/// Names, contents and times of everything below a folder.
fn tree(dir: &Path) -> Vec<(String, Vec<u8>, i64)> {
    let mut out: Vec<_> = inventory(dir).unwrap().into_iter().map(|x| { let p = dir.join(&x.name); (x.name, if x.kind == 'f' { fs::read(&p).unwrap() } else { vec![] }, if x.kind == 'f' { look(&p).unwrap().mtime() } else { 0 }) }).collect();
    out.sort();
    out
}
/// A way out of a project: a link to a folder, on Windows the kind that anyone may make.
pub fn elsewhere(to: &Path, at: &Path) { if WIN { assert!(Command::new("cmd").args(["/c", "mklink", "/J"]).arg(at).arg(to).stdout(Stdio::null()).status().unwrap().success()) } else { link(to, at, true).unwrap() } }
fn text(name: &str, content: &str) -> Value { json!({ "name": name, "content": content }) }
fn change(id: &str, meta: Value, files: Value) -> Patch { serde_json::from_value(json!({ "added": [], "gone": [], "changed": [{ "id": id, "meta": meta, "tagsOn": [], "tagsOff": [], "files": files }], "tags": null, "library": null })).unwrap() }
fn edit(name: &str, was: Option<&str>, now: Option<&str>) -> Value { json!([{ "name": name, "was": was.map(|x| text(name, x)), "now": now.map(|x| text(name, x)) }]) }
fn fresh(id: &str, title: &str, into: Option<&str>) -> Patch { serde_json::from_value(json!({ "added": [{ "id": id, "title": title, "created": 1, "modified": 1, "tags": [], "files": [text("main.tex", title)], "into": into }], "gone": [], "changed": [], "tags": null, "library": null })).unwrap() }
fn titled<'a>(o: &'a Outcome, t: &str) -> &'a Shown { o.projects.iter().find(|p| p.title == t).unwrap_or_else(|| panic!("{t}: {o:?}")) }
fn read(p: PathBuf) -> String { fs::read_to_string(p).unwrap() }
/// Lets go of the folders outside of the usual one. On Windows nobody can rename one that is watched.
fn free(d: &mut Disk) { if WIN { for p in &mut d.projects { p.watcher = None } } }
fn none() -> HashMap<String, PathBuf> { HashMap::new() }

#[test]
fn places() {
    let b = bench();
    let shown = |x: &str| if WIN { sys::below(&b.home, x).display().to_string() } else { format!("~/{x}") };
    // A list as an older version wrote it
    make(&b.root.join("Alt"), &[("main.tex", "alt")]);
    let ino = look(&b.root.join("Alt")).unwrap().ino().to_string();
    let old = |id: &str, folder: &str, ino: &str, title: &str, modified: i32, tags: Value| json!({ "id": id, "folder": folder, "ino": ino, "title": title, "created": 5, "modified": modified, "archived": false, "trashed": false, "tags": tags });
    make(&b.own, &[("projects.json", &json!({ "version": 1, "tags": [{ "id": "t1", "name": "Uni", "color": "#123456" }], "projects": [old("gone-long-ago", "Weg", "1", "Weg", 5, json!([])), old("old-1", "Alt", &ino, "Alt: schön", 6, json!(["t1"]))] }).to_string())]);
    let (mut d, got) = b.open();
    assert_eq!(got.projects.len(), 1);
    let p = titled(&got, "Alt: schön");
    assert_eq!((p.id.as_str(), p.modified, p.tags.as_slice(), &p.place, p.away), ("old-1", 6.0, ["t1".to_string()].as_slice(), &None, None));
    assert_eq!(got.files["old-1"]["main.tex"].as_ref().unwrap().content, "alt");
    // Nothing is told twice, but a page that starts again hears everything.
    assert!(d.scan().files.is_empty());
    assert_eq!(d.load().files["old-1"].len(), 1);

    // Opening a folder changes nothing in it
    let a = b.uni.join("Arbeit");
    make(&a, &[("main.tex", "a\r\nb\r\n"), ("kapitel/eins.tex", "eins"), (".latexmkrc", "x"), (".git/HEAD", "ref")]);
    // Windows only lets some people make links.
    if !WIN { link(Path::new("main.tex"), &a.join("link"), false).unwrap() }
    let before = tree(&a);
    let got = d.open(&a);
    let id = got.id.clone().unwrap();
    assert_eq!((got.no, titled(&got, "Arbeit").place.as_deref()), (None, Some(shown("Uni/Arbeit").as_str())));
    assert_eq!(got.files[&id].keys().collect::<Vec<_>>(), [".latexmkrc", "kapitel/eins.tex", "main.tex"]);
    assert_eq!(tree(&a), before);
    assert_eq!(d.open(&a).id.as_ref(), Some(&id));
    let shut = b.home.join("Zu");
    fs::create_dir(&shut).unwrap();
    #[cfg(unix)]
    fs::set_permissions(&shut, std::os::unix::fs::PermissionsExt::from_mode(0o555)).unwrap();
    // Nobody at all may put anything there.
    if WIN { assert!(Command::new("icacls").arg(&shut).args(["/deny", "*S-1-1-0:(AD,WD)"]).stdout(Stdio::null()).status().unwrap().success()) }
    for (dir, no) in [(b.uni.clone(), "nested"), (a.join("kapitel"), "nested"), (b.root.clone(), "nested"), (b.home.clone(), "home"), (b.home.join("Documents"), "nested"), (if WIN { std::env::var_os("SystemRoot").unwrap().into() } else { "/usr".into() }, "system"), (b.uni.join("nein"), "missing"), (shut.clone(), "readonly")] { assert_eq!(d.open(&dir).no, Some(no), "{dir:?}") }
    // Writing keeps the line ends, and another title does not rename the folder
    let mut c = change(&id, json!({ "title": "Neuer Titel" }), edit("main.tex", Some("a\nb\n"), Some("a\nc\n")));
    c.changed[0].tags_on = vec!["t1".into()];
    let got = d.save(c, &none()).unwrap();
    assert_eq!((got.problem, got.wrote.len(), titled(&got, "Neuer Titel").id == id), (None, 1, true));
    assert_eq!(read(a.join("main.tex")), "a\r\nc\r\n");
    // In the usual folder it does
    d.save(change("old-1", json!({ "title": "Umbenannt" }), json!([])), &none()).unwrap();
    assert!(b.root.join("Umbenannt").exists());

    // Out of the list, also over a restart, and in again. A project in the usual folder would come back by itself, so it stays.
    let got = d.leave(&[id.clone(), "old-1".into()]);
    assert!(got.projects.len() == 1 && a.exists());
    titled(&got, "Umbenannt");
    drop(d);
    let (mut d, got) = b.open();
    assert_eq!(got.projects.len(), 1);
    place(&a, &b.uni.join("Arbeit 2")).unwrap();
    let got = d.open(&b.uni.join("Arbeit 2"));
    assert_eq!((got.id.as_ref(), titled(&got, "Neuer Titel").tags.len()), (Some(&id), 1));
    free(&mut d);
    place(&b.uni.join("Arbeit 2"), &a).unwrap();

    // Missing: it stays in the list, over a restart as well, and nothing is lost
    let got = d.scan();
    assert!(titled(&got, "Neuer Titel").away == Some(true) && got.files.is_empty());
    let got = d.save(change(&id, json!({ "archived": true }), edit("main.tex", Some("a\nc\n"), Some("x"))), &none()).unwrap();
    assert_eq!((got.problem, got.wrote.len()), (Some("away"), 0));
    assert_eq!(read(a.join("main.tex")), "a\r\nc\r\n");
    drop(d);
    let (mut d, got) = b.open();
    let p = titled(&got, "Neuer Titel");
    assert_eq!((p.away, p.archived, p.tags.len()), (Some(true), true, 1));
    assert_eq!(d.locate(&id, &b.root.join("Umbenannt")).no, Some("taken"));
    let got = d.locate(&id, &a);
    assert!(got.id.is_some() && titled(&got, "Neuer Titel").away.is_none() && got.files[&id].len() == 3);
    // A folder that disappears from the usual place stays as well, and comes back by itself
    place(&b.root.join("Umbenannt"), &b.top.join("x")).unwrap();
    assert_eq!(titled(&d.scan(), "Umbenannt").away, Some(true));
    place(&b.top.join("x"), &b.root.join("Umbenannt")).unwrap();
    let got = d.scan();
    assert_eq!((titled(&got, "Umbenannt").id.as_str(), titled(&got, "Umbenannt").away), ("old-1", None));

    // Moving
    let to = b.home.join("Ziel");
    make(&to.join("Arbeit"), &[("fremd.txt", "bleibt")]);
    let orig = tree(&a);
    let clean = |d: &Path| !fs::read_dir(d).unwrap().flatten().any(|x| x.file_name().to_string_lossy().starts_with(".blattwerk-"));
    assert_eq!(d.shift(&id, &b.uni, &|_| {}).no, Some("same"));
    assert_eq!(d.shift(&id, &a, &|_| {}).no, Some("nested"));
    assert_eq!(d.shift(&id, &b.root.join("Umbenannt"), &|_| {}).no, Some("nested"));
    let halt = d.halt.clone();
    assert_eq!(d.shift(&id, &to, &|_| halt.store(true, SeqCst)).no, Some("stopped"));
    assert!(tree(&a) == orig && clean(&to) && b.state()["half"].is_null());
    assert_eq!(d.shift(&id, &to, &|_| fs::write(a.join("neu.tex"), "von außen").unwrap()).no, Some("changed"));
    assert!(a.join("neu.tex").exists() && clean(&to));
    fs::remove_file(a.join("neu.tex")).unwrap();
    let parts = Mutex::new(vec![]);
    let got = d.shift(&id, &to, &|x| parts.lock().unwrap().push(x));
    assert_eq!((got.no, got.left, parts.lock().unwrap().last()), (None, None, Some(&1.0)));
    assert!(tree(&to.join("Arbeit 2")) == orig && !a.exists() && tree(&b.thrown()) == orig);
    assert_eq!(read(to.join("Arbeit/fremd.txt")), "bleibt");
    // Without a Trash the original stays, and does not come back as a second project
    b.broken.store(true, SeqCst);
    let got = d.shift("old-1", &to, &|_| {});
    b.broken.store(false, SeqCst);
    assert_eq!(got.left.as_deref(), Some(shown("Documents/Blattwerk/Umbenannt").as_str()));
    assert!(b.root.join("Umbenannt/main.tex").exists() && to.join("Umbenannt/main.tex").exists());
    d.scan();
    drop(d);
    let (mut d, got) = b.open();
    assert_eq!(got.projects.len(), 2);
    // Back into the usual folder
    let got = d.shift("old-1", &b.root, &|_| {});
    assert_eq!((got.id.as_deref(), &titled(&got, "Umbenannt").place), (Some("old-1"), &None));

    // Another folder for new projects
    assert_eq!(d.set_base(Some(&b.home)).no, Some("home"));
    let got = d.set_base(Some(&to));
    assert!(got.no.is_none() && titled(&got, "Neuer Titel").place.is_none() && titled(&got, "Umbenannt").place.as_ref().unwrap().contains("Documents"));
    d.save(fresh("n1", "Arbeit", None), &none()).unwrap();
    assert_eq!((read(to.join("Arbeit 3/main.tex")), read(to.join("Arbeit/fremd.txt"))), ("Arbeit".into(), "bleibt".into()));
    let got = d.save(fresh("n2", "Woanders", Some("k1")), &HashMap::from([("k1".into(), b.uni.clone())])).unwrap();
    assert!(b.uni.join("Woanders/main.tex").exists());
    assert_eq!(titled(&got, "Woanders").place.as_deref(), Some(shown("Uni/Woanders").as_str()));
    let got = d.save(fresh("n3", "Nirgends", Some("unknown")), &none()).unwrap();
    assert!(got.problem == Some("away") && !got.projects.iter().any(|p| p.title == "Nirgends"));
    // While that folder is away, the usual one takes over
    drop(d.watcher.take());
    free(&mut d);
    place(&to, &b.home.join("Zz")).unwrap();
    d.scan();
    assert_eq!(d.home_for_new(), (b.root.clone(), true, true));
    d.save(fresh("n4", "Ersatz", None), &none()).unwrap();
    assert!(b.root.join("Ersatz").exists());
    place(&b.home.join("Zz"), &to).unwrap();
    assert!(d.scan().projects.iter().all(|p| p.away.is_none()));
    // Into the Trash with all files
    d.save(Patch { gone: vec!["n2".into()], ..Patch::default() }, &none()).unwrap();
    assert!(!b.uni.join("Woanders").exists());
    assert_eq!(read(b.thrown().join("main.tex")), "Woanders");

    // What a crash leaves behind is cleared away, and nothing else
    let rest = b.uni.join(".blattwerk-00000000-0000-0000-0000-000000000000");
    make(&rest, &[("x.tex", "halb")]);
    let mut state = b.state();
    state["half"] = json!([rest, b.uni]);
    fs::write(b.own.join("projects.json"), state.to_string()).unwrap();
    let (_d, _) = b.open();
    assert!(!rest.exists() && b.uni.exists() && b.state()["half"].is_null());
    // A broken list is put aside, and the projects are still there
    fs::write(b.own.join("projects.json"), "{").unwrap();
    assert!(b.open().1.projects.len() >= 2);
    assert_eq!(b.aside("projects"), [b"{"]);
}

/// Files from an older, a newer or a broken app: what makes sense is used, and nothing is ever written over.
#[test]
fn strange_files() {
    let good = json!({ "id": "a1", "folder": "Alt", "title": "Alt", "tags": [], "on": true });
    for (state, listed) in [(json!({ "version": 2, "tags": [], "projects": [good] }), 1), (json!({ "version": 1, "tags": [], "projects": [good, { "id": "b2", "folder": 7 }] }), 1), (json!({ "version": 1, "tags": [{ "id": 1 }], "projects": [good] }), 1),
        (json!({ "version": 1, "tags": [], "projects": [good, { "id": "../x", "folder": "X", "title": "X", "tags": [], "on": true }] }), 1), (json!({ "version": 1, "tags": {}, "projects": [] }), 0), (json!([1]), 0)] {
        let b = bench();
        fs::write(b.own.join("projects.json"), state.to_string()).unwrap();
        fs::write(b.own.join("library.bib"), b"@book{a, title = {Gr\xf6\xdfe}}").unwrap();
        let (mut d, got) = b.open();
        assert_eq!((got.problem, got.projects.len()), (None, listed), "{state}");
        d.save(fresh("n1", "Neu", None), &none()).unwrap();
        assert_eq!(b.aside("projects"), [state.to_string().into_bytes()]);
        assert_eq!(b.aside("library"), [b"@book{a, title = {Gr\xf6\xdfe}}"]);
    }
    // One that is fine is not touched.
    let b = bench();
    fs::write(b.own.join("projects.json"), json!({ "version": 1, "tags": [], "projects": [good] }).to_string()).unwrap();
    b.open();
    assert!(b.aside("projects").is_empty());
    for (raw, fine) in [("{\"lang\":\"de\"}", true), ("", false), ("[]", false), ("\u{0}", false)] {
        let f = b.own.join("settings.json");
        fs::write(&f, raw).unwrap();
        assert_eq!((own_file(&f).is_some(), f.exists()), (fine, fine), "{raw:?}");
    }
    assert_eq!(own_file(&b.own.join("nothing.json")), None);
}

fn shelf(library: &str, all: Value) -> Patch { serde_json::from_value(json!({ "added": [], "gone": [], "changed": [], "tags": null, "library": library, "collections": all })).unwrap() }
fn coll(id: &str, name: &str, keys: &[&str]) -> Value { json!({ "id": id, "name": name, "keys": keys }) }
fn kept(o: &Outcome) -> Vec<(String, Vec<String>)> { o.collections.iter().map(|c| (c.name.clone(), c.keys.clone())).collect() }
fn named(x: &[(&str, &[&str])]) -> Vec<(String, Vec<String>)> { x.iter().map(|(n, k)| (n.to_string(), k.iter().map(|k| k.to_string()).collect())).collect() }

/// Collections and what a project uses of them stay on this computer, and "nothing chosen" is not "none".
#[test]
fn collections() {
    let b = bench();
    let (mut d, _) = b.open();
    assert!(!b.own.join("collections.json").exists());
    d.save(fresh("p1", "Eins", None), &none()).unwrap();
    assert!(!b.own.join("collections.json").exists() && !read(b.own.join("projects.json")).contains("shelves"));
    d.save(shelf("@book{a}", json!([coll("c1", "Geheimname", &["a"]), coll("c2", "Zwei", &[])])), &none()).unwrap();
    for (now, want) in [(json!(["c1", "c2"]), Some(vec!["c1".to_string(), "c2".into()])), (json!([]), Some(vec![])), (Value::Null, None), (json!(["c1"]), Some(vec!["c1".into()]))] {
        d.save(change("p1", json!({ "shelves": now, "quiet": ["x"] }), json!([])), &none()).unwrap();
        let got = b.open().1;
        assert_eq!((&titled(&got, "Eins").shelves, &titled(&got, "Eins").quiet), (&want, &vec!["x".to_string()]));
        assert_eq!(kept(&got), named(&[("Geheimname", &["a"]), ("Zwei", &[])]));
    }
    for (name, raw, _) in tree(&b.root) { assert!(!name.contains("collections") && !String::from_utf8_lossy(&raw).contains("Geheimname")) }
    // In the Trash of the system and back again, or with another name
    let (dir, away) = (b.root.join("Eins"), b.home.join("weg"));
    fs::rename(&dir, &away).unwrap(); assert!(!d.scan().projects.iter().any(|p| !p.away.unwrap_or(false)));
    fs::rename(&away, &dir).unwrap(); assert_eq!(titled(&d.scan(), "Eins").shelves, Some(vec!["c1".into()]));
    fs::rename(&dir, b.root.join("Anders")).unwrap(); assert_eq!(titled(&d.scan(), "Anders").shelves, Some(vec!["c1".into()]));
    // A copy of the folder is a new project.
    make(&b.root.join("Kopie"), &[("main.tex", "x")]); assert_eq!(titled(&d.scan(), "Kopie").shelves, None);
    for bad in [json!({ "shelves": ["../x"] }), json!({ "shelves": "c1" }), json!({ "quiet": [1] })] { assert!(d.save(change("p1", bad, json!([])), &none()).is_err()) }
    assert!(d.save(shelf("", json!([coll("../x", "X", &[])])), &none()).is_err());
}

/// Wherever a crash comes between the three files, the collections fit the library that is there.
#[test]
fn collections_after_a_crash() {
    let b = bench();
    let names = ["collections.json", "projects.json", "library.bib"];
    let all = || names.map(|n| fs::read(b.own.join(n)).ok());
    let (mut d, _) = b.open();
    let old = json!([coll("c1", "Eins", &["alt"])]);
    d.save(shelf("@book{alt}", old.clone()), &none()).unwrap();
    let was = all();
    d.save(shelf("@book{neu}", json!([coll("c1", "Eins", &["neu"]), coll("c2", "Zwei", &["neu"])])), &none()).unwrap();
    let now = all();
    drop(d);
    for done in 0..=3 {
        for (i, n) in names.iter().enumerate() { fs::write(b.own.join(n), if i < done { &now } else { &was }[i].as_ref().unwrap()).unwrap() }
        let got = b.open().1;
        let want = if done == 3 { ("@book{neu}", named(&[("Eins", &["neu"]), ("Zwei", &["neu"])])) } else { ("@book{alt}", named(&[("Eins", &["alt"])])) };
        assert_eq!((got.library.as_str(), kept(&got)), want, "{done}");
        // And again, once everything was written anew.
        let (mut d, _) = b.open();
        d.save(shelf(&got.library, serde_json::to_value(&got.collections).unwrap()), &none()).unwrap();
        assert_eq!(kept(&b.open().1), want.1);
        d.save(shelf("@book{egal}", serde_json::to_value(&got.collections).unwrap()), &none()).unwrap();
        assert_eq!(kept(&b.open().1), want.1);
    }
    // The library can not be written: the next try still knows what belongs to the old one.
    d = b.open().0;
    d.save(shelf("@book{alt}", old), &none()).unwrap();
    let lib = b.own.join("library.bib");
    fs::remove_file(&lib).unwrap(); fs::create_dir_all(lib.join("x")).unwrap();
    for keys in [["b"], ["c"]] { assert!(d.save(shelf("@book{b}", json!([coll("c1", "Eins", &keys)])), &none()).unwrap().problem.is_some()) }
    fs::remove_dir_all(&lib).unwrap(); fs::write(&lib, "@book{alt}").unwrap();
    assert_eq!(kept(&b.open().1), named(&[("Eins", &["alt"])]));
    // An older version changed the library in the meantime, or there is no file at all.
    fs::write(&lib, "@book{alt}\n@book{mehr}").unwrap(); assert_eq!(b.open().1.collections.len(), 1);
    fs::remove_file(b.own.join("collections.json")).unwrap(); let got = b.open().1; assert!(got.collections.is_empty() && got.library.contains("mehr"));
    // What is broken is put aside and never written over; what makes sense is used.
    for (raw, n) in [("{", 0), (r#"{"version":2,"collections":[{"id":"c1","name":"Eins","keys":[]}]}"#, 1), (r#"{"version":1,"collections":[{"id":"c1","name":"Eins","keys":[]},{"id":7}]}"#, 1)] {
        let b = bench();
        fs::write(b.own.join("collections.json"), raw).unwrap();
        let (mut d, got) = b.open();
        assert_eq!((got.problem, got.collections.len()), (None, n), "{raw}");
        d.save(shelf("x", json!([coll("c9", "Neu", &[])])), &none()).unwrap();
        assert_eq!(b.aside("collections"), [raw.as_bytes()]);
    }
}

/// The lists of file kinds stand in two languages and have to stay the same.
#[test]
fn same_kinds_as_the_page() {
    let ts = include_str!("../../src/latex/kinds.ts");
    assert!(ts.contains(&format!("({})$/i", TEXT.join("|"))));
    for end in ["png", "jpg", "jpeg", "gif", "webp", "svg", "pdf"] { assert!(ts.contains(&format!("{end}: '{}'", mime(end))), "{end}") }
}

#[test]
fn files() {
    let b = bench();
    let dir = b.root.join("Balkon");
    make(&dir, &[("main.tex", "eins"), ("alt/teil.tex", "teil"), ("latin.tex", "")]);
    fs::write(dir.join("latin.tex"), b"Gr\xf6\xdfe").unwrap();
    fs::write(b.top.join("secret.txt"), "secret").unwrap();
    elsewhere(&b.top, &dir.join("out"));
    let (mut d, got) = b.open();
    let id = got.projects[0].id.clone();
    assert_eq!(got.files[&id].len(), 3);
    assert!(got.files[&id]["latin.tex"].as_ref().unwrap().data.is_some());
    let mut save = |files: Value| d.save(change(&id, json!({}), files), &none());
    // Nothing leads out of the project
    for bad in ["../secret.txt", "/tmp/x", "a/../../x", ".git/config", ".DS_Store", ""] { assert!(save(edit(bad, None, Some("x"))).is_err(), "{bad}") }
    assert!(save(edit("out/secret.txt", None, Some("x"))).unwrap().problem.is_some());
    assert!(save(json!([{ "name": "main.tex", "was": text("main.tex", "eins"), "now": text("other.tex", "x") }])).is_err());
    assert_eq!(read(b.top.join("secret.txt")), "secret");
    // What another program wrote stays, and the page hears about it
    fs::write(dir.join("main.tex"), "von außen").unwrap();
    let got = save(edit("main.tex", Some("eins"), Some("zwei"))).unwrap();
    assert_eq!((got.wrote.len(), got.files[&id]["main.tex"].as_ref().unwrap().content.as_str()), (0, "von außen"));
    assert_eq!(read(dir.join("main.tex")), "von außen");
    // Another name, then away: into the Trash, and the empty folder with it
    let got = save(json!([{ "name": "neu/teil.tex", "was": null, "now": text("neu/teil.tex", "teil") }, { "name": "alt/teil.tex", "was": text("alt/teil.tex", "teil"), "now": null }])).unwrap();
    assert_eq!((got.problem, got.wrote.len(), fs::read_dir(&b.bin).unwrap().count()), (None, 2, 0));
    assert!(dir.join("neu/teil.tex").exists() && !dir.join("alt").exists());
    assert_eq!(save(edit("neu/teil.tex", Some("teil"), None)).unwrap().wrote.len(), 1);
    assert!(!dir.join("neu").exists() && read(b.thrown()) == "teil");
    // Pictures, in both ways the page writes them
    let data = |name: &str, d: &str| json!([{ "name": name, "was": null, "now": { "name": name, "content": "", "data": d } }]);
    save(data("a.png", "data:image/png;base64,AP8B")).unwrap();
    save(data("b.svg", "data:image/svg+xml,%3Csvg%3E%C3%B6")).unwrap();
    assert_eq!((fs::read(dir.join("a.png")).unwrap(), read(dir.join("b.svg"))), (vec![0, 255, 1], "<svg>ö".into()));
    // A large one comes on its own, and only once
    let large = "x".repeat(2 << 20);
    fs::write(dir.join("gross.tex"), &large).unwrap();
    let mut d = b.open().0;
    d.load();
    assert!(!d.has(&id, "gross.tex"));
    let got = d.scan();
    assert_eq!((got.later, got.files[&id].len()), (vec![(id.clone(), "gross.tex".to_string())], 0));
    assert_eq!(d.file(&id, "gross.tex").unwrap().content, large);
    assert!(d.scan().later.is_empty() && d.file(&id, "../../secret.txt").is_none() && d.file(&id, "nein.tex").is_none());
    let mut save = |files: Value| d.save(change(&id, json!({}), files), &none());
    assert_eq!(save(edit("gross.tex", Some(&large), Some("klein"))).unwrap().wrote.len(), 1);
    // A protected file stays as it is
    protect(&dir.join("main.tex"), true).unwrap();
    assert_eq!(save(edit("main.tex", Some("von außen"), Some("x"))).unwrap().problem, Some("denied"));
    assert_eq!(read(dir.join("main.tex")), "von außen");
    assert!(!fs::read_dir(&dir).unwrap().flatten().any(|x| x.file_name().to_string_lossy().starts_with(".blattwerk")));
    // Places and unknown words are refused
    for meta in [json!({ "place": "/etc" }), json!({ "away": true }), json!({ "title": 1 })] { assert!(d.save(change(&id, meta, json!([])), &none()).is_err()) }
}

/// The state before a change is kept, whoever made the change.
#[test]
fn earlier() {
    let b = bench();
    let dir = b.root.join("Balkon");
    make(&dir, &[("main.tex", "eins\r\nzwei\r\n"), ("teil.tex", "teil"), ("weg.tex", "weg")]);
    let (mut d, got) = b.open();
    let id = got.projects[0].id.clone();
    let states = |d: &Disk| {
        let (id, now) = (id.clone(), crate::history::listed(&d.now(&id).unwrap()));
        d.keeper.ask(Duration::from_secs(9), move |h| {
            let all = h.list(&id, now).unwrap();
            assert!(!all.trouble);
            all.versions.iter().map(|v| v.files.iter().map(|f| h.file(&id, &v.id, &f.name).unwrap().content).collect::<Vec<_>>().join("|")).collect::<Vec<_>>()
        }).unwrap()
    };
    let old = |name: &str, was: &str| (name.to_string(), Some(Entry { name: name.into(), content: was.into(), data: None }));
    assert!(states(&d).is_empty());
    // Before the first change, but not before the next one
    d.save(change(&id, json!({}), edit("main.tex", Some("eins\nzwei\n"), Some("drei\n"))), &none()).unwrap();
    d.save(change(&id, json!({}), edit("teil.tex", Some("teil"), Some("anders"))), &none()).unwrap();
    assert_eq!(states(&d), ["eins\nzwei\n|teil|weg"]);
    // Before a file goes away, always
    d.save(change(&id, json!({}), edit("weg.tex", Some("weg"), None)), &none()).unwrap();
    assert_eq!(states(&d)[0], "drei\n|anders|weg");
    // When its time has come; the same state is not kept twice
    d.every = Duration::ZERO;
    d.keep(false);
    d.keep(true);
    assert_eq!((states(&d).len(), states(&d)[0].as_str()), (3, "drei\n|anders"));
    // Another program: the page says how it was
    fs::write(dir.join("main.tex"), "von außen").unwrap();
    assert_eq!(d.scan().files[&id].len(), 1);
    d.was(&id, vec![old("main.tex", "ganz früher")]).unwrap();
    d.keep(true);
    assert_eq!(states(&d)[..2], ["von außen|anders", "ganz früher|anders"]);
    assert!(d.was(&id, vec![old("../x", "x")]).is_err());
    // Before the whole project goes into the Trash
    d.save(change(&id, json!({}), edit("teil.tex", Some("anders"), Some("zuletzt"))), &none()).unwrap();
    d.save(Patch { gone: vec![id.clone()], ..Patch::default() }, &none()).unwrap();
    assert!(!dir.exists());
    let id = id.clone();
    assert_eq!(d.keeper.ask(Duration::from_secs(9), move |h| { let v = h.list(&id, vec![]).unwrap().versions.remove(0); h.file(&id, &v.id, "teil.tex").unwrap().content }).unwrap(), "zuletzt");
}

/// Files that are only in iCloud: neither shown as empty, nor taken for deleted, nor written over.
#[test]
#[cfg(target_os = "macos")]
fn cloud() {
    let b = bench();
    let c = b.uni.join("Wolke");
    make(&c, &[("main.tex", "da"), (".fern.tex.icloud", "bplist"), ("leer.tex", "")]);
    File::create(c.join("luecke.tex")).unwrap().set_len(50).unwrap();
    let (mut d, _) = b.open();
    let got = d.open(&c);
    let id = got.id.unwrap();
    assert_eq!((got.problem, got.files[&id].keys().map(String::as_str).collect::<Vec<_>>()), (Some("cloud"), vec!["leer.tex", "main.tex"]));
    assert_eq!(d.save(change(&id, json!({}), edit("fern.tex", None, Some("neu"))), &none()).unwrap().problem, Some("cloud"));
    assert!(!c.join("fern.tex").exists());
    assert_eq!(d.shift(&id, &b.home, &|_| {}).no, Some("home"));
    fs::create_dir(b.home.join("Ziel")).unwrap();
    assert_eq!(d.shift(&id, &b.home.join("Ziel"), &|_| {}).no, Some("cloud"));
    for _ in 0..40 { if d.has(&id, "luecke.tex") { break } std::thread::sleep(Duration::from_millis(100)); d.scan(); }
    assert!(d.has(&id, "luecke.tex"));
    // One the app knows is taken back to iCloud: it stays in the project
    fs::rename(c.join("main.tex"), c.join(".main.tex.icloud")).unwrap();
    assert!(d.scan().files.get(&id).is_none_or(|f| !f.contains_key("main.tex")) && d.has(&id, "main.tex"));
}

/// The app hears about changes from outside, but not about its own unfinished files.
#[test]
fn watching() {
    let b = bench();
    make(&b.root.join("Balkon"), &[("main.tex", "x")]);
    let (tell, heard) = channel();
    let mut d = Disk::new(b.root.clone(), b.own.clone(), b.home.clone(), Box::new(|_| false), tell);
    d.load();
    std::thread::sleep(Duration::from_millis(1500));
    while heard.try_recv().is_ok() {}
    fs::write(b.root.join("Balkon/.blattwerk-x"), "x").unwrap();
    assert!(heard.recv_timeout(Duration::from_millis(1500)).is_err());
    fs::write(b.root.join("Balkon/main.tex"), "neu").unwrap();
    assert!(heard.recv_timeout(Duration::from_secs(5)).is_ok());
}

/// Another program holds a file for a moment: Windows refuses, the app tries again, and nothing gets lost.
#[test]
#[cfg(windows)]
fn locked() {
    use std::os::windows::fs::OpenOptionsExt;
    let b = bench();
    let e = b.uni.join("Gesperrt");
    make(&e, &[("main.tex", "alt"), ("CaSe.tex", "x")]);
    let (mut d, _) = b.open();
    let id = d.open(&e).id.unwrap();
    let file = e.join("main.tex");
    let mut hold = |ms, was, now| {
        let f = OpenOptions::new().read(true).share_mode(0).open(&file).unwrap();
        let free = std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(ms)); drop(f) });
        let got = d.save(change(&id, json!({}), edit("main.tex", Some(was), Some(now))), &none()).unwrap();
        free.join().unwrap();
        got.problem
    };
    assert_eq!(hold(700, "alt", "neu"), None);
    assert_eq!(read(file.clone()), "neu");
    assert!(hold(8000, "neu", "neuer").is_some());
    assert_eq!(read(file.clone()), "neu");
    let mut names: Vec<_> = fs::read_dir(&e).unwrap().flatten().map(|x| x.file_name().into_string().unwrap()).collect();
    names.sort();
    assert_eq!(names, ["CaSe.tex", "main.tex"]);
    // Upper and lower case are the same file there, and a path may be longer than 260 letters
    assert!(d.save(change(&id, json!({}), edit("case.tex", None, Some("y"))), &none()).unwrap().problem.is_some());
    assert_eq!(read(e.join("CaSe.tex")), "x");
    let deep = format!("{}Grüße.tex", "Ein ziemlich langer Ordnername mit Umlauten äöüß und Leerzeichen, wie er vorkommt/".repeat(4));
    assert_eq!(d.save(change(&id, json!({}), edit(&deep, None, Some("tief"))), &none()).unwrap().problem, None);
    assert_eq!(read(e.join(&deep)), "tief");
    let to = b.home.join("Ziel");
    fs::create_dir(&to).unwrap();
    assert_eq!(d.shift(&id, &to, &|_| {}).no, None);
    assert_eq!(read(to.join("Gesperrt").join(&deep)), "tief");
}
