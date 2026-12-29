//! Branches of a project: listing, beginning, switching, renaming and deleting. What several steps belong to is written down first, as for states.
//! A branch that was begun here has no counterpart on GitHub until it is sent, even if there is one of the same name.
use super::*;

/// What is written down before a branch changes. Version 1.0.0 does not take it for a state of its own, because it has no `branch`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct Turn {
    pub(super) id: String,
    act: Act,
    from: String,
    to: String,
    /// The state `from` is at, or nothing if it has none yet.
    old: Option<String>,
    /// The state everything ends at.
    state: String,
    /// `to` is made on the way, with these notes in the settings.
    made: bool,
    notes: Vec<(String, String)>,
    moves: Vec<Move>,
}
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Act { Switch, Rename, Drop }

/// `now`: the folder is on it. `away`: it is open in another folder. `more`: states that are not in the current one; for that one itself, states that are not on GitHub.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Branch { pub name: String, pub id: String, pub at: i64, pub note: String, pub who: String, pub now: bool, pub away: bool, pub more: u32 }
/// `far`: branches that are only on GitHub, if the person has looked there since the start.
#[derive(Debug, Serialize)]
pub struct Branches { pub all: Vec<Branch>, pub far: Option<Vec<Branch>>, pub remote: bool }
/// What would go with a branch. `only`: some of the states nobody else has. `by`: another branch here that has all of them. `no`: why GitHub could not be asked.
#[derive(Debug, Serialize)]
pub struct Lost { pub id: String, pub only: Vec<Saved>, pub count: usize, pub by: Option<String>, pub there: bool, pub no: Option<No> }

/// Two names that can not stand next to each other: the same but for upper and lower case, or one as a folder of the other.
pub(super) fn clash(a: &str, b: &str) -> bool { let (a, b) = (fold(a), fold(b)); a == b || a.starts_with(&format!("{b}/")) || b.starts_with(&format!("{a}/")) }
/// Names every system can hold. The rest is asked of Git.
fn fine(name: &str) -> bool { !name.is_empty() && name.len() <= 200 && !name.starts_with('-') && !matches!(name, "HEAD" | "@") && !state_name(name) && name.split('/').all(|x| crate::place::for_windows(x) == x) }
fn full(name: &str) -> String { format!("refs/heads/{name}") }

impl Git {
    // ---- Looking
    /// All branches below a place in Git, those that only point to another left out.
    pub(super) fn branch_list(&self, r: &Repo, below: &str) -> Done<Vec<Branch>> {
        let out = self.git(r, &["for-each-ref", "--format=%(symref)%00%(objecttype)%00%(refname)%00%(objectname)%00%(committerdate:unix)%00%(authorname)%00%(contents:subject)", below])?;
        Ok(String::from_utf8_lossy(&out).lines().filter_map(|x| {
            let ["", "commit", name, id, at, who, note] = x.splitn(7, '\0').collect::<Vec<_>>()[..] else { return None };
            Some(Branch { name: name.strip_prefix(below)?.into(), id: id.into(), at: at.parse::<i64>().unwrap_or(0) * 1000, note: note.into(), who: who.into(), now: false, away: false, more: 0 })
        }).collect())
    }
    /// Branches other folders are on that share this Git. They are left alone.
    fn elsewhere(&self, r: &Repo) -> HashSet<String> {
        fs::read_dir(r.meta.join("worktrees")).into_iter().flatten().flatten().filter_map(|x| on_branch(&Repo { dir: r.dir.clone(), top: r.top.clone(), meta: x.path(), before: String::new() })).collect()
    }
    /// `look`: asks GitHub first.
    pub fn branches(&self, dir: &Path, look: bool) -> Done<Branches> {
        if look { self.halt.store(false, SeqCst) }
        let r = self.alone(dir)?;
        let _one = self.turn.lock().unwrap();
        let now = on_branch(&r);
        let (away, remote) = (self.elsewhere(&r), self.remote(&r, now.as_deref())?);
        if look { let there = self.visit(&r, now.as_deref())?; if let Some((_, url)) = &remote { self.looked.lock().unwrap().insert(r.dir.clone(), (url.clone(), there)); } }
        let mut all = self.branch_list(&r, "refs/heads/")?;
        // shortcut: asks once or twice for each branch; ask for all at once when someone has more than some dozens.
        let mut own = HashSet::new();
        for b in &mut all {
            (b.now, b.away) = (Some(&b.name) == now.as_ref(), away.contains(&b.name));
            own.extend(self.partner(&r, &b.name)?);
            b.more = match (&remote, b.now) { (None, true) => 0, (Some((name, _)), true) => { let t = self.theirs(&r, name, &b.name)?; self.ahead(&r, &b.id, name, t.as_deref())? } _ => self.many(&r, &[&b.id, "^HEAD"])? };
        }
        all.sort_by_key(|b| (!b.now, -b.at));
        let mut far = None;
        if let Some((name, url)) = &remote {
            let looked = self.looked.lock().unwrap().get(&r.dir).filter(|x| x.0 == *url).map(|x| x.1.clone());
            if let Some(there) = looked {
                let mut list = self.branch_list(&r, &format!("refs/remotes/{name}/"))?;
                list.retain(|b| there.contains(&b.name) && !own.contains(&b.name));
                list.sort_by_key(|b| -b.at);
                far = Some(list);
            }
        }
        Ok(Branches { all, far, remote: remote.is_some() })
    }
    /// Asks GitHub which branches there are, loads their states and forgets those that are gone. Says all names, also those this disk can not hold.
    pub(super) fn visit(&self, r: &Repo, branch: Option<&str>) -> Done<BTreeSet<String>> {
        let Some((name, url)) = self.remote(r, branch)? else { return no("noremote") };
        if label(&url).is_none() { return no("address") }
        let out = self.call(r, &["ls-remote", "--heads", &name], Call { net: true, ..Call::default() })?;
        let there: BTreeMap<String, String> = String::from_utf8_lossy(&out).lines().filter_map(|x| { let (id, b) = x.split_once('\t')?; Some((b.strip_prefix("refs/heads/")?.to_string(), id.to_string())) }).filter(|(b, id)| state_name(id) && !b.starts_with('-') && !b.contains([':', '*', '+']) && b != "HEAD").collect();
        self.forget(r, &name, |b| !there.contains_key(b))?;
        let known: HashMap<String, String> = self.branch_list(r, &format!("refs/remotes/{name}/"))?.into_iter().map(|b| (b.name, b.id)).collect();
        // Two names that are one file here: the one that is known stays, otherwise the first.
        let mut taken: HashSet<String> = known.keys().map(|b| fold(b)).collect();
        let new: Vec<&str> = there.iter().filter(|(b, id)| match known.get(*b) { Some(x) => x != *id, None => taken.insert(fold(b)) }).map(|x| x.0.as_str()).collect();
        if !new.is_empty() { self.load(r, &name, &new)? }
        let there: BTreeSet<String> = there.into_keys().collect();
        // Shown only once the person has asked for it, but then as it is now.
        if let Some(x) = self.looked.lock().unwrap().get_mut(&r.dir) { *x = (url, there.clone()) }
        Ok(there)
    }
    /// Drops what is known about branches over there.
    pub(super) fn forget(&self, r: &Repo, remote: &str, gone: impl Fn(&str) -> bool) -> Done {
        let below = format!("refs/remotes/{remote}/");
        let input: String = self.branch_list(r, &below)?.iter().filter(|b| gone(&b.name)).map(|b| format!("delete {below}{}\n", b.name)).collect();
        if input.is_empty() { Ok(()) } else { self.call(r, &["update-ref", "--stdin"], Call { input: input.into(), ..Call::default() }).map(|_| ()) }
    }
    /// May a branch here get this name? `own`: the one that is to be renamed. `far`: it comes from GitHub, so it may be known there.
    fn free(&self, r: &Repo, name: &str, own: Option<&str>, far: bool) -> Done {
        if !(fine(name) || far && !WIN) || self.git(r, &["check-ref-format", &full(name)]).is_err() { return about("name", name) }
        let here: BTreeSet<String> = self.branch_list(r, "refs/heads/")?.into_iter().map(|b| b.name).chain(on_branch(r)).collect();
        if let Some(b) = here.iter().find(|b| clash(b, name)) { return about("taken", b) }
        if far { return Ok(()) }
        // Otherwise this branch would soon be taken for the one over there, or two would be sent to the same.
        let mine = match own { Some(b) => self.partner(r, b)?, None => None };
        let mut known = vec![];
        if let Some((remote, _)) = self.remote(r, own)? { known.extend(self.branch_list(r, &format!("refs/remotes/{remote}/"))?.into_iter().map(|b| b.name)) }
        for b in here.iter().filter(|b| Some(b.as_str()) != own) { known.extend(self.partner(r, b)?) }
        match known.iter().find(|b| clash(b, name) && Some(*b) != mine.as_ref()) { Some(b) => about("known", b), None => Ok(()) }
    }

    // ---- Changing
    /// Everything that is needed before a branch may change.
    fn ready(&self, id: &str, disk: &mut Disk) -> Done<(Repo, Seen)> {
        let r = self.alone(&disk.folder_of(id).ok_or(No { kind: "away", what: String::new() })?)?;
        self.finish(id, disk, &r)?;
        let s = self.seen(&r)?;
        self.calm(&r, &s)?;
        Ok((r, s))
    }
    /// Begins a branch at the newest state and goes there. No file changes, so what is not saved yet simply comes along.
    pub fn begin_branch(&self, id: &str, disk: &Mutex<Disk>, name: &str) -> Done {
        let (_one, disk) = (self.turn.lock().unwrap(), &mut *disk.lock().unwrap());
        let (r, s) = self.ready(id, disk)?;
        let Some(head) = s.head else { return no("first") };
        self.free(&r, name, None, false)?;
        let from = s.branch.unwrap();
        // It goes to the same place as the one it comes from, but never into the same branch there.
        let notes = std::iter::once((NEW.into(), "new".into())).chain(self.remote(&r, Some(&from))?.map(|x| ("remote".into(), x.0))).collect();
        self.set_out(disk, &r, Turn { id: id.into(), act: Act::Switch, from, to: name.into(), old: Some(head.clone()), state: head, made: true, notes, moves: vec![] })
    }
    /// Goes to another branch. `far`: to one that is only on GitHub so far.
    pub fn switch(&self, id: &str, disk: &Mutex<Disk>, name: &str, far: bool) -> Done {
        self.halt.store(false, SeqCst);
        let dir = disk.lock().unwrap().folder_of(id).ok_or(No { kind: "away", what: String::new() })?;
        let _one = self.turn.lock().unwrap();
        let mut from = full(name);
        let mut notes = vec![];
        if far {
            let r = self.alone(&dir)?;
            self.free(&r, name, None, true)?;
            let Some((remote, _)) = self.remote(&r, on_branch(&r).as_deref())? else { return no("noremote") };
            if let Err(e) = self.load(&r, &remote, &[name]) {
                if e.kind != "empty" { return Err(e) }
                self.forget(&r, &remote, |b| b == name)?;
                return no("gone");
            }
            from = format!("refs/remotes/{remote}/{name}");
            notes = vec![("remote".into(), remote), ("merge".into(), full(name))];
        }
        let disk = &mut *disk.lock().unwrap();
        let (r, s) = self.ready(id, disk)?;
        if s.branch.as_deref() == Some(name) { return Ok(()) }
        if self.elsewhere(&r).contains(name) { return about("inuse", name) }
        let Some(state) = self.at(&r, &from)? else { return no("gone") };
        if !s.changes.is_empty() { return no("unsaved") }
        let moves = self.steps_to(&r, &s, &state)?;
        self.set_out(disk, &r, Turn { id: id.into(), act: Act::Switch, from: s.branch.unwrap(), to: name.into(), old: s.head, state, made: far, notes, moves })
    }
    /// How each file has to change on the way to another state. Nothing that is in no state may be in the way.
    fn steps_to(&self, r: &Repo, s: &Seen, state: &str) -> Done<Vec<Move>> {
        let d = self.differ(r, s, s.head.as_deref(), state)?;
        self.room(r, d.changed.iter().filter(|x| x.2.is_none()).map(|x| &x.0), d.changed.iter().filter(|x| x.2.is_some()).map(|x| &x.0))?;
        let mines = d.changed.iter().map(|(n, ..)| crate::disk::inner(&r.dir, n).map_err(|e| No { what: n.clone(), ..e.into() })).collect::<Done<Vec<_>>>()?;
        let fit = self.unchanged(r, &d, d.changed.iter().map(|x| &x.0).zip(&mines))?;
        let rules = self.rules(r, d.changed.iter().map(|x| &x.0), |n| d.changed.iter().find(|x| x.0 == n).map(|x| x.2.as_ref().map(|x| d.all[&x.1].clone())));
        let mut new = self.dressed(r, &rules, &d.all, &fit, &d.changed.iter().zip(&mines).filter_map(|(x, mine)| Some((&x.0, mine, x.2.as_ref()?))).collect::<Vec<_>>())?;
        let Differ { changed, ours, gone, all } = d;
        let mut moves = vec![];
        for ((name, a, b), mine) in changed.into_iter().zip(mines) {
            let a = a.or_else(|| gone.get(&fold(&name)).map(|x| x.1.clone()));
            let [was, then] = [&a, &b].map(|x| x.as_ref().map(|x| &all[&x.1]));
            let now = new.remove(&name);
            if !fit.contains_key(&name) && !same(&name, &mine, was) && !(was.is_none() && (mine == now || same(&name, &mine, then))) { return about("inway", &name) }
            let run = b.is_some_and(|x| x.0 == "100755");
            if mine == now && !(now.is_some() && !WIN && ours.get(&name).is_some_and(|x| (x.0 == "100755") != run)) { continue }
            let id = |x: Option<Vec<u8>>| x.map(|x| self.keep(r, &x)).transpose();
            moves.push(Move { was: id(mine)?, now: id(now)?, name, run });
        }
        // What goes makes room for what comes.
        moves.sort_by_key(|m| m.now.is_some());
        Ok(moves)
    }
    /// Only here. On GitHub the old name stays, and states go on being sent there.
    pub fn rename_branch(&self, id: &str, disk: &Mutex<Disk>, from: &str, to: &str) -> Done {
        let (_one, disk) = (self.turn.lock().unwrap(), &mut *disk.lock().unwrap());
        let (r, s) = self.ready(id, disk)?;
        let Some(state) = self.at(&r, &full(from))? else { return no(if s.branch.as_deref() == Some(from) { "first" } else { "gone" }) };
        if self.elsewhere(&r).contains(from) { return about("inuse", from) }
        self.free(&r, to, Some(from), false)?;
        // So far the same name may have been enough to know where it belongs.
        if self.check(&r)?.iter().all(|(k, _)| *k != format!("branch.{from}.merge") && *k != format!("branch.{from}.{NEW}")) {
            let known = match self.remote(&r, Some(from))? { Some((remote, _)) if self.at(&r, &format!("refs/remotes/{remote}/{from}"))?.is_some() => vec![("remote", remote), ("merge", full(from))], _ => vec![(NEW, "new".into())] };
            for (k, v) in known { self.note(&r, from, k, &v)? }
        }
        self.set_out(disk, &r, Turn { id: id.into(), act: Act::Rename, from: from.into(), to: to.into(), old: Some(state.clone()), state, made: true, notes: vec![], moves: vec![] })
    }
    /// What would be lost with a branch. If something would, GitHub is asked at this very moment whether it has it.
    pub fn lost(&self, dir: &Path, name: &str) -> Done<Lost> {
        self.halt.store(false, SeqCst);
        let r = self.alone(dir)?;
        let _one = self.turn.lock().unwrap();
        self.weigh(&r, name)
    }
    fn weigh(&self, r: &Repo, name: &str) -> Done<Lost> {
        let Some(id) = self.at(r, &full(name))? else { return no("gone") };
        if on_branch(r).as_deref() == Some(name) { return no("here") }
        if self.elsewhere(r).contains(name) { return about("inuse", name) }
        let not = format!("--exclude={name}");
        let only = |more: &[&str]| -> Done<Vec<Saved>> { Ok(saved(&self.git(r, &[&["log", "-z", SAVED, &id, "--not", &not, "--branches"], more].concat())?)) };
        let mut out = Lost { only: only(&[])?, id: id.clone(), count: 0, by: None, there: false, no: None };
        if out.only.is_empty() {
            let has = String::from_utf8_lossy(&self.git(r, &["for-each-ref", "--contains", &id, "--format=%(refname)", "refs/heads"])?).lines().filter_map(|x| x.strip_prefix("refs/heads/")).filter(|x| *x != name).map(String::from).collect::<Vec<_>>();
            out.by = on_branch(r).filter(|b| has.contains(b)).or(has.into_iter().next());
        } else if let Some((remote, _)) = self.remote(r, Some(name))? {
            match self.visit(r, Some(name)) { Ok(_) => { out.only = only(&[&format!("--remotes={remote}")])?; out.there = out.only.is_empty() } Err(e) => out.no = Some(e) }
        }
        out.count = out.only.len();
        out.only.truncate(20);
        Ok(out)
    }
    /// Deletes a branch here, but never the only place of a state. `state`: where it was when the person has said yes.
    pub fn drop_branch(&self, id: &str, disk: &Mutex<Disk>, name: &str, state: &str) -> Done {
        self.halt.store(false, SeqCst);
        let dir = disk.lock().unwrap().folder_of(id).ok_or(No { kind: "away", what: String::new() })?;
        let _one = self.turn.lock().unwrap();
        let l = self.weigh(&self.alone(&dir)?, name)?;
        if l.id != state { return no("moved") }
        if l.count > 0 { return about("only", name) }
        let disk = &mut *disk.lock().unwrap();
        let (r, _) = self.ready(id, disk)?;
        self.set_out(disk, &r, Turn { id: id.into(), act: Act::Drop, from: name.into(), to: String::new(), old: Some(state.into()), state: state.into(), made: false, notes: vec![], moves: vec![] })
    }
    /// What another branch would bring into the current one. Nothing changes yet.
    pub fn compare(&self, id: &str, disk: &Mutex<Disk>, other: &str) -> Done<News> {
        let (_one, disk) = (self.turn.lock().unwrap(), &mut *disk.lock().unwrap());
        let (r, _) = self.ready(id, disk)?;
        Ok(self.plan(&r, Some(other))?.into())
    }

    // ---- Several steps that belong together
    fn set_out(&self, disk: &mut Disk, r: &Repo, t: Turn) -> Done {
        self.step()?;
        put_whole(&self.paper(&t.id), &serde_json::to_vec(&t).map_err(std::io::Error::from)?)?;
        self.step()?;
        self.over(disk, r, &t)
    }
    /// Does what is written down, or the rest of it, or takes it back if someone else has gone on in the meantime.
    pub(super) fn over(&self, disk: &mut Disk, r: &Repo, t: &Turn) -> Done {
        match t.act { Act::Switch => self.over_switch(disk, r, t), Act::Rename => self.over_rename(r, t), Act::Drop => self.over_drop(r, t) }
    }
    fn torn_up(&self, t: &Turn) -> Done { Ok(fs::remove_file(self.paper(&t.id))?) }
    fn set_head(&self, r: &Repo, name: &str) -> Done { self.git(r, &["symbolic-ref", "-m", "Blattwerk", "HEAD", &full(name)]).map(|_| ()) }
    fn make(&self, r: &Repo, name: &str, state: &str) -> Done { self.git(r, &["update-ref", "-m", "Blattwerk", &full(name), state, &"0".repeat(state.len())]).map(|_| ()) }
    /// Only if it is still at this state.
    fn unmake(&self, r: &Repo, name: &str, state: &str) -> Done { self.git(r, &["update-ref", "-d", &full(name), state]).map(|_| ()) }
    fn note(&self, r: &Repo, name: &str, k: &str, v: &str) -> Done { self.git(r, &["config", "--local", "--replace-all", &format!("branch.{name}.{k}"), v]).map(|_| ()) }
    fn noted(&self, r: &Repo, name: &str) -> Done<bool> { let below = format!("branch.{name}."); Ok(self.check(r)?.iter().any(|(k, _)| k.strip_prefix(&below).is_some_and(|x| !x.contains('.')))) }
    /// What an earlier branch of this name has left in the settings would count for the next one.
    fn unnote(&self, r: &Repo, name: &str) -> Done { if self.noted(r, name)? { self.git(r, &["config", "--local", "--remove-section", &format!("branch.{name}")])?; } Ok(()) }

    fn over_switch(&self, disk: &mut Disk, r: &Repo, t: &Turn) -> Done {
        let head = on_branch(r);
        // The branch comes after all files, so if it is the new one, they were there as well. Only the list of other programs may be left.
        let end = || -> Done { if self.follow(r, t.old.as_deref(), &t.state).is_ok() { self.step()?; self.torn_up(t)? } Ok(()) };
        if head.as_ref() == Some(&t.to) { return end() }
        let to = self.at(r, &full(&t.to))?;
        let here = head.as_ref() == Some(&t.from);
        let forth = here && self.at(r, &full(&t.from))? == t.old && (to.as_ref() == Some(&t.state) || t.made && to.is_none());
        let all = self.contents(r, t.moves.iter().flat_map(|m| [&m.was, &m.now]).flatten())?;
        let back = |disk: &mut Disk| -> Done {
            // On a third branch the files belong to whoever went there.
            if here { self.write(disk, r, &t.moves, &all, false, false)? }
            if t.made { if self.at(r, &full(&t.to))?.as_ref() == Some(&t.state) { self.unmake(r, &t.to, &t.state)? } if self.at(r, &full(&t.to))?.is_none() { self.unnote(r, &t.to)? } }
            Ok(())
        };
        if !forth { back(disk)?; return self.torn_up(t) }
        let done = (|| {
            if to.is_none() {
                self.unnote(r, &t.to)?;
                for (k, v) in &t.notes { self.step()?; self.note(r, &t.to, k, v)? }
                self.step()?;
                self.make(r, &t.to, &t.state)?;
            }
            self.write(disk, r, &t.moves, &all, true, false)?;
            self.step()?;
            self.set_head(r, &t.to)
        })();
        if let Err(e) = done {
            if e.kind != "crash" && back(disk).is_ok() { self.torn_up(t)? }
            return Err(e);
        }
        self.step()?;
        end()
    }
    fn over_rename(&self, r: &Repo, t: &Turn) -> Done {
        let (a, b) = (self.at(r, &full(&t.from))?, self.at(r, &full(&t.to))?);
        let good = |x: &Option<String>| x.as_ref().is_none_or(|x| *x == t.state);
        let back = || -> Done {
            if self.at(r, &full(&t.from))?.is_none() { return Ok(()) }
            if on_branch(r).as_ref() == Some(&t.to) { self.set_head(r, &t.from)? }
            if self.noted(r, &t.to)? && !self.noted(r, &t.from)? { self.git(r, &["config", "--local", "--rename-section", &format!("branch.{}", t.to), &format!("branch.{}", t.from)])?; }
            if self.at(r, &full(&t.to))?.as_ref() == Some(&t.state) { self.unmake(r, &t.to, &t.state)? }
            Ok(())
        };
        if !(good(&a) && good(&b) && (a.is_some() || b.is_some())) { back()?; return self.torn_up(t) }
        let done = (|| {
            if b.is_none() { self.make(r, &t.to, &t.state)? }
            self.step()?;
            // All notes of the branch go along in one go, also where its states are sent.
            if self.noted(r, &t.from)? { self.unnote(r, &t.to)?; self.git(r, &["config", "--local", "--rename-section", &format!("branch.{}", t.from), &format!("branch.{}", t.to)])?; }
            self.step()?;
            if on_branch(r).as_ref() == Some(&t.from) { self.set_head(r, &t.to)? }
            self.step()?;
            if a.is_some() { self.unmake(r, &t.from, &t.state)? }
            self.step()
        })();
        if let Err(e) = done {
            if e.kind != "crash" && back().is_ok() { self.torn_up(t)? }
            return Err(e);
        }
        self.torn_up(t)
    }
    fn over_drop(&self, r: &Repo, t: &Turn) -> Done {
        match self.at(r, &full(&t.from))? {
            // Someone has gone on with it: then it stays.
            Some(x) if x != t.state => return self.torn_up(t),
            // Another program may have gone there since.
            Some(_) if on_branch(r).as_ref() == Some(&t.from) => return self.torn_up(t),
            Some(_) => if let Err(e) = self.unmake(r, &t.from, &t.state) { self.torn_up(t)?; return Err(e) },
            None => {}
        }
        self.step()?;
        // Left-over notes do no harm: the next branch of this name clears them away.
        let _ = self.unnote(r, &t.from);
        self.step()?;
        self.torn_up(t)
    }
}
