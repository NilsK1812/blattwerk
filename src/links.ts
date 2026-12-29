/**
 * Which sources of a project come from Zotero. It lies in one file of the project, one source on each line, so that it also works on another computer and with Git.
 * It only holds the marks Zotero gives its entries and the values that were taken last, never notes, files or tags.
 */
import type { FileEntry } from './store'
import { aside } from './remarks'

export const LINKS = 'blattwerk-zotero.jsonl'
/** The file and what was laid aside of it. Neither ever goes into a .zip file. */
export const LINKED = /^blattwerk-zotero(\.jsonl|-damaged(-\d+)?\.txt)$/
const HEAD = { format: 'blattwerk-zotero', version: 1 }

export type Form = 'biblatex' | 'bibtex'
/** The only fields that are taken from Zotero. Files, notes, abstracts and tags are not among them, and nothing else ever gets into the project. */
export const FIELDS = new Set(('title subtitle titleaddon shorttitle author editor editora editoratype editorb editorbtype bookauthor commentator translator holder year month date urldate journal journaltitle shortjournal booktitle maintitle eventtitle ' +
  'publisher school institution organization address location volume volumes number issue series edition chapter pages pagetotal type howpublished version doi isbn issn url eprint eprinttype eprintclass langid').split(' '))
/** `null`: two sides did not agree what was there last, so the person is asked once more. */
export type Values = Record<string, string | null>
export interface Link {
  type: 'source'; lib: string; item: string
  /** The key in the .bib file, and the values Zotero had when the person last decided about them. Without a key the source was never taken. */
  key?: string; form?: Form; values?: Values
  [more: string]: unknown
}
/** A collection whose new sources are shown when comparing. */
export interface Joined { type: 'collection'; lib: string; item: string; [more: string]: unknown }
export type Line = Link | Joined
export interface Read { list: Line[]; other: string[]; broken: number }

const str = (x: unknown): x is string => typeof x === 'string', plainObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
export const isLink = (x: Line): x is Link => x.type === 'source'
export const nameOfLine = (x: { type: string; lib: string; item: string }) => `${x.type} ${x.lib} ${x.item}`
const good = (x: Record<string, unknown>) => str(x.lib) && /^(u[0-9a-z]{1,20}|g\d{1,12})$/.test(x.lib) && str(x.item) && /^[A-Z0-9]{8}$/.test(x.item) && (x.type === 'collection' || (x.key === undefined && x.values === undefined)
  || (str(x.key) && /^[^\s,{}()\\%#"'=~]{1,300}$/.test(x.key) && (x.form === 'biblatex' || x.form === 'bibtex') && plainObject(x.values) && Object.entries(x.values).every(([k, v]) => FIELDS.has(k) && (v === null || str(v)))))
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const sorted = (x: object) => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)))
/** Always in the same order, so that two computers write the same letters. */
export const tidy = <T extends Line>(x: T): T => ({ type: x.type, lib: x.lib, item: x.item, ...sorted(x), ...(isLink(x) && x.values ? { values: sorted(x.values) } : {}) }) as T

const seen = new WeakMap<FileEntry, Read>()
export function read(f?: FileEntry | null): Read {
  if (!f) return { list: [], other: [], broken: 0 }
  const old = seen.get(f)
  if (old) return old
  const out: Read = { list: [], other: [], broken: f.data === undefined ? 0 : -1 }, all = new Map<string, Line>()
  for (const line of f.content.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim()) continue
    let x: unknown = null
    try { x = JSON.parse(line) } catch { /* counted below */ }
    if (!plainObject(x)) out.broken++
    else if (x.format === HEAD.format) continue
    else if (x.type !== 'source' && x.type !== 'collection') { if (str(x.type)) out.other.push(line); else out.broken++ }
    else if (!good(x)) out.broken++
    // The same source twice comes from another Git program that has put both sides below each other.
    else { const y = tidy(x as unknown as Line), twin = all.get(nameOfLine(y)); all.set(nameOfLine(y), twin ? both(undefined, twin, y) : y) }
  }
  out.list = [...all.values()]
  seen.set(f, out)
  return out
}
export const linksIn = (files: FileEntry[]) => read(files.find((f) => f.name === LINKS))
/** Whether the project has anything to compare. */
export const linked = (files: FileEntry[]) => { const { list, broken } = linksIn(files); return { count: list.filter((x) => isLink(x) && x.key).length, any: list.length > 0, broken } }
const text = (list: Line[], other: string[]) => [JSON.stringify(HEAD), ...list.map(tidy).sort((a, b) => (nameOfLine(a) < nameOfLine(b) ? -1 : 1)).map((x) => JSON.stringify(x)), ...other].join('\n') + '\n'

/** Puts them into the project. A damaged file is laid aside as it is. Without any there is no file. */
export function write(files: FileEntry[], list: Line[]): FileEntry[] {
  const old = files.find((f) => f.name === LINKS), { other, broken } = read(old), out = files.filter((f) => f !== old)
  if (old && broken) out.push(aside(old, files))
  if (list.length || other.length) out.push({ name: LINKS, content: text(list, other) })
  return out
}

// ---- Bringing two sides together
/** One source that both sides have changed, value by value. Whoever does this gets the same result. */
function both(was: Line | undefined, x: Line, y: Line): Line {
  const first = (a: unknown, b: unknown) => (a === undefined ? b : b === undefined ? a : JSON.stringify(a) < JSON.stringify(b) ? a : b)
  const pick = (w: unknown, a: unknown, b: unknown, none: (a: unknown, b: unknown) => unknown) => (same(a, b) ? a : was && same(w, a) ? b : was && same(w, b) ? a : none(a, b))
  const out: Record<string, unknown> = {}, w = (was ?? {}) as Record<string, unknown>
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (k !== 'values') out[k] = pick(w[k], x[k], y[k], first)
  const values = [w, x, y].map((v) => v.values as Values | undefined), [v, a, b] = values
  if (a && b && x.form === y.form) out.values = Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => { const z = pick(v?.[k], a[k], b[k], () => null); return z === undefined ? [] : [[k, z]] }))
  // Taken on one side only, or taken in two ways: then the values belong to the way that was picked.
  else if (a || b) { const from = !b || (a && x.form === out.form) ? x : y; Object.assign(out, { values: from.values, form: from.form, key: from.key }) }
  return tidy(out as unknown as Line)
}
export function merge(base: Read, mine: Read, theirs: Read): Line[] {
  const at = (r: Read) => new Map(r.list.map((x) => [nameOfLine(x), x])), b = at(base), m = at(mine), t = at(theirs), out: Line[] = []
  for (const id of new Set([...m.keys(), ...t.keys()])) {
    const w = b.get(id), x = m.get(id), y = t.get(id)
    // Gone on one side: it only goes if the other side left it alone.
    if (!x || !y) { const one = (x ?? y)!; if (!w || !same(w, one)) out.push(one) }
    else out.push(same(x, y) || (w && same(w, y)) ? x : w && same(w, x) ? y : both(w, x, y))
  }
  return out
}
export function joined(base: FileEntry | null | undefined, mine: FileEntry | null | undefined, theirs: FileEntry | null): string {
  const x = read(mine), y = read(theirs)
  return text(merge(read(base), x, y), [...new Set([...x.other, ...y.other])].sort())
}
/** The same for the files of a project. A side that is damaged is laid aside as it is. */
export function mergeFiles(files: FileEntry[], base: FileEntry | null | undefined, theirs: FileEntry | null): FileEntry[] {
  const mine = files.find((f) => f.name === LINKS), out = files.filter((f) => f !== mine)
  for (const f of [mine, theirs]) if (f && read(f).broken) out.push(aside(f, out))
  const now = { name: LINKS, content: joined(base, mine, theirs) }, { list, other } = read(now)
  return list.length || other.length ? [...out, now] : out
}

// ---- Undoing
interface Step { id: string; name: string; from: string; to: string; was?: string; now?: string }
/** What was taken from Zotero in this session. Undoing it in the .bib file undoes it here too, so that both always belong together. */
const steps: Step[] = []
const lf = (s?: string) => s?.replace(/\r\n?/g, '\n'), contentOf = (files: FileEntry[], name: string) => files.find((f) => f.name === name)?.content
export function took(id: string, name: string, before: FileEntry[], after: FileEntry[]) {
  if (contentOf(before, name) === contentOf(after, name)) return
  steps.push({ id, name, from: lf(contentOf(before, name))!, to: lf(contentOf(after, name))!, was: contentOf(before, LINKS), now: contentOf(after, LINKS) })
  if (steps.length > 50) steps.shift()
}
export const forgetSteps = (id: string) => { for (let i = steps.length; i--;) if (steps[i].id === id) steps.splice(i, 1) }
export function followUndo(id: string, before: FileEntry[], after: FileEntry[]): FileEntry[] {
  for (const s of steps.filter((x) => x.id === id)) {
    const old = contentOf(before, s.name), now = contentOf(after, s.name)
    if (old === now || contentOf(after, LINKS) !== contentOf(before, LINKS)) continue
    const back = lf(old) === s.to && lf(now) === s.from && contentOf(after, LINKS) === s.now, again = lf(old) === s.from && lf(now) === s.to && contentOf(after, LINKS) === s.was
    if (back || again) { const to = back ? s.was : s.now; return [...after.filter((f) => f.name !== LINKS), ...(to === undefined ? [] : [{ name: LINKS, content: to }])] }
  }
  return after
}

/** The file as a person would write it down, for looking at what has changed. */
export const legible = (f?: FileEntry | null) => f && f.name === LINKS && f.data === undefined && !read(f).broken
  ? { ...f, content: read(f).list.filter(isLink).map((x) => `${x.key ?? x.item}\n${Object.entries(x.values ?? {}).map(([k, v]) => `  ${k}: ${v ?? '?'}\n`).join('')}`).join('\n') } : f
