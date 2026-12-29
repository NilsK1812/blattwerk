/** Sources by number: checks a DOI or ISBN, reads what the catalogues answer, and turns it into BibTeX. */
import { fold, german, parseBib, plain, type BibEntry, people } from './bib'

export interface Id { kind: 'doi' | 'isbn'; value: string }
export interface Source { type: string; fields: Record<string, string> }
/** offline: no connection. busy: the catalogue asks to wait. other: it answered something else. */
export interface Looked { source?: Source; problem?: 'none' | 'offline' | 'busy' | 'other' }

/** The 13 digits of an ISBN, or nothing when its check digit is wrong. */
export function isbn13(s: string): string {
  const d = s.replace(/[\s\u2010-\u2015-]/g, '').toUpperCase()
  const sum = (x: string) => [...x].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0)
  if (/^97[89]\d{10}$/.test(d)) return sum(d) % 10 ? '' : d
  if (!/^\d{9}[\dX]$/.test(d) || [...d].reduce((n, c, i) => n + (c === 'X' ? 10 : Number(c)) * (10 - i), 0) % 11) return ''
  const body = `978${d.slice(0, 9)}`
  return body + ((10 - (sum(body) % 10)) % 10)
}
/** Finds the number in what was typed, also in a link like https://doi.org/… */
export function readId(typed: string): Id | null {
  let s = typed.trim()
  if (/%2f/i.test(s)) try { s = decodeURIComponent(s) } catch { /* then it is taken as it is */ }
  const doi = /\b10\.\d{4,9}\/[^\s"<>{}\\^`|]+/.exec(s)?.[0].replace(/[.,;:]+$/, '')
  if (doi && doi.length <= 300) return { kind: 'doi', value: /\)$/.test(doi) && !doi.includes('(') ? doi.replace(/\)+$/, '') : doi }
  const isbn = isbn13(s.replace(/^\s*(e-?)?isbn(-1[03])?\s*:?\s*/i, ''))
  return isbn ? { kind: 'isbn', value: isbn } : null
}

// ---- Reading the answers
type Any = Record<string, any>
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decode = (s: string) => s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, h, d, n) => { const c = h ? parseInt(h, 16) : d ? Number(d) : 0; return n ? ENTITIES[n] ?? all : c > 0 && c < 0x110000 ? String.fromCodePoint(c) : '' })
/** Text from outside: no tags, no control characters, no endless length. */
const text = (x: unknown, max = 1000) => (typeof x === 'string' || typeof x === 'number' ? decode(decode(String(x)).replace(/<\/?[a-zA-Z][^<>]*>/g, '')).replace(/[\0-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e]/g, ' ').replace(/\s+/g, ' ').trim().normalize('NFC').slice(0, max) : '')
const first = (x: unknown) => text(Array.isArray(x) ? x[0] : x)
const array = (x: unknown): Any[] => (Array.isArray(x) ? x.filter((y) => y && typeof y === 'object').slice(0, 100) : [])
const ORG = '\u0001', INSIDE = '\u0002'
/** An “and” in the name of an organisation does not part two names. */
const org = (s: string) => ORG + s.replace(/ (?=and )/gi, ` ${INSIDE}`)
const names = (all: string[]) => all.filter(Boolean).join(' and ')
/** Someone with first and last name, or an organisation, whose name must not be taken apart. */
const person = (last: unknown, given: unknown, whole?: unknown) => { const l = text(last, 200), g = text(given, 200), w = text(whole, 300); return l ? (g ? `${l}, ${g}` : /\s/.test(l) ? org(l) : l) : w && org(w) }
const filled = (f: Any) => Object.fromEntries(Object.entries(f).filter(([, v]) => v)) as Record<string, string>
const title = (a: unknown, b: unknown) => { const x = first(a), y = first(b); return y && !fold(x).includes(fold(y)) ? `${x}${/[?!.:]$/.test(x) ? '' : ':'} ${y}` : x }
const pages = (x: unknown) => text(x, 60).replace(/\s*[-–—]+\s*/g, '--')

export function fromCrossref(json: unknown): Source | null {
  const m = (json as Any)?.message
  if (!m || typeof m !== 'object') return null
  const kinds: Record<string, string> = { 'journal-article': 'article', book: 'book', monograph: 'book', 'edited-book': 'book', 'reference-book': 'book', 'book-chapter': 'incollection', 'book-section': 'incollection', 'reference-entry': 'incollection', 'proceedings-article': 'inproceedings', proceedings: 'proceedings', dissertation: 'phdthesis', report: 'techreport' }
  const type = kinds[m.type] ?? 'misc', when = [m['published-print'], m.issued, m.published, m['published-online'], m.created].map((d) => d?.['date-parts']?.[0]?.[0]).find((y) => Number.isInteger(y))
  const who = (x: unknown) => names(array(x).map((p) => person(p.family, p.given, p.name)))
  const inside = first(m['container-title']), house = text(m.publisher)
  const fields = filled({
    author: who(m.author), editor: who(m.editor), title: title(m.title, m.subtitle), ...(type === 'article' ? { journal: inside } : /^in/.test(type) ? { booktitle: inside } : type === 'book' ? { series: inside } : {}),
    volume: text(m.volume, 60), number: text(m.issue, 60), pages: pages(m.page), edition: text(m['edition-number'], 60),
    ...(type === 'phdthesis' ? { school: house } : type === 'techreport' ? { institution: house } : type === 'article' ? {} : { publisher: house }), year: text(when), isbn: first(m.ISBN), doi: text(m.DOI, 300),
  })
  return fields.title ? { type, fields } : null
}
export function fromDatacite(json: unknown): Source | null {
  const a = (json as Any)?.data?.attributes
  if (!a || typeof a !== 'object') return null
  const said = text(a.types?.bibtex, 30), type = /^(article|book|incollection|inproceedings|phdthesis|techreport)$/.test(said) ? said : 'misc', house = text(typeof a.publisher === 'object' ? a.publisher?.name : a.publisher)
  const fields = filled({
    author: names(array(a.creators).map((p) => (p.nameType === 'Organizational' ? org(text(p.name, 300)) : p.familyName && p.givenName ? person(p.familyName, p.givenName) : /,/.test(p.name ?? '') ? text(p.name, 300) : org(text(p.name, 300))))),
    title: text(array(a.titles)[0]?.title), ...(type === 'article' ? { journal: text(a.container?.title) || house } : type === 'phdthesis' ? { school: house } : type === 'techreport' ? { institution: house } : { publisher: house }),
    year: text(a.publicationYear), doi: text(a.doi, 300),
  })
  return fields.title ? { type, fields } : null
}
export function fromOpenLibrary(json: unknown, isbn: string): Source | null {
  const b = (json as Any)?.[`ISBN:${isbn}`]
  if (!b || typeof b !== 'object') return null
  const fields = filled({ author: names(array(b.authors).map((p) => text(p.name, 300))), title: title(b.title, b.subtitle), publisher: text(array(b.publishers)[0]?.name), address: text(array(b.publish_places)[0]?.name), year: /\b(1[4-9]|20)\d\d\b/.exec(text(b.publish_date))?.[0] ?? '', isbn })
  return fields.title ? { type: 'book', fields } : null
}
export function fromDnb(xml: string, isbn: string): Source | null {
  for (const [, record] of xml.matchAll(/<record\b[^>]*type="Bibliographic"[^>]*>([\s\S]*?)<\/record>/g)) {
    const rows = [...record.matchAll(/<datafield tag="(\d{3})"[^>]*>([\s\S]*?)<\/datafield>/g)].map(([, tag, body]) => ({ tag, sub: [...body.matchAll(/<subfield code="(\w)">([^<]*)<\/subfield>/g)].map(([, code, v]) => ({ code, v: text(v.replace(/(&#152;|&#156;|\u0098|\u009c)/g, '')) })) }))
    const get = (tag: string, code: string) => rows.find((r) => r.tag === tag && r.sub.some((x) => x.code === code))?.sub.find((x) => x.code === code)?.v ?? ''
    if (!rows.some((r) => r.tag === '020' && r.sub.some((x) => /[a9z]/.test(x.code) && isbn13(x.v) === isbn))) continue
    const people = rows.filter((r) => /^(100|700)$/.test(r.tag) && !r.sub.some((x) => x.code === 't')).map((r) => ({ first: r.tag === '100', name: r.sub.find((x) => x.code === 'a')?.v ?? '', does: r.sub.filter((x) => x.code === '4' || x.code === 'e').map((x) => x.v).join(' ') }))
    const as = (want: RegExp, lead: boolean) => names([...new Set(people.filter((p) => want.test(p.does) || (lead && p.first && !/edt|Hrsg|Herausgeber/i.test(p.does))).map((p) => p.name))])
    const head = [title(get('245', 'a').replace(/\s*[/:]$/, ''), get('245', 'b')), get('245', 'n'), get('245', 'p')].filter(Boolean).join('. ')
    const fields = filled({ author: as(/\baut\b|Verfasser/i, true), editor: as(/\bedt\b|Herausgeber|Hrsg/i, false), title: head, edition: get('250', 'a'), publisher: get('264', 'b') || get('260', 'b'), address: get('264', 'a') || get('260', 'a'), year: /\d{4}/.exec(get('264', 'c') || get('260', 'c'))?.[0] ?? '', isbn })
    if (fields.title) return { type: 'book', fields }
  }
  return null
}

// ---- Writing it down
const escape = (s: string) => s.replace(/[{}\\]/g, '').replace(/[&%$#_]/g, '\\$&').replace(/~/g, '\\textasciitilde{}').replace(/\^/g, '\\textasciicircum{}')
const ORDER = ['author', 'editor', 'title', 'journal', 'booktitle', 'series', 'volume', 'number', 'pages', 'edition', 'school', 'institution', 'publisher', 'address', 'year', 'isbn', 'doi']
/** Everything in it is only text: whatever a catalogue sends can not become a command. */
export function toBib({ type, fields }: Source, key: string) {
  const value = (k: string) => (k === 'doi' ? fields[k].replace(/[{}\\\s%#]/g, (c) => encodeURIComponent(c)) : fields[k].split(' and ').map((n) => (n.startsWith(ORG) ? `{${escape(show(n))}}` : escape(n))).join(' and '))
  return `@${type}{${key},\n${ORDER.filter((k) => fields[k]).map((k) => `  ${k} = {${value(k)}}`).join(',\n')}\n}`
}
export const show = (s = '') => s.replaceAll(ORG, '').replaceAll(INSIDE, '')
export const goodKey = (s: string) => /^[^\s,{}()\\%#"'=~]+$/.test(s)
/** A key like mueller2020, with a letter behind it when that one is taken. */
export function makeKey({ fields }: Source, taken: Set<string>) {
  const who = (fields.author || fields.editor || '').split(' and ').map((n) => (n.startsWith(ORG) ? `{${n}}` : n)).join(' and '), last = plain(people(who)[0]?.last ?? '')
  const word = (s: string) => fold(german(s)).replace(/[^a-z0-9]/g, '')
  const base = (word(last) || word(fields.title?.split(' ').find((w) => w.length > 3) ?? '') || 'quelle').slice(0, 30) + (fields.year ?? '')
  if (!taken.has(base)) return base
  for (let n = 0; ; n++) { const key = base + (n < 26 ? String.fromCharCode(97 + n) : `-${n}`); if (!taken.has(key)) return key }
}

export const bare = (doi = '') => doi.replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').replace(/\\(?=[_&%#])/g, '').toLowerCase().trim()
export const simple = (s = '') => fold(plain(s)).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export interface Shelf { name: string; text: string }
/** The same work among the sources that are already there: the same number, or the same title from the same year. */
export function findSame({ fields }: Source, shelves: Shelf[]): { entry: BibEntry; where: string } | null {
  const doi = bare(fields.doi), isbn = isbn13(fields.isbn ?? ''), name = simple(fields.title)
  for (const { name: where, text: bib } of shelves) for (const entry of parseBib(bib)) {
    const f = entry.fields, when = f.year ?? /\d{4}/.exec(f.date ?? '')?.[0]
    if ((doi && bare(f.doi) === doi) || (isbn && (f.isbn ?? '').split(/[\s,;]+(?=97|\d{9})/).some((x) => isbn13(x) === isbn)) || (name && simple(f.title) === name && (!when || !fields.year || when === fields.year) && !(doi && bare(f.doi)))) return { entry, where }
  }
  return null
}
