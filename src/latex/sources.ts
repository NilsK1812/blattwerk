/** A .bib file as a table: where each source and each value stands, what is missing or there twice, and what the text cites. */
import type { FileEntry } from '../store'
import { fold, german, people, plain, searchable } from './bib'
import { bare, goodKey, isbn13, simple } from './lookup'
import { fileAt, folderOf, ownIn, remember, rootOf, uncomment } from './project'

/** `from` and `to` are the text between the braces or quotes. A `fixed` value is made of abbreviations or pieces, and only shown. */
export interface Field { name: string; at: number; end: number; from: number; to: number; kind: 'braces' | 'quotes' | 'number' | 'fixed'; value: string }
export interface Entry { key: string; type: string; at: number; end: number; keyAt: number; raw: string; fields: Field[] }
/** `broken`: places that can not be read for certain. Nothing there is ever touched. */
export interface Bib { entries: Entry[]; broken: number[] }

const MONTHS: Record<string, string> = Object.fromEntries('jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').map((m, i) => [m, String(i + 1)]))
const NEXT = /\n[ \t]*@[ \t]*[a-zA-Z]+[ \t]*[{(]/

/** Reads strictly, unlike `parseBib`: BibTeX counts every brace, also one after a backslash. */
export function readBib(src: string): Bib {
  const entries: Entry[] = [], broken: number[] = [], words = new Map(Object.entries(MONTHS))
  let i = 0
  const space = () => { for (;;) { while (/\s/.test(src[i] ?? '')) i++; if (src[i] !== '%') return; while (i < src.length && src[i] !== '\n') i++ } }
  const word = (re: RegExp) => { re.lastIndex = i; const m = re.exec(src); if (!m) throw 0; i = re.lastIndex; return m[0] }
  const need = (c: string) => { if (src[i] !== c) throw 0; i++ }
  const braces = () => { for (let depth = 0; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { i++; return } } throw 0 }
  const field = (): Field => {
    const at = i, name = word(/[^\s=,{}"#%()]+/y).toLowerCase()
    space(); need('='); space()
    const start = i, parts: string[] = []
    let kind: Field['kind'] = 'fixed', from = i, to = i
    for (;;) {
      from = i
      if (src[i] === '{') { braces(); kind = 'braces'; from++; to = i - 1; parts.push(src.slice(from, to)) }
      else if (src[i] === '"') {
        i++; from++
        while (src[i] !== '"') { if (src[i] === '{') braces(); else if (i >= src.length || src[i] === '}') throw 0; else i++ }
        kind = 'quotes'; to = i++; parts.push(src.slice(from, to))
      } else {
        const w = word(/[^\s=,{}"#%()]+/y)
        kind = /^\d+$/.test(w) ? 'number' : 'fixed'; to = i; parts.push(kind === 'number' ? w : words.get(w.toLowerCase()) ?? w)
      }
      // The start of another source inside a value: a brace is missing before it.
      if (NEXT.test(src.slice(from, to))) throw 0
      const end = i
      space()
      if (src[i] !== '#') { i = end; break }
      i++; space()
    }
    if (parts.length > 1) { kind = 'fixed'; from = start; to = i }
    return { name, at, end: i, from, to, kind, value: parts.join('') }
  }
  while (i < src.length) {
    if (src[i] === '%' && !src.slice(src.lastIndexOf('\n', i - 1) + 1, i).trim()) { while (i < src.length && src[i] !== '\n') i++; continue }
    if (src[i] !== '@') { i++; continue }
    const at = i++
    try {
      space()
      if (!/[a-zA-Z]/.test(src[i] ?? '')) continue
      const type = word(/[a-zA-Z]+/y).toLowerCase()
      space()
      if (src[i] !== '{' && src[i] !== '(') { if (type !== 'comment' && !src.slice(src.lastIndexOf('\n', at) + 1, at).trim()) broken.push(at); continue }
      const close = src[i] === '{' ? '}' : ')'
      if (type === 'comment' || (type === 'preamble' && close === '}')) { if (close === '}') braces(); else i++; continue }
      i++; space()
      if (type === 'preamble') { while (src[i] !== close) { if (i >= src.length) throw 0; if (src[i] === '{') braces(); else i++ } i++; continue }
      if (type === 'string') { const f = field(); words.set(f.name, f.value); space(); if (src[i] === ',') { i++; space() } need(close); continue }
      const keyAt = i, key = word(close === '}' ? /[^\s,{}="]+/y : /[^\s,{}()="]+/y), fields: Field[] = []
      space()
      while (src[i] === ',') { i++; space(); if (src[i] === close || src[i] === ',') continue; fields.push(field()); space() }
      need(close)
      entries.push({ key, type, at, end: i, keyAt, raw: src.slice(at, i), fields })
    } catch {
      broken.push(at)
      const next = NEXT.exec(src.slice(at + 1))
      i = next ? at + 1 + next.index : src.length
    }
  }
  return { entries, broken }
}

export const bibIn = remember((f) => readBib(f.content))
export const lineAt = (src: string, at: number) => src.slice(0, at).split('\n').length
export const field = (e: Entry, ...names: string[]) => { for (const n of names) { const f = e.fields.find((x) => x.name === n && x.value.trim()); if (f) return f.value } return '' }
export const yearOf = (e: Entry) => { const y = plain(field(e, 'year')); return y || (/-?\d{4}/.exec(field(e, 'date'))?.[0] ?? '') }

// ---- Writing. Only the value that was changed is exchanged; every other letter of the file stays.

/** Whether a value can stand between braces without harm to what follows. BibTeX counts every brace, LaTeX none behind a backslash. */
export function goodValue(v: string) {
  let all = 0, real = 0
  for (let i = 0, odd = false; i < v.length; i++) {
    const d = v[i] === '{' ? 1 : v[i] === '}' ? -1 : 0
    all += d; if (!odd) real += d
    if (all < 0 || real < 0) return false
    odd = v[i] === '\\' && !odd
    if (odd && i === v.length - 1) return false
  }
  return !all && !real && !NEXT.test(v)
}
/** What someone typed for a source: values by the place of the field in it, values for new fields by name, and the key. */
export interface Typed { key?: string; old: Map<number, string>; fresh: Map<string, string> }

/** The file after the change, or null when it can not be made without touching anything else. */
export function change(src: string, e: Entry, { key = e.key, old, fresh }: Typed): string | null {
  const nl = src.includes('\r\n') ? '\r\n' : '\n', lines = (v: string) => v.replace(/\r?\n/g, nl), edits: [number, number, string][] = []
  const added = [...fresh].filter(([, v]) => v.trim())
  if (!goodKey(key) && key !== e.key || [...old.values(), ...fresh.values()].some((v) => !goodValue(v))) return null
  if (key !== e.key) edits.push([e.keyAt, e.keyAt + e.key.length, key])
  for (const [n, v] of old) {
    const f = e.fields[n]
    if (!f || f.kind === 'fixed') return null
    const bareQuote = f.kind === 'quotes' && /"/.test(v)
    if (f.kind === 'braces' || (f.kind === 'quotes' && !bareQuote) || (f.kind === 'number' && /^\d+$/.test(v))) edits.push([f.from, f.to, lines(v)])
    else edits.push([bareQuote ? f.from - 1 : f.from, bareQuote ? f.to + 1 : f.to, `{${lines(v)}}`])
  }
  if (added.length) {
    const last = e.fields.at(-1), gap = last && /\s*$/.exec(src.slice(e.at, last.at))![0], at = last ? last.end : e.keyAt + e.key.length
    const is = last && /^\s*=\s*$/.exec(src.slice(last.at + last.name.length, last.kind === 'fixed' || last.kind === 'number' ? last.from : last.from - 1))?.[0] === '=' ? '=' : ' = '
    edits.push([at, at, added.map(([n, v]) => `,${gap ?? `${nl}  `}${n}${is}{${lines(v)}}`).join('')])
  }
  // At the same place the key comes before the new fields.
  let out = src
  for (const [from, to, text] of edits.sort((a, b) => b[0] - a[0] || b[1] - a[1])) out = out.slice(0, from) + text + out.slice(to)
  // Nothing counts until the result has been read again and is what was wanted.
  const was = readBib(src), now = readBib(out), n = was.entries.findIndex((x) => x.at === e.at), got = now.entries[n]
  const rest = (b: Bib) => JSON.stringify([b.broken.length, b.entries.map((x, k) => (k === n ? '' : x.raw))])
  const want = [...e.fields.map((f, k) => [f.name, old.has(k) ? lines(old.get(k)!) : f.value]), ...added.map(([a, v]) => [a, lines(v)])]
  return n >= 0 && got && rest(was) === rest(now) && got.key === key && got.type === e.type && JSON.stringify(got.fields.map((f) => [f.name, f.value])) === JSON.stringify(want) ? out : null
}
/** Puts a source at the end, with an empty line before it. What is there stays letter by letter. */
export function join(src: string, entry: string) {
  const nl = src.includes('\r\n') ? '\r\n' : '\n'
  return src + (!src || /\n[ \t]*\r?\n$/.test(src) ? '' : src.endsWith('\n') ? nl : nl + nl) + entry.replace(/\r?\n/g, nl) + nl
}
/** A source without any fields, to be filled by `change`. */
export const blank = (type: string) => readBib(`@${type}{neu\n}`).entries[0]
/** Fields that are no text: addresses, keys and what biblatex itself reads. */
const RAW = /^(url|urlraw|doi|file|pdf|path|eprint|crossref|xref|xdata|ids|entryset|related|keywords|options|execute|langid|langidopts|verb[abc]|bdsk-.*)$/
/** Formulas, addresses, references and what is masked already, then what is left bare. */
const BARE = /\$\$[^]*?\$\$|\$(?:\\[^]|[^$\\])+\$|\\\([^]*?\\\)|\\\[[^]*?\\\]|\\(?:url|href|path|nolinkurl|ensuremath|[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref)\*?(?:\[[^\]]*\])*\{(?:[^{}]|\{[^{}]*\})*\}|\\[^]|xdata=[^\s,{}]+|[&%#_]/g
/** What someone typed, as LaTeX can read it: a bare &, %, # or _ would stop it. */
export const written = (name: string, v: string) => (RAW.test(name) ? v : v.replace(BARE, (m) => (m.length > 1 ? m : `\\${m}`))).trim()
/** All keys a new source can not have, in small letters because BibTeX does not tell them apart. Also those in places that can not be read. */
export const taken = (src: string, known: Iterable<string>) => new Set([...known, ...[...src.matchAll(/@[ \t]*\w+[ \t]*[{(]\s*([^\s,{}()]+)/g)].map((m) => m[1])].map((k) => k.toLowerCase()))
/** Takes out a source with its own lines, and nothing else. */
export function remove(src: string, e: Entry) {
  const start = src.lastIndexOf('\n', e.at - 1) + 1, tail = /^[ \t]*(\r?\n|$)/.exec(src.slice(e.end))
  if (src.slice(start, e.at).trim() || !tail) return src.slice(0, e.at) + src.slice(e.end)
  let end = e.end + tail[0].length
  // Of the empty lines above and below, one is enough.
  if (/(^|\n)[ \t]*\r?\n$/.test(src.slice(0, start)) || !start) end += /^[ \t]*\r?\n/.exec(src.slice(end))?.[0].length ?? 0
  return src.slice(0, start) + src.slice(end)
}
/** The same source in a file that may have changed: unchanged, or the only one with its key, or nothing. */
export function again(e: Entry, before: Entry[], now: Entry[]): Entry | null {
  const old = before.filter((x) => x.key === e.key), same = now.filter((x) => x.key === e.key), exact = same.filter((x) => x.raw === e.raw)
  if (exact.length === 1) return exact[0]
  return same.length === old.length ? same[old.findIndex((x) => x.at === e.at)] ?? null : null
}

// ---- What is missing
const YEAR = 'year|date|pubstate', WHO = 'author|editor'
/** What LaTeX asks for. Between the strokes are names of which one is enough. A kind that is not here never counts as incomplete. */
const NEEDS: Record<string, string[]> = {
  article: ['title', 'author', 'journal|journaltitle|eprint', YEAR], book: ['title', WHO, 'publisher', YEAR], collection: ['title', 'editor|author', YEAR], proceedings: ['title', YEAR],
  inbook: ['title|chapter|pages', WHO, 'booktitle|publisher', YEAR], incollection: ['title', WHO, 'booktitle', YEAR], inproceedings: ['title', 'author', 'booktitle|eventtitle', YEAR],
  phdthesis: ['title', 'author', 'school|institution', YEAR], report: ['title', 'author|editor|organization', 'institution', YEAR], unpublished: ['title', 'author'],
  online: ['title', 'url|doi|eprint|howpublished', `${YEAR}|urldate`], manual: ['title'], booklet: ['title'], misc: ['title|howpublished|note'],
}
const SAME: Record<string, string> = { mastersthesis: 'phdthesis', thesis: 'phdthesis', techreport: 'report', conference: 'inproceedings', mvbook: 'book', mvcollection: 'collection', reference: 'collection', mvproceedings: 'proceedings', suppbook: 'inbook', bookinbook: 'inbook', suppcollection: 'incollection', inreference: 'incollection', electronic: 'online', www: 'online' }
export const needsOf = (type: string) => (NEEDS[SAME[type] ?? type] ?? []).map((x) => x.split('|'))

const list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean)
/** Other sources a source names, by field. */
export const links = (e: Entry): { field: string; key: string }[] => e.fields.flatMap((f) => (/^(crossref|xref|xdata|entryset|related)$/.test(f.name) ? list(f.value).map((key) => ({ field: f.name, key }))
  // biblatex also takes a single value from elsewhere: author = {xdata=key-author-1}
  : [...f.value.matchAll(/(?:^|[\s,{])xdata=([^\s,}]+)/g)].map((m) => ({ field: 'xdata', key: m[1] }))))

/** The names of the fields a source gets from others, or null when one of those is not here. */
export function inherited(e: Entry, find: (key: string) => Entry | undefined, seen = new Set<string>()): Set<string> | null {
  const out = new Set<string>()
  for (const { field: by, key } of links(e)) {
    if (by !== 'crossref' && by !== 'xdata') continue
    const from = find(key)
    if (!from) return null
    if (seen.has(key)) continue
    const more = inherited(from, find, new Set([...seen, key]))
    if (!more) return null
    for (const n of [...more, ...from.fields.filter((f) => f.value.trim()).map((f) => f.name)]) { out.add(n); if (by === 'crossref' && n === 'title') out.add('booktitle').add('journaltitle') }
  }
  return out
}
/** The fields that are missing; nothing when that is not certain. */
export function missing(e: Entry, find: (key: string) => Entry | undefined): string[] {
  const lack = needsOf(e.type).filter((g) => !field(e, ...g))
  if (!lack.length) return []
  const more = inherited(e, find)
  return more ? lack.filter((g) => !g.some((n) => more.has(n))).map((g) => g[0]) : []
}

// ---- What is there twice
export interface Twice { why: 'key' | 'doi' | 'isbn' | 'title'; entries: Entry[] }
export function twice(entries: Entry[]): Twice[] {
  const real = entries.filter((e) => e.type !== 'xdata' && e.type !== 'set'), out: Twice[] = [], last = (e: Entry) => people(field(e, 'author', 'editor')).flatMap((p) => [simple(p.last), simple(`${p.first} ${p.last}`)])
  const marks: [Twice['why'], Entry[], (e: Entry) => string][] = [
    ['key', entries, (e) => e.key], ['doi', real, (e) => bare(field(e, 'doi'))],
    // Chapters of one book share its number.
    ['isbn', real.filter((e) => !/^(in|conference|supp|bookin)/.test(e.type)), (e) => { const all = field(e, 'isbn').split(/[\s,;]+(?=97|\d{9})/).map(isbn13).filter(Boolean); return all[0] ?? '' }],
    ['title', real, (e) => { const name = simple(field(e, 'title')), y = yearOf(e); return name && y ? `${name} ${y}` : '' }],
  ]
  for (const [why, some, mark] of marks) {
    const same = new Map<string, Entry[]>()
    for (const e of some) { const m = mark(e); if (m) same.set(m, [...(same.get(m) ?? []), e]) }
    for (let all of same.values()) {
      // The same title is no proof when a number or the names say something else.
      if (why === 'title') all = all.filter((e) => all.some((o) => { if (o === e) return false; const a = bare(field(e, 'doi')), b = bare(field(o, 'doi')), x = last(e), y = last(o); return !(a && b && a !== b) && (!x.length || !y.length || x.some((n) => y.includes(n))) }))
      if (all.length > 1 && !out.some((t) => all.every((e) => t.entries.includes(e)))) out.push({ why, entries: all })
    }
  }
  return out
}

// ---- What the text uses
/** `doubt`: why it is not certain what the text does not cite. `cited`: how often. `named`: everything that stands in braces anywhere, so perhaps a key for a command nobody knows here. */
export interface Uses { doubt: '' | 'none' | 'made' | 'file'; what: string; all: boolean; cited: Map<string, number>; named: Set<string> }
const NOT = /^(Declare|AtEvery|AtNext|AtDataInput|def(?!citealias)|new|renew|provide|set)|style|reset|citetext$|citation(s)?$/i
const GROUPS = String.raw`((?:\s*\[(?:[^\][{}]|\{[^{}]*\})*\]|\s*\((?:[^(){}]|\{[^{}]*\})*\)|\s*\{[^{}]*\})+)`
export function usesIn(files: FileEntry[]): Uses {
  const out: Uses = { doubt: '', what: '', all: false, cited: new Map(), named: new Set() }, text = files.filter((f) => f.data === undefined), tex = text.filter((f) => /\.(tex|ltx|sty|cls|tikz|def)$/i.test(f.name))
  const doubt = (why: Uses['doubt'], what = '') => { if (!out.doubt) { out.doubt = why; out.what = what } }
  if (!tex.some((f) => /\.(tex|ltx)$/i.test(f.name))) doubt('none')
  const root = folderOf(rootOf(files, '')?.name), clean = (f: FileEntry) => {
    // A % in an address or in \verb starts no comment.
    const s = f.content.replace(/\\(?:url|href|path|nolinkurl)\s*\{[^{}\n]*\}/g, (x) => x.replace(/%/g, ' ')).replace(/\\(?:verb|lstinline)\*?([^a-zA-Z\s*{[])[^\n]*?\1/g, '')
    return /\.bib$/i.test(f.name) ? s : uncomment(s)
  }
  const all = text.filter((f) => tex.includes(f) || /\.bib$/i.test(f.name)).map((f) => ({ f, s: clean(f) }))
  // Commands of the project that hand on a key: \newcommand{\see}[1]{(\cite{#1})}
  const own = new Set(tex.flatMap(ownIn).filter((o) => !o.env && o.args).map((o) => o.name)), handing = new Set<string>()
  for (const { s } of all) for (const m of s.matchAll(/\\[a-zA-Z]*cite[a-zA-Z]*\*?[^\n]*?\{[^{}]*#\d[^{}]*\}/gi)) for (const d of s.slice(Math.max(0, m.index - 300), m.index).matchAll(/\\([a-zA-Z@]+)/g)) if (own.has(d[1])) handing.add(d[1])
  const re = new RegExp(String.raw`\\([a-zA-Z@]*cite[a-zA-Z]*|bibentry${[...handing].map((n) => `|${n}(?![a-zA-Z@])`).join('')})\*?${GROUPS}`, 'gi')
  for (const { f, s } of all) {
    for (const [, name, groups] of s.matchAll(re)) {
      if (NOT.test(name)) continue
      const args = [...groups.replace(/\[(?:[^\][{}]|\{[^{}]*\})*\]|\((?:[^(){}]|\{[^{}]*\})*\)/g, ' ').matchAll(/\{([^{}]*)\}/g)].map((m) => m[1])
      for (const arg of /cites$|volcite$/i.test(name) || handing.has(name) ? args : args.slice(0, 1)) for (const key of list(arg)) {
        if (key === '*') { if (/^nocite$/i.test(name)) out.all = true } else if (/^#\d$/.test(key)) continue
        else if (/[#\\]/.test(key)) doubt('made', f.name)
        else out.cited.set(key, (out.cited.get(key) ?? 0) + 1)
      }
    }
    if (/\.bib$/i.test(f.name)) continue
    for (const m of s.matchAll(/\{([^{}]*)\}/g)) for (const x of list(m[1])) out.named.add(x)
    // A part of the text that is not in the project may cite anything.
    for (const m of s.matchAll(/\\(?:input|include|subfile|subfileinclude)\s*\{([^{}]+)\}|\\(?:sub)?(?:import|includefrom|inputfrom)\*?\s*\{([^{}]*)\}\s*\{([^{}]+)\}|\\input\s+([^\s{}\\]+)/g)) {
      const path = m[1] ?? m[4] ?? `${m[2]}${m[3]}`
      // This one comes with LaTeX.
      if (/#\d/.test(path) || /^glyphtounicode(\.tex)?$/.test(path.trim())) continue
      if (/\\/.test(path) || ![folderOf(f.name), root, ''].some((d) => fileAt(files, d, path, ['.tex', '.ltx', '.tikz']))) doubt('file', path.trim())
    }
  }
  return out
}
/** How the text and other sources use one. `null`: that can not be told for certain. */
export function useOf(e: Entry, uses: Uses, by: Map<string, { key: string; field: string }[]>) {
  const names = [e.key, ...list(field(e, 'ids'))], times = names.reduce((n, k) => n + (uses.cited.get(k) ?? 0), 0)
  return { times, by: names.flatMap((k) => by.get(k) ?? []), sure: !uses.doubt && !names.some((k) => uses.named.has(k) && !uses.cited.has(k)) }
}
export const usedBy = (shelves: Entry[][]) => { const out = new Map<string, { key: string; field: string }[]>(); for (const e of shelves.flat()) for (const l of links(e)) out.set(l.key, [...(out.get(l.key) ?? []), { key: e.key, field: l.field }]); return out }

// ---- For the table
export const names = (e: Entry) => people(field(e, 'author', 'editor')).map((p) => ({ last: plain(p.last), first: plain(p.first) }))
export const hay = (e: Entry, more = '') => searchable(`${e.key} ${more} ${e.fields.map((f) => plain(f.value)).join(' ')}`)
export const finds = (h: string, typed: string) => fold(typed).split(/\s+/).every((w) => h.includes(w)) || fold(german(typed)).split(/\s+/).every((w) => h.includes(w))
