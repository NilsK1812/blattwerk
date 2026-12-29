/**
 * Comments on places in the text. They lie in one file of the project, one comment on each line, and never in the .tex files.
 * A place is kept as its words with a little text around them. It is only ever set where those stand exactly once; otherwise the comment is shown as lost.
 */
import type { FileEntry } from './store'
import { LINKS } from './links'
import { textChanges, type TextChange } from './sync'

export const COMMENTS = 'blattwerk-comments.jsonl'
const HEAD = { format: 'blattwerk-comments', version: 1 }

/** `twin`: these words stood in the text more than once, so on their own they prove nothing. */
export interface Anchor { quote: string; before: string; after: string; twin?: boolean }
export interface Comment extends Anchor {
  id: string; file: string; text: string; made: number; changed: number; done?: boolean
  /** Whatever a newer version wrote, such as a name or replies, stays as it is. */
  [more: string]: unknown
}
/** `other`: lines of a kind only a newer version knows. `broken`: how many lines can not be read; -1 stands for the whole file. */
export interface Read { list: Comment[]; other: string[]; broken: number }

const str = (x: unknown): x is string => typeof x === 'string'
const good = (x: Partial<Comment>): x is Comment => str(x.id) && /^[\w-]{1,120}$/.test(x.id) && str(x.file) && str(x.text) && str(x.quote) && !!x.quote.trim() && str(x.before) && str(x.after) && Number.isFinite(x.made) && Number.isFinite(x.changed)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const seen = new WeakMap<FileEntry, Read>()
export function read(f?: FileEntry | null): Read {
  if (!f) return { list: [], other: [], broken: 0 }
  const old = seen.get(f)
  if (old) return old
  const out: Read = { list: [], other: [], broken: f.data === undefined ? 0 : -1 }
  for (const line of f.content.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim()) continue
    let x: Record<string, unknown> | null = null
    try { x = JSON.parse(line) } catch { /* counted below */ }
    if (!x || typeof x !== 'object' || Array.isArray(x)) out.broken++
    else if (x.format === HEAD.format) continue
    else if (!good(x)) { if (str(x.type)) out.other.push(line); else out.broken++ }
    else {
      // The same comment twice comes from another Git program that has put both sides below each other.
      const twin = out.list.find((c) => c.id === x.id)
      if (!twin) out.list.push(x)
      else if (!same(twin, x)) { const [a, b] = both(twin, x); out.list[out.list.indexOf(twin)] = a; if (b && !out.list.some((c) => c.id === b.id)) out.list.push(b) }
    }
  }
  seen.set(f, out)
  return out
}
export const commentsIn = (files: FileEntry[]) => read(files.find((f) => f.name === COMMENTS))

/** Puts the comments into the project. A damaged file is laid aside as it is. Without comments there is no file. */
export function write(files: FileEntry[], list: Comment[]): FileEntry[] {
  const old = files.find((f) => f.name === COMMENTS), { other, broken } = read(old)
  const out = files.filter((f) => f !== old)
  if (old && broken) out.push(aside(old, files))
  if (list.length || other.length) out.push({ name: COMMENTS, content: [JSON.stringify(HEAD), ...list.map((c) => JSON.stringify(c)), ...other].join('\n') + '\n' })
  return out
}
export const ASIDE = /^blattwerk-comments-damaged(-\d+)?\.txt$/
export function aside(f: FileEntry, files: FileEntry[]): FileEntry {
  const stem = `${f.name.replace(/\.jsonl$/, '')}-damaged`
  let name = `${stem}.txt`
  for (let n = 2; files.some((x) => x.name.toLowerCase() === name); n++) name = `${stem}-${n}.txt`
  return { ...f, name }
}

// ---- Bringing two sides together
/** A short sum of a text, the same on every computer. */
export function sum(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677) }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return `${(b >>> 0).toString(36)}${(a >>> 0).toString(36)}`
}
/** Two versions of one comment. If they say something different, both stay. Whoever does this gets the same result. */
function both(x: Comment, y: Comment): [Comment, Comment?] {
  const [a, b] = x.changed > y.changed || (x.changed === y.changed && JSON.stringify(x) > JSON.stringify(y)) ? [x, y] : [y, x]
  return a.text === b.text ? [{ ...b, ...a }] : [a, { ...b, id: `${a.id.slice(0, 90)}-${sum(b.text)}` }]
}
const fields = (c: Comment) => { const { quote, before, after, twin, file, ...rest } = c; return { place: { file, quote, before, after, twin }, rest } }
export function merge(base: Read, mine: Read, theirs: Read): Comment[] {
  const at = (r: Read) => new Map(r.list.map((c) => [c.id, c])), b = at(base), m = at(mine), t = at(theirs), out: Comment[] = []
  for (const id of new Set([...m.keys(), ...t.keys()])) {
    const w = b.get(id), x = m.get(id), y = t.get(id)
    if (!x || !y) {
      // Deleted on one side: it only goes if the other side left it alone. That its place was written down anew does not count.
      const c = (x ?? y)!
      if (!w || !same(fields(w).rest, fields(c).rest)) out.push(c)
    } else if (same(x, y) || (w && same(w, y))) out.push(x)
    else if (w && same(w, x)) out.push(y)
    else {
      const [p, q, o] = [fields(x), fields(y), w && fields(w)]
      // One has written, the other only moved the place, or the other way round.
      if (o && same(o.rest, p.rest)) out.push({ ...y, ...(same(o.place, q.place) ? p.place : {}) })
      else if (o && same(o.rest, q.rest)) out.push({ ...x, ...(same(o.place, p.place) ? q.place : {}) })
      else {
        // Only one has changed the words, the other for example ticked it off.
        const text = !w ? null : x.text === w.text ? y.text : y.text === w.text ? x.text : null
        out.push(...both(text === null ? x : { ...x, text }, text === null ? y : { ...y, text }).filter((c) => !!c))
      }
    }
  }
  const once = new Map(out.map((c) => [c.id, c]))
  return [...once.values()].sort((a, c) => a.made - c.made || (a.id < c.id ? -1 : 1))
}
/** The same as the text of the file, with the lines only a newer version knows. */
export function joined(base: FileEntry | null | undefined, mine: FileEntry | null | undefined, theirs: FileEntry | null): string {
  const x = read(mine), y = read(theirs)
  return [HEAD, ...merge(read(base), x, y)].map((c) => JSON.stringify(c)).concat([...new Set([...x.other, ...y.other])]).join('\n') + '\n'
}
/** The same for the files of a project. A side that is damaged is laid aside as it is. */
export function mergeFiles(files: FileEntry[], base: FileEntry | null | undefined, theirs: FileEntry | null): FileEntry[] {
  const mine = files.find((f) => f.name === COMMENTS), out = files.filter((f) => f !== mine)
  for (const f of [mine, theirs]) if (f && read(f).broken) out.push(aside(f, out))
  const now = { name: COMMENTS, content: joined(base, mine, theirs) }, { list, other } = read(now)
  return list.length || other.length ? [...out, now] : out
}
/** Brings back what is missing. Today's comments stay as they are. */
export const addMissing = (files: FileEntry[], old: FileEntry): FileEntry[] => {
  const now = commentsIn(files).list, back = read(old).list.filter((c) => !now.some((x) => x.id === c.id))
  return back.length ? write(files, [...now, ...back]) : files
}

// ---- Places
export type Span = [number, number]
const plain = (s: string) => s.replace(/\r\n?/g, '\n')
const texts = new WeakMap<FileEntry, string>()
/** The text as the writing area counts it. */
export const textOf = (f: FileEntry) => { let s = texts.get(f); if (s === undefined) texts.set(f, s = plain(f.content)); return s }
/** Where it stands: first place, and whether there is another one. */
const twice = (text: string, what: string): [number, boolean] => { const i = text.indexOf(what); return [i, i >= 0 && text.indexOf(what, i + 1) >= 0] }

/** Where a comment belongs, or why that can not be said. */
export function find(text: string, a: Anchor): Span | 'gone' | 'many' {
  const old = found.get(a)
  if (old?.text === text) return old.at
  const at = seek(text, a)
  found.set(a, { text, at })
  return at
}
const found = new WeakMap<Anchor, { text: string; at: ReturnType<typeof seek> }>()
function seek(text: string, a: Anchor): Span | 'gone' | 'many' {
  const [i, more] = twice(text, a.before + a.quote + a.after)
  if (more) return 'many'
  if (i >= 0) return [i + a.before.length, i + a.before.length + a.quote.length]
  // The text around it has changed. The words themselves count if they always stood there only once, and something else still speaks for them.
  const [at, again] = twice(text, a.quote)
  if (at < 0) return 'gone'
  if (again) return 'many'
  const end = at + a.quote.length, enough = (s: string) => s.trim().length >= 8
  const near = (enough(a.before) && text.endsWith(a.before, at)) || (enough(a.after) && text.startsWith(a.after, end))
  return !a.twin && (near || a.quote.trim().length >= 40) ? [at, end] : 'gone'
}
/** Writes down a place with as much around it as it takes to find it again. In the end that would be the whole text, and there is only one of that. */
export function anchor(text: string, [from, to]: Span): Anchor {
  const quote = text.slice(from, to), twin = twice(text, quote)[1]
  for (let n = 32; ; n *= 2) {
    const before = text.slice(Math.max(0, from - n), from), after = text.slice(to, to + n)
    if (!twice(text, before + quote + after)[1]) return { quote, before, after, ...(twin ? { twin } : {}) }
  }
}
/** Where a comment stands in the files, or why not. */
export function place(files: FileEntry[], c: Comment): Span | 'gone' | 'many' | 'nofile' {
  const f = files.find((x) => x.name === c.file && x.data === undefined)
  return f ? find(textOf(f), c) : 'nofile'
}

const map = (list: TextChange[], [from, to]: Span): Span => {
  let a = from, b = to, by = 0, start = true, end = true
  for (const c of list) {
    // What is typed right at an edge stays outside.
    if (start && c.to <= from) a = from + by + c.insert.length - (c.to - c.from)
    else if (start && c.from < from) { a = c.from + by + c.insert.length; start = false }
    else if (start && c.from === from && c.to > from) { a = c.from + by + (c.to >= to ? c.insert.length : 0); start = false }
    if (end && c.to <= to && !(c.from === to && c.to === to)) b = to + by + c.insert.length - (c.to - c.from)
    else if (end && c.from < to) { b = c.from + by; end = false }
    by += c.insert.length - (c.to - c.from)
  }
  return [a, b]
}

/** Texts of this session and where the comments stood in them. Undoing leads back to exactly such a text, and then nothing has to be guessed. */
const past = new Map<string, Map<string, Anchor>>()
const stamp = (text: string) => `${text.length}/${sum(text)}`
const only = ({ quote, before, after, twin }: Anchor): Anchor => ({ quote, before, after, ...(twin ? { twin } : {}) })
function remember(text: string, list: Comment[]) {
  const key = stamp(text), old = past.get(key) ?? new Map<string, Anchor>()
  for (const c of list) if (Array.isArray(find(text, c))) old.set(c.id, only(c))
  past.delete(key); past.set(key, old)
  if (past.size > 1000) past.delete(past.keys().next().value!)
}
/** The person has set the place anew. What was before does not count any more. */
export const forgetPlace = (id: string) => { for (const x of past.values()) x.delete(id); whole.delete(id) }
/** How a comment looked before its words were taken away letter by letter. */
const whole = new Map<string, Anchor>()

/** One comment, from one text to the next. `loose`: the text was not typed here, so only what is certain counts. */
function follow(c: Comment, old: string, now: string, changes: TextChange[], known: Map<string, Anchor> | undefined, loose: boolean): Comment {
  // Another program: a place that is still found stays as it is written, whatever this session remembers.
  if (loose && Array.isArray(find(now, c))) return c
  const back = known?.get(c.id)
  if (back) { whole.delete(c.id); return same(only(c), back) ? c : { ...c, twin: undefined, ...back } }
  const was = find(old, c), there = find(now, c)
  if (!Array.isArray(was)) return c
  const at = map(changes, was)
  if (loose) {
    // Another program: its words have to be there unchanged, and once before and after.
    if (c.twin || now.slice(...at) !== c.quote || twice(now, c.quote)[1]) return c
    return { ...c, twin: undefined, ...anchor(now, at) }
  }
  if (at[0] >= at[1] || !now.slice(...at).trim()) {
    // All its words are gone. It keeps those it had at first, so that they can be read and found again.
    const first = whole.get(c.id)
    whole.delete(c.id)
    return first ? { ...c, twin: undefined, ...first } : c
  }
  if (at[1] - at[0] < was[1] - was[0]) { if (!whole.has(c.id)) whole.set(c.id, only(c)) } else if (!same(at, was)) whole.delete(c.id)
  if (Array.isArray(there) && there[0] === at[0] && there[1] === at[1] && !!c.twin === twice(now, c.quote)[1]) return c
  return { ...c, twin: undefined, ...anchor(now, at) }
}

/** What was really typed. Two texts alone can not say which of two equal lines went. */
let typed: { from: string; to: string; changes: TextChange[] } | null = null
export const tell = (from: string, to: string, changes: TextChange[]) => { typed = { from, to, changes } }

/** A comment that is still being written. `fresh`: it is a new one, not a change to an old one. */
export interface Draft { c: Comment; fresh: boolean }
/** Those that are open now. Each one is also kept on this computer until it is saved or given up, but never in the project. */
export const drafts = new Map<string, Draft[]>()
const DRAFT = 'blattwerk-draft ', RENAMED = 'blattwerk-renamed '
const kept = (id: string) => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((k) => k.startsWith(`${DRAFT}${id}/`))
/** The branch each project is on. A draft belongs to the branch it was begun in, and to the project alone where there is no Git. */
const spots = new Map<string, string>()
const spot = (id: string, branch: string) => (branch ? `${id}@${encodeURIComponent(branch)}` : id)
const herds = (id: string) => { const all = [...drafts.keys()].filter((k) => k.startsWith(`${id}@`)); try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; if (k.startsWith(`${DRAFT}${id}@`)) all.push(k.slice(DRAFT.length, k.lastIndexOf('/'))) } } catch { /* storage is off */ } return [...new Set(all)] }
/** First they are written at the new place, so that a crash loses none. */
const herd = (from: string, to: string) => { const list = listAt(from); if (from === to || !list.length) return; if (keepAt(to, [...listAt(to).filter((d) => !list.some((x) => x.c.id === d.c.id)), ...list])) keepAt(from, []) }
/** How many drafts wait in a branch. */
export const waiting = (id: string, branch: string) => listAt(spot(id, branch)).filter((d) => d.c.text.trim()).length
/** Written down before a branch gets another name, so that its drafts find it also after a crash. */
export const renaming = (id: string, from: string, to: string) => { try { localStorage.setItem(RENAMED + id, JSON.stringify([from, to])) } catch { /* storage is off */ } }
/**
 * Says which branch a project is on. The drafts of the others wait there; those of a branch that is gone come along.
 * `names`: all branches, if they are known. `along`: a branch that was just begun here. The answer says whether it is another one than before.
 */
export function standOn(id: string, branch: string | null, names: string[] | null, along = false): boolean {
  const was = spots.get(id), now = branch ?? ''
  let same = along
  if (names) {
    try { const [from, to] = JSON.parse(localStorage.getItem(RENAMED + id) ?? '[]') as string[]; if (from && !names.includes(from) && names.includes(to)) { herd(spot(id, from), spot(id, to)); same ||= was === from && now === to; localStorage.removeItem(RENAMED + id) } } catch { /* damaged, or storage is off */ }
    for (const k of herds(id)) if (!names.includes(decodeURIComponent(k.slice(id.length + 1)))) herd(k, spot(id, now))
  }
  if (along) herd(spot(id, was ?? ''), spot(id, now))
  herd(id, spot(id, now))
  spots.set(id, now)
  if (was === undefined || was === now || same) return false
  whole.clear()
  return true
}
/** The unsaved comments of a project, also those from before the app was started. */
export const draftsOf = (id: string) => listAt(spot(id, spots.get(id) ?? ''))
function listAt(id: string): Draft[] {
  let list = drafts.get(id)
  if (!list) {
    list = []
    try { for (const k of kept(id)) try { const d = JSON.parse(localStorage.getItem(k)!) as Draft; if (good(d.c)) list.push({ c: d.c, fresh: !!d.fresh }) } catch { /* damaged, the others still count */ } } catch { /* storage is off */ }
    drafts.set(id, list)
  }
  return list
}
/** The answer says whether they would still be there after a start. */
export const keepDrafts = (id: string, list: Draft[]) => keepAt(spot(id, spots.get(id) ?? ''), list)
function keepAt(id: string, list: Draft[]): boolean {
  const old = listAt(id), key = (d: Draft) => `${DRAFT}${id}/${d.c.id}`
  drafts.set(id, list)
  try {
    for (const d of old) if (!list.some((x) => x.c.id === d.c.id)) localStorage.removeItem(key(d))
    for (const d of list) if (d.c.text.trim()) localStorage.setItem(key(d), JSON.stringify(d)); else localStorage.removeItem(key(d))
    return true
  } catch { return !list.some((d) => d.c.text.trim()) }
}
/** For projects that are deleted for good. */
export function forgetDrafts(ids: string[]) { for (const id of ids.flatMap((x) => [x, ...herds(x)])) { drafts.delete(id); try { kept(id).forEach((k) => localStorage.removeItem(k)) } catch { /* storage is off */ } } }

/** Keeps the comments of a project at their places after its files have changed, however that happened. */
export function carry(id: string, before: FileEntry[], after: FileEntry[], loose = false): FileEntry[] {
  const open = draftsOf(id)
  if (before === after || (!open.length && !after.some((f) => f.name === COMMENTS))) return after
  const old = new Map(before.map((f) => [f.name, f])), now = new Map(after.map((f) => [f.name, f]))
  const gone = before.filter((f) => !now.has(f.name) && f.data === undefined), come = after.filter((f) => !old.has(f.name) && f.data === undefined)
  // A file that goes while exactly one with the same text comes has got another name.
  const names = new Map(gone.flatMap((f) => { const x = come.filter((y) => y.content === f.content); return x.length === 1 && gone.filter((y) => y.content === f.content).length === 1 ? [[f.name, x[0].name] as const] : [] }))
  const list = commentsIn(after).list, was = new Map(commentsIn(before).list.map((c) => [c.id, c])), work = new Map<string, { text: string; from: string; changes: TextChange[]; known?: Map<string, Anchor> }>()
  const move = (c: Comment, trust: boolean): Comment => {
    const to = names.get(c.file), next = to === undefined || now.has(c.file) ? c : { ...c, file: to }
    if (next !== c) return next
    const a = old.get(c.file), b = now.get(c.file)
    if (!b || b.data !== undefined || a === b) return c
    const text = textOf(b), from = a && a.data === undefined ? textOf(a) : text
    let w = work.get(c.file)
    if (!w) {
      if (from !== text) remember(from, [...was.values(), ...open.map((d) => d.c)].filter((x) => x.file === c.file))
      work.set(c.file, w = { text, from, changes: typed && typed.from === from && typed.to === text ? typed.changes : textChanges(from, text), known: past.get(stamp(text)) })
    }
    // Its place was written down anew on the other side, together with the text.
    if (!trust && Array.isArray(find(text, c))) return c
    const o = trust ? c : was.get(c.id) ?? c, got = follow(o, w.from, text, w.changes, w.known, loose)
    return got === o ? c : { ...c, twin: undefined, ...only(got) }
  }
  const next = list.map((c) => { const o = was.get(c.id); return move(c, !!o && o.file === c.file && same(only(o), only(c))) })
  if (open.length) keepDrafts(id, open.map((d) => { const c = move(d.c, true); return c === d.c ? d : { ...d, c } }))
  for (const [file, w] of work) remember(w.text, [...next, ...draftsOf(id).map((d) => d.c)].filter((c) => c.file === file))
  return next.every((c, i) => c === list[i]) ? after : write(after, next)
}
/** Comments that are new or have changed since. What only follows the text does not count. */
export const fresher = (now: Read, then: Read) => now.list.filter((c) => { const o = then.list.find((x) => x.id === c.id); return !o || !same(fields(o).rest, fields(c).rest) }).length

/** Files without the comments and the marks of Zotero: what LaTeX, the search and the list of files deal with. */
const own = (f: FileEntry) => f.name === COMMENTS || f.name === LINKS
const visible = new WeakMap<FileEntry[], FileEntry[]>()
export const papers = (files: FileEntry[]) => { let x = visible.get(files); if (!x) visible.set(files, x = files.some(own) ? files.filter((f) => !own(f)) : files); return x }
export const samePapers = (a: FileEntry[], b: FileEntry[]) => { const x = papers(a), y = papers(b); return x === y || (x.length === y.length && x.every((f, i) => f === y[i])) }

/** The file as a person would write it down, for looking at what has changed. */
export const readable = (f?: FileEntry | null) => f && f.name === COMMENTS && f.data === undefined && !read(f).broken
  ? { ...f, content: read(f).list.map((c) => `${c.file}: „${c.quote.replace(/\s+/g, ' ')}“${c.done ? ' ✓' : ''}\n${c.text}\n`).join('\n') } : f
