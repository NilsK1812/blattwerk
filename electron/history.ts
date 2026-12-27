/**
 * Earlier states of the projects. They lie apart from the projects folder, in the app's own one. Rules that hold everywhere in this file:
 * contents are written before the version that needs them, so a version that exists is always whole;
 * one broken version never touches another one, and while one can not be read, no contents are cleared away;
 * versions with a name are never removed by the app on its own.
 */
import { promises as fs } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { gunzip, gzip } from 'node:zlib'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { decode, encode, putWhole } from './disk'
import type { History as Shown, OldFile, Version } from '../src/mac'
import type { Data, FileEntry, Project } from '../src/store'

const pack = promisify(gzip), unpack = promisify(gunzip)
const MB = 1024 * 1024, MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** Automatic versions of one project and of all together. */
const EACH = 200 * MB, ALL = 1024 * MB
const COUNT = 300
/** Larger files are left out; restoring a project leaves them as they are. */
const FILE = 50 * MB
const ID = /^\d{13}-[0-9a-f]{8}$/, HASH = /^[0-9a-f]{64}$/
const none = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT'

interface Kept { list: Version[]; broken: boolean }
interface Watch { dirty: boolean; timer?: NodeJS.Timeout }

export class History {
  private turn: Promise<unknown> = Promise.resolve()
  private watching = new Map<string, Watch>()
  private hashes = new WeakMap<FileEntry, { hash: string; size: number }>()
  private failed = false
  private trimmed = 0

  constructor(private dir: string, private find: (id: string) => Project | undefined, private every: number, private limits = { each: EACH, all: ALL }) {}

  private queue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.turn.then(job)
    this.turn = next.catch(() => {})
    return next
  }
  private home(id: string) { return join(this.dir, createHash('sha256').update(id).digest('hex').slice(0, 32)) }
  private weigh(f: FileEntry) {
    let w = this.hashes.get(f)
    if (!w) { const raw = encode(f, false); this.hashes.set(f, w = { hash: createHash('sha256').update(raw).digest('hex'), size: raw.length }) }
    return w
  }
  private listed(p: Project): OldFile[] {
    return p.files.map((f) => { const { hash, size } = this.weigh(f); return { name: f.name, hash, size, ...(size > FILE ? { left: true } : {}) } }).sort((a, b) => (a.name < b.name ? -1 : 1))
  }

  // ---- Reading
  private async kept(home: string): Promise<Kept> {
    const dir = join(home, 'versions'), list: Version[] = []
    let broken = false
    for (const n of await fs.readdir(dir).catch((e) => { if (none(e)) return []; throw e })) {
      if (!n.endsWith('.json')) continue
      try {
        const v = JSON.parse(await fs.readFile(join(dir, n), 'utf8')) as Version
        if (`${v.id}.json` !== n || !ID.test(v.id) || !Number.isFinite(v.at) || !Array.isArray(v.files) || !v.files.every((f) => typeof f.name === 'string' && HASH.test(f.hash))) throw new Error('broken')
        list.push(v)
      } catch { broken = true }
    }
    return { list: list.sort((a, b) => b.at - a.at), broken }
  }
  private async sizes(home: string) {
    const out = new Map<string, number>()
    for (const n of await fs.readdir(join(home, 'blobs')).catch((e) => { if (none(e)) return []; throw e })) {
      const s = await fs.stat(join(home, 'blobs', n)).catch(() => null)
      if (s) out.set(n, s.size)
    }
    return out
  }
  list(id: string): Promise<Shown> {
    return this.queue(async () => {
      const home = this.home(id), { list, broken } = await this.kept(home), p = this.find(id)
      return { versions: list, now: p ? this.listed(p) : [], size: [...(await this.sizes(home)).values()].reduce((a, b) => a + b, 0), trouble: this.failed || broken }
    })
  }
  /** The files of a version, all or only some of them. */
  files(id: string, version: string, names?: string[]): Promise<FileEntry[]> {
    return this.queue(async () => {
      const home = this.home(id), v = (await this.kept(home)).list.find((x) => x.id === version)
      if (!v) throw new Error('unknown version')
      const out: FileEntry[] = []
      for (const f of v.files) {
        if (f.left || (names && !names.includes(f.name))) continue
        const raw = await unpack(await fs.readFile(join(home, 'blobs', `${f.hash}.gz`)), { maxOutputLength: FILE + 1 })
        // A damaged file is reported, never handed out as if it were the old one.
        if (createHash('sha256').update(raw).digest('hex') !== f.hash) throw new Error('damaged')
        out.push(decode(f.name, raw).file)
      }
      return out
    })
  }

  // ---- Keeping
  /** Called after everything that may have changed a project, with the state from before and after. */
  changed(before: Data, after: Data) {
    if (before.projects === after.projects) return
    const old = new Map(before.projects.map((p) => [p.id, p]))
    for (const p of after.projects) {
      const was = old.get(p.id)
      if (was?.files === p.files) continue
      const w = this.watching.get(p.id) ?? { dirty: false }
      this.watching.set(p.id, w)
      // The state before the first change, and before a file goes away.
      if (was?.files.length && (!w.dirty || was.files.some((f) => !p.files.some((x) => x.name === f.name)))) void this.auto(was)
      w.dirty = true
      w.timer ??= setTimeout(() => { w.timer = undefined; w.dirty = false; const now = this.find(p.id); if (now) void this.auto(now) }, this.every)
    }
    for (const [id, p] of old) if (!after.projects.some((x) => x.id === id)) {
      const w = this.watching.get(id)
      if (w?.dirty) { clearTimeout(w.timer); this.watching.delete(id); void this.auto(p) }
    }
  }
  /** Keeps everything that is still waiting. */
  async flush() {
    for (const [id, w] of this.watching) if (w.dirty) { clearTimeout(w.timer); w.timer = undefined; w.dirty = false; const p = this.find(id); if (p) void this.auto(p) }
    await this.turn
  }
  private auto(p: Project) {
    return this.queue(async () => {
      try {
        const s = await fs.statfs(this.dir).catch(async (e) => { if (!none(e)) throw e; await fs.mkdir(this.dir, { recursive: true }); return fs.statfs(this.dir) })
        if (s.bavail * s.bsize < 500 * MB) { this.failed = true; return }
        await this.take(p, 'auto')
        this.failed = false
      } catch { this.failed = true }
    })
  }
  private async take(p: Project, why: Version['why'], name?: string): Promise<Version> {
    const home = this.home(p.id), files = this.listed(p), { list } = await this.kept(home), same = (v?: Version) => !!v && v.files.length === files.length && v.files.every((f, i) => f.name === files[i].name && f.hash === files[i].hash)
    if (!name && same(list[0])) return list[0]
    for (const d of ['versions', 'blobs']) await fs.mkdir(join(home, d), { recursive: true })
    const have = await this.sizes(home)
    for (const f of p.files) {
      const { hash, size } = this.weigh(f)
      if (size > FILE || have.has(`${hash}.gz`)) continue
      await putWhole(join(home, 'blobs', `${hash}.gz`), await pack(encode(f, false), { level: f.data === undefined ? 6 : 1 }))
      have.set(`${hash}.gz`, 0)
    }
    // Never older than the newest one, even when the clock was set back.
    const at = Math.max(Date.now(), (list[0]?.at ?? 0) + 1), v: Version = { id: `${String(at).padStart(13, '0')}-${randomBytes(4).toString('hex')}`, at, why, files, ...(name ? { name } : {}) }
    await putWhole(join(home, 'versions', `${v.id}.json`), JSON.stringify(v))
    await this.thin(home, v.id).catch(() => {})
    if (Date.now() - this.trimmed > 10 * MINUTE) { this.trimmed = Date.now(); await this.thinAll(home, v.id).catch(() => {}) }
    return v
  }
  /** Keeps the current state under a name, or, without one, as the state before something is restored or formatted. */
  add(id: string, name: string | null, why: 'before' | 'format' = 'before'): Promise<string> {
    const p = this.find(id)
    if (!p) return Promise.reject(new Error('unknown project'))
    return this.queue(async () => (await this.take(p, name ? 'named' : why, name ?? undefined)).id)
  }
  rename(id: string, version: string, name: string) {
    return this.queue(async () => {
      const home = this.home(id), v = (await this.kept(home)).list.find((x) => x.id === version)
      if (!v) throw new Error('unknown version')
      await putWhole(join(home, 'versions', `${v.id}.json`), JSON.stringify({ ...v, name }))
    })
  }
  remove(id: string, version: string) {
    return this.queue(async () => {
      const home = this.home(id)
      await fs.unlink(join(home, 'versions', `${version}.json`))
      await this.clear(home)
    })
  }

  // ---- Making room
  /** All of the last day, one per hour of the last week, then one per day. */
  private async thin(home: string, keep: string) {
    const { list } = await this.kept(home), now = Date.now(), slots = new Set<string>(), out: Version[] = []
    let n = 0
    for (const v of list) {
      if (v.name || v.id === keep) continue
      const age = now - v.at, slot = age < DAY || (v.why === 'before' && age < 7 * DAY) ? v.id : age < 7 * DAY ? `h${Math.floor(v.at / HOUR)}` : `d${Math.floor(v.at / DAY)}`
      if (slots.has(slot) || ++n > COUNT) out.push(v)
      slots.add(slot)
    }
    await this.drop(home, out)
    await this.shrink(home, this.limits.each, keep)
  }
  private async drop(home: string, list: Version[]) {
    for (const v of list) if (!v.name) await fs.unlink(join(home, 'versions', `${v.id}.json`)).catch(() => {})
    if (list.length) await this.clear(home)
  }
  /** Removes the oldest automatic versions until the rest fits. */
  private async shrink(home: string, limit: number, keep: string) {
    const sizes = await this.sizes(home), { list, broken } = await this.kept(home), uses = new Map<string, number>()
    let total = [...sizes.values()].reduce((a, b) => a + b, 0)
    if (broken || total <= limit) return total
    for (const v of list) for (const h of new Set(v.files.map((f) => f.hash))) uses.set(h, (uses.get(h) ?? 0) + 1)
    const out: Version[] = []
    for (const v of [...list].reverse()) {
      if (total <= limit) break
      if (v.name || v.id === keep) continue
      out.push(v)
      for (const h of new Set(v.files.map((f) => f.hash))) { const left = uses.get(h)! - 1; uses.set(h, left); if (!left) total -= sizes.get(`${h}.gz`) ?? 0 }
    }
    await this.drop(home, out)
    return total
  }
  /** All projects together: the ones with the oldest automatic versions give first. */
  private async thinAll(current: string, keep: string) {
    const homes: { home: string; size: number; oldest: number }[] = []
    for (const n of await fs.readdir(this.dir)) {
      if (!/^[0-9a-f]{32}$/.test(n)) continue
      const home = join(this.dir, n), { list } = await this.kept(home)
      homes.push({ home, size: [...(await this.sizes(home)).values()].reduce((a, b) => a + b, 0), oldest: list.findLast((v) => !v.name)?.at ?? Infinity })
    }
    let total = homes.reduce((a, h) => a + h.size, 0)
    for (const h of homes.sort((a, b) => a.oldest - b.oldest)) {
      if (total <= this.limits.all) return
      const left = await this.shrink(h.home, Math.max(0, h.size - (total - this.limits.all)), h.home === current ? keep : '')
      total -= h.size - left
    }
  }
  /** Removes contents that no version needs any more. */
  private async clear(home: string) {
    const { list, broken } = await this.kept(home)
    if (broken) return
    const used = new Set(list.flatMap((v) => v.files.map((f) => `${f.hash}.gz`)))
    for (const n of (await this.sizes(home)).keys()) if (!used.has(n)) await fs.unlink(join(home, 'blobs', n)).catch(() => {})
  }
}

/** What the window may send. */
export const goodVersion = (x: unknown): x is string => typeof x === 'string' && ID.test(x)
export const goodTitle = (x: unknown): x is string => typeof x === 'string' && !!x.trim() && x.length <= 200 && !/[\0-\x1f\x7f]/.test(x)
