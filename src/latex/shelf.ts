/** The library: which of its sources a project needs, and how sources go from one .bib text into another without changing anything that is there. */
import type { FileEntry } from '../store'
import { goodName, sameName } from '../names'
import { NEXT } from './bib'
import { goodKey } from './lookup'
import { bibIn, field, join, links, readBib, taken, usesIn, type Bib, type Entry, type Field, type Uses } from './sources'
import { ownIn, remember, uncomment } from './project'

const isBib = (f: FileEntry) => /\.bib$/i.test(f.name), list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean)
const bibs = (files: FileEntry[]) => files.filter((f) => f.data === undefined && isBib(f))
const namesOf = (e: Entry) => [e.key, ...list(field(e, 'ids'))]

// ---- What a project needs from the library
/** `sure`: the text cites it for certain. Otherwise its whole key stands where a command nobody knows here may cite it. `direct`: the text names it itself, not only another source. */
export interface Need { e: Entry; sure: boolean; direct: boolean }
const known = new WeakMap<FileEntry[], { uses: Uses; listed: Set<string> }>()
const usesOf = (files: FileEntry[]) => {
  if (!known.has(files)) {
    const uses = usesIn(files), listed = new Set([...uses.text.matchAll(/\\bibitem\s*(?:\[(?:[^\][{}]|\{[^{}]*\})*\])?\s*\{([^{}]*)\}/g)].map((m) => m[1].trim()))
    known.set(files, { uses, listed })
  }
  return known.get(files)!
}
/** Sources that are cited, also by way of others, and stand only in the library. Whoever refers to another stands before it, as BibTeX wants it. */
export function needed(files: FileEntry[], library: string): Need[] {
  const shelf = shelfOf(library)
  if (!shelf.entries.length) return []
  const { uses, listed } = usesOf(files), own = bibs(files).map(bibIn), have = new Map<string, Entry>(), there = new Map<string, Entry>()
  for (const e of own.flatMap((b) => b.entries)) for (const k of namesOf(e)) if (!have.has(k)) have.set(k, e)
  for (const e of shelf.entries) for (const k of namesOf(e)) if (!there.has(k)) there.set(k, e)
  // A source of the project that can't be read is still the project's own.
  const hidden = new Set(bibs(files).flatMap((f) => bibIn(f).broken.map((at) => /^@\s*\w+\s*[{(]\s*([^\s,{}()]+)/.exec(f.content.slice(at))?.[1] ?? '')))
  const whole = (k: string) => { for (let i = uses.text.indexOf(k); i >= 0; i = uses.text.indexOf(k, i + 1)) if (!/[\p{L}\p{N}_:.-]/u.test(uses.text[i - 1] ?? ' ') && !/^(?:[\p{L}\p{N}_]|[:.-][\p{L}\p{N}])/u.test(uses.text.slice(i + k.length, i + k.length + 3))) return true; return false }
  const cited = (k: string) => (uses.cited.has(k) ? 2 : uses.named.has(k) || (uses.doubt && uses.doubt !== 'none' && whole(k)) ? 1 : 0)
  const find = (key: string, by: string) => {
    if (hidden.has(key)) return undefined
    const e = have.get(key) ?? there.get(key)
    // A single value: xdata=key-author-1
    return e || by !== 'xdata' ? e : [...have, ...there].filter(([k]) => key.startsWith(`${k}-`)).sort(([a], [b]) => b.length - a.length)[0]?.[1]
  }
  const out: Need[] = [], seen = new Map<Entry, boolean>()
  // Deep first, and written down on the way back.
  const go = (first: Entry, sure: boolean) => {
    const steps: { e: Entry; left: Entry[] }[] = [], enter = (e: Entry) => { if (seen.has(e)) return; seen.set(e, sure); steps.push({ e, left: links(e).flatMap((l) => find(l.key, l.field) ?? []) }) }
    enter(first)
    for (let s; (s = steps.at(-1));) { const next = s.left.pop(); if (next) enter(next); else { steps.pop(); if (there.get(s.e.key) === s.e) out.push({ e: s.e, sure, direct: namesOf(s.e).some((k) => !have.has(k) && uses.cited.has(k)) }) } }
  }
  for (const grade of [2, 1]) {
    for (const e of new Set([...have.values()])) if ((grade === 2 && uses.all) || Math.max(...namesOf(e).map(cited)) === grade) go(e, grade === 2)
    for (const e of new Set([...there.values()])) if (Math.max(...namesOf(e).map((k) => (have.has(k) || hidden.has(k) || listed.has(k) ? 0 : cited(k)))) === grade) go(e, grade === 2)
  }
  return out.reverse()
}
let last: { library: string; bib: Bib } | null = null
export const shelfOf = (library: string) => { if (last?.library !== library) last = { library, bib: readBib(library) }; return last.bib }

/** The .bib file the text names first. `there`: whether it exists. `named`: whether the text names one at all. */
export function targetOf(files: FileEntry[]): { name: string; there: boolean; named: boolean } | null {
  const texts = files.filter((f) => f.data === undefined && /\.(tex|ltx|sty|cls)$/i.test(f.name)).map((f) => uncomment(f.content)).join('\n')
  const asked = [...texts.matchAll(/\\(?:addbibresource\s*(?:\[[^\]]*\])?|bibliography)\s*\{([^{}]*)\}/g)].flatMap((m) => list(m[1])).map((n) => (/\.bib$/i.test(n) ? n : `${n}.bib`)).filter((n) => !/[#\\]|:\/\//.test(n))
  // Upper and lower case: on most disks it is the same file.
  const name = asked[0], own = name ? files.find((f) => f.name === name) ?? files.find((f) => sameName(f.name, name)) : undefined
  if (name) return goodName(name) === name && own?.data === undefined ? { name: own?.name ?? name, there: !!own, named: true } : null
  const some = bibs(files)[0]
  if (some) return { name: some.name, there: true, named: false }
  let free = 'quellen.bib'
  for (let n = 2; files.some((f) => f.name.toLowerCase() === free); n++) free = `quellen-${n}.bib`
  return { name: free, there: false, named: false }
}
/** What the text still has to say before the library gets into the PDF, or null when it names a .bib file already. */
export const bibCall = (files: FileEntry[]) => { const to = targetOf(files); return to?.named ? null : `\\addbibresource{${to?.name ?? 'quellen.bib'}}` }

// ---- From one text into another
/** A source on its way. `key`: its new key. `over`: the source whose place it takes. */
export interface Pick { e: Entry; key?: string; over?: Entry }
/** Every abbreviation a text mentions, also where it can not be read. */
const mentioned = remember((f) => { const b = bibIn(f); return new Set([...b.entries.flatMap((e) => e.fields.flatMap((x) => (x.words ?? []).filter((w) => w.value === null).map((w) => w.name))), ...[...f.content.matchAll(/@[ \t]*string\s*[{(]\s*([^\s=,{}"#%()]+)/gi)].map((m) => m[1].toLowerCase())]) })
/** The abbreviation a @string explains. */
const nameIn = (raw: string) => /[{(]\s*([^\s=,{}"#%()]+)/.exec(raw)![1].toLowerCase()
type Edit = [from: number, to: number, text: string]
const edited = (raw: string, edits: Edit[]) => { let out = raw; for (const [from, to, text] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, from) + text + out.slice(to); return out }
/** What a source says, however it is written. `as` gives the new name of a source it refers to. */
const says = (e: Entry, as = (f: Field) => f.value) => JSON.stringify([e.type, e.fields.map((f) => [f.name, as(f).replace(/\r\n/g, '\n')])])

/**
 * Puts sources from one text into another. An abbreviation comes along when it is unknown there; when it means something else there, its value is written out instead,
 * so no source ever changes its meaning, neither a new one nor one that was there. `rest`: other parts to keep, such as a @preamble. `others`: the .bib files that are read together with this one.
 * Null when the result is not exactly what was wanted.
 */
export function shelve(to: string, picks: Pick[], rest: string[] = [], others: FileEntry[] = []): string | null {
  const nl = to.includes('\r\n') ? '\r\n' : '\n', here = readBib(to), shy = new Set([{ name: '', content: to }, ...others].flatMap((f) => [...mentioned(f)]))
  const beside = readBib(rest.join('\n\n')), given = new Map(beside.rest.filter((r) => r.type === 'string').map((r) => { const n = nameIn(r.raw); return [n, beside.words.get(n)!] })), carried = new Map(given)
  const same = new Set(picks.filter((p) => !p.key).map((p) => p.e.key)), renamed = new Map(picks.flatMap((p) => (p.key && !same.has(p.e.key) ? [[p.e.key, p.key] as const] : [])))
  // Who refers to a source with a new key goes on doing so.
  const now = (f: Field) => (/^(crossref|xref|xdata|entryset|related)$/.test(f.name) ? f.value.split(',').map((x) => x.replace(/\S+/, (k) => renamed.get(k) ?? k)).join(',') : f.value.replace(/((?:^|[\s,{])xdata=)([^\s,}]+)/g, (_, a: string, k: string) => a + (renamed.get(k) ?? k)))
  const fit = ({ e, key, over }: Pick) => {
    const words = over ? readBib(to.slice(0, over.at)).words : here.words, edits: Edit[] = key ? [[e.keyAt - e.at, e.keyAt - e.at + e.key.length, key]] : []
    for (const f of e.fields) {
      for (const w of f.words ?? []) {
        if (w.value === null || words.get(w.name) === w.value) continue
        if (!over && !words.has(w.name) && !shy.has(w.name) && (carried.get(w.name) ?? w.value) === w.value) carried.set(w.name, w.value)
        else edits.push([w.at - e.at, w.at - e.at + w.name.length, `{${w.value}}`])
      }
      if (f.kind !== 'fixed' && now(f) !== f.value) edits.push([f.from - e.at, f.to - e.at, now(f)])
    }
    return edited(e.raw, edits).replace(/\r?\n/g, nl)
  }
  const made = picks.map((p) => ({ p, raw: fit(p) })), over = made.filter((x) => x.p.over), fresh = made.filter((x) => !x.p.over)
  let out = to
  for (const { p, raw } of over.sort((a, b) => b.p.over!.at - a.p.over!.at)) out = out.slice(0, p.over!.at) + raw + out.slice(p.over!.end)
  const strings = [...carried].filter(([n]) => !given.has(n)).map(([n, v]) => `@string{${n} = {${v}}}`), added = [...strings, ...rest, ...fresh.map((x) => x.raw)]
  if (added.length) out = join(out, added.join('\n\n'))
  const got = readBib(out), byPlace = new Map(over.map((x) => [x.p.over!.at, x])), all = [...here.entries.map((e) => { const x = byPlace.get(e.at); return x ? { raw: x.raw, e: x.p.e, moved: true } : { raw: e.raw, e, moved: false } }), ...fresh.map((x) => ({ raw: x.raw, e: x.p.e, moved: true }))]
  return got.broken.length === here.broken.length + beside.broken.length && got.entries.length === all.length && got.entries.every((e, i) => {
    const x = all[i], open = (f: Field) => !!f.words?.some((w) => w.value === null)
    // What nobody explained before may well be explained here.
    const loose = new Set(x.moved ? x.e.fields.flatMap((f, k) => (open(f) ? [k] : [])) : [])
    const some = (e: Entry) => ({ ...e, fields: e.fields.filter((_, k) => !loose.has(k)) })
    return e.raw === x.raw && e.fields.length === x.e.fields.length && says(some(e)) === says(some(x.e), x.moved ? (f) => (f.kind === 'fixed' ? f.value : now(f)) : undefined)
  }) ? out : null
}

/** What else a source needs to be typeset: each @preamble of the library that defines a command it uses and the project does not know. */
function preambles(needs: Entry[], library: string, files: FileEntry[]) {
  const used = new Set(needs.flatMap((e) => e.fields.flatMap((f) => [...f.value.matchAll(/\\([a-zA-Z@]+)/g)].map((m) => m[1]))))
  const own = new Set([...files.flatMap(ownIn).map((o) => o.name), ...bibs(files).flatMap((f) => bibIn(f).rest.filter((r) => r.type === 'preamble').flatMap((r) => made(r.raw)))])
  // shortcut: a @preamble that is itself put together with abbreviations is taken as it stands, if anybody ever writes one.
  return shelfOf(library).rest.filter((r) => r.type === 'preamble').filter((r) => { const names = made(r.raw); return names.some((n) => used.has(n)) && !names.some((n) => own.has(n)) }).map((r) => r.raw)
}
const made = (raw: string) => [...raw.matchAll(/\\(?:(?:re)?new|provide)command\*?\s*\{?\s*\\([a-zA-Z@]+)|\\(?:def|gdef|let|DeclareRobustCommand\*?\s*\{?)\s*\\([a-zA-Z@]+)/g)].map((m) => m[1] ?? m[2])

/** The .bib file of the project together with what it needs from the library, or null when nothing is to be done or it can not be done for certain. */
export function handOver(files: FileEntry[], library: string, needs = needed(files, library)): FileEntry | null {
  const to = targetOf(files)
  if (!to || !needs.length) return null
  const own = files.find((f) => f.name === to.name), content = shelve(own?.content ?? '', needs.map(({ e }) => ({ e })), preambles(needs.map((n) => n.e), library, files), bibs(files).filter((f) => f !== own))
  return content === null ? null : { name: to.name, content }
}

/** Sources of the library for the .bib file of a project, cited or not, with those they refer to. `there`: how many it has already. `clash`: those whose key means something else there. */
export function takeOver(files: FileEntry[], library: string, keys: Set<string>) {
  const shelf = new Map<string, Entry>(), own = new Map(bibs(files).flatMap((f) => bibIn(f).entries).map((e) => [e.key.toLowerCase(), e])), shut = taken(bibs(files).map((f) => f.content).join('\n'), []), seen = new Set<Entry>(), all: Entry[] = []
  for (const e of shelfOf(library).entries) if (!shelf.has(e.key)) shelf.set(e.key, e)
  // Whoever refers to another stands before it, as BibTeX wants it.
  const go = (e?: Entry) => { if (!e || seen.has(e)) return; seen.add(e); for (const l of links(e)) go(shelf.get(l.key)); all.unshift(e) }
  for (const k of [...keys].reverse()) go(shelf.get(k))
  const fresh = all.filter((e) => !shut.has(e.key.toLowerCase())), known = all.filter((e) => shut.has(e.key.toLowerCase())), clash = known.filter((e) => { const o = own.get(e.key.toLowerCase()); return !o || !alike(o, e) })
  return { name: targetOf(files)?.name ?? '', file: handOver(files, library, fresh.map((e) => ({ e, sure: true, direct: true }))), fresh, there: known.length - clash.length, clash }
}

// ---- What someone pastes
/** `new`: nobody has this key. `same`: it says the same already. `clash`: the key is taken by something else; `old` can be exchanged, if there is exactly one. */
export interface Pasted { e: Entry; state: 'new' | 'same' | 'clash'; old: Entry | null; other: Entry; free: string }
const alike = (a: Entry, b: Entry) => { const s = (e: Entry) => says({ ...e, fields: [...e.fields].sort((x, y) => (x.name < y.name ? -1 : 1)) }, (f) => f.value.replace(/\s+/g, ' ').trim()); return a.key === b.key && s(a) === s(b) }
/** A key that is still free, close to the one wanted. */
export function freeKey(key: string, used: Set<string>) { for (let n = 0; ; n++) { const k = key + (n < 26 ? String.fromCharCode(97 + n) : `-${n}`); if (!used.has(k.toLowerCase())) return k } }
export function paste(library: string, text: string): { list: Pasted[]; bib: Bib } {
  const here = shelfOf(library), bib = readBib(text), used = taken(library, bib.entries.map((e) => e.key)), before: Entry[] = []
  return { bib, list: bib.entries.map((e): Pasted => {
    const same = (x: Entry) => x.key.toLowerCase() === e.key.toLowerCase(), olds = here.entries.filter(same), all = [...olds, ...before.filter(same)]
    before.push(e)
    if (!all.length) return { e, state: 'new', old: null, other: e, free: e.key }
    if (all.some((x) => alike(x, e))) return { e, state: 'same', old: null, other: e, free: e.key }
    const free = freeKey(goodKey(e.key) ? e.key : 'quelle', used); used.add(free.toLowerCase())
    return { e, state: 'clash', old: all.length === 1 && olds[0]?.key === e.key ? olds[0] : null, other: all[0], free }
  }) }
}
export type Answer = 'keep' | 'swap' | 'both'
/** The library after pasting. What stands beside the sources, such as @string and @preamble, comes along if it is not there yet. */
export function accept(library: string, { list, bib }: ReturnType<typeof paste>, answer: (p: Pasted) => Answer): string | null {
  const picks = list.flatMap((p): Pick[] => { if (p.state === 'new') return [{ e: p.e }]; if (p.state === 'same') return []; const a = answer(p); return a === 'both' ? [{ e: p.e, key: p.free }] : a === 'swap' && p.old ? [{ e: p.e, over: p.old }] : [] })
  return shelve(library, picks, beside(library, bib))
}
/** What stands beside the sources and is still missing in the library. An abbreviation that means something else there does not come along; what uses it has its value written out. */
function beside(library: string, bib: Bib) {
  const here = shelfOf(library), raws = new Set(here.rest.map((r) => r.raw.replace(/\s+/g, ' '))), shy = mentioned({ name: '', content: library })
  const names = new Set(bib.rest.filter((r) => r.type === 'string').map((r) => nameIn(r.raw)))
  return [...[...names].filter((n) => !here.words.has(n) && !shy.has(n)).map((n) => `@string{${n} = {${bib.words.get(n)}}}`), ...bib.rest.filter((r) => r.type !== 'string' && !raws.has(r.raw.replace(/\s+/g, ' '))).map((r) => r.raw)]
}

/** Puts the library of a backup into the one that is there. Whoever is there already stays as it is. Places that can't be read come along letter by letter. */
/** `stayed`: keys that mean something else here than in the backup. */
export function restored(library: string, backup: string): { library: string; added: number; kept: number; stayed: Set<string> } {
  if (!library.trim()) return { library: backup, added: readBib(backup).entries.length, kept: 0, stayed: new Set() }
  const { list, bib } = paste(library, backup), keys = new Set(shelfOf(library).entries.map((e) => e.key.toLowerCase())), clash = list.filter((p) => p.state === 'clash'), kept = clash.filter((p) => keys.has(p.e.key.toLowerCase()))
  const fresh = list.filter((p) => p.state === 'new' || (p.state === 'clash' && !kept.includes(p))), bare = (s: string) => s.replace(/\r\n/g, '\n')
  const lost = bib.broken.map((at) => { const next = NEXT.exec(backup.slice(at + 1)); return bare(backup.slice(at, next ? at + 1 + next.index : undefined)).trimEnd() }).filter((x) => !bare(library).includes(x))
  const next = shelve(library, fresh.map(({ e }) => ({ e })), [...beside(library, bib), ...lost])
  // Rather the whole old text at the end than anything that vanishes.
  return { library: next ?? join(library, backup), added: fresh.length, kept: kept.length, stayed: new Set(kept.filter((p) => list.find((x) => x.e.key === p.e.key) === p).map((p) => p.e.key)) }
}
