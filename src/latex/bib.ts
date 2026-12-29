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

export function parseBib(src: string): BibEntry[] {
  const out: BibEntry[] = []
  const re = /@(\w+)\s*\{/g
  for (let m; (m = re.exec(src));) {
    const from = re.lastIndex, end = closeGroup(src, from - 1)
    if (end < 0) break
    const type = m[1].toLowerCase(), body = src.slice(from, end - 1), raw = src.slice(m.index, end)
    re.lastIndex = end
    const comma = body.indexOf(',')
    if (comma < 0 || ['comment', 'string', 'preamble'].includes(type)) continue
    const fields: Record<string, string> = {}
    const f = /([\w-]+)\s*=\s*/g
    f.lastIndex = comma + 1
    for (let n; (n = f.exec(body));) {
      let i = f.lastIndex, v = ''
      if (body[i] === '{') {
        const e = closeGroup(body, i)
        if (e < 0) break
        v = body.slice(i + 1, e - 1); i = e
      } else if (body[i] === '"') {
        const e = body.indexOf('"', i + 1)
        if (e < 0) break
        v = body.slice(i + 1, e); i = e + 1
      } else {
        v = /^[^,\n]*/.exec(body.slice(i))![0]; i += v.length
      }
      fields[n[1].toLowerCase()] = v.replace(/\s+/g, ' ').trim()
      f.lastIndex = i
    }
    out.push({ key: body.slice(0, comma).trim(), type, fields, raw })
  }
  return out
}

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
