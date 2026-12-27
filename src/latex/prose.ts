/**
 * Takes the running text out of LaTeX code for the grammar check, and brings what the check finds back to its place in the code.
 * Each letter of a piece knows where it comes from. Whatever is no text (formulas, commands, code) becomes a stand-in, a "hole":
 * the sentence around it stays whole, and nothing that is found because of a hole is ever shown.
 */
import type { FileEntry } from '../store'
import { ACCENTS, LETTERS } from './bib'
import { known, literalEnd } from './format'
import { ownIn, uncomment } from './project'
import { closeGroup, findEnd } from './scan'
import { DROP, FRAMES, list, SILENT } from './words'

export const LANGS = ['de-DE', 'de-AT', 'de-CH', 'en-US', 'en-GB'] as const
export type Lang = (typeof LANGS)[number]
export const isLang = (x: unknown): x is Lang => LANGS.some((l) => l === x)
/** After this long without a new text LanguageTool ends and gives its memory back. */
export const REST = 2 * 60_000

// ---- What comes from LanguageTool
/** `from` and `to` count letters of the text that was checked. `pattern` is everything the rule has looked at. */
export interface Found { from: number; to: number; pattern: [number, number]; rule: string; kind: 'word' | 'grammar' | 'style'; short: string; message: string; suggestions: string[] }
const STYLE = /^(STYLE|REDUNDANCY|PLAIN_ENGLISH|CREATIVE_WRITING|COLLOQUIALISMS|REPETITIONS_STYLE|REPETITIONS|GENDER_NEUTRALITY|WIKIPEDIA|ACADEMIC_WRITING|TEXT_ANALYSIS)$/
export function readAnswer(line: string): { id: number; found: Found[] } {
  const [id, ...rest] = line.split('\x1e')
  return { id: Number(id), found: rest.filter((x) => x !== '!').map((x) => {
    const [from, to, a, b, rule, type, category, short, message, all] = x.split('\x1f')
    return { from: Number(from), to: Number(to), pattern: [Number(a), Number(b)], rule, short, message, suggestions: all ? all.split('\x1d') : [], kind: type === 'word' ? 'word' : rule === 'GERMAN_WORD_REPEAT_RULE' ? 'grammar' : /^(style|locale-violation|register)$/.test(type) || STYLE.test(category) ? 'style' : 'grammar' }
  }) }
}

// ---- Languages
const NAMES: Record<string, Lang> = {
  german: 'de-DE', ngerman: 'de-DE', germanb: 'de-DE', austrian: 'de-AT', naustrian: 'de-AT', swissgerman: 'de-CH', nswissgerman: 'de-CH', swiss: 'de-CH',
  english: 'en-US', american: 'en-US', usenglish: 'en-US', USenglish: 'en-US', us: 'en-US', usmax: 'en-US', british: 'en-GB', UKenglish: 'en-GB', ukenglish: 'en-GB', uk: 'en-GB',
}
const named = (s: string): Lang | null => (Object.hasOwn(NAMES, s) ? NAMES[s] : null)
const parts = (s = '') => s.split(',').map((x) => x.trim()).filter(Boolean)
const OTHERS = /^(french|francais|acadian|canadien|italian|spanish|portuguese|portuges|brazil|brazilian|dutch|danish|swedish|norsk|nynorsk|norwegian|finnish|polish|czech|slovak|slovene|croatian|serbian|russian|ukrainian|bulgarian|greek|turkish|hungarian|magyar|romanian|latin|catalan|galician|basque|irish|welsh|estonian|latvian|lithuanian|icelandic|hebrew|arabic|japanese|chinese)$/
/** The language the document names itself. `null`: one that can not be checked. Nothing: it names none. */
export function languageOf(files: FileEntry[], root: FileEntry | undefined): Lang | null | undefined {
  for (const f of [root, ...files.filter((x) => x !== root && /\.(tex|sty|cls)$/i.test(x.name))]) {
    if (!f || f.data !== undefined) continue
    const s = uncomment(f.content), poly = /\\set(?:main|default)language\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}(?:\s*\[([^\]]*)\])?/.exec(s)
    if (poly) { const v = /variant\s*=\s*\{?(\w+)/.exec(poly[1] ?? poly[3] ?? '')?.[1]; return (v && named(v)) || named(poly[2].trim()) }
    const babel = /\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\])?\s*\{\s*babel\s*\}/.exec(s), provide = /\\babelprovide\s*\[[^\]]*\bmain\b[^\]]*\]\s*\{([^}]*)\}/.exec(s)
    if (provide) return named(provide[1].trim())
    if (!babel) continue
    const main = /(?:^|,)\s*main\s*=\s*\{?([\w-]+)/.exec(babel[1] ?? '')?.[1], global = parts(/\\documentclass\s*\[([^\]]*)\]/.exec(uncomment(root?.content ?? ''))?.[1])
    if (main) return named(main)
    for (const all of [parts(babel[1]), global]) { const one = all.findLast((x) => named(x) || OTHERS.test(x)); if (one) return named(one) }
  }
  return undefined
}

// ---- Tables of commands
/** What they are given is part of the sentence. */
const THROUGH = list('textbf textit emph textsl textsc textsf textrm textup textmd textnormal textlf underline uline uuline uwave sout xout hl so ul st mbox fbox framebox makebox text centerline leftline rightline MakeUppercase MakeLowercase MakeTextUppercase uppercase lowercase alert structure only uncover visible onslide')
/** They print nothing themselves. */
const QUIET = list('bfseries mdseries itshape slshape scshape upshape rmfamily sffamily ttfamily normalfont bf it rm sf tt sc sl em tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge centering raggedright raggedleft flushleft flushright noindent indent xspace protect relax leavevmode sloppy fussy allowbreak nobreak null strut nolinebreak nopagebreak frenchspacing nonfrenchspacing pause onehalfspacing doublespacing singlespacing footnotemark ignorespaces unskip begingroup endgroup bgroup egroup boldmath unboldmath makeatletter makeatother hline toprule midrule bottomrule endhead endfirsthead endfoot endlastfoot looseness phantomsection')
/** A sentence never goes on after them. */
const APART = list('par newline linebreak newpage pagebreak clearpage cleardoublepage maketitle tableofcontents listoffigures listoftables lstlistoflistings printbibliography printglossary printglossaries printindex printacronyms appendix frontmatter mainmatter backmatter bigskip medskip smallskip vfill vfil hfill hfil hrule hrulefill dotfill tabularnewline input include subfile subfileinclude InputIfFileExists vspace vskip addvspace bibliography item')
/** Their text stands on its own, and the paragraph ends in front of them. */
const HEADS = list('part chapter addchap section addsec subsection subsubsection paragraph subparagraph minisec title subtitle frametitle framesubtitle')
/** Their text stands on its own, somewhere outside of the sentence. The number says how many settings come first. */
const ASIDE: Record<string, number> = { footnote: 0, footnotetext: 0, sidenote: 0, marginpar: 0, marginnote: 0, thanks: 0, caption: 0, subcaption: 0, captionof: 1, captionabove: 0, captionbelow: 0 }
/** Neither they nor what they are given is text of the document. */
const GONE: Record<string, number> = { author: 1, date: 1, institute: 1, publishers: 1, email: 1, todo: 1, missingfigure: 1, newcommand: 2, column: 1, columnbreak: 0, vspace: 1, footcite: 1, footcites: 1, nocite: 1, footfullcite: 1, glsreset: 1, printbibheading: 0, pgfplotsset: 1, note: 1 }
const FORMULAS = list('equation align alignat flalign gather multline eqnarray math displaymath subequations dmath')
const TABLES = list('tabular tabularx tabulary xltabular longtable tblr longtblr tabbing supertabular')
const TITLED = list('block alertblock exampleblock frame')
const GLYPHS: Record<string, string> = { ...LETTERS, i: 'ı', j: 'ȷ', textendash: '–', textemdash: '—', slash: '/', dots: '…', ldots: '…', textellipsis: '…', textdegree: '°', degree: '°', texteuro: '€', euro: '€', EUR: '€', S: '§', P: '¶', copyright: '©', textcopyright: '©', pounds: '£', quad: ' ', qquad: ' ', enspace: ' ', enskip: ' ', space: ' ', thinspace: '\u00a0', nobreakspace: '\u00a0', textquotesingle: "'", flqq: '«', frqq: '»', glq: '‚', grq: '‘', lq: '‘', rq: '’' }
const BABEL: Record<string, string> = { a: 'ä', o: 'ö', u: 'ü', A: 'Ä', O: 'Ö', U: 'Ü', e: 'ë', i: 'ï', E: 'Ë', I: 'Ï', s: 'ß', z: 'ß', S: 'SS', Z: 'SZ', '=': '-', '~': '-', '<': '«', '>': '»', '-': '', '"': '', '|': '', '/': '/' }

// ---- Pieces
/** One text for the check. `from` and `to`: where each of its letters stands in the code. `loose`: single words of a table, only their spelling can be judged. */
export interface Piece { text: string; from: number[]; to: number[]; holes: [number, number][]; lang: Lang; loose: boolean }
interface Open extends Piece { soft: number; real: boolean; quote: boolean }
/** LanguageTool gets nothing longer than this at once, so that a result never takes long. */
const LONG = 4000

export function prose(s: string, files: FileEntry[], main: Lang): Piece[] {
  const own = known([s, ...files.filter((f) => f.data === undefined && /\.(tex|sty|cls|def)$/i.test(f.name)).map((f) => f.content)])
  const mine = new Map(files.flatMap((f) => ownIn(f)).map((o) => [`${o.env ? 'e' : 'c'}${o.name}`, o.args]))
  // Only with a German babel or polyglossia does "a mean an ä.
  const short = files.some((f) => f.data === undefined && /\.(tex|sty|cls)$/i.test(f.name) && /\\(usepackage|RequirePackage|documentclass|setmainlanguage|setdefaultlanguage|babelprovide)[^{}]*(\[[^\]]*(german|austrian)|\{(german|austrian))/.test(f.content))
  const out: Piece[] = [], ends = new Map<number, () => void>()
  let lang: Lang | null = main, loose = false
  const fresh = (): Open => ({ text: '', from: [], to: [], holes: [], lang: lang ?? main, loose, soft: -1, real: false, quote: false })
  let cur = fresh()

  const cut = (n: number) => { cur.text = cur.text.slice(0, n); cur.from.length = cur.to.length = n; cur.holes = cur.holes.filter((h) => h[0] < n) }
  /** A citation at the end of a sentence, or a footnote there, goes together with the space before it. */
  const settle = (next: string) => {
    if (cur.soft >= 0 && (!next || /[.,;:!?]/.test(next)) && cur.soft < cur.text.length) { cut(cur.soft); cur.holes.push([cur.soft, cur.soft]) }
    cur.soft = -1
  }
  const push = (text: string, from: number, to: number) => {
    for (const c of text.split('')) {
      if (/\s/.test(c)) {
        const n = cur.text.length
        if (!n) continue
        if (/\s/.test(cur.text[n - 1])) { cur.to[n - 1] = to; continue }
      } else settle(c)
      cur.text += c; cur.from.push(from); cur.to.push(to)
    }
  }
  const letters = (text: string, from: number, to: number) => { push(text, from, to); if (/\p{L}/u.test(text)) cur.real = true }
  const trimmed = () => cur.text.trimEnd().length
  /** `soft`: it can be left out at the end of a sentence. */
  const hole = (word: string, from: number, to: number, soft = false) => {
    const before = trimmed(), old = cur.soft
    const n = cur.text.length
    push(word, from, to)
    cur.holes.push([n, cur.text.length])
    if (soft && before && !/[([]$/.test(cur.text.slice(0, before))) cur.soft = old >= 0 && old < before ? old : before
  }
  const nothing = () => { if (cur.soft < 0 && /\s$/.test(cur.text)) cur.soft = trimmed() }
  const flush = () => {
    settle('')
    cut(trimmed())
    if (cur.real && lang) for (let p: Piece = { text: cur.text, from: cur.from, to: cur.to, holes: cur.holes, lang: cur.lang, loose: cur.loose }; ;) {
      if (p.text.length <= LONG * 1.5) { out.push(p); break }
      const stop = p.text.slice(LONG, LONG * 1.5).search(/(?<=[.!?]) /), n = stop >= 0 ? LONG + stop + 1 : p.text.lastIndexOf(' ', LONG) + 1 || LONG, at = p
      const part = (a: number, b: number): Piece => ({ ...at, text: at.text.slice(a, b), from: at.from.slice(a, b), to: at.to.slice(a, b), holes: at.holes.filter((h) => h[0] >= a && h[0] < b).map((h) => [h[0] - a, h[1] - a]) })
      out.push(part(0, n)); p = part(n, p.text.length)
    }
    cur = fresh()
  }
  /** Text that stands on its own. The sentence around it goes on afterwards. */
  const aside = (from: number, to: number) => {
    const outer = cur
    cur = fresh(); walk(from, to); flush()
    cur = outer
  }
  const speak = (name: string) => { const l = named(name.trim()); return l && l.slice(0, 2) === main.slice(0, 2) ? main : l }
  const within = (l: Lang | null, table: boolean, from: number, to: number) => {
    const old = [lang, loose] as const
    flush(); lang = l; loose = table; cur = fresh()
    walk(from, to); flush();
    [lang, loose] = old
    cur = fresh()
  }

  const blank = (i: number) => { const m = /[^\S\n]*(\n[^\S\n]*(?!\s*\n))?/y; m.lastIndex = i; return i + m.exec(s)![0].length }
  const options = (i: number) => { while (s[i] === '[') { const e = closeGroup(s, i, '[', ']'); if (e < 0) break; i = e } return i }
  const skip = (i: number, n: number) => {
    for (; n > 0; n--) {
      let k = options(i)
      if (s[k] !== '{') k = options(blank(k))
      if (s[k] === '{') { const e = closeGroup(s, k); if (e < 0) return i; i = e }
      else if (s[k] === '\\') i = k + (/\\([a-zA-Z@]+|.)/sy.exec(s.slice(k, k + 80))?.[0].length ?? 1)
      else return i
    }
    return i
  }
  /** Every argument that directly follows. */
  const all = (i: number) => { for (;;) { const k = options(i), e = s[k] === '{' ? closeGroup(s, k) : -1; if (e < 0) return k; i = e } }
  const quotes = (open: boolean) => (main === 'de-CH' && lang === main ? (open ? '«' : '»') : lang?.startsWith('de') ? (open ? '„' : '“') : open ? '“' : '”')
  const quote = (open: boolean, from: number, to: number) => { push(quotes(open), from, to); cur.quote = open }
  const formula = (from: number, to: number, inner: string) => hole(`X${/([.,;])[\s}]*$/.exec(inner.replace(/\\(label|tag)\*?\s*\{[^{}]*\}|\\(nonumber|notag|end\s*\{\w+\}|[,;!> ])/g, ''))?.[1] ?? ''}`, from, to)

  function walk(i: number, to: number) {
    while (i < to) {
      const c = s[i]
      if (ends.has(i)) { ends.get(i)!(); ends.delete(i); i++; continue }
      if (/\s/.test(c)) {
        const m = /\s+/y
        m.lastIndex = i
        const gap = m.exec(s)![0]
        if (/\n[^\S\n]*\n/.test(gap)) flush(); else if (gap[0] === '\u00a0' || gap[0] === '\u202f') push('\u00a0', i, i + gap.length); else push(' ', i, i + gap.length)
        i += gap.length
      }
      else if (c === '%') { const e = s.indexOf('\n', i); if (e < 0) return; i = e + 1; while (s[i] === ' ' || s[i] === '\t') i++; if (s[i] === '\n') flush() }
      else if (c === '\\') i = Math.max(i + 1, command(i, to))
      else if (c === '$') {
        const mark = s[i + 1] === '$' ? '$$' : '$'
        let e = i + mark.length
        while (e < to && !s.startsWith(mark, e)) e += s[e] === '\\' ? 2 : 1
        if (e < to && !/\n\s*\n/.test(s.slice(i, e))) { formula(i, e + mark.length, s.slice(i + mark.length, e)); i = e + mark.length } else { hole('X', i, i + 1); i++ }
      }
      else if (own.short.has(c) && s.indexOf(c, i + 1) > 0 && !s.slice(i, s.indexOf(c, i + 1)).includes('\n')) { const e = s.indexOf(c, i + 1) + 1; hole('X', i, e); i = e }
      else if (c === '{' || c === '}') i++
      else if (c === '~') { push('\u00a0', i, i + 1); i++ }
      else if (c === '&') { if (loose) flush(); else push(' ', i, i + 1); i++ }
      else if (short && c === '"' && s[i + 1] === '`') { quote(true, i, i + 2); i += 2 }
      else if (short && c === '"' && s[i + 1] === "'") { quote(false, i, i + 2); i += 2 }
      else if (short && c === '"' && Object.hasOwn(BABEL, s[i + 1] ?? '')) { letters(BABEL[s[i + 1]], i, i + 2); i += 2 }
      else if (s.startsWith('``', i)) { quote(!cur.quote || !lang?.startsWith('de'), i, i + 2); i += 2 }
      else if (s.startsWith("''", i)) { quote(false, i, i + 2); i += 2 }
      else if (s.startsWith(',,', i)) { quote(true, i, i + 2); i += 2 }
      else if (s.startsWith('<<', i) || s.startsWith('>>', i)) { push(c === '<' ? '«' : '»', i, i + 2); i += 2 }
      else if (c === '`') { push('‘', i, i + 1); i++ }
      else if (c === '-' && s[i + 1] === '-') { const n = s[i + 2] === '-' ? 3 : 2; push(n > 2 ? '—' : '–', i, i + n); i += n }
      else if (c === '\u00ad') i++
      else if (/\p{M}/u.test(s[i + 1] ?? '') && (c + s[i + 1]).normalize('NFC').length === 1) { letters((c + s[i + 1]).normalize('NFC'), i, i + 2); i += 2 }
      else { letters(c, i, i + 1); i++ }
    }
  }

  function command(i: number, to: number): number {
    const word = /\\([a-zA-Z@]+)(\*?)/y
    word.lastIndex = i
    const m = word.exec(s)
    if (!m) {
      const c = s[i + 1] ?? ''
      if (c === '(' || c === '[') { const e = s.indexOf(c === '(' ? '\\)' : '\\]', i); if (e < 0 || /\n\s*\n/.test(s.slice(i, e))) return i + 2; formula(i, e + 2, s.slice(i + 2, e)); return e + 2 }
      if (c === '\\') { flush(); return options(i + 2 + (s[i + 2] === '*' ? 1 : 0)) }
      if (/["'`^~=.]/.test(c)) return accent(i, i + 2, c)
      if (/[,;:!]/.test(c)) { if (c !== '!') push('\u00a0', i, i + 2); return i + 2 }
      if (/\s/.test(c)) { push(' ', i, i + 2); return i + 2 }
      if (/[&%$#_{}]/.test(c)) push(c, i, i + 2)
      return i + 2
    }
    const [text, name, star] = m
    let k = i + text.length
    const arg = blank(k), group = s[arg] === '{' ? closeGroup(s, arg) : -1
    if (name === 'begin') return begin(i, k, to)
    if (name === 'end') { flush(); return k + (/^\s*\{[^}\n]*\}/.exec(s.slice(k, k + 80))?.[0].length ?? 0) }
    if (own.inline.has(name)) {
      const e = literalEnd(s, name === 'verb' || name === 'Verb' ? i + 1 + name.length : k, name)
      if (name === 'href') return e < 0 ? k : e
      if (e < 0) { hole('X', i, k); return k }
      hole('X', i, e)
      return e
    }
    if (name === 'iffalse') { const e = s.indexOf('\\fi', k); return e < 0 ? s.length : e + 3 }
    if (/^[gex]?def$/.test(name)) { const e = s.indexOf('{', k), z = e < 0 ? -1 : closeGroup(s, e); return z < 0 ? k : z }
    if (name === 'let') return skip(blank(k), 2)
    if (HEADS.has(name) || Object.hasOwn(ASIDE, name)) {
      const head = HEADS.has(name)
      if (head) flush(); else nothing()
      k = skip(k, ASIDE[name] ?? 0)
      let from = blank(k)
      if (s[from] === '[') { const e = closeGroup(s, from, '[', ']'); if (e > 0) { aside(from + 1, e - 1); from = blank(e) } }
      const e = s[from] === '{' ? closeGroup(s, from) : -1
      if (e < 0) return k
      aside(from + 1, e - 1)
      return e
    }
    if (name === 'item') { flush(); k += /^<[^>\n]*>/.exec(s.slice(k, k + 40))?.[0].length ?? 0; if (s[k] !== '[') return k; const e = closeGroup(s, k, '[', ']'); if (e < 0) return k; aside(k + 1, e - 1); return e }
    if (name === 'selectlanguage' && group > 0) { flush(); lang = speak(s.slice(arg + 1, group - 1)); cur = fresh(); return group }
    if (name === 'foreignlanguage' && group > 0) {
      const from = blank(group), e = s[from] === '{' ? closeGroup(s, from) : -1, l = speak(s.slice(arg + 1, group - 1))
      if (e < 0) return group
      if (l === lang) return from
      hole('X', i, e)
      const old = lang
      lang = l; aside(from + 1, e - 1); lang = old
      return e
    }
    if (/^(enquote|textquote|blockquote)$/.test(name) && group > 0) { quote(true, i, arg + 1); ends.set(group - 1, () => quote(false, group - 1, group)); return arg + 1 }
    if (/^(glqq|grqq)$/.test(name)) { const e = name === 'glqq' ? blank(k) : k; quote(name === 'glqq', i, e); return e }
    if (/^[uvHcrk]$/.test(name)) return accent(i, k, name)
    if (Object.hasOwn(GLYPHS, name)) {
      const e = Object.hasOwn(LETTERS, name) || /^(.|flqq|glq|lq)$/.test(name) ? blank(k) : k
      letters(GLYPHS[name], i, s[e] === '{' && s[e + 1] === '}' ? e + 2 : e)
      return s[e] === '{' && s[e + 1] === '}' ? e + 2 : e
    }
    if (Object.hasOwn(GONE, name)) { nothing(); return options(skip(k, GONE[name])) }
    if (APART.has(name)) { flush(); return Object.hasOwn(DROP, name) ? options(skip(k, DROP[name])) : k }
    if (THROUGH.has(name)) { k += /^<[^>\n]*>/.exec(s.slice(k, k + 40))?.[0].length ?? 0; return options(k) }
    if (QUIET.has(name)) { nothing(); return k }
    if (/cite/i.test(name)) {
      let e = skip(k, 1)
      if (/cites$/i.test(name)) for (let n = skip(e, 1); n !== e; n = skip(e, 1)) e = n
      // Those that are a part of the sentence stay, the others can go.
      if (/^(textcite|citet|citeauthor|citeyear|citetitle|citealt|citealp)/i.test(name)) hole(/year/.test(name) ? '2020' : 'X', i, e); else hole('X', i, e, true)
      return e
    }
    if (/ref$/i.test(name) && name !== 'hyperref') { const e = skip(k, 1); hole(name === 'eqref' ? '(1)' : /^(page|sub)?ref$/.test(name) ? '1' : 'X', i, e); return e }
    if (name === 'hyperref') return options(k)
    if (/^(si|unit|ensuremath|num|ang)$/.test(name)) { const e = skip(k, 1); hole(name === 'num' || name === 'ang' ? '5' : 'X', i, e); return e }
    if (/^(SI|qty|SIrange|qtyrange|numrange)$/.test(name)) { const e = skip(k, name.endsWith('range') && name !== 'numrange' ? 3 : 2); hole('5 m', i, e); return e }
    if (!mine.has(`c${name}`) && Object.hasOwn(DROP, name)) { nothing(); if (name === 'cmidrule') k += /^\s*\([^)]*\)/.exec(s.slice(k, k + 40))?.[0].length ?? 0; return options(skip(k, DROP[name])) }
    const e = mine.get(`c${name}`) ? skip(k, mine.get(`c${name}`)!) : all(k)
    hole('X', i, e)
    return e
  }

  /** \"a, \"{a} and \v s are one letter. */
  function accent(i: number, k: number, mark: string): number {
    const m = /\s*(?:\{\s*(\\?[a-zA-Z])\s*\}|(\\?[a-zA-Z])(?![a-zA-Z]))|\s*([a-zA-Z])/y
    m.lastIndex = k
    const x = m.exec(s), c = (x?.[1] ?? x?.[2] ?? x?.[3] ?? '').replace('\\', '')
    if (!x || (/[a-zA-Z]/.test(mark) && x[3] && x[0] === x[3])) return k
    letters((c + ACCENTS[mark]).normalize('NFC'), i, k + x[0].length)
    return k + x[0].length
  }

  function begin(i: number, k: number, to: number): number {
    const head = /^\s*\{([^}\n]*)\}/.exec(s.slice(k, k + 80))
    if (!head) return k
    k += head[0].length
    const env = head[1].trim(), bare = env.replace(/\*$/, ''), stop = () => { const m = /\n[^\S\n]*\n/g; m.lastIndex = k; return m.exec(s)?.index ?? s.length }
    if (own.blocks.has(env)) { if (bare !== 'comment') flush(); return findEnd(s, k, env, true)?.[1] ?? s.length }
    if (FORMULAS.has(bare)) { const e = findEnd(s, k, env); if (!e) return stop(); formula(i, e[1], s.slice(k, e[0])); return e[1] }
    if (SILENT.has(bare)) { flush(); return findEnd(s, k, env)?.[1] ?? stop() }
    flush()
    const l = /^otherlanguage/.test(env) ? speak(/^\s*(?:\[[^\]]*\])?\s*\{([^}\n]*)\}/.exec(s.slice(k, k + 120))?.[1] ?? '') : named(env) ? speak(env) : lang
    k = options(skip(k, mine.get(`e${env}`) ?? FRAMES[env] ?? 0))
    if (l !== lang || TABLES.has(bare)) { const e = findEnd(s, k, env), z = Math.min(e?.[0] ?? to, to); within(l, loose || TABLES.has(bare), k, z); return e ? Math.min(e[1], to) : to }
    if (TITLED.has(env)) for (let e; s[k] === '{' && (e = closeGroup(s, k)) > 0; k = e) aside(k + 1, e - 1)
    // Settings of an environment nobody here knows.
    else if (!mine.has(`e${env}`)) { const e = s[k] === '{' && !Object.hasOwn(FRAMES, env) ? closeGroup(s, k) : -1; if (e > 0) k = all(k) }
    return k
  }

  const doc = /^(?:[^%\n]|\\%)*?\\begin\s*\{document\}/m.exec(s)
  if (doc || /^[^%\n]*\\documentclass/m.test(s)) {
    // Of what comes before the document only its title is text.
    const m = /\\\\|\\%|%[^\n]*|\\(?:title|subtitle)(?![a-zA-Z@])/g
    for (let x; (x = m.exec(s)) && (!doc || x.index < doc.index);) if (/title$/.test(x[0])) m.lastIndex = Math.max(m.lastIndex, command(x.index, s.length))
  }
  if (doc) { const from = doc.index + doc[0].length; walk(from, findEnd(s, from, 'document')?.[0] ?? s.length) }
  else if (!/^[^%\n]*\\documentclass/m.test(s)) walk(0, s.length)
  flush()
  return out
}

/** The languages a document really is written in. A sentence here and there in another one does not count: that language is only loaded for a moment. */
export function mainly(all: Piece[]): Lang[] {
  const size = (l: Lang) => all.reduce((n, p) => n + (p.lang === l ? p.text.length : 0), 0), total = all.reduce((n, p) => n + p.text.length, 0)
  return LANGS.filter((l) => size(l) > total / 10)
}
/** The best order to check them in: one language after the other, so that none is loaded twice; those only needed for a moment first, so that they are gone again when the large one comes. */
export function ordered(all: Piece[], keep: Lang[], head: number): Piece[] {
  const far = (p: Piece) => Math.min(Math.abs(p.from[0] - head), Math.abs(p.to[p.to.length - 1] - head)), near = [...all].sort((a, b) => far(a) - far(b)), langs = [...new Set(near.map((p) => p.lang))]
  return [...langs.filter((l) => !keep.includes(l)), ...langs.filter((l) => keep.includes(l))].flatMap((l) => near.filter((p) => p.lang === l))
}

// ---- Back into the code
/** One way to correct a place: what to write, counted from the start of the place in the code. */
export interface Fix { label: string; from: number; to: number; insert: string }
/** One finding in the code. `text`: what the reader sees there. `key`: this finding at this very sentence, for "Ignore". `by hand`: there are suggestions, but code stands in between. */
export interface Hit { from: number; to: number; rule: string; kind: Found['kind']; short: string; message: string; text: string; key: string; fixes: Fix[]; byHand: string[] }

const SPECIAL: Record<string, string> = { '%': '\\%', '&': '\\&', '#': '\\#', $: '\\$', _: '\\_', '{': '\\{', '}': '\\}', '\u00a0': '~', '\u202f': '\\,', '–': '--', '—': '---' }
/** Only what really changes is replaced, so commands around it stay. Nothing, when a command stands in the middle of it. */
function fix(p: Piece, f: Found, want: string): Omit<Fix, 'label'> | null {
  if (/[\\~^\n]/.test(want)) return null
  const old = p.text.slice(f.from, f.to)
  let a = 0, z = 0
  while (a < old.length && a < want.length && old[a] === want[a]) a++
  while (z < old.length - a && z < want.length - a && old[old.length - 1 - z] === want[want.length - 1 - z]) z++
  const from = f.from + a, to = f.to - z, insert = want.slice(a, want.length - z).replace(/[%&#$_{}\u00a0\u202f–—]/g, (c) => SPECIAL[c])
  if (from === to) { const at = from > f.from ? p.to[from - 1] : p.from[from]; return insert ? { from: at, to: at, insert } : null }
  if (p.holes.some((h) => h[0] < to && h[1] > from)) return null
  for (let k = from + 1; k < to; k++) if (p.from[k] !== p.to[k - 1] && p.from[k] !== p.from[k - 1]) return null
  // Half of one sign, like one S of "S, can not be exchanged.
  if ((from > 0 && p.from[from - 1] === p.from[from]) || (to < p.text.length && p.from[to] === p.from[to - 1])) return null
  return { from: p.from[from], to: p.to[to - 1], insert }
}

/** What of the findings is meant for the reader, with its place in the code. */
export function hits(p: Piece, found: Found[]): Hit[] {
  return found.flatMap((f) => {
    if (f.to <= f.from || f.to > p.text.length || (p.loose && f.kind !== 'word')) return []
    const [a, b] = [Math.min(f.from, f.pattern[0]), Math.max(f.to, f.pattern[1])]
    // A word next to a formula can be judged on its own, a sentence without what stands in the formula can not.
    if (p.holes.some((h) => (f.kind === 'word' ? h[0] < f.to && h[1] > f.from : h[0] <= b && h[1] >= a - 1))) return []
    // The start and the end of a piece are often not those of a sentence: items, headings, text around a formula.
    if ((f.rule === 'UPPERCASE_SENTENCE_START' && f.from === 0) || /PARAGRAPH_END|ENDE_ABSATZ/.test(f.rule)) return []
    const from = p.from[f.from], to = p.to[f.to - 1], text = p.text.slice(f.from, f.to), made = f.suggestions.map((label) => ({ label, x: fix(p, f, label) }))
    const fixes = made.flatMap(({ label, x }) => (x && x.from >= from && x.to <= to ? [{ label, from: x.from - from, to: x.to - from, insert: x.insert }] : []))
    return [{ from, to, rule: f.rule, kind: f.kind, short: f.short, message: f.message, text, fixes, byHand: fixes.length ? [] : f.suggestions, key: [f.rule, p.text.slice(Math.max(0, f.from - 25), f.from), text, p.text.slice(f.to, f.to + 25)].join('\t') }]
  })
}
