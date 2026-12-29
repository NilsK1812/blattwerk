/** Sources from the Zotero on this computer: reads its answers strictly, compares by values and changes only what the person has chosen. */
import type { FileEntry } from '../store'
import { FIELDS, isLink, linksIn, nameOfLine, tidy, write, type Form, type Joined, type Line, type Link, type Values } from '../links'
import { sum } from '../remarks'
import { LETTERS, people, plain } from './bib'
import { bare, goodKey, isbn13, makeKey, simple } from './lookup'
import { uncomment } from './project'
import { bibIn, change, field, goodValue, join, names, readBib, taken, written, yearOf, type Entry, type Typed } from './sources'

/** What the app may ask Zotero for, see src-tauri/src/net.rs. */
export interface Wish { what: 'groups' | 'collections' | 'items' | 'one'; group?: number; collection?: string; keys?: string[]; form?: Form; start?: number }
export interface Said { body: string; total: number | null }
export type Ask = (w: Wish) => Promise<Said>
/** Why it did not work: none, closed, old and off are about Zotero itself, the others about its answer. */
export type No = 'none' | 'closed' | 'old' | 'off' | 'strange' | 'slow' | 'cut' | 'big' | 'bad' | 'missing' | 'moving' | 'stopped'
export const noOf = (e: unknown): No => (typeof e === 'string' && /^(none|closed|old|off|strange|slow|cut|big|missing|moving|stopped)$/.test(e) ? e as No : 'bad')

// ---- Reading
type Row = Record<string, unknown>
const obj = (x: unknown): Row => (x && typeof x === 'object' && !Array.isArray(x) ? x as Row : {})
/** Signs that show nothing or turn the direction of a text. */
const clear = (x: unknown, most = 2000) => (typeof x === 'string' ? x.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, most) : '')
const rowsIn = (body: string): Row[] => { let x: unknown; try { x = JSON.parse(body) } catch { throw 'bad' } if (!Array.isArray(x) || x.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) throw 'bad'; return x as Row[] }
const markOf = (r: Row) => { if (typeof r.key !== 'string' || !/^[A-Z0-9]{8}$/.test(r.key)) throw 'bad'; return r.key }

/** A whole list, page by page. An answer that is not whole, or a list that changes in the meantime, never counts as one. */
export async function whole(ask: Ask, w: Wish, step: (have: number, all: number) => void = () => {}, mark: (r: Row) => string = markOf): Promise<Row[]> {
  for (let again = 0; again < 3; again++) {
    const out = new Map<string, Row>()
    let all = -1, start = 0
    do {
      const { body, total } = await ask({ ...w, start }), rows = rowsIn(body)
      if (total === null || total > 200_000) throw total === null ? 'bad' : 'big'
      if (all >= 0 && total !== all) { all = -2; break }
      all = total
      for (const r of rows) out.set(mark(r), r)
      start += rows.length
      if (!rows.length && start < all) throw 'cut'
      step(Math.min(start, all), all)
    } while (start < all)
    if (out.size === all) return [...out.values()]
  }
  throw 'moving'
}

/** Whose library it is. The number of an account is not written down as it is. Without an account every library says 0, so that says nothing. */
const libOf = (r: Row) => { const { type, id } = obj(r.library); if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) throw 'bad'; return type === 'group' ? `g${id}` : id ? `u${sum(`zotero ${id}`)}` : NOBODY }
export const NOBODY = 'u0'
export interface Shelf { group?: number; name: string; collections: Collection[] }
export interface Collection { item: string; name: string; above: string; size: number }
export interface Found { lib: string; item: string; title: string; who: string; author: string; year: string; key: string; kind: string; doi: string; isbn: string }

/** An entry as it is shown in a list, or nothing for a note or a file that stands alone. */
export function found(r: Row): Found | null {
  const d = obj(r.data), kind = clear(d.itemType, 50)
  if (!kind || /^(note|attachment|annotation)$/.test(kind)) return null
  const all = Array.isArray(d.creators) ? d.creators.map(obj) : [], main = all.filter((c) => c.creatorType !== 'editor' && c.creatorType !== 'translator'), some = main.length ? main : all
  const people = some.map((c) => ({ last: clear(c.name, 300) || clear(c.lastName, 300), first: c.name ? '' : clear(c.firstName, 300), whole: !!c.name })).filter((p) => p.last)
  // Zotero itself looks at the line in “Extra” first, and at the field of its own after that. Better BibTeX writes into the same two.
  const key = /^\s*citation key\s*:\s*(\S+)\s*$/im.exec(typeof d.extra === 'string' ? d.extra : '')?.[1] ?? clear(d.citationKey, 300)
  return {
    lib: libOf(r), item: markOf(r), kind, key: goodKey(key) ? key : '', title: clear(['title', 'caseName', 'nameOfAct', 'subject'].map((n) => d[n]).find((x) => typeof x === 'string' && x.trim())),
    who: people.length > 2 ? `${people[0].last} …` : people.map((p) => (people.length === 1 && p.first ? `${p.last}, ${p.first}` : p.last)).join(' & '),
    author: people.map((p) => (p.whole ? `{${p.last.replace(/[{}\\]/g, '')}}` : [p.last, p.first].filter(Boolean).join(', ').replace(/[{}\\]/g, ''))).join(' and '),
    year: /(?<!\d)\d{4}(?!\d)/.exec(clear(d.date))?.[0] ?? '', doi: clear(d.DOI), isbn: clear(d.ISBN),
  }
}
export async function shelves(ask: Ask): Promise<Shelf[]> {
  const out: Shelf[] = [{ name: '', collections: await collectionsOf(ask) }]
  for (const g of await groupsOf(ask)) out.push({ ...g, collections: await collectionsOf(ask, g.group) })
  return out
}
const collectionsOf = async (ask: Ask, group?: number) => (await whole(ask, { what: 'collections', group })).map((r): Collection => { const d = obj(r.data), n = obj(r.meta).numItems; return { item: markOf(r), name: clear(d.name, 300) || markOf(r), above: typeof d.parentCollection === 'string' ? d.parentCollection : '', size: typeof n === 'number' ? n : 0 } })
async function groupsOf(ask: Ask) {
  const id = (r: Row) => { const n = r.id; if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) throw 'bad'; return String(n) }
  return (await whole(ask, { what: 'groups' }, undefined, id)).map((r) => ({ group: Number(id(r)), name: clear(obj(r.data).name, 300) }))
}
/** A collection with everything below it. */
export function below(all: Collection[], item: string): Collection[] {
  const out = all.filter((c) => c.item === item)
  for (const c of out) for (const x of all) if (x.above === c.item && !out.includes(x)) out.push(x)
  return out
}
/** The sources in a library, or in some of its collections. */
export async function sourcesOf(ask: Ask, group: number | undefined, collections: Collection[] | null, step?: (have: number, all: number) => void): Promise<Found[]> {
  const out = new Map<string, Found>()
  for (const c of collections ?? [undefined]) for (const r of await whole(ask, { what: 'items', group, collection: c?.item }, step)) {
    // Zotero sends the whole library for a collection that was deleted a moment ago.
    if (c && !(obj(r.data).collections as unknown[] | undefined)?.includes?.(c.item)) throw 'moving'
    const f = found(r); if (f) out.set(f.item, f)
  }
  return [...out.values()]
}

// ---- Values
export interface Taken { type: string; values: Record<string, string>; /** Fields that were there but can not be used. */ refused: string[] }
/** Commands Zotero itself writes, for letters, signs and emphasis. Anything else does not belong into a source. */
const FINE = /^(text[a-z]+|emph|url|ensuremath|ldots|dots|[a-zA-Z]|ss|ae|AE|oe|OE|aa|AA)$/
const LOCAL = /\bfile:|(^|[\s{("'])(\/(Users|home|Volumes|mnt|media|private|var|tmp)\/|~\/|[a-zA-Z]:[\\/]|\\\\)/i
/** One value from outside, as it may stand in the project, or null. */
export function safe(name: string, v: string): string | null {
  const x = clear(v, 100_000)
  if (!x || !goodValue(x) || LOCAL.test(x) || v.length > 100_000) return null
  if (name === 'url') return /^(https?|ftp):\/\/[^\s{}\\"]+$/i.test(x) ? x : null
  if (name === 'doi') return x.replace(/[{}\\\s%#]/g, (c) => encodeURIComponent(c))
  if (name === 'eprint') return /^[^\s{}\\%#]+$/.test(x.replace(/^\{(.*)\}$/, '$1')) ? x : null
  return [...x.matchAll(/\\([a-zA-Z@]+)/g)].every((m) => FINE.test(m[1])) && !/\^\^/.test(x) ? written(name, x) : null
}
/** What Zotero writes for one entry in the form of the project. Nothing when that can not be read for certain. */
export function takenFrom(r: Row, form: Form): Taken | null {
  const text = r[form]
  if (typeof text !== 'string' || text.length > 2_000_000) return null
  const { entries, broken } = readBib(text), e = entries[0]
  if (entries.length !== 1 || broken.length || !e.fields.length || /^(xdata|set)$/.test(e.type)) return null
  const out: Taken = { type: e.type, values: {}, refused: [] }
  for (const f of e.fields) {
    if (!FIELDS.has(f.name) || f.name in out.values || !f.value.trim()) continue
    const v = f.kind === 'fixed' && f.name !== 'month' ? null : safe(f.name, f.value)
    if (v === null) out.refused.push(f.name); else out.values[f.name] = v
  }
  return Object.keys(out.values).length ? out : null
}

const SIGNS: Record<string, string> = { textbar: '|', textless: '<', textgreater: '>', textasciitilde: '˜', textasciicircum: 'ˆ', textbackslash: '∖', textquotesingle: "'", textendash: '-', textemdash: '-', ldots: '…', dots: '…' }
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const WHO = /^(author|editor[abc]?|bookauthor|commentator|translator|holder)$/
/** A value without everything that is only a way to write it: braces, masked signs, spaces, kinds of dashes, the order of a name. */
export function bone(name: string, v: string): string {
  if (name === 'doi') return bare(v)
  if (name === 'url') return v.replace(/\\(?=[_&%#~])/g, '').trim()
  if (name === 'isbn' || name === 'issn') return v.replace(/[-\s]/g, '').toLowerCase()
  if (name === 'month') { const m = MONTHS.indexOf(v.trim().slice(0, 3).toLowerCase()); return String(m < 0 ? Number(v) || v : m + 1) }
  if (WHO.test(name)) return people(v).map((p) => `${flat(p.last)}, ${flat(p.first)}`).join(' and ')
  return flat(v)
}
const flat = (v: string) => plain(v.replace(/\\([a-zA-Z]{2,})(?![a-zA-Z])\s*(?:\{\})?/g, (m, n: string) => (n in LETTERS ? m : SIGNS[n] ?? (/^(text|math)(it|bf|sc|rm|tt|sf|md|up|sl|normal)$|^(emph|ensuremath)$/.test(n) ? '' : `∖${n} `))))
  .replace(/\s*[-–—‐‑]+\s*/g, '-').replace(/[“”„«»]|''|``/g, '"').replace(/[‘’‚]/g, "'")

/** BibTeX and biblatex have different names for the same thing. */
const PAIRS: Record<string, string> = Object.fromEntries([['date', 'year'], ['journaltitle', 'journal'], ['location', 'address'], ['institution', 'school']].flatMap(([a, b]) => [[a, b], [b, a]]))
/** Where a value of Zotero stands in a source of the project. */
const placeOf = (e: Entry, name: string) => { const at = (n: string) => e.fields.findIndex((f) => f.name === n), i = at(name), j = i < 0 && PAIRS[name] ? at(PAIRS[name]) : -1; return i < 0 ? j : i }
/** A year can not hold the day. */
const yearly = (v: string) => /-?\d{4}/.exec(v)?.[0] ?? v
const fit = (at: string, name: string, v: string) => (at === 'year' && name === 'date' ? yearly(v) : v)
const alike = (at: string, name: string, a: string, b: string) => (at !== name && /^(date|year)$/.test(name) ? yearly(a) === yearly(b) : bone(name, a) === bone(name, b))

/** Which of the two forms the project is written for. Without any sign the older one: biblatex can read that too. */
export function formOf(files: FileEntry[]): Form {
  const tex = files.filter((f) => f.data === undefined && /\.(tex|ltx|sty|cls)$/i.test(f.name)).map((f) => uncomment(f.content)).join('\n')
  if (/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\bbiblatex\b|\\addbibresource\b/.test(tex)) return 'biblatex'
  if (/\\bibliography(style)?\s*\{/.test(tex)) return 'bibtex'
  return bibs(files).some((b) => b.entries.some((e) => e.fields.some((f) => f.name === 'date' || f.name === 'journaltitle'))) ? 'biblatex' : 'bibtex'
}

// ---- What the project has already
const bibs = (files: FileEntry[]) => files.filter((f) => f.data === undefined && /\.bib$/i.test(f.name)).map((f) => ({ name: f.name, text: f.content, entries: bibIn(f).entries }))
export interface Spot { file: string; e: Entry }
type Known = Pick<Found, 'title' | 'author' | 'year' | 'doi' | 'isbn' | 'kind'>
const lastOf = (author: string) => people(author).flatMap((p) => [simple(p.last), simple(`${p.first} ${p.last}`)])
/** Chapters of one book share its number. */
const PART = /^(in|conference|supp|bookin)/, isbns = (s: string) => s.split(/[\s,;]+(?=97|\d{9})/).map(isbn13).filter(Boolean)
/** Finds the same work by its number, or by title, year and names. */
export function finder(spots: Spot[]) {
  const by = new Map<string, Spot[]>(), put = (k: string, s: Spot) => { const l = by.get(k); if (l) l.push(s); else by.set(k, [s]) }
  for (const s of spots) {
    const doi = bare(field(s.e, 'doi')), name = simple(field(s.e, 'title'))
    if (doi) put(`doi ${doi}`, s)
    if (!PART.test(s.e.type)) for (const n of isbns(field(s.e, 'isbn'))) put(`isbn ${n}`, s)
    if (name) put(`title ${name}`, s)
  }
  return (x: Known, fine: (s: Spot) => boolean = () => true): Spot | undefined => {
    const doi = bare(x.doi), mine = lastOf(x.author), pick = (k: string, more: (s: Spot) => boolean = () => true) => by.get(k)?.find((s) => fine(s) && more(s))
    const title = simple(x.title)
    return (doi && pick(`doi ${doi}`)) || (!/^(bookSection|conferencePaper|encyclopediaArticle|dictionaryEntry)$/.test(x.kind) && isbns(x.isbn).map((n) => pick(`isbn ${n}`)).find(Boolean)) || (title && pick(`title ${title}`, ({ e }) => {
      const there = bare(field(e, 'doi')), year = yearOf(e), last = names(e).flatMap((p) => [simple(p.last), simple(`${p.first} ${p.last}`)])
      return !(doi && there && doi !== there) && (!year || !x.year || year === x.year) && (!last.length || !mine.length || last.some((n) => mine.includes(n)))
    })) || undefined
  }
}
export interface Here { spots: Spot[]; find: ReturnType<typeof finder>; links: Map<string, Link>; at: Map<string, Spot | 'many'>; joined: Joined[]; broken: number }
/** Where every source from Zotero stands today. A key that was changed in the text is found again by what else the source says. */
export function here(files: FileEntry[]): Here {
  const spots = bibs(files).flatMap((b) => b.entries.map((e) => ({ file: b.name, e }))), find = finder(spots), { list, broken } = linksIn(files), links = list.filter(isLink), at = new Map<string, Spot | 'many'>(), byKey = new Map<string, Spot[]>()
  for (const s of spots) byKey.set(s.e.key, [...(byKey.get(s.e.key) ?? []), s])
  const claimed = new Set<Entry>()
  for (const l of links) { const s = l.key ? byKey.get(l.key) : undefined; if (s) { at.set(nameOfLine(l), s.length > 1 ? 'many' : s[0]); for (const x of s) claimed.add(x.e) } }
  for (const l of links) {
    if (!l.key || at.has(nameOfLine(l))) continue
    const v = l.values ?? {}, get = (...n: string[]) => n.map((k) => v[k]).find((x) => x) ?? ''
    const s = find({ title: get('title'), author: get('author', 'editor'), year: /\d{4}/.exec(get('date', 'year'))?.[0] ?? '', doi: get('doi'), isbn: get('isbn'), kind: get('booktitle') ? 'bookSection' : '' }, (x) => !claimed.has(x.e))
    if (s) { at.set(nameOfLine(l), s); claimed.add(s.e) }
  }
  return { spots, find, links: new Map(links.map((l) => [nameOfLine(l), l])), at, joined: list.filter((x): x is Joined => !isLink(x)), broken }
}
const linkOf = (h: Here, f: { lib: string; item: string }) => h.links.get(nameOfLine({ type: 'source', ...f }))
/** Whether an entry of Zotero is in the project, however it got there. */
export const present = (h: Here, f: Found) => { const l = linkOf(h, f); return !!(l && h.at.has(nameOfLine(l))) || !!h.find(f) }

// ---- Changing the .bib file, everything in one step
interface Edit { e: Entry; typed: Typed }
/** All changes at once, or null when the result is anything else than what was wanted. Every other letter stays. */
export function rewrite(src: string, edits: Edit[], fresh: string[]): string | null {
  const now = new Map<Entry, string>()
  for (const { e, typed } of edits) { const alone = readBib(e.raw), next = alone.entries.length === 1 && !alone.broken.length ? change(e.raw, alone.entries[0], typed) : null; if (next === null) return null; now.set(e, next) }
  let out = src
  for (const [e, raw] of [...now].sort(([a], [b]) => b.at - a.at)) { if (src.slice(e.at, e.end) !== e.raw) return null; out = out.slice(0, e.at) + raw + out.slice(e.end) }
  if (fresh.length) out = join(out, fresh.join('\n\n'))
  const was = readBib(src), got = readBib(out), nl = src.includes('\r\n') ? '\r\n' : '\n', byPlace = new Map([...now].map(([e, raw]) => [e.at, raw]))
  const want = [...was.entries.map((e) => byPlace.get(e.at) ?? e.raw), ...fresh.map((x) => x.replace(/\r?\n/g, nl))]
  return got.broken.length === was.broken.length && got.entries.length === want.length && got.entries.every((e, i) => e.raw === want[i]) ? out : null
}
const entryText = (key: string, x: Taken) => `@${x.type}{${key},\n${Object.entries(x.values).map(([n, v]) => `  ${n} = ${n === 'month' ? MONTHS[Number(bone('month', v)) - 1] ?? `{${v}}` : `{${v}}`}`).join(',\n')}\n}`

/** Lays the new lines over the old ones. */
const over = (files: FileEntry[], fresh: Line[], gone: Joined[] = []) => { const all = new Map(linksIn(files).list.map((x) => [nameOfLine(x), x])); for (const x of fresh) all.set(nameOfLine(x), tidy(x)); for (const x of gone) all.delete(nameOfLine(x)); return write(files, [...all.values()]) }
const put = (files: FileEntry[], bib: string, text: string) => files.map((f) => (f.name === bib ? { ...f, content: text } : f))

/** Fetches what Zotero writes for some entries, fifty at a time. Whatever is not in an answer that is whole is not in Zotero. */
export async function fetchThem(ask: Ask, group: number | undefined, items: string[], form: Form | undefined, step?: (have: number, all: number) => void): Promise<Map<string, Row>> {
  const out = new Map<string, Row>()
  for (let i = 0; i < items.length; i += 50) {
    const keys = items.slice(i, i + 50)
    for (const r of await whole(ask, { what: 'items', group, keys, form })) { if (!keys.includes(markOf(r))) throw 'bad'; out.set(markOf(r), r) }
    step?.(Math.min(i + 50, items.length), items.length)
  }
  return out
}

/** The same for entries from several libraries. */
export async function fetchAll(ask: Ask, list: Found[], form: Form, step?: (have: number, all: number) => void) {
  const out = new Map<string, Row>()
  let have = 0
  for (const lib of new Set(list.map((f) => f.lib))) {
    const own = list.filter((f) => f.lib === lib), got = await fetchThem(ask, lib[0] === 'g' ? Number(lib.slice(1)) : undefined, own.map((f) => f.item), form, (n) => step?.(have + n, list.length))
    have += own.length
    for (const [k, r] of got) out.set(k, r)
  }
  return out
}

export interface Brought { files: FileEntry[]; count: number; /** Entries that could not be read. */ left: Found[]; /** Entries with a value that was left out. */ less: Found[] }
/** A source that is there already, and where Zotero says something else. Null when it is not there, `diffs` is missing when Zotero can not be read for certain. */
export interface Met { f: Found; e: Entry; diffs?: Diff[] }
export function meet(h: Here, f: Found, row: Row | undefined, form: Form): Met | null {
  const s = h.find(f), x = row ? takenFrom(row, form) : null
  return s ? { f, e: s.e, diffs: x ? diffs(s.e, { type: 'source', lib: f.lib, item: f.item }, x) : undefined } : null
}
/** Puts sources into a .bib file. What is there already is not taken a second time, unless `answers` says so: `swap` takes over the values of Zotero, `key` a second source under that key. Null when the file can not be changed for certain. */
export function bring(files: FileEntry[], bib: string, picked: Found[], rows: Map<string, Row>, form: Form, library: Iterable<string>, more: Line[] = [], answers = new Map<string, 'keep' | 'swap' | { key: string }>()): Brought | null {
  const src = files.find((f) => f.name === bib)?.content
  if (src === undefined) return null
  const h = here(files), used = taken(bibs(files).map((b) => b.text).join('\n'), [...h.spots.map((s) => s.e.key), ...library]), fresh: string[] = [], edits: Edit[] = [], kept = new Set([...answers.values()].flatMap((a) => (typeof a === 'object' ? [a.key.toLowerCase()] : []))), lines = [...more], left: Found[] = [], less: Found[] = []
  for (const f of picked) {
    const answer = answers.get(nameOfFound(f)), row = rows.get(f.item)
    if (answer === 'swap') {
      const m = meet(h, f, row, form), typed: Typed = { old: new Map(), fresh: new Map() }
      for (const d of m?.diffs ?? []) if (!d.fixed) { if (d.at >= 0) typed.old.set(d.at, d.there); else typed.fresh.set(d.name, d.there) }
      if (m && typed.old.size + typed.fresh.size) edits.push({ e: m.e, typed })
    }
    const second = typeof answer === 'object' ? answer.key : undefined
    if (!second && present(h, f)) continue
    const x = row ? takenFrom(row, form) : null
    if (!x) { left.push(f); continue }
    if (x.refused.length) less.push(f)
    // A source that was in the project before gets the key the text still has.
    const key = (second && !used.has(second.toLowerCase()) ? second : [linkOf(h, f)?.key, f.key].find((k) => k && goodKey(k) && !used.has(k.toLowerCase()) && !kept.has(k.toLowerCase()))) ?? makeKey({ type: x.type, fields: { author: f.author, title: f.title, year: f.year } }, used)
    used.add(key.toLowerCase()); fresh.push(entryText(key, x))
    lines.push({ type: 'source', lib: f.lib, item: f.item, key, form, values: x.values })
  }
  const text = fresh.length + edits.length ? rewrite(src, edits, fresh) : src
  return text === null ? null : { files: over(put(files, bib, text), lines), count: fresh.length + edits.length, left, less }
}

// ---- Comparing
/** Everything Zotero says about the sources of this project. It is fetched as a whole before anything is shown. */
export interface Remote { rows: Map<string, Row>; /** Libraries that are not in this Zotero. */ away: Set<string>; /** The same library under a new name, since it got an account. */ now: Map<string, string>; lists: { line: Joined; name: string; parts: number; items: Found[] }[]; lost: Joined[] }
export async function look(files: FileEntry[], ask: Ask, step?: (have: number, all: number) => void): Promise<Remote> {
  const { list } = linksIn(files), out: Remote = { rows: new Map(), away: new Set(), now: new Map(), lists: [], lost: [] }, libs = [...new Set(list.map((x) => x.lib))]
  const groups = libs.some((l) => l[0] === 'g') ? new Set((await groupsOf(ask)).map((g) => `g${g.group}`)) : new Set<string>()
  const mine = libs.some((l) => l[0] === 'u') ? rowsIn((await ask({ what: 'one' })).body).map(libOf)[0] ?? null : null
  const links = list.filter((x): x is Link => isLink(x) && !!x.key), every = links.length
  let have = 0
  for (const lib of libs) {
    const group = lib[0] === 'g' ? Number(lib.slice(1)) : undefined
    if (group && !groups.has(lib)) { out.away.add(lib); continue }
    const own = links.filter((l) => l.lib === lib), got = new Map<string, Row>(), forms = ['biblatex', 'bibtex'] as const
    for (const form of forms) for (const [k, r] of await fetchThem(ask, group, own.filter((l) => l.form === form).map((l) => l.item), form, (n) => step?.(have + n, every))) got.set(k, r)
    have += own.length
    if (!group && !got.size && (lib === NOBODY || lib !== mine)) {
      // Not a single one is here, and the name says nothing or something else. Perhaps the collections are, otherwise this is another library.
      const known = new Set((await whole(ask, { what: 'collections' })).map(markOf))
      if (!list.some((x) => x.lib === lib && !isLink(x) && known.has(x.item))) { out.away.add(lib); continue }
    }
    if (!group && mine && mine !== lib) out.now.set(lib, mine)
    for (const [k, r] of got) out.rows.set(nameOfLine({ type: 'source', lib, item: k }), r)
    const lines = list.filter((x): x is Joined => x.lib === lib && !isLink(x))
    if (!lines.length) continue
    const all = await collectionsOf(ask, group)
    for (const line of lines) {
      const some = below(all, line.item)
      if (!some.length) { out.lost.push(line); continue }
      out.lists.push({ line, name: some[0].name, parts: some.length - 1, items: (await sourcesOf(ask, group, some)).map((f) => ({ ...f, lib })) })
    }
  }
  return out
}

/** `both`: the person has changed it as well, or it is not certain what was there last. `fixed`: it can only be changed in the text. */
export interface Diff { name: string; at: number; here: string; there: string; both: boolean; fixed: boolean }
export interface Changed { link: Link; e: Entry; found: Found; diffs: Diff[]; values: Record<string, string>; refused: string[] }
export interface Plan { changed: Changed[]; fresh: { found: Found; from: string }[]; earlier: Found[]; gone: { link: Link; e: Entry }[]; unread: { link: Link; e: Entry }[]; same: number; away: number; elsewhere: number; many: number }
/** What a source in the project, the last state and Zotero today say about each field. */
export function diffs(e: Entry, l: Link, now: Taken): Diff[] {
  const was = l.values ?? {}, out: Diff[] = []
  for (const name of new Set([...Object.keys(now.values), ...Object.keys(was)])) {
    if (now.refused.includes(name)) continue
    const last = was[name] === undefined ? '' : was[name], there = now.values[name] ?? '', at = placeOf(e, name), f = e.fields[at], here = f?.value ?? '', spot = f?.name ?? name
    if (last !== null && bone(name, last) === bone(name, there)) continue
    if (alike(spot, name, here, there)) continue
    out.push({ name, at, here, there: fit(spot, name, there), both: last === null || !alike(spot, name, here, last), fixed: f?.kind === 'fixed' })
  }
  return out
}
export function compare(files: FileEntry[], bib: string, r: Remote): Plan {
  const h = here(files), out: Plan = { changed: [], fresh: [], earlier: [], gone: [], unread: [], same: 0, away: 0, elsewhere: 0, many: 0 }, listed = new Set<string>()
  for (const [id, link] of h.links) {
    if (!link.key) continue
    const s = h.at.get(id)
    if (r.away.has(link.lib)) { if (s) out.away++; continue }
    const row = r.rows.get(id), f = row && found(row)
    if (!s) { if (f) { listed.add(id); out.earlier.push({ ...f, lib: link.lib }) } continue }
    listed.add(id)
    if (s === 'many') { out.many++; continue }
    if (s.file !== bib) { out.elsewhere++; continue }
    if (!row || !f) { out.gone.push({ link, e: s.e }); continue }
    const now = takenFrom(row, link.form!)
    if (!now) { out.unread.push({ link, e: s.e }); continue }
    const d = diffs(s.e, link, now)
    if (d.length) out.changed.push({ link, e: s.e, found: f, diffs: d, values: now.values, refused: now.refused }); else out.same++
  }
  for (const l of r.lists) for (const f of l.items) {
    const id = nameOfLine({ type: 'source', ...f })
    if (listed.has(id)) continue
    listed.add(id)
    // Whoever has it already does not need it a second time, and what was turned down once is not new.
    if (h.find(f)) continue
    if (h.links.has(id)) out.earlier.push(f); else out.fresh.push({ found: f, from: l.name })
  }
  return out
}
/** What the person has chosen: for each changed source the fields that get the value of Zotero, and new sources. */
export interface Choice { fields: Map<string, Set<string>>; take: Set<string>; loose: Joined[] }
export const nameOfFound = (f: { lib: string; item: string }) => nameOfLine({ type: 'source', lib: f.lib, item: f.item })
/** Carries out the choice. Whatever was not taken is kept in mind, so that it is only asked again when it changes in Zotero. */
export function settle(files: FileEntry[], bib: string, plan: Plan, r: Remote, c: Choice, rows: Map<string, Row>, form: Form, library: Iterable<string>): Brought | null {
  const src = files.find((f) => f.name === bib)?.content, h = here(files), edits: Edit[] = [], lines: Line[] = [], now = (lib: string) => r.now.get(lib) ?? lib
  if (src === undefined) return null
  for (const x of plan.changed) {
    const chosen = c.fields.get(nameOfLine(x.link)) ?? new Set<string>(), typed: Typed = { old: new Map(), fresh: new Map() }
    for (const d of x.diffs) if (chosen.has(d.name) && !d.fixed) { if (d.at >= 0) typed.old.set(d.at, d.there); else typed.fresh.set(d.name, d.there) }
    if (typed.old.size || typed.fresh.size) edits.push({ e: x.e, typed })
    // What was refused keeps its last state, so that it does not count as taken.
    const kept = Object.fromEntries(Object.entries(x.link.values ?? {}).filter(([n]) => x.refused.includes(n)))
    lines.push({ ...x.link, key: x.e.key, values: { ...x.values, ...kept } })
  }
  for (const { found: f } of plan.fresh) if (!c.take.has(nameOfFound(f))) lines.push({ type: 'source', lib: f.lib, item: f.item })
  // A key that was changed in the text is written down anew.
  for (const [id, l] of h.links) { const s = h.at.get(id); if (s && s !== 'many' && s.e.key !== l.key && !lines.some((x) => nameOfLine(x) === id)) lines.push({ ...l, key: s.e.key }) }
  const text = edits.length ? rewrite(src, edits, []) : src
  if (text === null) return null
  const picked = [...plan.fresh.map((x) => x.found), ...plan.earlier].filter((f) => c.take.has(nameOfFound(f)))
  const got = bring(over(put(files, bib, text), lines, c.loose), bib, picked, rows, form, library)
  if (!got) return null
  // An account that is new gives the library a new name. From then on everything goes by that.
  const all = linksIn(got.files).list, moved = r.now.size && all.some((x) => r.now.has(x.lib)) ? write(got.files, [...new Map(all.map((x) => ({ ...x, lib: now(x.lib) }) as Line).map((x) => [nameOfLine(x), x])).values()]) : got.files
  return { ...got, files: moved, count: got.count + edits.length }
}
