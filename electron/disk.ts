/**
 * Keeps the projects as normal folders. Three rules hold everywhere in this file:
 * a file is written next to its place first and then moved there in one step, so it is always either old or new;
 * a file that is not exactly as this app last saw it is never touched;
 * nothing is deleted, only put in the Trash.
 */
import { constants, lstatSync, promises as fs, renameSync, watch, type BigIntStats, type Dirent, type FSWatcher } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'
import { fold, forbidden, inside, reachable } from './where'
import { MAC, WIN } from './wall'
import { apply, diff, type Patch } from '../src/sync'
import { mime, OTHER, TEXT } from '../src/latex/kinds'
import { fit, goodName, HIDDEN } from '../src/names'
import type { No, Outcome, Placed, Problem } from '../src/mac'
import type { Data, FileEntry, Project, Tag } from '../src/store'

interface Known { stamp: string; hash: string; crlf: boolean }
/** `path` is only there for projects outside of the usual folder. `fresh`: known from the list, but not read yet. */
interface Place { folder: string; path?: string; ino: string; born?: string; away?: boolean; fresh?: boolean; known: Map<string, Known>; watcher?: FSWatcher }
/** What a folder can not say about itself. Kept apart from the projects. `on`: in the list, even while the folder is missing. `off`: taken out of the list by the person. */
interface Entry { id: string; folder: string; path?: string; ino: string; born?: string; on?: boolean; off?: boolean; title: string; created: number; modified: number; archived: boolean; trashed: boolean; tags: string[] }
interface Item { name: string; kind: 'dir' | 'file' | 'link'; size: number; stamp: string }

/** What older versions of macOS leave behind for a file that is only in iCloud. */
const CLOUD = /^\.(.+)\.icloud$/
/** Is it only in iCloud or OneDrive? Then it has a size but takes no space. Windows keeps very small files in its own list, so those say nothing. */
const hollow = (s: BigIntStats) => (MAC || WIN) && s.blocks === 0n && s.size > (MAC ? 0n : 4096n)
/** Windows has no such rule; there a link is left out before anything is opened. */
const NOFOLLOW = constants.O_NOFOLLOW ?? 0
const MB = 1024 * 1024, TMP = /^\.blattwerk-[0-9a-f-]{36}(\.tmp)?$/
const temp = () => `.blattwerk-${randomUUID()}.tmp`
const stampOf = (s: BigIntStats) => `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`
/** The mark of a file that was just moved to its place. If another program was quicker and put its own there, there is no mark, and the next look reads that file. */
const stampAfter = async (path: string, moved: BigIntStats | null) => {
  const s = await stat(path)
  return s && moved && s.ino === moved.ino && s.size === moved.size && s.mtimeNs === moved.mtimeNs ? stampOf(s) : ''
}
const hashOf = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const errno = (e: unknown) => (e as NodeJS.ErrnoException)?.code ?? ''
const gone = (e: unknown) => errno(e) === 'ENOENT' || errno(e) === 'ENOTDIR'
const same = (a?: FileEntry | null, b?: FileEntry | null) => (!a || !b ? !a && !b : a.content === b.content && a.data === b.data)
/** The very same folder, wherever it lies now. Older lists do not know the time it was made. */
const alike = (e: { ino: string; born?: string }, s: { ino: string; born: string }) => e.ino === s.ino && (!e.born || e.born === s.born)
const markOf = (s: BigIntStats) => ({ ino: String(s.ino), born: String(s.birthtimeNs) })
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
class Trouble extends Error { constructor(public kind: Problem) { super(kind) } }
const kindOf = (e: unknown): Problem => e instanceof Trouble ? e.kind : /^(EPERM|EACCES|EROFS|EBUSY)$/.test(errno(e)) ? 'denied' : /^(ENOSPC|EDQUOT)$/.test(errno(e)) ? 'full' : 'other'
class Refused extends Error { constructor(public no: No) { super(no) } }
const noOf = (e: unknown): No => (e instanceof Refused ? e.no : kindOf(e))
const NONE: Patch = { added: [], gone: [], changed: [], tags: [], library: null }

const stat = async (path: string) => { try { return await fs.lstat(path, { bigint: true }) } catch (e) { if (gone(e)) return null; throw e } }
/** Virus scanners, OneDrive and other programs hold a file for a moment on Windows. Then it is worth another try, for up to two seconds. */
const busy = (e: unknown, n: number) => WIN && n < 20 && /^(EPERM|EACCES|EBUSY)$/.test(errno(e))
/** Gives a finished file or folder its real name. */
export async function place(from: string, to: string) {
  for (let n = 0; ; n++) try { return await fs.rename(from, to) } catch (e) { if (!busy(e, n)) throw e; await wait(100) }
}
async function syncDir(dir: string) {
  // Windows writes folders down by itself and does not let anyone ask for it.
  if (WIN) return
  const h = await fs.open(dir, 'r')
  try { await h.sync() } finally { await h.close() }
}
/** Writes a new file completely, down to the disk. */
async function put(path: string, raw: Buffer | string, mode = 0o644) {
  const h = await fs.open(path, 'wx', mode)
  try { await h.writeFile(raw); await h.sync() } finally { await h.close() }
}
/** Everything below a folder, also what the app does not show. */
async function all(dir: string, before = '', out: Item[] = []): Promise<Item[]> {
  for (const n of await fs.readdir(dir)) {
    const s = await stat(join(dir, n)), kind = s?.isDirectory() ? 'dir' as const : s?.isFile() ? 'file' as const : s?.isSymbolicLink() ? 'link' as const : null
    if (!s || !kind) throw new Refused(s ? 'special' : 'changed')
    if ((MAC && CLOUD.test(n)) || (s.isFile() && hollow(s))) throw new Refused('cloud')
    // The Finder writes its own notes at any time, and with them the time of the folder changes.
    out.push({ name: before + n, kind, size: kind === 'file' ? Number(s.size) : 0, stamp: kind === 'dir' || n === '.DS_Store' ? '' : stampOf(s) })
    if (kind === 'dir') await all(join(dir, n), `${before}${n}/`, out)
  }
  return out
}
const unchanged = (a: Item[], b: Item[]) => { const old = new Map(a.map((x) => [x.name, x.stamp])), left = (x: Item[]) => x.filter((i) => basename(i.name) !== '.DS_Store').length; return left(a) === left(b) && b.every((x) => basename(x.name) === '.DS_Store' || old.get(x.name) === x.stamp) }
/** The system's own tools also take along rights, times, tags and other notes. */
const COPY = MAC ? ['/usr/bin/ditto'] : ['cp', '-a', '--no-target-directory']
const copyAll = (from: string, to: string, list: Item[], signal: AbortSignal) => WIN ? copyEach(from, to, list, signal) : new Promise<void>((ok, no) => {
  const run = spawn(COPY[0], [...COPY.slice(1), from, to], { signal, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, LC_ALL: 'C' } })
  let said = ''
  run.stderr.on('data', (x) => { said = `${said}${x}`.slice(-2000) })
  run.on('error', (e) => { if (!run.pid) no(e) })
  // Only when it has really ended nothing more gets written.
  run.on('close', (code) => (code === 0 ? ok() : no(/No space left/i.test(said) ? new Refused('full') : new Error(said || COPY[0]))))
})
/** Windows copies each file with everything that belongs to it, but has no tool for a whole folder that says reliably what went wrong. */
async function copyEach(from: string, to: string, list: Item[], signal: AbortSignal) {
  await fs.mkdir(to)
  for (const x of list) {
    // shortcut: stops between two files, so one of many gigabytes is still copied to its end; copy in pieces if such files turn up in projects.
    signal.throwIfAborted()
    const a = join(from, x.name), b = join(to, x.name)
    if (x.kind === 'dir') { await fs.mkdir(b); continue }
    if (x.kind === 'link') { await fs.symlink(await fs.readlink(a), b); continue }
    await fs.copyFile(a, b, constants.COPYFILE_EXCL)
    // A file can only be written down to the disk by someone who may change it.
    const kept = !((await fs.stat(b)).mode & 0o200)
    if (kept) await fs.chmod(b, 0o666)
    const h = await fs.open(b, 'r+')
    try { await h.sync() } finally { await h.close() }
    if (kept) await fs.chmod(b, 0o444)
  }
}
/** Reads a file from the disk, piece by piece, however large it is. */
async function hashFile(path: string, signal: AbortSignal, flush = false) {
  const h = await fs.open(path, constants.O_RDONLY | NOFOLLOW), sum = createHash('sha256')
  try {
    if (flush && !WIN) await h.sync()
    for await (const part of h.createReadStream({ autoClose: false })) { signal.throwIfAborted(); sum.update(part as Buffer) }
  } finally { await h.close() }
  return sum.digest('hex')
}
/** Replaces one of the app's own files in a single step. */
export async function putWhole(path: string, raw: string | Buffer) {
  const t = join(dirname(path), temp())
  try { await put(t, raw); await place(t, path) } catch (e) { await fs.unlink(t).catch(() => {}); throw e }
  await syncDir(dirname(path))
}

export function decode(name: string, raw: Buffer): { file: FileEntry; crlf: boolean } {
  if (TEXT.test(name) || (mime(name) === OTHER && raw.length < MB && !raw.includes(0))) {
    // Text in another encoding would be damaged by saving it again, so it stays what it is.
    try {
      const s = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw), crlf = s.includes('\r\n') && !/(^|[^\r])\n/.test(s)
      return { file: { name, content: crlf ? s.replaceAll('\r\n', '\n') : s }, crlf }
    } catch { /* not UTF-8 */ }
  }
  return { file: { name, content: '', data: `data:${mime(name)};base64,${raw.toString('base64')}` }, crlf: false }
}
export function encode(f: FileEntry, crlf: boolean): Buffer {
  if (f.data === undefined) return Buffer.from(crlf ? f.content.replace(/\r?\n/g, '\r\n') : f.content, 'utf8')
  const i = f.data.indexOf(','), body = f.data.slice(i + 1)
  return f.data.slice(0, i).endsWith(';base64') ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body), 'utf8')
}

export class Disk {
  data: Data = { projects: [], tags: [], library: '' }
  private places = new Map<string, Place>()
  /** Projects whose folder is not there right now. If it comes back, for example out of the Trash, so do its tags. */
  private lost: Entry[] = []
  private real = ''
  private unread = false
  private turn: Promise<unknown> = Promise.resolve()
  private watcher: FSWatcher | null = null
  private soon: NodeJS.Timeout | undefined

  /** Where the person wants new projects, if not in the usual folder. */
  private base: string | null = null
  /** Unfinished copies outside of the usual folder, so that a crash does not leave them there for ever. */
  private half: string[] = []
  private cloud = false
  private fetching = new Set<string>()
  /** Files without space on the disk that can be read all the same. */
  private full = new Set<string>()
  private tick: NodeJS.Timeout | undefined
  private moving: AbortController | null = null

  constructor(private root: string, private own: string, private home: string, private trash: (path: string) => Promise<void>, private changed: () => void, private helper = '') {}

  private queue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.turn.then(job)
    this.turn = next.catch(() => {})
    return next
  }
  private dirOf(at: { folder: string; path?: string }) { return at.path ?? join(this.real, at.folder) }
  /** A project directly in the usual folder is known by its name alone, all others by their whole path. */
  private placeAt(dir: string) { return { folder: basename(dir), path: dirname(dir) === this.real ? undefined : dir } }
  folderOf(id: string) { const p = this.places.get(id); return p && !p.away ? this.dirOf(p) : null }
  /** Does it lie where new projects go? Only there the folder follows the name of the project. */
  private usual(at: Place) { return dirname(this.dirOf(at)) === (this.base ?? this.real) }
  /** A path as it is shown to the person. On Windows nobody knows the ~. */
  label(dir: string) { return !WIN && inside(dir, this.home) ? `~${dir.slice(this.home.length)}` : dir }
  /** Where new projects go. While a chosen folder can not be reached, that is the usual one. */
  async where() {
    const away = !!this.base && !(await reachable(this.base)), dir = this.base && !away ? this.base : this.real || this.root
    return { dir, own: !!this.base, away }
  }

  // ---- Starting
  load() {
    return this.queue(async () => {
      let problem: Problem | undefined
      try {
        await this.scanAll(true)
        await this.writeState()
      } catch (e) { problem = kindOf(e) }
      this.tick ??= setInterval(() => void this.peek(), 5000).unref()
      return { data: this.data, problem: problem ?? this.trouble() }
    })
  }
  /** Without the old list no new one is ever written over it. */
  private async readState() {
    if (this.ready) return
    await fs.mkdir(this.own, { recursive: true })
    for (const n of await fs.readdir(this.own)) if (TMP.test(n)) await fs.unlink(join(this.own, n)).catch(() => {})
    const file = join(this.own, 'projects.json'), raw = await fs.readFile(file, 'utf8').catch((e) => { if (gone(e)) return null; throw e })
    const library = await fs.readFile(join(this.own, 'library.bib'), 'utf8').catch((e) => { if (gone(e)) return ''; throw e })
    this.home = await fs.realpath(this.home)
    let tags: Tag[] = []
    const projects: Project[] = []
    if (raw !== null) {
      try {
        const s = JSON.parse(raw) as { tags: Tag[]; projects: Entry[]; base?: string; half?: string[] }, whole = (x: unknown): x is string => typeof x === 'string' && isAbsolute(x)
        tags = s.tags.filter((t) => typeof t.id === 'string' && typeof t.name === 'string' && typeof t.color === 'string')
        const known = new Set(tags.map((t) => t.id)), list = s.projects.filter((p) => typeof p.id === 'string' && typeof p.folder === 'string' && typeof p.title === 'string' && Array.isArray(p.tags) && (p.path === undefined || whole(p.path)))
        this.lost = list.filter((p) => !p.on)
        for (const { id, folder, path, ino, born, title, created, modified, archived, trashed, tags: on } of list.filter((p) => p.on && /^[\w-]{1,200}$/.test(p.id))) if (!this.places.has(id)) {
          this.places.set(id, { folder, path, ino, born, away: true, fresh: true, known: new Map() })
          projects.push({ id, title, created, modified, archived, trashed, away: true, tags: on.filter((t) => known.has(t)), files: [] })
        }
        if (whole(s.base)) this.base = s.base
        for (const h of s.half ?? []) if (whole(h) && TMP.test(basename(h))) {
          await fs.rm(h, { recursive: true, force: true }).catch(() => {})
          // The drive may be gone. Then the rest is cleared away another time.
          if (!(await reachable(dirname(h)))) this.half.push(h)
        }
      } catch {
        // The projects themselves do not depend on this list. A broken one is put aside, not thrown away.
        await fs.rename(file, join(this.own, `projects-damaged-${Date.now()}.json`))
      }
    }
    this.data = { projects, tags, library }
    this.ready = true
  }
  /** Tells the window where projects lie that are not in the place for new ones, and which can not be reached. */
  private show() {
    const projects = this.data.projects.map((p) => {
      const at = this.places.get(p.id), away = at?.away || undefined, place = at && (away || !this.usual(at)) ? this.label(this.dirOf(at)) : undefined
      return p.place === place && p.away === away ? p : { ...p, place, away }
    })
    if (projects.some((p, i) => p !== this.data.projects[i])) this.data = { ...this.data, projects }
  }
  private async writeState() {
    if (!this.ready) throw new Error('not read yet')
    this.show()
    const list: Entry[] = this.data.projects.flatMap((p) => {
      const at = this.places.get(p.id)
      return at ? [{ id: p.id, folder: at.folder, path: at.path, ino: at.ino, born: at.born, on: true, title: p.title, created: p.created, modified: p.modified, archived: !!p.archived, trashed: !!p.trashed, tags: p.tags }] : []
    })
    const text = JSON.stringify({ version: 1, ...(this.base ? { base: this.base } : {}), ...(this.half.length ? { half: this.half } : {}), tags: this.data.tags, projects: [...this.lost.slice(-500), ...list] }, null, 1)
    if (text !== this.written) { await putWhole(join(this.own, 'projects.json'), text); this.written = text }
    if (this.data.library !== this.library) { await putWhole(join(this.own, 'library.bib'), this.data.library); this.library = this.data.library }
  }
  private ready = false
  private first = false
  private written = ''
  private library: string | null = null

  // ---- Looking
  scan(): Promise<Outcome> {
    return this.queue(async () => {
      const before = this.data
      let problem: Problem | undefined
      try { await this.scanAll(); await this.writeState() } catch (e) { problem = kindOf(e) }
      return { patch: diff(before, this.data), problem: problem ?? this.trouble() }
    })
  }
  private trouble(): Problem | undefined { return this.cloud ? 'cloud' : this.unread ? 'unread' : undefined }
  private async scanAll(first = false) {
    this.unread = this.cloud = false
    this.first = first
    await this.readState()
    await fs.mkdir(this.root, { recursive: true })
    this.real = await fs.realpath(this.root)
    this.look()
    const all = await fs.readdir(this.real, { withFileTypes: true })
    // Half-made folders of a run that was cut off. Only this app makes such names, and nothing in them was ever shown.
    if (first) for (const d of all) if (d.isDirectory() && TMP.test(d.name)) await fs.rm(join(this.real, d.name), { recursive: true, force: true })
    const names = all.filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name), here = new Set(names)
    const marks = new Map<string, { ino: string; born: string }>()
    for (const n of names) { const s = await stat(join(this.real, n)); if (s) marks.set(n, markOf(s)) }
    for (const p of this.places.values()) if (p.path) p.away = !(await reachable(p.path))
    const byFolder = new Set([...this.places.values()].filter((p) => !p.path).map((p) => p.folder))
    for (const n of names) {
      const mark = marks.get(n)
      if (byFolder.has(n) || !mark) continue
      // The same folder under a new name is still the same project.
      const moved = [...this.places].find(([, p]) => (p.path ? p.away && !!p.born : !here.has(p.folder)) && alike(p, mark))
      if (moved) { const [id, p] = moved; if (!p.path) this.edit(id, (x) => ({ ...x, title: n })); Object.assign(p, { folder: n, path: undefined }); continue }
      if (this.lost.some((e) => e.off && !e.path && alike(e, mark))) continue
      const i = this.lost.findIndex((e) => !e.path && e.folder === n), k = i >= 0 ? i : this.lost.findIndex((e) => !e.path && !here.has(e.folder) && alike(e, mark)), old = this.lost[k]
      if (old) this.lost.splice(k, 1)
      const id = old && !this.places.has(old.id) && /^[\w-]{1,200}$/.test(old.id) ? old.id : randomUUID()
      const known = new Set(this.data.tags.map((t) => t.id))
      this.places.set(id, { folder: n, ...mark, fresh: !!old, known: new Map() })
      const p: Project = old
        ? { id, title: old.folder === n ? old.title : n, created: old.created, modified: old.modified, archived: old.archived, trashed: old.trashed, tags: old.tags.filter((t) => known.has(t)), files: [] }
        : { id, title: n, created: 0, modified: 0, tags: [], files: [] }
      this.data = { ...this.data, projects: [p, ...this.data.projects] }
      await this.tryOne(id)
    }
    for (const [id, p] of this.places) {
      if (!p.path) p.away = !here.has(p.folder)
      const s = p.away ? null : await stat(this.dirOf(p)).catch(() => null)
      if (!s) { p.away = true; continue }
      Object.assign(p, markOf(s))
      await this.tryOne(id)
    }
    this.guard()
    this.first = false
  }
  /** One folder that can not be read does not hide the others. */
  private async tryOne(id: string) {
    const at = this.places.get(id)!
    try { await this.scanOne(id) } catch (e) { if (at.path || gone(e)) at.away = true; else this.unread = true }
  }
  /** Takes a project out of the list. What is known about it stays, in case the folder comes back. */
  private lose(id: string, how: 'erased' | 'off') {
    const p = this.data.projects.find((x) => x.id === id), at = this.places.get(id), erased = how === 'erased'
    at?.watcher?.close()
    if (p && at) this.lost.push({ id, folder: at.folder, path: at.path, ino: at.ino, born: at.born, ...(erased ? {} : { off: true }), title: p.title, created: p.created, modified: p.modified, archived: !!p.archived && !erased, trashed: !!p.trashed && !erased, tags: p.tags })
    this.places.delete(id)
    this.data = { ...this.data, projects: this.data.projects.filter((x) => x.id !== id) }
  }
  private edit(id: string, change: (p: Project) => Project) {
    this.data = { ...this.data, projects: this.data.projects.map((p) => (p.id === id ? change(p) : p)) }
  }

  /** All files below a folder. Links are left out: they could lead anywhere. */
  private async walk(dir: string, clouds: string[] = [], before = '', depth = 0, out: string[] = []): Promise<string[]> {
    let list: Dirent[]
    try { list = await fs.readdir(dir, { withFileTypes: true }) } catch (e) { if (depth && gone(e)) return out; throw e }
    for (const d of list) {
      if (out.length >= 5000) { this.unread = true; return out }
      if (d.isDirectory()) { if (!d.name.startsWith('.')) { if (depth < 12) await this.walk(join(dir, d.name), clouds, `${before}${d.name}/`, depth + 1, out); else this.unread = true } }
      else if (MAC && d.isFile() && CLOUD.test(d.name)) { clouds.push(before + CLOUD.exec(d.name)![1]); this.fetch(join(dir, d.name)) }
      else if (d.isFile() && !HIDDEN.test(d.name)) out.push(before + d.name)
      // Left behind by a crash in the middle of saving; the file itself is still whole.
      else if (this.first && d.isFile() && TMP.test(d.name)) await fs.unlink(join(dir, d.name)).catch(() => {})
    }
    return out
  }
  private async read(path: string) {
    for (let n = 0; ; n++) {
      const h = await fs.open(path, constants.O_RDONLY | NOFOLLOW)
      try {
        const a = await h.stat({ bigint: true })
        if (a.size > 200n * BigInt(MB)) throw new Trouble('unread')
        const raw = await h.readFile(), b = await h.stat({ bigint: true })
        // Someone is writing it right now: read it again.
        if (stampOf(a) === stampOf(b) || n > 4) return { raw, stamp: stampOf(b) }
      } finally { await h.close() }
      await wait(60)
    }
  }
  /** A file that has a size but nothing on the disk is still in iCloud or a similar place. Reading it would wait for the internet. */
  private remote(s: BigIntStats) { return hollow(s) && !this.full.has(stampOf(s)) }
  /** Has a file brought to this computer, in a program of its own, so that nothing here waits for it. */
  private fetch(path: string, s?: BigIntStats) {
    this.cloud = true
    if (this.fetching.has(path) || this.fetching.size >= 16) return
    this.fetching.add(path)
    const [tool, ...args] = WIN ? [this.helper, '--fetch', path] : s ? ['/usr/bin/head', '-c', '1', path] : ['/usr/bin/brctl', 'download', path]
    execFile(tool, args, { timeout: 600_000, encoding: 'buffer', windowsHide: true }, (e) => {
      if (!s) { setTimeout(() => this.fetching.delete(path), 60_000).unref(); return }
      this.fetching.delete(path)
      if (!e) { this.full.add(stampOf(s)); this.later() }
    })
  }
  /** Brings one project up to date with its folder. */
  private async scanOne(id: string) {
    const at = this.places.get(id), p = this.data.projects.find((x) => x.id === id)
    if (!at || !p || at.away) return
    const dir = this.dirOf(at)
    let clouds: string[] = [], names = await this.walk(dir, clouds)
    // Some programs remove a file for a moment while they save it.
    if ([...at.known.keys()].some((n) => !names.includes(n) && !clouds.includes(n))) { await wait(200); clouds = []; names = await this.walk(dir, clouds) }
    const keepTime = at.fresh
    at.fresh = false
    const here = new Set([...names, ...clouds]), old = new Map(p.files.map((f) => [f.name, f])), fresh = new Map<string, FileEntry | null>()
    let newest = 0, total = 0
    for (const n of names) {
      const path = join(dir, n), k = at.known.get(n)
      try {
        const s = await stat(path)
        if (!s) { fresh.set(n, null); continue }
        // A chosen folder can hold anything. Everything is kept in memory, so there is an end to it.
        if (at.path && (total += Number(s.size)) > 1024 * MB) { this.unread = true; continue }
        if (k?.stamp === stampOf(s)) continue
        if (this.remote(s)) { this.fetch(path, s); continue }
        const { raw, stamp } = await this.read(path), hash = hashOf(raw)
        if (k?.hash === hash) { k.stamp = stamp; continue }
        const { file, crlf } = decode(n, raw)
        at.known.set(n, { stamp, hash, crlf })
        fresh.set(n, file)
        newest = Math.max(newest, Number(s.mtimeNs / 1000000n))
      } catch (e) { if (gone(e)) fresh.set(n, null); else this.unread = true }
    }
    for (const n of old.keys()) if (!here.has(n)) fresh.set(n, null)
    if (!fresh.size && p.created) return
    for (const [n, f] of fresh) if (!f) at.known.delete(n)
    const files = [...p.files.flatMap((f) => { const x = fresh.get(f.name); return x === undefined ? [f] : x ? [x] : [] }), ...[...fresh.values()].filter((f): f is FileEntry => !!f && !old.has(f.name))]
    const born = p.created ? 0 : Number((await stat(dir))?.birthtimeMs ?? Date.now())
    this.edit(id, (x) => ({ ...x, files, created: x.created || born, modified: keepTime ? x.modified : Math.max(x.modified, newest) || born }))
  }
  private later() { clearTimeout(this.soon); this.soon = setTimeout(this.changed, 300) }
  private look() { this.watcher ??= this.watch(this.real, () => { this.watcher = null }) ?? null }
  private watch(dir: string, over: () => void): FSWatcher | undefined {
    try {
      const w = watch(dir, { recursive: true }, (_, name) => { if (!name || !String(name).split(/[\\/]/).some((x) => HIDDEN.test(x))) this.later() })
      w.on('error', () => { w.close(); over() })
      return w
    } catch { /* then changes are seen when the window comes to the front */ }
  }
  /** Folders outside of the usual one are watched one by one. */
  private guard() {
    for (const p of this.places.values()) {
      if (p.path && !p.away) p.watcher ??= this.watch(p.path, () => { p.watcher = undefined })
      else { p.watcher?.close(); p.watcher = undefined }
    }
  }
  /** A drive that is taken away or comes back tells nobody, so this looks for it. */
  private async peek() {
    if (this.cloud) return this.changed()
    for (const p of this.places.values()) if ((p.path || p.away) && (await reachable(this.dirOf(p))) === !!p.away) return this.changed()
  }
  close() { this.stop(); this.watcher?.close(); for (const p of this.places.values()) p.watcher?.close(); clearTimeout(this.soon); clearInterval(this.tick) }

  // ---- Places the person has chosen
  private act(job: () => Promise<{ id?: string; no?: No; left?: string }>): Promise<Placed> {
    return this.queue(async () => {
      const before = this.data
      let out: { id?: string; no?: No; left?: string }, problem: Problem | undefined
      try { if (!this.real || !this.ready) await this.scanAll(); out = await job() } catch (e) { out = { no: noOf(e) } }
      try { await this.writeState() } catch (e) { problem = kindOf(e) }
      return { patch: diff(before, this.data), problem: problem ?? this.trouble(), ...out }
    })
  }
  /** Says why a folder can not be a project, or not hold new ones. `dir` has to be a real path. */
  async refuse(dir: string, as: 'project' | 'place', except?: string): Promise<No | undefined> {
    if (!(await reachable(dir))) return 'missing'
    const bad = forbidden(dir, this.home, await fs.realpath(this.own))
    if (bad) return bad
    if (as === 'project' && (await fs.stat(dir)).dev !== (await fs.stat(dirname(dir))).dev) return 'drive'
    for (const [id, p] of this.places) {
      if (id === except) continue
      const other = this.dirOf(p)
      if (as === 'project' && fold(other) === fold(dir)) return 'taken'
      if (inside(dir, other) || (as === 'project' && inside(other, dir))) return 'nested'
    }
    if (as === 'project' && [this.real, this.base].some((x) => x && inside(x, dir))) return 'nested'
    try { await fs.access(dir, constants.W_OK) } catch { return 'readonly' }
  }
  /** Is it so much that everything would get slow? Stops counting as soon as that is clear. */
  async big(dir: string) {
    const end = Date.now() + 3000
    let files = 0, bytes = 0
    const much = () => files > 2000 || bytes > 300 * MB || Date.now() > end
    const count = async (d: string, depth: number): Promise<void> => {
      for (const x of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
        if (much()) return
        if (x.isDirectory()) { if (!x.name.startsWith('.') && depth < 12) await count(join(d, x.name), depth + 1) }
        else if (x.isFile()) { files++; bytes += Number((await stat(join(d, x.name)))?.size ?? 0) }
      }
    }
    await count(dir, 0)
    return much()
  }
  /** Takes a folder into the list. Nothing in it is changed. A folder that was in the list before gets its tags and its history back. */
  open(dir: string) {
    return this.act(async () => {
      const have = [...this.places].find(([, p]) => fold(this.dirOf(p)) === fold(dir))
      if (have) return { id: have[0] }
      const no = await this.refuse(dir, 'project')
      if (no) return { no }
      const mark = markOf((await stat(dir))!), i = this.lost.findLastIndex((e) => !!e.born && alike(e, mark)), k = i >= 0 ? i : this.lost.findLastIndex((e) => fold(this.dirOf(e)) === fold(dir))
      const old = k >= 0 ? this.lost.splice(k, 1)[0] : undefined, id = old && !this.places.has(old.id) && /^[\w-]{1,200}$/.test(old.id) ? old.id : randomUUID(), known = new Set(this.data.tags.map((t) => t.id))
      this.places.set(id, { ...this.placeAt(dir), ...mark, fresh: !!old, known: new Map() })
      this.data = { ...this.data, projects: [{ id, title: old?.title ?? basename(dir), created: old?.created ?? 0, modified: old?.modified ?? 0, archived: old?.archived, tags: old?.tags.filter((t) => known.has(t)) ?? [], files: [] }, ...this.data.projects] }
      await this.tryOne(id)
      this.guard()
      return { id }
    })
  }
  /** Tells a project where its folder is now. */
  locate(id: string, dir: string) {
    return this.act(async () => {
      const at = this.places.get(id), no = at?.away ? await this.refuse(dir, 'project', id) : 'other'
      if (!at || no) return { no: no || 'other' }
      Object.assign(at, this.placeAt(dir), markOf((await stat(dir))!), { away: false })
      await this.tryOne(id)
      this.guard()
      return { id }
    })
  }
  /** Takes projects out of the list and leaves their folders alone. Only for folders the app would not find again by itself. */
  leave(ids: string[]) {
    return this.act(async () => {
      for (const id of ids) { const at = this.places.get(id); if (at && (at.away || !this.usual(at))) this.lose(id, 'off') }
      return {}
    })
  }
  setBase(dir: string | null) {
    return this.act(async () => {
      const no = dir ? await this.refuse(dir, 'place') : undefined
      if (!no) this.base = dir === this.real ? null : dir
      return { no }
    })
  }
  /** Stops a move that is under way. The original stays as it is. */
  stop() { this.moving?.abort() }
  /** Copies a project completely, compares every file, and only then puts the original in the Trash. `tell` gets how much is done, from 0 to 1. */
  move(id: string, to: string, tell: (done: number) => void) {
    return this.act(async () => {
      const at = this.places.get(id)
      if (!at || at.away) return { no: 'away' }
      const no = await this.refuse(to, 'place'), from = this.dirOf(at)
      if (no) return { no }
      if (dirname(from) === to) return { no: 'same' }
      const { signal } = (this.moving = new AbortController()), t = join(to, `.blattwerk-${randomUUID()}`), old = { ...at }
      let watching: NodeJS.Timeout | undefined, list: Item[]
      try {
        list = await all(from)
        const total = list.reduce((a, x) => a + x.size, 0) || 1, room = await fs.statfs(to)
        if (room.bavail * room.bsize < total + 20 * MB) throw new Refused('full')
        this.half.push(t)
        await this.writeState()
        watching = setInterval(() => void all(t).then((x) => tell(x.reduce((a, y) => a + y.size, 0) / total / 2), () => {}), 400)
        await copyAll(from, t, list, signal)
        clearInterval(watching)
        let done = 0
        for (const x of list) {
          signal.throwIfAborted()
          const a = join(from, x.name), b = join(t, x.name), s = await stat(b)
          if (basename(x.name) === '.DS_Store') continue
          if (x.kind === 'dir' ? !s?.isDirectory() : x.kind === 'link' ? !s?.isSymbolicLink() || (await fs.readlink(a)) !== (await fs.readlink(b)) : !s?.isFile() || Number(s.size) !== x.size || (await hashFile(a, signal)) !== (await hashFile(b, signal, true))) throw new Refused('changed')
          tell(0.5 + (done += x.size) / total / 2)
        }
        await syncDir(t)
        // Whatever another program wrote in the meantime must not get lost.
        if (!unchanged(list, await all(from))) throw new Refused('changed')
        const folder = await this.freeFolder(at.folder, '', to), final = join(to, folder)
        signal.throwIfAborted()
        await place(t, final)
        try {
          await syncDir(to)
          Object.assign(at, this.placeAt(final), markOf((await stat(final))!), { watcher: undefined })
          this.half = this.half.filter((x) => x !== t)
          await this.writeState()
        } catch (e) { Object.assign(at, old); this.half.push(t); await place(final, t); throw e }
      } catch (e) {
        clearInterval(watching)
        await fs.rm(t, { recursive: true, force: true, maxRetries: 3 }).then(() => { this.half = this.half.filter((x) => x !== t) }, () => {})
        return { no: signal.aborted ? 'stopped' : noOf(e) }
      } finally { this.moving = null }
      old.watcher?.close()
      // From here on the copy counts. If the original can not go, it stays and the person hears about it.
      let left: string | undefined
      try { if (!unchanged(list, await all(from))) throw new Refused('changed'); await this.discard(from) } catch {
        left = this.label(from)
        if (!old.path) this.lost.push({ id: randomUUID(), folder: old.folder, ino: old.ino, born: old.born, off: true, title: old.folder, created: 0, modified: 0, archived: false, trashed: false, tags: [] })
      }
      await this.tryOne(id)
      this.guard()
      return { id, left }
    })
  }

  // ---- Writing
  /** `spots` holds the folders the person has chosen; the window only knows their keys. */
  save(patch: Patch, spots = new Map<string, string>()): Promise<Outcome> {
    return this.queue(async () => {
      check(patch)
      const expected = apply(this.data, patch)
      let problem: Problem | undefined
      const attempt = async (job: () => Promise<unknown>, at?: Place) => {
        try { await job() } catch (e) { const kind = kindOf(e); problem ??= !at?.path ? kind : !(await reachable(at.path)) ? 'away' : kind === 'denied' ? 'locked' : kind }
      }
      if (patch.changed.length || patch.added.length) await attempt(async () => {
        // First take in what other programs did, then write on top of that.
        const missing = !this.ready || !this.real || (await Promise.all(patch.changed.map(async (c) => { const at = this.places.get(c.id); return !!at && (!!at.away || !(await stat(this.dirOf(at)))) }))).some(Boolean)
        if (missing) await this.scanAll()
        else for (const c of patch.changed) await this.scanOne(c.id)
      })
      for (const p of patch.added) await attempt(() => this.create(p, spots))
      for (const id of patch.gone) await attempt(async () => {
        const at = this.places.get(id)
        if (!at) return
        if (at.path && !at.away && !(await reachable(at.path))) throw new Trouble('away')
        // Windows holds on to a folder that is being watched.
        at.watcher?.close(); at.watcher = undefined
        if (!at.away) await this.discard(this.dirOf(at))
        this.lose(id, 'erased')
      })
      for (const c of patch.changed) {
        const at = this.places.get(c.id)
        if (!at) continue
        const left = at.away ? [] : [...c.files]
        if (at.away && c.files.length) problem ??= 'away'
        for (const a of [...left]) {
          const b = !a.was && a.now && left.find((x) => x.was && !x.now && same(x.was, a.now))
          if (!b) continue
          left.splice(left.indexOf(a), 1); left.splice(left.indexOf(b), 1)
          await attempt(() => this.rename(c.id, b.name, a.name, b.was!), at)
        }
        for (const f of left) await attempt(() => (f.now ? this.write(c.id, f.name, f.was, f.now) : this.remove(c.id, f.name, f.was!)), at)
        this.data = apply(this.data, { ...NONE, changed: [{ ...c, files: [] }] })
        if (c.meta.title && !at.away && this.usual(at)) await attempt(async () => {
          const dir = dirname(this.dirOf(at)), folder = await this.freeFolder(c.meta.title!, at.folder, dir)
          if (folder === at.folder) return
          // The next look watches the new name.
          at.watcher?.close(); at.watcher = undefined
          await place(join(dir, at.folder), join(dir, folder))
          Object.assign(at, this.placeAt(join(dir, folder)))
          await syncDir(dir)
        }, at)
      }
      this.data = apply(this.data, { ...NONE, tags: patch.tags, library: patch.library })
      this.guard()
      await attempt(() => this.writeState())
      return { patch: diff(expected, this.data), problem }
    })
  }

  private async discard(path: string) {
    try { await this.trash(path) } catch { throw new Trouble('trash') }
  }
  private async freeFolder(title: string, own: string, dir: string) {
    let name = title.replace(/[/:\\\0-\x1f]/g, '_').replace(/^[.\s]+|\s+$/g, '')
    while (Buffer.byteLength(name) > 200) name = name.slice(0, -1)
    name = fit(name || 'Projekt')
    const taken = new Set((await fs.readdir(dir)).filter((x) => x !== own).map(fold))
    let out = name
    for (let n = 2; taken.has(fold(out)); n++) out = `${name} ${n}`
    return out
  }
  /** Where a file lies. Makes the folders on the way, and refuses any way out of the project. */
  private async path(at: Place, name: string, make = false) {
    if (goodName(name) !== name) throw new Error('bad name')
    const parts = name.split('/'), last = parts.pop()!
    let dir = this.dirOf(at)
    const top = await stat(dir)
    if (!top?.isDirectory()) throw new Error('no folder')
    for (const x of parts) {
      dir = join(dir, x)
      const s = await stat(dir)
      if (!s && make) await fs.mkdir(dir)
      else if (!s?.isDirectory()) throw new Error('no folder')
    }
    const cloud = join(dir, `.${last}.icloud`)
    if (MAC && (await stat(cloud))) { this.fetch(cloud); throw new Trouble('cloud') }
    return join(dir, last)
  }
  private file(id: string, name: string) { return this.data.projects.find((p) => p.id === id)?.files.find((f) => f.name === name) }
  /** Is the file on the disk still the one the app knows? If not, the new one is taken in instead. */
  private async untouched(id: string, name: string, path: string) {
    const s = await stat(path), k = this.places.get(id)!.known.get(name)
    if (s ? k?.stamp === stampOf(s) : !k) return true
    if (s && this.remote(s)) { this.fetch(path, s); throw new Trouble('cloud') }
    await this.scanOne(id)
    const now = await stat(path), after = this.places.get(id)!.known.get(name)
    return !!now && !!k && after?.hash === k.hash && after.stamp === stampOf(now)
  }

  private async create({ into, ...p }: Project, spots: Map<string, string>) {
    if (this.places.has(p.id)) return
    const chosen = into ? spots.get(into) ?? '' : null, top = chosen ?? (await this.where()).dir
    if (chosen !== null && (await this.refuse(chosen, 'place'))) throw new Trouble('away')
    const t = `.blattwerk-${randomUUID()}`, dir = join(top, t), at: Place = { ...this.placeAt(dir), ino: '', known: new Map() }
    if (at.path) { this.half.push(dir); await this.writeState() }
    try {
      await fs.mkdir(dir)
      for (const f of p.files) {
        const path = await this.path(at, f.name, true), raw = encode(f, false)
        await put(path, raw)
        at.known.set(f.name, { stamp: stampOf((await stat(path))!), hash: hashOf(raw), crlf: decode(f.name, raw).crlf })
      }
      await syncDir(dir)
      const final = join(top, await this.freeFolder(p.title, '', top))
      await place(dir, final)
      Object.assign(at, this.placeAt(final))
      this.half = this.half.filter((x) => x !== dir)
    } catch (e) { await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).then(() => { this.half = this.half.filter((x) => x !== dir) }, () => {}); throw e }
    await syncDir(top)
    const s = await stat(this.dirOf(at))
    if (s) Object.assign(at, markOf(s))
    this.lost = this.lost.filter((e) => e.id !== p.id)
    this.places.set(p.id, at)
    this.data = { ...this.data, projects: [p, ...this.data.projects] }
  }
  private async write(id: string, name: string, was: FileEntry | null, now: FileEntry) {
    const at = this.places.get(id)!, mine = this.file(id, name)
    if (!same(mine, was)) return
    const path = await this.path(at, name, true), old = await stat(path)
    if (!was && old) throw new Error('exists')
    if (old) await fs.access(path, constants.W_OK)
    const t = join(dirname(path), temp()), raw = encode(now, at.known.get(name)?.crlf ?? false)
    let moved: BigIntStats | null = null
    try {
      await put(t, raw, old ? Number(old.mode & 0o777n) : undefined)
      if (!(await this.untouched(id, name, path))) { await fs.unlink(t); return }
      moved = await stat(t)
      for (let n = 0; ; n++) {
        // The last look and the swap follow each other directly, with nothing in between.
        const last = lstatSync(path, { bigint: true, throwIfNoEntry: false }), k = at.known.get(name)
        if (last ? k?.stamp !== stampOf(last) : !!k) { await fs.unlink(t); await this.scanOne(id); return }
        try { renameSync(t, path); break } catch (e) { if (!busy(e, n)) throw e; await wait(100) }
      }
    } catch (e) { await fs.unlink(t).catch(() => {}); throw e }
    const stamp = await stampAfter(path, moved)
    await syncDir(dirname(path))
    at.known.set(name, { stamp, hash: hashOf(raw), crlf: decode(name, raw).crlf })
    this.edit(id, (p) => ({ ...p, files: mine ? p.files.map((f) => (f.name === name ? now : f)) : [...p.files, now] }))
  }
  private async remove(id: string, name: string, was: FileEntry) {
    const mine = this.file(id, name)
    if (!mine || !same(mine, was)) return
    const path = await this.path(this.places.get(id)!, name)
    if (!(await this.untouched(id, name, path))) return
    await this.discard(path)
    this.forget(id, name)
    await this.sweep(path, id)
  }
  private async rename(id: string, from: string, to: string, was: FileEntry) {
    const at = this.places.get(id)!, mine = this.file(id, from)
    if (!mine || !same(mine, was) || this.file(id, to)) return
    const a = await this.path(at, from), b = await this.path(at, to, true)
    if (!(await this.untouched(id, from, a))) return
    const s = await stat(a), other = await stat(b)
    if (other && other.ino !== s?.ino) throw new Error('exists')
    await place(a, b)
    const stamp = await stampAfter(b, s)
    await syncDir(dirname(b))
    const k = at.known.get(from)!
    this.edit(id, (p) => ({ ...p, files: p.files.map((f) => (f.name === from ? { ...f, name: to } : f)) }))
    at.known.delete(from)
    at.known.set(to, { ...k, stamp })
    await this.sweep(a, id)
  }
  private forget(id: string, name: string) {
    this.places.get(id)!.known.delete(name)
    this.edit(id, (p) => ({ ...p, files: p.files.filter((f) => f.name !== name) }))
  }
  /** Takes away folders inside the project that became empty. A folder with anything in it stays. */
  private async sweep(path: string, id: string) {
    const top = this.folderOf(id)!
    for (let d = dirname(path); d.startsWith(top + sep); d = dirname(d)) try { await fs.rmdir(d) } catch { return }
  }
}

/** The window can only send changes of this exact form, and only names, never places on the disk. */
function check(p: Patch) {
  const bad = (x: boolean) => { if (!x) throw new Error('bad request') }
  const text = (x: unknown) => typeof x === 'string', id = (x: unknown) => typeof x === 'string' && /^[\w-]{1,200}$/.test(x)
  const file = (f: FileEntry | null) => f === null || (text(f.name) && goodName(f.name) === f.name && text(f.content) && (f.data === undefined || (text(f.data) && f.data.startsWith('data:'))))
  const project = (x: Project) => x.place === undefined && x.away === undefined && (x.into === undefined || id(x.into)) && id(x.id) && text(x.title) && Number.isFinite(x.created) && Number.isFinite(x.modified) && x.tags.every(id) && x.files.every((f) => f !== null && file(f))
  bad(p.added.every(project)); bad(p.gone.every(id))
  bad(p.changed.every((c) => id(c.id) && c.tagsOn.every(id) && c.tagsOff.every(id) && !('place' in c.meta) && !('away' in c.meta) && (c.meta.title === undefined || text(c.meta.title)) && c.files.every((f) => text(f.name) && goodName(f.name) === f.name && file(f.was) && file(f.now))))
  bad(p.tags.every((t) => [t.was, t.now].every((x) => x === null || (id(x.id) && text(x.name) && text(x.color)))))
  bad(p.library === null || (text(p.library.was) && text(p.library.now)))
}
