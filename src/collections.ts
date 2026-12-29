/** Collections of the library. They only know the keys of their sources, and stand in a file of the app itself: never in a .bib file, a project or a .zip file for others. */
import { uid, type Collection, type Data, type FileEntry, type Project } from './store'
import { NEXT, readBib, type Bib, type Entry } from './latex/bib'
import { bare, simple } from './latex/lookup'
import { field, names, yearOf } from './latex/sources'
import { needed, shelfOf } from './latex/shelf'

// ---- Which source is which, when the library changes
/** LaTeX takes the first source of a key, and so do the collections. `hidden`: the text of those that can't be read. */
interface Known { first: Map<string, Entry>; hidden: Map<string, string> }
const knownIn = (src: string, bib: Bib): Known => {
  const first = new Map<string, Entry>(), hidden = new Map<string, string>()
  for (const e of bib.entries) if (!first.has(e.key)) first.set(e.key, e)
  for (const at of bib.broken) { const next = NEXT.exec(src.slice(at + 1)), raw = src.slice(at, next ? at + 1 + next.index : undefined), key = /^@\s*\w+\s*[{(]\s*([^\s,{}()]+)/.exec(raw)?.[1]; if (key && !first.has(key)) hidden.set(key, raw) }
  return { first, hidden }
}
const title = (e: Entry) => simple(field(e, 'title')), doi = (e: Entry) => bare(field(e, 'doi'))
/** With the same key: is it still the same source? A key can also be given to another one. */
function same(a: Entry, b: Entry) {
  const t = title(a), u = title(b)
  if (a.raw === b.raw || (t && t === u) || (doi(a) && doi(a) === doi(b))) return true
  const value = (e: Entry, n: string) => field(e, n).replace(/\s+/g, ' ').trim(), other = [...new Set([...a.fields, ...b.fields].map((f) => f.name))].filter((n) => value(a, n) !== value(b, n))
  if (other.length > 1) return false
  const x = t.split(' '), y = u.split(' ')
  return other[0] !== 'title' || !t || !u || x.filter((w) => y.includes(w)).length * 2 >= Math.max(x.length, y.length)
}
/** With another key: what has to be the same for certain. */
const signs = (e: Entry) => [doi(e) && `doi ${doi(e)}`, title(e) ? JSON.stringify([title(e), names(e), yearOf(e)]) : JSON.stringify(e.fields.map((f) => [f.name, f.value]).sort())].filter(Boolean)

/** `moved`: sources that are known to go on, under this key. `into`: these keys come into a collection. */
export interface How { moved?: Map<string, string>; into?: { id: string; keys: string[] } }
/**
 * The library with another text. Whoever has a new key keeps its collections, and a key that nobody has any more is forgotten at once, so nobody can inherit from it later.
 * `loose`: sources that are new in the text and stand in no collection.
 */
export function withLibrary(d: Data, library: string, { moved, into }: How = {}): { data: Data; loose: Entry[] } {
  const a = knownIn(d.library, shelfOf(d.library)), b = library === d.library ? a : knownIn(library, readBib(library))
  const holds = (raw: string, e: Entry) => !title(e) || simple(raw).includes(title(e))
  const stays = (k: string) => {
    const e = a.first.get(k), raw = a.hidden.get(k), f = b.first.get(k), rest = b.hidden.get(k)
    return e ? (f ? same(e, f) : rest !== undefined && holds(rest, e)) : raw !== undefined && (f ? holds(raw, f) : rest !== undefined)
  }
  // Whoever is gone, and whoever is new, as far as both are the only ones of their kind.
  const gone = new Map<string, string[]>(), fresh = new Map<string, string[]>(), left = [...b.first].filter(([k]) => !stays(k)), given = new Set(moved?.values())
  for (const [to, some] of [[gone, [...a.first].filter(([k]) => !stays(k) && !moved?.has(k))], [fresh, left.filter(([k]) => !given.has(k))]] as const) for (const [k, e] of some) for (const s of signs(e)) to.set(s, [...(to.get(s) ?? []), k])
  const known = new Map<string, string[]>()
  const goesOn = (k: string) => {
    if (known.has(k)) return known.get(k)!
    const to = moved?.get(k), out = [...(to !== undefined && b.first.has(to) ? [to] : []), ...(to !== k && stays(k) ? [k] : [])], e = a.first.get(k)
    if (!out.length && e) for (const s of signs(e)) { const f = fresh.get(s); if (f?.length === 1 && gone.get(s)?.length === 1) { out.push(f[0]); break } }
    known.set(k, out)
    return out
  }
  const carried = <T extends string[] | undefined>(keys: T): T => { const next = keys && [...new Set(keys.flatMap(goesOn))]; return next && next.join('\n') !== keys.join('\n') ? next as T : keys }
  const collections = d.collections.map((c) => {
    const kept = carried(c.keys), keys = into?.id === c.id ? [...new Set([...kept, ...into.keys])] : kept
    return keys === c.keys || keys.length === c.keys.length && keys.every((k, i) => k === c.keys[i]) ? c : { ...c, keys }
  })
  const projects = d.projects.map((p) => { const quiet = carried(p.quiet); return quiet === p.quiet ? p : { ...p, quiet: some(quiet) } })
  const held = new Set(collections.flatMap((c) => c.keys)), like = <T,>(x: T[], y: T[]) => (x.every((v, i) => v === y[i]) ? y : x)
  return { data: { ...d, library, collections: like(collections, d.collections), projects: like(projects, d.projects) }, loose: left.flatMap(([k, e]) => (held.has(k) ? [] : [e])) }
}
const some = (x?: string[]) => (x?.length ? x : undefined)
/** Forgets keys nobody has, for example after another program or an older version has changed the library. */
export const tidied = (d: Data): Data => { if (!d.collections.length) return d; const { data } = withLibrary(d, d.library); return data.collections === d.collections && data.projects === d.projects ? d : data }

/** What a backup says about collections, as far as its sources are here now. Nothing is taken out of a collection. `as`: which one stands for which. `takes`: whether a key means the same source here. */
export function withBackup(d: Data, backup: Data, library: string, stayed: Set<string>) {
  const mine = knownIn(d.library, shelfOf(d.library)), theirs = knownIn(backup.library, readBib(backup.library)), as = new Map<string, string>()
  const takes = (k: string) => (theirs.first.has(k) ? !stayed.has(k) : theirs.hidden.has(k) && !mine.first.has(k) && (mine.hidden.get(k) ?? theirs.hidden.get(k)) === theirs.hidden.get(k))
  let { data } = withLibrary(d, library)
  for (const c of backup.collections) {
    const old = data.collections.find((x) => x.id === c.id) ?? named(data.collections, c.name)
    if (!old) data = { ...data, collections: [...data.collections, { ...c, keys: [] }] }
    as.set(c.id, old?.id ?? c.id)
    data = sortedInto(data, c.keys.filter(takes), new Set([as.get(c.id)!]), new Set())
  }
  return { data, as, takes }
}

// ---- Changing collections
export const sorted = (all: Collection[], lang: string) => { const c = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' }); return [...all].sort((a, b) => c.compare(a.name, b.name)) }
export const neat = (name: string) => name.replace(/\s+/g, ' ').trim()
/** Upper and lower case count as the same name. */
export const named = (all: Collection[], name: string, but?: string) => all.find((c) => c.id !== but && neat(c.name).toLowerCase() === neat(name).toLowerCase())
/** The collection somebody has chosen, or a new one of that name. */
export interface Choice { id?: string; name?: string }
export function begun(d: Data, { id, name = '' }: Choice): { data: Data; id: string } {
  const old = d.collections.find((c) => c.id === id) ?? (neat(name) ? named(d.collections, name) : undefined)
  if (old) return { data: d, id: old.id }
  const fresh = { id: uid(), name: neat(name), keys: [] }
  return { data: { ...d, collections: [...d.collections, fresh] }, id: fresh.id }
}
/** The sources stay. A project that used only this one goes back to the whole library. */
export const withoutCollection = (d: Data, id: string): Data => ({ ...d, collections: d.collections.filter((c) => c.id !== id), projects: d.projects.map((p) => (p.shelves?.includes(id) ? { ...p, shelves: some(p.shelves.filter((x) => x !== id)) } : p)) })
/** Puts sources into some collections and takes them out of others. */
export const sortedInto = (d: Data, keys: string[], on: Set<string>, off: Set<string>): Data => {
  const these = new Set(keys)
  return { ...d, collections: d.collections.map((c) => (on.has(c.id) ? { ...c, keys: [...new Set([...c.keys, ...keys])] } : off.has(c.id) ? { ...c, keys: c.keys.filter((k) => !these.has(k)) } : c)) }
}

// ---- What a project uses
/** The collections of a project. Null: nothing was chosen yet, or nothing of it is left, so it uses the whole library. None at all: that was chosen. */
export function shelvesOf(p: Pick<Project, 'shelves'>, all: Collection[]): Collection[] | null {
  if (!p.shelves) return null
  const some = all.filter((c) => p.shelves!.includes(c.id))
  return some.length || !p.shelves.length ? some : null
}
/** The keys that are suggested, or null for all. */
export const offered = (p: Pick<Project, 'shelves'>, all: Collection[]) => { const some = shelvesOf(p, all); return some && new Set(some.flatMap((c) => c.keys)) }
/** Sources the text cites itself and that stand in no collection of the project. They are in the PDF all the same. */
export function outside(p: Pick<Project, 'shelves'>, files: FileEntry[], library: string, all: Collection[]): Entry[] {
  const keys = offered(p, all)
  return keys ? needed(files, library).flatMap((n) => (n.direct && !keys.has(n.e.key) ? [n.e] : [])) : []
}
/** The library after something was added to it, with the new sources in the chosen collection. A source that was there already only comes into it. */
export function added(d: Data, choice: Choice, library: string, keys: string[], moved?: Map<string, string>): Data {
  const at = begun(d, choice)
  return withLibrary(at.data, library, { moved, into: { id: at.id, keys } }).data
}
/** Whoever is told once is not told again about these sources, not even after a restart. Those that are no longer cited are forgotten. */
export const hushed = (p: Project, outside: Entry[]): Project => ({ ...p, quiet: some(outside.map((e) => e.key)) })
/** Nothing ticked means the whole library again. None at all is only there when it was chosen in so many words. */
export const choiceOf = (how: 'all' | 'some' | 'none', ids: Iterable<string>): string[] | undefined => (how === 'none' ? [] : how === 'some' ? some([...ids]) : undefined)
