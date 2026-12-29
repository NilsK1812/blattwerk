/** Index just after the group that opens at `i`, or -1. Unlike in a text, % is an ordinary letter here, as in web addresses. */
function closeGroup(src: string, i: number) {
  for (let k = i, depth = 0; k < src.length; k++) {
    if (src[k] === '\\') k++
    else if (src[k] === '{') depth++
    else if (src[k] === '}' && --depth === 0) return k + 1
  }
  return -1
}

export interface BibEntry { key: string; type: string; fields: Record<string, string>; raw: string }

/** `from` and `to` are the text between the braces or quotes. A `fixed` value is made of abbreviations or pieces, and only shown. */
export interface Field { name: string; at: number; end: number; from: number; to: number; kind: 'braces' | 'quotes' | 'number' | 'fixed'; value: string; /** Abbreviations in it, with what they stand for here, or null when nothing says so. */ words?: { name: string; at: number; value: string | null }[] }
export interface Entry { key: string; type: string; at: number; end: number; keyAt: number; raw: string; fields: Field[] }
/** `broken`: places that can not be read for certain. Nothing there is ever touched. `words`: all abbreviations at the end of the text. `rest`: every @string, @preamble and @comment. */
export interface Bib { entries: Entry[]; broken: number[]; words: Map<string, string>; rest: { type: string; raw: string }[] }

const MONTHS: Record<string, string> = Object.fromEntries('jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').map((m, i) => [m, String(i + 1)]))
export const NEXT = /\n[ \t]*@[ \t]*[a-zA-Z]+[ \t]*[{(]/

/** Reads strictly: BibTeX counts every brace, also one after a backslash. What can not be read hides nothing that follows. */
export function readBib(src: string): Bib {
  const entries: Entry[] = [], broken: number[] = [], rest: Bib['rest'] = [], words = new Map(Object.entries(MONTHS))
  let i = 0
  const space = () => { for (;;) { while (/\s/.test(src[i] ?? '')) i++; if (src[i] !== '%') return; while (i < src.length && src[i] !== '\n') i++ } }
  const word = (re: RegExp) => { re.lastIndex = i; const m = re.exec(src); if (!m) throw 0; i = re.lastIndex; return m[0] }
  const need = (c: string) => { if (src[i] !== c) throw 0; i++ }
  const braces = () => { for (let depth = 0; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) { i++; return } } throw 0 }
  const field = (): Field => {
    const at = i, name = word(/[^\s=,{}"#%()]+/y).toLowerCase()
    space(); need('='); space()
    const start = i, parts: string[] = [], short: NonNullable<Field['words']> = []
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
        if (kind === 'fixed') short.push({ name: w.toLowerCase(), at: from, value: words.get(w.toLowerCase()) ?? null })
      }
      // The start of another source inside a value: a brace is missing before it.
      if (NEXT.test(src.slice(from, to))) throw 0
      const end = i
      space()
      if (src[i] !== '#') { i = end; break }
      i++; space()
    }
    if (parts.length > 1) { kind = 'fixed'; from = start; to = i }
    return { name, at, end: i, from, to, kind, value: parts.join(''), ...(short.length ? { words: short } : {}) }
  }
  const aside = (type: string, at: number) => { rest.push({ type, raw: src.slice(at, i) }) }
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
      if (type === 'comment' || (type === 'preamble' && close === '}')) { if (close === '}') { braces(); aside(type, at) } else i++; continue }
      i++; space()
      if (type === 'preamble') { while (src[i] !== close) { if (i >= src.length) throw 0; if (src[i] === '{') braces(); else i++ } i++; aside(type, at); continue }
      if (type === 'string') { const f = field(); space(); if (src[i] === ',') { i++; space() } need(close); words.set(f.name, f.value); aside(type, at); continue }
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
  return { entries, broken, words, rest }
}

/** The sources with their values by name, for whoever only wants to know what they say. */
export const parseBib = (src: string): BibEntry[] => readBib(src).entries.map(({ key, type, raw, fields }) => ({ key, type, raw, fields: Object.fromEntries(fields.map((f) => [f.name, f.value.replace(/\s+/g, ' ').trim()])) }))

export const ACCENTS: Record<string, string> = { '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030c', H: '\u030b', c: '\u0327', r: '\u030a', k: '\u0328' }
export const LETTERS: Record<string, string> = { ss: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', aa: 'å', AA: 'Å' }
/** LaTeX source as simple text for a list or a search: accents become letters, commands and braces go. */
export const plain = (s: string) => s
  .replace(/\\(["'`^~=.])\s*\{?\s*\\?([a-zA-Z])/g, (_, a: string, b: string) => b + ACCENTS[a])
  .replace(/\\([uvHcrk])(?:\s*\{\s*|\s+)\\?([a-zA-Z])/g, (_, a: string, b: string) => b + ACCENTS[a])
  .replace(/\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L)(?![a-zA-Z])\s*/g, (_, a: string) => LETTERS[a])
  .replace(/\\([&%$#_])/g, '$1').replace(/\\[,;: ]/g, ' ').replace(/\\([a-zA-Z]+\*?\s*|.)/g, '').replace(/[{}]/g, '').replace(/~/g, ' ').replace(/-{2,3}/g, '–')
  .replace(/\s+/g, ' ').trim().normalize('NFC')
/** Upper case and accents do not matter in a search; ü is found as u and as ue. */
export const fold = (s: string) => s.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '')
export const german = (s: string) => s.toLowerCase().normalize('NFC').replace(/[äöüæœø]/g, (c) => ({ ä: 'ae', ö: 'oe', ü: 'ue', æ: 'ae', œ: 'oe', ø: 'o' })[c]!)
export const searchable = (s: string) => `${fold(s)} ${fold(german(s))}`

/** Takes a name or a list of names apart, but never between braces or behind the backslash of a command. */
function split(s: string, at: string) {
  const out: string[] = []
  let from = 0, depth = 0
  for (const m of s.matchAll(new RegExp(`\\\\[a-zA-Z]+${at === WORD ? '\\s*' : ''}|\\\\[^]|[{}]|(${at})`, 'gi'))) {
    if (m[0] === '{') depth++
    else if (m[0] === '}') depth = Math.max(0, depth - 1)
    else if (m[1] && !depth) { out.push(s.slice(from, m.index)); from = m.index + m[0].length }
  }
  return [...out, s.slice(from)]
}
const WORD = '[\\s~]+'
/** What stands in braces as a whole is one name, such as that of an institution. */
export function people(s = '') {
  return split(s, '\\s+and\\s+').map((n) => n.trim()).filter(Boolean).map((n) => {
    if (n.startsWith('{') && closeGroup(n, 0) === n.length) return { last: n, first: '' }
    const [last, first] = split(n, ',\\s*')
    if (first !== undefined) return { last, first }
    const parts = split(n, WORD)
    return { last: parts.at(-1)!, first: parts.slice(0, -1).join(' ') }
  })
}

export const year = (e: BibEntry) => e.fields.year ?? /\d{4}/.exec(e.fields.date ?? '')?.[0] ?? 'n.d.'

export function shortAuthor(e: BibEntry) {
  const p = people(e.fields.author ?? e.fields.editor)
  if (!p.length) return e.fields.title ?? e.key
  return p.length === 1 ? p[0].last : p.length === 2 ? `${p[0].last} \\& ${p[1].last}` : `${p[0].last} et al.`
}

/** One reference as LaTeX source, so names and titles go through the normal text rendering. */
export function describe(e: BibEntry) {
  const f = e.fields
  const who = people(f.author ?? f.editor).map((p) => [p.first, p.last].filter(Boolean).join(' '))
  const names = who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : who[0]
  const where = f.journal ?? f.journaltitle ?? f.booktitle
  const volume = f.volume ? `, ${f.volume}${f.number ? `(${f.number})` : ''}` : ''
  const parts = [
    names,
    f.title && (where ? f.title : `\\emph{${f.title}}`),
    where && `\\emph{${where}}${volume}${f.pages ? `, ${f.pages}` : ''}`,
    f.publisher ?? f.school ?? f.institution ?? f.howpublished,
    year(e),
  ].filter(Boolean)
  const link = f.doi ? `https://doi.org/${f.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, '')}` : f.url
  return parts.join('. ') + '.' + (link ? ` \\url{${link.replace(/(?<!\\)[%#]/g, '\\$&')}}` : '')
}
