/** Works out what changed between two states and puts those changes onto a third one, so two open tabs can both write. */
import { LINKS, mergeFiles as mergeLinks } from './links'
import { COMMENTS, mergeFiles } from './remarks'
import type { Collection, Data, FileEntry, Project, Tag } from './store'

export interface TextChange { from: number; to: number; insert: string }

/** The edits that turn `a` into `b`, as small as is cheap to find. Positions refer to `a`. */
export function textChanges(a: string, b: string): TextChange[] {
  if (a === b) return []
  let p = 0, q = 0
  const short = Math.min(a.length, b.length)
  while (p < short && a[p] === b[p]) p++
  while (q < short - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++
  const midA = a.slice(p, a.length - q), midB = b.slice(p, b.length - q), whole = [{ from: p, to: p + midA.length, insert: midB }]
  if (!midA || !midB) return whole
  // Words first; when that is too much work, lines; when that is too much as well, one single edit.
  const parts = [/(\s+|[^\p{L}\p{N}\s])/u, /(?<=\n)/].map((cut) => [midA.split(cut).filter(Boolean), midB.split(cut).filter(Boolean)]).find(([x, y]) => x.length * y.length <= 2e6)
  if (!parts) return whole
  const [x, y] = parts, w = y.length + 1, best = new Uint32Array((x.length + 1) * w)
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) best[i * w + j] = x[i] === y[j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1])
  const out: TextChange[] = []
  let i = 0, j = 0, at = p, open: TextChange | null = null
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { at += x[i].length; i++; j++; open = null; continue }
    if (!open) out.push(open = { from: at, to: at, insert: '' })
    if (j >= y.length || (i < x.length && best[(i + 1) * w + j] >= best[i * w + j + 1])) { at += x[i++].length; open.to = at } else open.insert += y[j++]
  }
  return out
}

/** A piece of two edits of the same text. `mine` and `theirs` differ from each other and from `was` only where both have changed it. */
export interface Part { was: string; mine: string; theirs: string }
/** Both edits side by side. `near`: changes with nothing but spaces between them count as the same place. */
export function mergeParts(base: string, ours: string, theirs: string, near = false): Part[] {
  const a = textChanges(base, theirs), b = textChanges(base, ours), out: Part[] = []
  const version = (list: TextChange[], from: number, to: number) => {
    let out = '', at = from
    for (const c of list) { out += base.slice(at, c.from) + c.insert; at = c.to }
    return out + base.slice(at, to)
  }
  const same = (x: string) => { if (x) out.push({ was: x, mine: x, theirs: x }) }
  let at = 0, i = 0, j = 0
  while (i < a.length || j < b.length) {
    let from = Math.min(a[i]?.from ?? Infinity, b[j]?.from ?? Infinity), to = from
    const x: TextChange[] = [], y: TextChange[] = []
    for (let grew = true; grew;) {
      grew = false
      for (const [list, group, k] of [[a, x, i], [b, y, j]] as [TextChange[], TextChange[], number][]) {
        const c = list[k + group.length]
        if (c && (c.from < to || c.from === from || (near && !base.slice(to, c.from).trim()))) { group.push(c); to = Math.max(to, c.to); grew = true }
      }
    }
    i += x.length; j += y.length
    same(base.slice(at, from))
    out.push({ was: base.slice(from, to), theirs: version(x, from, to), mine: version(y, from, to) })
    at = to
  }
  same(base.slice(at))
  return out
}
/** Have both changed this place, each in another way? */
export const clash = (p: Part) => p.mine !== p.theirs && p.mine !== p.was && p.theirs !== p.was
export const agreed = (p: Part) => (p.mine === p.was ? p.theirs : p.mine)
/** Both edits of the same text. Where they touch the same words, both versions stay, so nothing typed gets lost. */
export function mergeText(base: string, ours: string, theirs: string): string {
  if (ours === theirs || theirs === base) return ours
  if (ours === base) return theirs
  return mergeParts(base, ours, theirs).map((p) => (clash(p) ? p.theirs + p.mine : agreed(p))).join('')
}

type Meta = Partial<Omit<Project, 'id' | 'files' | 'tags'>>
interface FileChange { name: string; was: FileEntry | null; now: FileEntry | null }
interface ProjectChange { id: string; meta: Meta; tagsOn: string[]; tagsOff: string[]; files: FileChange[] }
export interface Patch {
  added: Project[]; gone: string[]; changed: ProjectChange[]
  tags: { was: Tag | null; now: Tag | null }[]
  /** Not there in changes that version 1.0 left behind. */
  collections?: { was: Collection | null; now: Collection | null }[]
  library: { was: string; now: string } | null
}
const META = ['title', 'created', 'modified', 'archived', 'trashed', 'shelves', 'quiet', 'place', 'away'] as const
/** The same value, also for a list of names. */
const equal = (a: unknown, b: unknown) => (a ?? null) === (b ?? null) || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]))
const sameFile = (a: FileEntry, b: FileEntry) => a === b || (a.content === b.content && a.data === b.data)
const sameTag = (a: Tag, b: Tag) => a.name === b.name && a.color === b.color
const sameCollection = (a: Collection, b: Collection) => a === b || (a.name === b.name && equal(a.keys, b.keys))
const by = <T,>(list: T[], key: (x: T) => string) => new Map(list.map((x) => [key(x), x]))

/** Everything that has to be done to get from one state to the other. It is plain data and can be stored as text. */
export function diff(from: Data, to: Data): Patch {
  const old = by(from.projects, (p) => p.id), now = by(to.projects, (p) => p.id), changed: ProjectChange[] = []
  for (const p of to.projects) {
    const o = old.get(p.id)
    if (!o || o === p) continue
    const meta: Record<string, unknown> = {}
    // `null` stands for “not set”, which would vanish when the change is stored as text.
    for (const k of META) if (!equal(o[k], p[k])) meta[k] = p[k] ?? null
    const a = by(o.files, (f) => f.name), b = by(p.files, (f) => f.name), files: FileChange[] = []
    for (const f of p.files) { const w = a.get(f.name); if (!w || !sameFile(w, f)) files.push({ name: f.name, was: w ?? null, now: f }) }
    for (const f of o.files) if (!b.has(f.name)) files.push({ name: f.name, was: f, now: null })
    const tagsOn = p.tags.filter((t) => !o.tags.includes(t)), tagsOff = o.tags.filter((t) => !p.tags.includes(t))
    if (files.length || tagsOn.length || tagsOff.length || Object.keys(meta).length) changed.push({ id: p.id, meta: meta as Meta, tagsOn, tagsOff, files })
  }
  const ta = by(from.tags, (t) => t.id), tb = by(to.tags, (t) => t.id), tags: Patch['tags'] = []
  for (const t of to.tags) { const w = ta.get(t.id); if (!w || !sameTag(w, t)) tags.push({ was: w ?? null, now: t }) }
  for (const t of from.tags) if (!tb.has(t.id)) tags.push({ was: t, now: null })
  const ca = by(from.collections, (c) => c.id), cb = by(to.collections, (c) => c.id), collections: NonNullable<Patch['collections']> = []
  for (const c of to.collections) { const w = ca.get(c.id); if (!w || !sameCollection(w, c)) collections.push({ was: w ?? null, now: c }) }
  for (const c of from.collections) if (!cb.has(c.id)) collections.push({ was: c, now: null })
  return {
    collections,
    added: to.projects.filter((p) => !old.has(p.id)), gone: from.projects.filter((p) => !now.has(p.id)).map((p) => p.id), changed, tags,
    library: from.library === to.library ? null : { was: from.library, now: to.library },
  }
}

export const freeName = (name: string, taken: Set<string>) => {
  const [, stem, end] = /^(.*?)(\.\w+)?$/s.exec(name)!
  for (let n = 2; ; n++) if (!taken.has(`${stem}-${n}${end ?? ''}`)) return `${stem}-${n}${end ?? ''}`
}

function patchFiles(files: FileEntry[], changes: FileChange[]): FileEntry[] {
  let out = [...files]
  for (const { name, was, now } of changes) {
    const i = out.findIndex((f) => f.name === name), theirs = out[i]
    // A file that was edited elsewhere in the meantime is not deleted under someone’s hands.
    if (!now) { if (theirs && was && sameFile(theirs, was)) out.splice(i, 1) }
    else if (!theirs) out.push(now)
    else if (was && sameFile(theirs, was)) out[i] = now
    else if (sameFile(theirs, now)) continue
    else if (name === COMMENTS) out = mergeFiles(out, was, now)
    else if (name === LINKS) out = mergeLinks(out, was, now)
    else if (was && !was.data && !now.data && !theirs.data) out[i] = { name, content: mergeText(was.content, now.content, theirs.content) }
    else out.push({ ...now, name: freeName(name, new Set(out.map((f) => f.name))) })
  }
  return out
}

export function apply(to: Data, patch: Patch): Data {
  const gone = new Set(patch.gone), changed = by(patch.changed, (c) => c.id), have = new Set(to.projects.map((p) => p.id))
  const projects = to.projects.filter((p) => !gone.has(p.id)).map((p) => {
    const c = changed.get(p.id)
    if (!c) return p
    const next: Project = { ...p, tags: [...p.tags.filter((t) => !c.tagsOff.includes(t)), ...c.tagsOn.filter((t) => !p.tags.includes(t))], files: patchFiles(p.files, c.files) }
    for (const k of META) if (k in c.meta) (next as unknown as Record<string, unknown>)[k] = c.meta[k] ?? undefined
    next.modified = Math.max(p.modified, next.modified)
    return next
  })
  let tags = [...to.tags]
  for (const { was, now } of patch.tags) {
    const id = (now ?? was)!.id
    if (!now) tags = tags.filter((t) => t.id !== id)
    else if (tags.some((t) => t.id === id)) tags = tags.map((t) => (t.id === id ? now : t))
    else if (!was) tags.push(now)
  }
  let collections = to.collections
  for (const { was, now } of patch.collections ?? []) {
    const id = (now ?? was)!.id, old = collections.find((c) => c.id === id)
    if (!now) collections = collections.filter((c) => c !== old)
    else if (!old) collections = [...collections, now]
    else { const had = new Set(was?.keys), has = new Set(now.keys), next = { id, name: was?.name === now.name ? old.name : now.name, keys: [...new Set([...old.keys.filter((k) => has.has(k) || !had.has(k)), ...now.keys.filter((k) => !had.has(k))])] }; collections = collections.map((c) => (c === old ? next : c)) }
  }
  return { projects: [...patch.added.filter((p) => !have.has(p.id)), ...projects], tags, collections, library: patch.library ? mergeText(patch.library.was, patch.library.now, to.library) : to.library }
}

export const isEmpty = (p: Patch) => !p.added.length && !p.gone.length && !p.changed.length && !p.tags.length && !p.library && !p.collections?.length

/**
 * Brings the open state up to what the disk holds. `ref` is what both had before, so everything that differs from it was typed since.
 * A file that changed on both sides is left as it is here and reported, because only the person can decide about it.
 */
export function follow(data: Data, ref: Data, patch: Patch): { data: Data; held: { id: string; name: string }[] } {
  const old = by(ref.projects, (p) => p.id), changed = by(patch.changed, (c) => c.id), have = new Set(data.projects.map((p) => p.id)), held: { id: string; name: string }[] = []
  const alike = (a?: FileEntry | null, b?: FileEntry | null) => (!a || !b ? !a && !b : sameFile(a, b))
  const projects = data.projects.filter((p) => !(patch.gone.includes(p.id) && old.has(p.id))).map((p) => {
    const c = changed.get(p.id), o = old.get(p.id)
    if (!c) return p
    const next: Project = { ...p, tags: [...p.tags.filter((t) => !c.tagsOff.includes(t)), ...c.tagsOn.filter((t) => !p.tags.includes(t))], files: [...p.files] }
    for (const k of META) if (k in c.meta && equal(p[k], o?.[k])) (next as unknown as Record<string, unknown>)[k] = c.meta[k] ?? undefined
    for (const { name, now } of c.files) {
      const i = next.files.findIndex((f) => f.name === name), mine = next.files[i], was = o?.files.find((f) => f.name === name)
      if (!mine) { if (now) next.files.push(now) }
      else if (alike(now, was) || alike(now, mine)) continue
      else if (!alike(mine, was) && name === COMMENTS) next.files = mergeFiles(next.files, was, now)
      else if (!alike(mine, was) && name === LINKS) next.files = mergeLinks(next.files, was, now)
      else if (!alike(mine, was)) held.push({ id: p.id, name })
      else if (now) next.files[i] = now
      else next.files.splice(i, 1)
    }
    return next
  })
  const { tags, library, collections } = apply({ ...data, projects: [] }, { ...patch, added: [], gone: [], changed: [] })
  return { data: { projects: [...patch.added.filter((p) => !have.has(p.id)), ...projects], tags, library, collections }, held }
}

/** `next` with every part that did not change taken from `prev`, so the page only redraws what is really new. */
export function share(prev: Data, next: Data): Data {
  const old = by(prev.projects, (p) => p.id)
  const projects = next.projects.map((p) => {
    const o = old.get(p.id)
    if (!o) return p
    const names = by(o.files, (f) => f.name), files = p.files.map((f) => { const w = names.get(f.name); return w && sameFile(w, f) ? w : f })
    const all = files.length === o.files.length && files.every((f, i) => f === o.files[i]) ? o.files : files
    const tags = p.tags.join() === o.tags.join() ? o.tags : p.tags
    return all === o.files && tags === o.tags && META.every((k) => equal(o[k], p[k])) ? o : { ...p, files: all, tags }
  })
  const same = projects.length === prev.projects.length && projects.every((p, i) => p === prev.projects[i])
  const tags = next.tags.length === prev.tags.length && next.tags.every((t, i) => t.id === prev.tags[i].id && sameTag(t, prev.tags[i])) ? prev.tags : next.tags
  const own = by(prev.collections, (c) => c.id), list = next.collections.map((c) => { const o = own.get(c.id); return o && sameCollection(o, c) ? o : c }), collections = equal(list, prev.collections) ? prev.collections : list
  return same && tags === prev.tags && next.library === prev.library && collections === prev.collections ? prev : { projects: same ? prev.projects : projects, tags, library: next.library, collections }
}
