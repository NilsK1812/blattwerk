import katex from 'katex'
import { closeGroup, findEnd, splitTop } from './scan'
import { describe, parseBib, shortAuthor, year, type BibEntry } from './bib'
import { baseSize, pageLayout, spacing, splitOptions, UNIT, type Fancy, type Layout, type PageStyle } from './layout'
import type { FileEntry } from '../store'

export interface Note { file: string; line: number; msg: string; error?: boolean; raw?: string; /** What exactly is wrong in the line. */ spot?: { at: number; text: string } }
export interface Heading { level: number; text: string; file: string; line: number }
export interface Result { html: string; foot: string[]; page: Layout; notes: Note[]; outline: Heading[] }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const slug = (s: string) => 'l-' + encodeURIComponent(s).replace(/%/g, '_')
const noFootnotes = (html: string) => html.replace(/<sup class="fn"[\s\S]*?<\/sup>/g, '')
/** \hfill pushes the rest of its line to the right edge. */
const FILL = '<span class="hfill"></span>'
const NEWPAGE = '<div class="newpage"></div>', VFILL = '<div class="vfill"></div>'
const PAGE_NO = '<span class="pgno"></span>'
const isGerman = (l: string) => /^(n?german|n?austrian|naustrian|nswissgerman|swissgerman)$/.test(l.trim())
const fillLines = (html: string) => !html.includes(FILL) ? html : html.split(/(?<=<br>|<span class="gap"[^>]*><\/span>)/).map((l) => {
  if (!l.includes(FILL)) return l
  l = l.replace(/<br>$/, '')
  return `<span class="fill">${l.split(FILL).map((x) => `<span>${x}</span>`).join('')}</span>`
}).join('')
const plain = (html: string) => {
  const d = new DOMParser().parseFromString(noFootnotes(html), 'text/html')
  d.querySelectorAll('.katex-html').forEach((n) => n.remove())
  d.querySelectorAll('annotation').forEach((n) => n.remove())
  return (d.body.textContent ?? '').trim()
}

const LEVEL: Record<string, number> = { part: -1, chapter: 0, section: 1, subsection: 2, subsubsection: 3 }
const NAMES = ['chapter', 'section', 'subsection', 'subsubsection']
const TAGS: Record<string, string> = {
  textbf: 'b', textit: 'i', emph: 'em', textsl: 'i', underline: 'u', texttt: 'code', textsuperscript: 'sup', textsubscript: 'sub', sout: 's',
}
const SPANS: Record<string, string> = { textsc: 'sc', textsf: 'sf', textrm: 'roman', textnormal: 'roman', textmd: 'md', textup: 'up', uppercase: 'upper', MakeUppercase: 'upper' }
const SIZES = ['tiny', 'scriptsize', 'footnotesize', 'small', 'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge']
const SWITCHES: Record<string, string> = {
  bfseries: 'bf', bf: 'bf', itshape: 'it', it: 'it', em: 'it', ttfamily: 'tt', tt: 'tt', scshape: 'sc', sffamily: 'sf', rmfamily: 'roman', normalfont: 'roman', upshape: 'up', mdseries: 'md',
}
const TEX = '<span class="latex">T<sub>e</sub>X</span>', LATEX = '<span class="latex">L<sup>a</sup>T<sub>e</sub>X</span>', QUAD = '<span class="quad"></span>'
const SYMBOLS: Record<string, string> = {
  ldots: '…', dots: '…', textellipsis: '…', textbackslash: '\\', textasciitilde: '~', textasciicircum: '^', textendash: '–', textemdash: '—',
  textquoteright: '’', textquoteleft: '‘', textbar: '|', textless: '&lt;', textgreater: '&gt;', textbullet: '•', textdegree: '°', degree: '°',
  S: '§', P: '¶', copyright: '©', textcopyright: '©', textregistered: '®', texttrademark: '™', euro: '€', EUR: '€', texteuro: '€', pounds: '£',
  ss: 'ß', o: 'ø', O: 'Ø', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', l: 'ł', L: 'Ł', i: 'ı', dag: '†', ddag: '‡', checkmark: '✓',
  quad: QUAD, qquad: QUAD + QUAD, enspace: '&ensp;', thinspace: '&thinsp;', space: ' ', slash: '/',
  glqq: '„', grqq: '“', glq: '‚', grq: '‘', flqq: '«', frqq: '»', LaTeX: LATEX, TeX: TEX, LaTeXe: LATEX + ' 2ε',
}
const PUNCT: Record<string, string> = {
  '%': '%', '&': '&amp;', _: '_', '#': '#', $: '$', '{': '{', '}': '}', ' ': ' ', '\n': ' ', ',': '&thinsp;', ';': '&ensp;', ':': '&ensp;',
  '!': '', '/': '', '-': '&shy;', '@': '',
}
const ACCENTS: Record<string, string> = {
  '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307',
  c: '\u0327', v: '\u030c', u: '\u0306', H: '\u030b', r: '\u030a', k: '\u0328',
}
/** Commands that only affect the printed layout: how many arguments to skip. */
const SKIP: Record<string, number> = {}
const skip = (n: number, names: string) => names.split(' ').forEach((x) => { SKIP[x] = n })
skip(0, `indent raggedright frenchspacing sloppy protect relax null hfil
  makeatletter makeatother frontmatter mainmatter backmatter listoffigures listoftables FloatBarrier allowbreak linebreak nolinebreak nopagebreak columnbreak phantomsection leavevmode strut`.replace(/\s+/g, ' '))
skip(1, `RequirePackage documentclass hypersetup hspace bibliographystyle addbibresource graphicspath
  captionsetup lstset theoremstyle markright hyphenation ExecuteBibliographyOptions KOMAoptions setlist usetheme usecolortheme sisetup urlstyle institute`.replace(/\s+/g, ' '))
skip(2, 'addtolength addtocounter markboth DeclareLanguageMapping numberwithin counterwithin DefineBibliographyStrings DeclareFieldFormat setkomafont addtokomafont')
skip(3, 'addcontentsline crefname')
skip(4, 'titlespacing')
skip(5, 'titleformat')

const MATH = new Set(['equation', 'align', 'gather', 'multline', 'eqnarray', 'displaymath', 'math', 'flalign', 'alignat'])
const VERBATIM = new Set(['verbatim', 'lstlisting', 'minted', 'Verbatim', 'alltt', 'comment'])
/** Environments that change nothing visible here, with the number of arguments to skip. */
const TRANSPARENT: Record<string, number> = {
  titlepage: 0, landscape: 0, spacing: 1, multicols: 1, small: 0, footnotesize: 0, large: 0, appendices: 0, sloppypar: 0, singlespace: 0, onehalfspace: 0, doublespace: 0,
  block: 1, columns: 0, column: 1, threeparttable: 0, adjustbox: 1, subequations: 0,
}
const THEOREMS = { theorem: 'Theorem', lemma: 'Lemma', corollary: 'Corollary', proposition: 'Proposition', definition: 'Definition', remark: 'Remark', example: 'Example' }

interface Macro { args: number; opt?: string; body: string }
/** What a closing brace has to restore. */
interface Group { open: number; align: string; size: number; stretch: number; at: number }

class Ctx {
  notes: Note[] = []
  outline: Heading[] = []
  toc: { level: number; html: string; id: string }[] = []
  labels = new Map<string, { num: string; kind: string }>()
  macros = new Map<string, Macro>()
  theorems = new Map<string, string>(Object.entries(THEOREMS))
  count: Record<string, number> = {}
  meta: Record<string, string> = {}
  foot: string[] = []
  cited: string[] = []
  /** Keys defined by a hand-written bibliography instead of a .bib file. */
  manual = new Set<string>()
  last = { num: '', kind: 'Section', id: '' }
  appendix = false
  depth = 0
  /** Total expansions and inclusions, so commands that repeat themselves can never freeze the page. */
  steps = 0
  bibDone = false
  quiet = false
  chapters = false
  authorYear = false
  german = false
  /** False while the lines before \begin{document} are read. */
  body = false
  cls = 'article'
  opts: Record<string, string> = {}
  fonts: 'cm' | 'ec' = 'cm'
  geo: Record<string, string> | null = null
  base = 10
  stretch = 1
  indent: number | undefined
  parskip = 0
  style: PageStyle = 'plain'
  fancy: Fancy = { hl: '', hc: '', hr: '', fl: '', fc: '\\thepage', fr: '', rule: true, footRule: false }
  colors = new Map<string, string>()
  tocDepth = 3
  bib = new Map<string, BibEntry>()
  constructor(public files: FileEntry[], public prev?: Ctx) {}
  next(k: string) { return (this.count[k] = (this.count[k] ?? 0) + 1) }
  word(en: string, de: string) { return this.german ? de : en }
  /** A LaTeX length in pixels, or undefined when it can’t be read. */
  len(raw: string): number | undefined {
    const m = /^\s*([+-]?[\d.,]*)\s*(\\[a-zA-Z]+|[a-z]{2})/.exec(raw)
    if (!m) return /^\s*0+\s*$/.test(raw) ? 0 : undefined
    const n = m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : Number(m[1].replace(',', '.')), pt = UNIT.pt, lead = this.base * 1.2 * pt
    const by: Record<string, number> = { em: this.base * pt, ex: this.base * 0.43 * pt, '\\baselineskip': lead * this.stretch, '\\parindent': 15 * pt, '\\parskip': this.parskip, '\\bigskipamount': 12 * pt, '\\medskipamount': 6 * pt, '\\smallskipamount': 3 * pt }
    const page = () => { const p = this.layout(); return { '\\textwidth': p.w - p.left - p.right, '\\linewidth': p.w - p.left - p.right, '\\columnwidth': p.w - p.left - p.right, '\\textheight': p.h - p.top - p.bottom, '\\paperwidth': p.w, '\\paperheight': p.h }[m[2]] }
    const unit = UNIT[m[2]] ?? by[m[2]] ?? (m[2].startsWith('\\') ? page() : undefined)
    return unit === undefined || Number.isNaN(n) ? undefined : Math.max(-4000, Math.min(4000, n * unit))
  }
  layout() { return pageLayout(this.cls, this.opts, this.geo, this.fonts, (x) => (x.includes('\\') ? undefined : this.len(x))) }
  mathMacros() {
    const m: Record<string, string> = {}
    this.macros.forEach((v, k) => { if (v.opt === undefined) m['\\' + k] = v.body })
    return m
  }
}

class Parser {
  pos = 0
  blocks: string[] = []
  cur = ''
  has = false
  open: string[] = []
  align = ''
  start = 1
  /** Index into the type sizes, 5 is \normalsize */
  size = 5
  stretch: number
  groups: Group[] = []
  /** Why the next paragraph is not indented: it follows a heading, or continues after a list or formula. */
  flush0: '' | 'head' | 'env' = ''
  after = ''
  private newlines: number[] | null = null

  constructor(private c: Ctx, private src: string, private file: string, private line0 = 1, private fixed = false) { this.stretch = c.stretch }

  line(at = this.pos) {
    if (this.fixed) return this.line0
    if (!this.newlines) {
      this.newlines = []
      for (let i = this.src.indexOf('\n'); i >= 0; i = this.src.indexOf('\n', i + 1)) this.newlines.push(i)
    }
    let lo = 0, hi = this.newlines.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.newlines[mid] < at) lo = mid + 1; else hi = mid }
    return this.line0 + lo
  }
  where(at: number) { return `data-line="${this.line(at)}" data-file="${esc(this.file)}"` }
  note(msg: string, at = this.pos) {
    if (!this.c.quiet && !this.c.notes.some((n) => n.msg === msg)) this.c.notes.push({ file: this.file, line: this.line(at), msg })
  }

  sub(text: string, at = this.pos) { return new Parser(this.c, text, this.file, this.line(at), this.fixed) }
  inline(text: string, at = this.pos) {
    const p = this.sub(text, at).run()
    if (!p.blocks.length) return p.cur
    p.flush()
    return p.blocks.join(' ').replace(/<\/?(p|div)\b[^>]*>/g, '')
  }
  /** A parser for the inside of an environment: size, spacing and font go on, alignment too. */
  inside(text: string, at = this.pos) {
    const p = this.sub(text, at)
    p.open = [...this.open]
    p.cur = p.open.join('')
    p.align = this.align
    p.size = this.size
    p.stretch = this.stretch
    return p
  }
  block(text: string, at = this.pos) {
    const p = this.inside(text, at)
    p.flush0 = 'head'
    p.run().flush()
    return p.blocks.join('\n')
  }
  /** Classes and style that carry size and line spacing to a block. */
  look(...names: (string | false | undefined)[]) {
    const cls = [...names, this.size !== 5 && `z${this.size} lh${this.size}`].filter(Boolean).join(' ')
    return `${cls && ` class="${cls}"`}${this.stretch !== this.c.stretch ? ` style="--st:${this.stretch}"` : ''}`
  }

  add(html: string) {
    if (!html) return
    this.cur += html
    if (/\S/.test(html)) this.has = true
  }
  flush() {
    let keep = ''
    if (this.has) {
      const cls = this.look(this.align, !this.align && !this.flush0 && this.c.indent !== 0 && 'in')
      this.blocks.push(`<p data-line="${this.start}" data-file="${esc(this.file)}"${cls}>${fillLines(this.cur.trim() + '</span>'.repeat(this.open.length))}</p>`)
      this.flush0 = ''
    } else keep = (this.cur.match(/<a id="[^"]*"><\/a>/g) ?? []).join('')
    if (this.after) { this.blocks.push(this.after); this.after = '' }
    this.cur = this.open.join('') + keep
    this.has = false
  }
  push(html: string) { this.flush(); this.blocks.push(html); this.flush0 = 'env' }
  /** Vertical space: at once between paragraphs, after the paragraph when typed inside one. */
  space(html: string) { if (this.has) this.after += html; else { const was = this.flush0; this.push(html); this.flush0 = was } }
  vskip(px: number, star = false) { this.space(`<div class="vs${star ? ' star' : ''}" style="${px < 0 ? 'margin-top' : 'height'}:${px.toFixed(1)}px"></div>`) }
  switchTo(tag: string) { this.open.push(tag); this.cur += tag }
  setSize(n: number) { this.size = n; this.switchTo(`<span class="z${n}">`) }
  setStretch(v: number) { if (v > 0.3 && v < 6) { this.stretch = v; if (!this.c.body) this.c.stretch = v } }
  leave() {
    const g = this.groups.pop()!
    this.cur += '</span>'.repeat(Math.max(0, this.open.length - g.open))
    this.open.length = Math.min(this.open.length, g.open)
    this.align = g.align; this.size = g.size; this.stretch = g.stretch
  }

  arg(): string {
    const s = this.src, save = this.pos
    while (/\s/.test(s[this.pos] ?? '')) this.pos++
    if (s[this.pos] === '{') {
      const e = closeGroup(s, this.pos), from = this.pos + 1
      if (e < 0) { this.note('A { is never closed', this.pos); this.pos = s.length; return s.slice(from) }
      this.pos = e
      return s.slice(from, e - 1)
    }
    if (this.pos >= s.length || /\n\s*\n/.test(s.slice(save, this.pos))) { this.pos = save; return '' }
    const t = /^\\([a-zA-Z]+|[^])/.exec(s.slice(this.pos, this.pos + 40))?.[0] ?? s[this.pos]
    this.pos += t.length
    return t
  }
  opt(): string | undefined {
    const m = /^[ \t]*\n?[ \t]*\[/.exec(this.src.slice(this.pos, this.pos + 80))
    if (!m) return
    const at = this.pos + m[0].length - 1, e = closeGroup(this.src, at, '[', ']')
    if (e < 0) return
    this.pos = e
    return this.src.slice(at + 1, e - 1)
  }
  star() {
    if (this.src[this.pos] !== '*') return false
    this.pos++
    return true
  }

  run(): this {
    this.start = this.line(0)
    this.loop()
    while (this.groups.length) { this.note('A { is never closed', this.groups.at(-1)!.at); this.leave() }
    if (this.open.length && !this.blocks.length) { this.cur += '</span>'.repeat(this.open.length); this.open = [] }
    return this
  }
  private loop() {
    const s = this.src
    while (this.pos < s.length) {
      const c = s[this.pos]
      if (!this.has && /\S/.test(c)) this.start = this.line()
      if (c === '\\') this.command()
      else if (c === '%') this.comment()
      else if (c === '\n') this.newline()
      else if (c === '{') {
        this.groups.push({ open: this.open.length, align: this.align, size: this.size, stretch: this.stretch, at: this.pos++ })
      } else if (c === '}') {
        if (this.groups.length) this.leave()
        else this.note('A } has no matching {')
        this.pos++
      }
      else if (c === '$') this.dollar()
      else if (c === '~') { this.add('&nbsp;'); this.pos++ }
      else if (c === '&') { this.note('A & outside a table: write \\& to show the character'); this.add('&amp;'); this.pos++ }
      else {
        const m = /[\\%\n{}$~&]/.exec(s.slice(this.pos))
        const text = m ? s.slice(this.pos, this.pos + m.index) : s.slice(this.pos)
        this.pos += text.length
        const german = this.c.german ? text.replace(/"`/g, '„').replace(/"'/g, '“').replace(/"[=~]/g, '-').replace(/"[-|]/g, '\u00ad') : text
        this.add(esc(german).replace(/&quot;/g, '”').replace(/---/g, '—').replace(/--/g, '–').replace(/``/g, '“').replace(/''/g, '”').replace(/`/g, '‘').replace(/'/g, '’'))
      }
    }
  }
  /** The end of a paragraph. */
  par() { this.flush(); if (this.flush0 === 'env') this.flush0 = '' }
  comment() {
    const s = this.src
    while (this.pos < s.length && s[this.pos] !== '\n') this.pos++
    this.pos++
    while (s[this.pos] === ' ' || s[this.pos] === '\t') this.pos++
    if (s[this.pos] === '\n') this.par()
  }
  newline() {
    const m = /^\n[ \t]*(\n\s*)?/.exec(this.src.slice(this.pos))!
    this.pos += m[0].length
    if (m[1] !== undefined) this.par()
    else this.cur += '\n'
  }

  math(tex: string, display: boolean, at: number) {
    try {
      return katex.renderToString(tex, { displayMode: display, macros: this.c.mathMacros(), trust: false, strict: false, throwOnError: true })
    } catch (e) {
      const why = (e as Error).message.replace(/^KaTeX parse error:\s*/, '').replace(/[\u0332\u0333]/g, '')
      this.note(`Formula: ${why.slice(0, 140)}`, at)
      return `<code class="bad">${esc(tex)}</code>`
    }
  }
  formula(tex: string, display: boolean, at: number) {
    const h = this.math(tex, display, at)
    if (display) this.push(`<div class="eq" ${this.where(at)}>${h}</div>`)
    else this.add(h)
  }
  dollar() {
    const s = this.src, at = this.pos, two = s[at + 1] === '$', from = at + (two ? 2 : 1)
    let e = from
    while (e < s.length && !(s[e] === '$' && (!two || s[e + 1] === '$'))) e += s[e] === '\\' ? 2 : 1
    if (e >= s.length) { this.note('A $ is never closed'); this.add('$'); this.pos++; return }
    this.pos = e + (two ? 2 : 1)
    this.formula(s.slice(from, e), two, at)
  }

  label(key: string) {
    this.c.labels.set(key, { num: this.c.last.num, kind: this.c.last.kind })
    return `<a id="${slug(key)}"></a>`
  }
  footnote(body: string, plainText = false) {
    const c = this.c, n = c.foot.push('')
    c.foot[n - 1] = plainText ? this.inline(body).replace(/^\((.*)\)$/, '$1.') : this.inline(body)
    return `<sup class="fn" data-n="${n}" id="fr${n}"><a href="#fn${n}" data-jump>${n}</a></sup>`
  }
  pageRef(raw: string) {
    const key = raw.trim()
    if (key === 'LastPage') return '<span class="pgs"></span>'
    if (!(this.c.prev ?? this.c).labels.has(key)) return this.ref(raw)
    return `<a class="pg" href="#${slug(key)}" data-jump data-of="${slug(key)}"></a>`
  }
  ref(raw: string, named = false) {
    const key = raw.trim(), l = (this.c.prev ?? this.c).labels.get(key)
    if (!l) { this.note(`Nothing is labelled “${key}”`); return '<b>??</b>' }
    return `<a href="#${slug(key)}" data-jump>${named ? `${l.kind}&nbsp;` : ''}${l.num || '•'}</a>`
  }
  cite(cmd: string) {
    this.star()
    if (cmd === 'footcite') {
      const from = this.pos
      this.opt(); this.opt(); this.arg()
      return this.footnote('\\parencite' + this.src.slice(from, this.pos), true)
    }
    const c = this.c, a = this.opt(), b = this.opt()
    const pre = b === undefined ? '' : a ?? '', post = b ?? a ?? ''
    const keys = this.arg().split(',').map((k) => k.trim()).filter(Boolean)
    const textual = cmd === 'citet' || cmd === 'textcite' || cmd === 'citeauthor'
    const tail = post ? `, ${this.inline(post)}` : ''
    const items = keys.map((k) => {
      const e = c.bib.get(k)
      if (!e && !c.manual.has(k)) { this.note(`No source has the key “${k}”`); return '<b>?</b>' }
      if (!c.cited.includes(k)) c.cited.push(k)
      const link = (t: string) => `<a href="#${slug('bib:' + k)}" data-jump>${t}</a>`
      const num = (c.prev?.cited ?? c.cited).indexOf(k) + 1 || '?'
      if (!e) return link(String(num))
      const who = this.inline(shortAuthor(e))
      if (cmd === 'citeauthor') return link(who)
      if (cmd === 'citeyear') return link(year(e))
      if (c.authorYear) return link(textual ? `${who} (${year(e)}${tail})` : `${who}, ${year(e)}`)
      return link(textual ? `${who} [${num}${tail}]` : String(num))
    })
    if (textual || cmd === 'citeyear') return items.join(', ')
    const body = `${pre ? this.inline(pre) + ' ' : ''}${items.join(c.authorYear ? '; ' : ', ')}${tail}`
    return c.authorYear ? `(${body})` : `[${body}]`
  }

  heading(cmd: string, at: number) {
    const c = this.c, star = this.star(), level = LEVEL[cmd], top = c.chapters ? 0 : 1
    this.opt()
    const html = this.inline(this.arg())
    let num = ''
    if (!star && level === -1) num = String(c.next('part'))
    else if (!star && !(level === 3 && c.chapters)) {
      c.next(cmd)
      NAMES.slice(level + 1).forEach((n) => { c.count[n] = 0 })
      if (level === 0) ['equation', 'figure', 'table'].forEach((k) => { c.count[k] = 0 })
      const nums = NAMES.slice(Math.min(top, level), level + 1).map((n) => String(c.count[n] ?? 0))
      if (c.appendix) nums[0] = String.fromCharCode(64 + Number(nums[0]))
      num = nums.join('.')
    }
    const id = `h-${c.outline.length}`, depth = Math.max(1, level - top + 1)
    c.last = { num, id, kind: level === 0 ? c.word('Chapter', 'Kapitel') : c.word('Section', 'Abschnitt') }
    c.outline.push({ level: depth, text: plain(html), file: this.file, line: this.line(at) })
    if (!star && depth <= c.tocDepth) c.toc.push({ level: depth, id, html: `<span class="n">${num}</span>${noFootnotes(html)}` })
    const lead = level === 0 && num && !c.cls.startsWith('scr') ? `<span class="chap">${c.appendix ? c.word('Appendix', 'Anhang') : c.word('Chapter', 'Kapitel')} ${num}</span>` : num ? `<span class="n">${num}</span>` : ''
    const h = Math.min(6, depth + 1)
    if (level <= 0) this.push(NEWPAGE)
    this.push(`<h${h} id="${id}" class="h-${cmd}" ${this.where(at)}>${lead}${html}</h${h}>`)
    this.flush0 = 'head'
  }

  define(cmd: string) {
    this.star()
    const name = this.arg().replace(/^\\/, '').trim()
    let args = 0, opt: string | undefined
    if (cmd === 'def') {
      const m = /^(?:#\d)*/.exec(this.src.slice(this.pos))![0]
      args = m.length / 2
      this.pos += m.length
    } else if (cmd !== 'DeclareMathOperator') { args = Number(this.opt() ?? 0) || 0; opt = this.opt() }
    const body = this.arg()
    this.c.macros.set(name, { args, opt, body: cmd === 'DeclareMathOperator' ? `\\operatorname{${body}}` : body })
  }
  expand(m: Macro, name: string) {
    if (this.c.depth > 40 || ++this.c.steps > 20000) return this.note(`\\${name} refers to itself`)
    const args: string[] = []
    if (m.opt !== undefined) args.push(this.opt() ?? m.opt)
    while (args.length < m.args) args.push(this.arg())
    const text = m.body.replace(/#(\d)/g, (_, d) => args[Number(d) - 1] ?? '')
    this.c.depth++
    // The text runs through this same parser, so font changes inside a command last as long as they should.
    const back = [this.src, this.pos, this.newlines, this.line0, this.fixed] as const, line = this.line(), deep = this.groups.length
    this.src = text; this.pos = 0; this.newlines = null; this.line0 = line; this.fixed = true
    this.loop()
    while (this.groups.length > deep) this.leave()
    ;[this.src, this.pos, this.newlines, this.line0, this.fixed] = back
    this.c.depth--
  }
  accent(mark: string) {
    const a = this.arg().replace(/^\\([ij])$/, '$1')
    this.add(esc((a.slice(0, 1) + mark).normalize('NFC') + a.slice(1)))
  }

  command() {
    const s = this.src, at = this.pos, c = this.c
    const m = /^\\([a-zA-Z]+)[ \t]*/.exec(s.slice(at, at + 60))
    if (!m) return this.symbol(s[at + 1] ?? '', at)
    const cmd = m[1]
    this.pos += m[0].length
    const user = c.macros.get(cmd)
    if (user) return this.expand(user, cmd)
    if (cmd === 'begin') return this.env(this.arg(), at)
    if (cmd === 'end') { const n = this.arg(); return this.note(`\\end{${n}} has no matching \\begin{${n}}`, at) }
    if (Object.hasOwn(LEVEL, cmd)) return this.heading(cmd, at)
    if (Object.hasOwn(TAGS, cmd)) return this.add(`<${TAGS[cmd]}>${this.inline(this.arg())}</${TAGS[cmd]}>`)
    if (Object.hasOwn(SPANS, cmd)) return this.add(`<span class="${SPANS[cmd]}">${this.inline(this.arg())}</span>`)
    const size = SIZES.indexOf(cmd) + 1
    if (size) return this.setSize(size)
    if (Object.hasOwn(SWITCHES, cmd)) return this.switchTo(`<span class="${SWITCHES[cmd]}">`)
    if (Object.hasOwn(SYMBOLS, cmd)) { if (s.startsWith('{}', this.pos)) this.pos += 2; return this.add(SYMBOLS[cmd]) }
    if (cmd.length === 1 && Object.hasOwn(ACCENTS, cmd)) return this.accent(ACCENTS[cmd])
    if (/^(cite|citep|citet|parencite|textcite|autocite|footcite|citeauthor|citeyear)$/.test(cmd)) return this.add(this.cite(cmd))
    if (Object.hasOwn(SKIP, cmd)) {
      this.star()
      if (SKIP[cmd]) { this.opt(); for (let i = 0; i < SKIP[cmd]; i++) this.arg(); this.opt() }
      return
    }
    const color = (v: string) => c.colors.get(v.trim()) ?? (/^[a-z]+$/i.test(v) ? v : 'inherit')
    const mark = (data: string) => { if (c.body) this.space(`<div class="mark" ${data}></div>`) }
    switch (cmd) {
      case 'centering': this.align = 'center'; return
      case 'raggedleft': this.align = 'right'; return
      case 'noindent': if (!this.has) this.flush0 = 'head'; return
      case 'smallskip': return this.vskip(3 * UNIT.pt)
      case 'medskip': return this.vskip(6 * UNIT.pt)
      case 'bigskip': return this.vskip(12 * UNIT.pt)
      case 'vspace': { const star = this.star(), px = c.len(this.arg()); if (px) this.vskip(px, star); return }
      case 'vfill': case 'vfil': return this.space(VFILL)
      case 'setstretch': case 'linespread': return this.setStretch(Number(this.arg()))
      case 'onehalfspacing': case 'doublespacing': case 'singlespacing': return this.setStretch(spacing(cmd, c.base))
      case 'usepackage': {
        const o = splitOptions(this.opt()), names = this.arg().split(',').map((x) => x.trim())
        if (names.includes('geometry')) c.geo = { ...c.geo, ...o }
        if (names.includes('parskip')) { c.indent = 0; c.parskip = c.base * 0.6 * UNIT.pt }
        if (names.includes('setspace')) for (const k of ['onehalfspacing', 'doublespacing']) if (k in o) this.setStretch(spacing(k, c.base))
        this.opt()
        return
      }
      case 'geometry': c.geo = { ...c.geo, ...splitOptions(this.arg()) }; return
      case 'setlength': {
        const name = this.arg().replace('\\', '').trim(), px = c.len(this.arg())
        if (px === undefined) return
        if (name === 'parindent') c.indent = px
        if (name === 'parskip') c.parskip = px
        return
      }
      case 'setcounter': {
        const name = this.arg().trim(), n = Number(this.arg())
        if (name === 'page') mark(`data-page="${n | 0}"`)
        else if (name === 'tocdepth') c.tocDepth = n + (c.chapters ? 1 : 0)
        else c.count[name] = n
        return
      }
      case 'pagestyle': { const v = this.arg().trim(), st: PageStyle = v === 'empty' ? 'empty' : v === 'fancy' ? 'fancy' : 'plain'; if (c.body) mark(`data-style="${st}"`); else c.style = st; return }
      case 'thispagestyle': return mark(`data-this="${this.arg().trim() === 'empty' ? 'empty' : 'plain'}"`)
      case 'pagenumbering': return mark(`data-num="${esc(this.arg().trim())}"`)
      case 'thepage': return this.add(PAGE_NO)
      case 'leftmark': case 'rightmark': return this.add('<span class="pgmark"></span>')
      case 'fancyhf': case 'fancyhead': case 'fancyfoot': {
        const o = (this.opt() ?? '').toUpperCase(), text = this.arg(), f = c.fancy, at = /[LCR]/.test(o) ? ['l', 'c', 'r'].filter((x) => o.includes(x.toUpperCase())) : ['l', 'c', 'r']
        for (const part of cmd === 'fancyhead' ? 'h' : cmd === 'fancyfoot' ? 'f' : /[HF]/.test(o) ? o.toLowerCase().replace(/[^hf]/g, '') : 'hf') for (const x of at) f[(part + x) as 'hl'] = text
        return
      }
      case 'lhead': case 'chead': case 'rhead': case 'lfoot': case 'cfoot': case 'rfoot': this.opt(); c.fancy[(cmd[1] + cmd[0]) as 'hl'] = this.arg(); return
      case 'selectlanguage': c.german = isGerman(this.arg()); return
      case 'foreignlanguage': this.arg(); return this.add(this.inline(this.arg()))
      case 'definecolor': {
        const name = this.arg().trim(), model = this.arg().trim(), v = this.arg().split(',').map(Number), hex = this.src.slice(0, this.pos).match(/\{([\da-fA-F]{6})\}\s*$/)?.[1]
        if (model === 'HTML' && hex) c.colors.set(name, '#' + hex)
        else if (/^rgb$/i.test(model) && v.length === 3 && v.every((x) => x >= 0)) c.colors.set(name, `rgb(${v.map((x) => Math.round(model === 'RGB' ? x : x * 255)).join(' ')})`)
        else if (model === 'gray' && v[0] >= 0) c.colors.set(name, `rgb(${Math.round(v[0] * 255)} ${Math.round(v[0] * 255)} ${Math.round(v[0] * 255)})`)
        return
      }
      case 'newcommand': case 'renewcommand': case 'providecommand': case 'def': case 'DeclareMathOperator': return this.define(cmd)
      case 'newtheorem': { this.star(); const n = this.arg(); this.opt(); c.theorems.set(n, this.arg()); this.opt(); return }
      case 'title': case 'author': case 'date': case 'subtitle': case 'signature': case 'address': this.opt(); c.meta[cmd] = this.arg(); return
      case 'and': return this.add(QUAD)
      case 'thanks': this.arg(); return
      case 'today': return this.add(new Date().toLocaleDateString(c.german ? 'de' : 'en', { dateStyle: 'long' }))
      case 'maketitle': {
        const part = (k: string, d = '') => { const h = this.inline(c.meta[k] ?? d); return h.trim() ? `<div class="${k}">${h}</div>` : '' }
        const own = 'titlepage' in c.opts ? !/^(false|no|off|firstiscover)$/.test(c.opts.titlepage) : c.chapters && !('notitlepage' in c.opts)
        const head = `<header class="title"><h1>${this.inline(c.meta.title ?? '')}</h1>${part('subtitle')}${part('author')}${part('date', '\\today')}</header>`
        if (own) { this.push(NEWPAGE); this.blocks.push('<div class="mark" data-this="empty"></div>', VFILL, head, VFILL, '<div class="newpage" data-reset></div>') } else this.push(head)
        return
      }
      case 'tableofcontents':
        if (c.chapters) this.push(NEWPAGE)
        this.push(`<h2 class="${c.chapters ? 'h-chapter' : 'h-section'}">${c.word('Contents', 'Inhaltsverzeichnis')}</h2>`)
        return this.push(`<nav class="toc">${(c.prev?.toc ?? []).map((t) => `<a class="t${t.level}" href="#${t.id}" data-jump><span class="tt-text">${t.html}</span><span class="lead"></span><span class="pg" data-of="${t.id}"></span></a>`).join('')}</nav>`)
      case 'appendix': c.appendix = true; c.count[c.chapters ? 'chapter' : 'section'] = 0; return
      case 'par': return this.par()
      case 'newline': return this.add('<br>')
      case 'newpage': case 'clearpage': case 'cleardoublepage': case 'pagebreak': this.opt(); this.push(cmd.startsWith('clear') ? '<div class="newpage" data-clear></div>' : NEWPAGE); this.flush0 = ''; return
      case 'hrule': case 'hrulefill': return this.push('<hr>')
      case 'rule': {
        this.opt()
        const w = this.arg(), rel = /^\s*([\d.]*)\s*\\(text|line|column)width/.exec(w), px = c.len(w) ?? 0, h = Math.max(0.6, Math.min(400, c.len(this.arg()) ?? 0.6))
        return this.add(`<span class="rule" style="width:${rel ? `${Math.min(100, Number(rel[1] || 1) * 100)}%` : `${Math.max(0, px).toFixed(1)}px`};height:${h.toFixed(1)}px"></span>`)
      }
      case 'hfill': return this.add(FILL)
      case 'label': this.cur += this.label(this.arg().trim()); return
      case 'pageref': return this.add(this.pageRef(this.arg()))
      case 'ref': case 'nameref': return this.add(this.ref(this.arg()))
      case 'eqref': return this.add(`(${this.ref(this.arg())})`)
      case 'autoref': case 'cref': case 'Cref': case 'vref': return this.add(this.arg().split(',').map((k) => this.ref(k, true)).join(', '))
      case 'nocite':
        this.arg().split(',').map((k) => k.trim()).flatMap((k) => (k === '*' ? [...c.bib.keys()] : [k])).forEach((k) => { if (!c.cited.includes(k)) c.cited.push(k) })
        return
      case 'footnote': this.opt(); return this.add(this.footnote(this.arg()))
      case 'url': case 'href': {
        const u = this.arg().replace(/\\([%#&_~])/g, '$1').trim(), text = cmd === 'url' ? esc(u) : this.inline(this.arg())
        return this.add(/^(https?:|mailto:)/i.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text)
      }
      case 'textcolor': { const v = color(this.arg()); return this.add(`<span style="color:${v}">${this.inline(this.arg())}</span>`) }
      case 'color': return this.switchTo(`<span style="color:${color(this.arg())}">`)
      case 'colorbox': { const v = color(this.arg()); return this.add(`<span class="box" style="background:${v}">${this.inline(this.arg())}</span>`) }
      case 'mbox': case 'hbox': case 'text': case 'makebox': this.opt(); this.opt(); return this.add(this.inline(this.arg()))
      case 'enquote': { const t = this.inline(this.arg()); return this.add(c.german ? `„${t}“` : `“${t}”`) }
      case 'fbox': case 'framebox': this.opt(); this.opt(); return this.add(`<span class="box">${this.inline(this.arg())}</span>`)
      case 'parbox': this.opt(); this.arg(); return this.add(this.inline(this.arg()))
      case 'paragraph': case 'subparagraph': this.star(); this.push('<div class="vs" style="height:1.4em"></div>'); this.flush0 = 'head'; return this.add(`<b>${this.inline(this.arg())}</b>&ensp;`)
      case 'verb': case 'lstinline': {
        this.star()
        const d = s[this.pos], e = s.indexOf(d === '{' ? '}' : d, this.pos + 1)
        if (e < 0) return
        this.add(`<code>${esc(s.slice(this.pos + 1, e))}</code>`)
        this.pos = e + 1
        return
      }
      case 'includegraphics': return this.image(at)
      case 'caption': this.star(); this.opt(); return this.push(`<figcaption>${this.inline(this.arg())}</figcaption>`)
      case 'input': case 'include': case 'subfile': return this.include(this.arg().trim(), at)
      case 'bibliography': this.arg(); return this.bibliography()
      case 'printbibliography': { const o = splitOptions(this.opt()); return this.bibliography(o.title, 'heading' in o && /intoc|numbered/.test(o.heading)) }
      case 'includepdf': this.opt(); { const f = this.arg(); this.push(NEWPAGE); this.note(`The pages of “${f}” can’t be shown in this preview`, at); this.push(`<div class="noimg">${esc(f)}</div>`); return this.push(NEWPAGE) }
      case 'frametitle': return this.push(`<h3>${this.inline(this.arg())}</h3>`)
      case 'opening': return this.push(`<p>${this.inline(this.arg())}</p>`)
      case 'closing': return this.push(`<p>${this.inline(this.arg())}</p><p class="sign">${this.inline(c.meta.signature ?? '')}</p>`)
      case 'item': this.note('\\item outside a list', at); this.opt(); return
      case 'SI': case 'qty': { const v = this.arg(); return this.add(`${esc(v)}&nbsp;${this.inline(this.arg())}`) }
      case 'num': return this.add(esc(this.arg()))
    }
    this.note(`\\${cmd} is not known here and was skipped`, at)
  }
  symbol(ch: string, at: number) {
    this.pos += 2
    if (ch === '\\') {
      this.star()
      const px = this.c.len(this.opt() ?? '') ?? 0
      this.cur += px ? `<span class="gap" style="${px < 0 ? 'margin-top' : 'height'}:${px.toFixed(1)}px"></span>` : '<br>'
      return
    }
    if (ch === '(' || ch === '[') {
      const e = this.src.indexOf(ch === '(' ? '\\)' : '\\]', this.pos)
      if (e < 0) return this.note(`\\${ch} is never closed`, at)
      const tex = this.src.slice(this.pos, e)
      this.pos = e + 2
      return this.formula(tex, ch === '[', at)
    }
    if (Object.hasOwn(ACCENTS, ch)) return this.accent(ACCENTS[ch])
    this.add(PUNCT[ch] ?? esc(ch))
  }

  include(name: string, at: number) {
    const f = this.c.files.find((x) => !x.data && (x.name === name || x.name === `${name}.tex` || './' + x.name === name))
    if (!f) return this.note(`The file “${name}” is missing`, at)
    if (this.c.depth > 12 || (this.c.steps += 100) > 20000) return this.note(`“${name}” includes itself`, at)
    this.c.depth++
    this.flush()
    const p = new Parser(this.c, f.content, f.name)
    p.flush0 = this.flush0
    p.stretch = this.stretch
    p.run().flush()
    this.blocks.push(...p.blocks)
    this.flush0 = p.flush0
    this.c.depth--
  }
  image(at: number) {
    this.star()
    const o = this.opt() ?? '', name = this.arg().trim(), base = name.replace(/^\.\//, ''), bare = (n: string) => n.replace(/\.\w+$/, '')
    const f = this.c.files.find((x) => x.data && (x.name === base || bare(x.name) === base || x.name.endsWith('/' + base) || bare(x.name).endsWith('/' + base)))
    const rel = /width\s*=\s*([\d.]*)\s*\\(?:text|line|column)width/.exec(o), abs = /width\s*=\s*([\d.]+)\s*(cm|mm|in|pt)/.exec(o), scale = /scale\s*=\s*([\d.]+)/.exec(o)
    const style = rel ? `width:${Math.min(100, Number(rel[1] || 1) * 100)}%` : abs ? `width:${abs[1]}${abs[2]}` : scale ? `width:${Math.min(100, Number(scale[1]) * 100)}%` : ''
    if (f && /^data:image\//.test(f.data!)) return this.add(`<img src="${esc(f.data!)}" alt="${esc(base)}" style="${style}">`)
    this.note(f ? `“${name}” can’t be shown as a picture` : `The picture “${name}” is missing`, at)
    this.add(`<span class="noimg" style="${style}">${esc(name)}</span>`)
  }
  bibliography(title?: string, inToc = false) {
    const c = this.c
    if (c.bibDone) return
    c.bibDone = true
    const order = (c.prev ?? c).cited, found = order.flatMap((k) => c.bib.get(k) ?? [])
    if (c.authorYear) found.sort((a, b) => shortAuthor(a).localeCompare(shortAuthor(b)))
    if (!found.length) return this.note('No source is cited yet, so the list of references is empty')
    const items = found.map((e) => `<li id="${slug('bib:' + e.key)}">${c.authorYear ? '' : `<span class="n">[${order.indexOf(e.key) + 1}]</span>`}<span>${this.inline(describe(e))}</span></li>`)
    const name = title === undefined ? (c.chapters ? c.word('Bibliography', 'Literaturverzeichnis') : c.word('References', 'Literatur')) : this.inline(title)
    if (inToc) c.toc.push({ level: 1, id: 'h-bib', html: name })
    if (c.chapters) this.push(NEWPAGE)
    this.push(`<h2 id="h-bib" class="${c.chapters ? 'h-chapter' : 'h-section'}">${name}</h2>`)
    this.push(`<ul class="bib${c.authorYear ? ' hang' : ''}">${items.join('')}</ul>`)
  }

  env(name: string, at: number) {
    const c = this.c, base = name.replace(/\*$/, ''), verb = VERBATIM.has(base)
    const end = findEnd(this.src, this.pos, name, verb)
    if (!end) this.note(`\\begin{${name}} has no \\end{${name}}`, at)
    const stop = end ? end[0] : this.src.length
    this.envBody(name, base, verb, at, stop)
    this.pos = end ? end[1] : this.src.length
    if (base === 'document') this.pos = this.src.length
    else if (!MATH.has(base)) this.flush0 = 'env'
  }
  private envBody(name: string, base: string, verb: boolean, at: number, stop: number) {
    const c = this.c, dl = this.where(at), body = () => this.src.slice(this.pos, stop)
    if (base === 'comment') return
    if (verb) {
      this.opt()
      if (base === 'minted') this.arg()
      return this.push(`<pre ${dl}>${esc(body().replace(/^[ \t]*\n/, '').replace(/\n[ \t]*$/, ''))}</pre>`)
    }
    if (MATH.has(base)) return this.equations(name, base, at, stop)
    const theorem = c.theorems.get(name) ?? c.theorems.get(base)
    if (theorem) {
      const label = this.opt(), num = name === base ? String(c.next('thm-' + base)) : ''
      c.last = { num, kind: esc(theorem), id: '' }
      return this.push(`<div class="thm" ${dl}><b>${this.inline(theorem)} ${num}${label ? ` (${this.inline(label)})` : ''}.</b> ${this.block(body())}</div>`)
    }
    switch (base) {
      case 'abstract': return this.push(`<section class="abstract" ${dl}><b>${c.word('Abstract', 'Zusammenfassung')}</b>${this.block(body())}</section>`)
      case 'itemize': case 'enumerate': case 'description': return this.list(base, at, stop)
      case 'figure': case 'table': case 'wrapfigure': case 'subfigure': case 'subtable': return this.float(base, at, stop)
      case 'tabular': case 'tabularx': case 'longtable': return this.table(base, at, stop)
      case 'center': case 'flushright': case 'flushleft': {
        const p = this.inside(body())
        p.align = base === 'center' ? 'center' : base === 'flushright' ? 'right' : 'left'
        p.run().flush()
        return this.push(`<div class="trivlist">${p.blocks.join('')}</div>`)
      }
      case 'quote': case 'quotation': case 'verse': return this.push(`<blockquote ${dl}>${this.block(body())}</blockquote>`)
      case 'proof': this.opt(); return this.push(`<div class="proof" ${dl}><i>${c.word('Proof', 'Beweis')}.</i> ${this.block(body())}<span class="qed">□</span></div>`)
      case 'letter': {
        const to = this.inline(this.arg())
        return this.push(`${c.meta.address ? `<p class="right">${this.inline(c.meta.address)}</p>` : ''}<p>${to}</p>${this.block(body())}`)
      }
      case 'frame': {
        this.opt()
        const t = /^\s*\{/.test(body()) ? this.arg() : ''
        this.push(NEWPAGE)
        if (t) this.push(`<h3 class="h-frame" ${dl}>${this.inline(t)}</h3>`)
        this.push(VFILL)
        const p = this.inside(body())
        p.run().flush()
        this.blocks.push(...p.blocks, VFILL, NEWPAGE)
        return
      }
      case 'thebibliography': {
        this.arg()
        const items = splitTop(body(), '\\bibitem').slice(1).map((it) => {
          const p = this.sub(it.text)
          p.opt()
          const key = p.arg().trim()
          c.manual.add(key)
          if (!c.cited.includes(key)) c.cited.push(key)
          return `<li id="${slug('bib:' + key)}"><span class="n">[${(c.prev?.cited ?? c.cited).indexOf(key) + 1}]</span><span>${this.inline(it.text.slice(p.pos))}</span></li>`
        })
        return this.push(`<h2 class="h-section">${c.word('References', 'Literatur')}</h2><ul class="bib">${items.join('')}</ul>`)
      }
      case 'minipage': {
        this.opt(); this.opt(); this.opt()
        const w = this.arg(), rel = /^\s*([\d.]*)\s*\\(text|line|column)width/.exec(w), px = c.len(w)
        const html = `<div class="mini" style="width:${rel ? `${Math.min(100, Number(rel[1] || 1) * 100)}%` : px ? `${px.toFixed(1)}px` : 'auto'}">${this.block(body())}</div>`
        // Boxes typed one after the other stand side by side.
        const last = this.blocks.length - 1, between = this.cur.replace(FILL, '').replace(/<[^>]*>|&nbsp;|\s/g, '')
        if (last >= 0 && this.blocks[last].startsWith('<div class="row') && this.flush0 === 'env' && !between) {
          this.blocks[last] = this.blocks[last].replace('class="row"', this.cur.includes(FILL) ? 'class="row apart"' : 'class="row"').replace(/<\/div>$/, '') + html + '</div>'
          this.cur = this.open.join(''); this.has = false
          return
        }
        return this.push(`<div class="row">${html}</div>`)
      }
      case 'tikzpicture': case 'pgfpicture': this.note('Drawings made with TikZ can’t be shown in this preview', at); return this.push('<div class="noimg">TikZ</div>')
    }
    let first = ''
    if (Object.hasOwn(TRANSPARENT, base)) for (let i = 0; i < TRANSPARENT[base]; i++) first = this.arg()
    else if (base !== 'document') this.note(`The environment “${name}” is not known here, so only its text is shown`, at)
    const p = this.inside(body()), size = SIZES.indexOf(base) + 1
    if (size) p.setSize(size)
    if (base === 'spacing') p.setStretch(Number(first))
    if (/^(singlespac|onehalfspac|doublespac)e$/.test(base)) p.setStretch(spacing(base.slice(0, -1) + 'ing', c.base))
    if (base === 'titlepage') { this.push('<div class="newpage"></div>'); this.blocks.push('<div class="mark" data-this="empty"></div>') }
    p.run().flush()
    this.flush()
    this.blocks.push(...p.blocks)
    if (base === 'titlepage') this.blocks.push('<div class="newpage" data-reset></div>')
  }

  equations(name: string, base: string, at: number, stop: number) {
    const c = this.c
    if (base === 'alignat') this.arg()
    const tex = this.src.slice(this.pos, stop)
    if (base === 'math') return this.formula(tex, false, at)
    const numbered = name === base && base !== 'displaymath'
    const rows = ['align', 'gather', 'eqnarray', 'flalign', 'alignat'].includes(base) ? splitTop(tex, '\\\\').map((r) => r.text) : [tex]
    let anchors = ''
    const nums: string[] = []
    const out = rows.map((row) => {
      const own = /\\tag\*?\{([^}]*)\}/.exec(row)?.[1], keys = [...row.matchAll(/\\label\{([^}]*)\}/g)].map((x) => x[1].trim())
      const bare = row.replace(/\\label\{[^}]*\}|\\tag\*?\{[^}]*\}/g, ''), clean = bare.replace(/\\(nonumber|notag)\b/g, '')
      const num = own ?? (!numbered || clean !== bare || !clean.trim() ? '' : (c.chapters ? `${c.count.chapter ?? 0}.` : '') + c.next('equation'))
      if (clean.trim()) nums.push(num)
      for (const k of keys) { c.last = { num, kind: c.word('Equation', 'Gleichung'), id: '' }; anchors += this.label(k) }
      return base === 'eqnarray' ? clean.replace(/&([^&]*)&/, '&$1') : clean
    })
    const inner = { align: 'aligned', eqnarray: 'aligned', flalign: 'aligned', alignat: 'aligned', gather: 'gathered', multline: 'gathered' }[base]
    const full = inner ? `\\begin{${inner}}${out.join('\\\\')}\\end{${inner}}` : out[0]
    const tags = nums.some(Boolean) ? `<span class="tag">${nums.map((n) => `<span>${n ? `(${esc(n)})` : ''}</span>`).join('')}</span>` : ''
    this.push(`<div class="eq" ${this.where(at)}>${anchors}${this.math(full.trim(), true, at)}${tags}</div>`)
  }

  list(base: string, at: number, stop: number) {
    const c = this.c, o = this.opt() ?? '', b0 = this.pos, items = splitTop(this.src.slice(b0, stop), '\\item').slice(1)
    const tag = base === 'enumerate' ? 'ol' : base === 'itemize' ? 'ul' : 'dl'
    const type = /\\alph|^\(?a[).]/.test(o) ? ' type="a"' : /\\roman|^\(?i[).]/.test(o) ? ' type="i"' : ''
    if (!items.length) this.note(`This ${base} list has no \\item`, at)
    const html = items.map((it, i) => {
      const p = this.inside(it.text, b0 + it.at), own = p.opt()
      p.align = ''
      p.flush0 = 'head'
      const line = this.where(b0 + it.at)
      if (tag === 'ol') c.last = { num: String(i + 1), kind: c.word('Item', 'Punkt'), id: '' }
      p.run()
      if (p.blocks.length) p.flush()
      const inner = p.blocks.length ? p.blocks.join('') : p.cur
      if (tag === 'dl') return `<dt>${this.inline(own ?? '')}</dt><dd ${line}>${inner}</dd>`
      return own === undefined ? `<li ${line}>${inner}</li>` : `<li ${line} class="own"><span class="mark">${this.inline(own)}</span>${inner}</li>`
    })
    this.push(`<${tag}${type}${this.look(/nosep|noitemsep/.test(o) && 'nosep')}>${html.join('')}</${tag}>`)
  }

  float(base: string, at: number, stop: number) {
    const c = this.c, sub = base.startsWith('sub')
    const place = this.opt() ?? ''
    if (base !== 'figure' && base !== 'table') this.arg()
    if (base === 'wrapfigure') this.arg()
    const body = this.src.slice(this.pos, stop), kind = base.includes('table') ? 'table' : 'figure'
    const word = kind === 'table' ? c.word('Table', 'Tabelle') : c.word('Figure', 'Abbildung')
    let num = ''
    if (sub) num = String.fromCharCode(96 + c.next('sub'))
    else {
      c.count.sub = 0
      if (/\\caption\b(?!\*)/.test(body)) num = (c.chapters ? `${c.count.chapter ?? 0}.` : '') + c.next(kind)
    }
    c.last = { num, kind: word, id: '' }
    const p = this.sub(body)
    p.flush0 = 'head'
    p.run().flush()
    const inner = p.blocks.join('').replace(/<figcaption>/, `<figcaption><b>${sub ? `(${num})` : `${word} ${num}:`}</b> `)
    this.push(`<figure${sub ? ' class="sub"' : ''}${!sub && !place.includes('H') ? ' data-float' : ''} ${this.where(at)}>${inner}</figure>`)
    this.flush0 = ''
  }

  table(base: string, at: number, stop: number) {
    this.opt()
    if (base === 'tabularx') this.arg()
    this.opt()
    const spec = this.arg()
      .replace(/\*\{(\d+)\}\{([^}]*)\}/g, (_, n, x) => x.repeat(Math.min(50, Number(n))))
      .replace(/[@!><]\{(?:[^{}]|\{[^}]*\})*\}/g, '').replace(/[pmb]\{[^}]*\}/g, 'l').replace(/X/g, 'l')
    const cols = [...spec].filter((x) => /[lcrS]/.test(x)), b0 = this.pos
    const side = (x: string) => (x === 'c' ? 'center' : x === 'r' || x === 'S' ? 'right' : '')
    let rule = '', html = ''
    for (const row of splitTop(this.src.slice(b0, stop), '\\\\')) {
      const text = row.text.replace(/^\s*\*?\s*(\[[\d.]+\s*\w+\])?/, '').replace(
        /\\(hline|toprule|midrule|bottomrule|endhead|endfirsthead|endfoot|endlastfoot|centering)\b|\\(?:cline|cmidrule)(?:\([^)]*\))?\{[^}]*\}|\\addlinespace(?:\[[^\]]*\])?|\\rowcolor(?:\[[^\]]*\])?\{[^}]*\}/g,
        (_, r = '') => { if (/top|bottom/.test(r)) rule = 'heavy'; else if (/hline|midrule/.test(r)) rule ||= 'thin'; return ' ' })
      if (!text.replace(/(^|[^\\])%[^\n]*/g, '$1').trim()) continue
      let col = 0
      const cells = splitTop(text, '&').map((cell) => {
        const wide = /^\s*\\multicolumn\s*\{(\d+)\}\s*\{([^}]*)\}/.exec(cell.text), tall = /^\s*\\multirow\s*\{\d+\}\s*(?:\{[^}]*\}|\*)/.exec(cell.text)
        const a = wide ? /[lcr]/.exec(wide[2])?.[0] ?? 'l' : cols[col] ?? 'l', span = wide ? Number(wide[1]) : 1
        if (cols.length && col >= cols.length) this.note('A table row has more cells than columns', b0 + row.at)
        col += span
        const p = this.sub(cell.text.slice((wide ?? tall)?.[0].length ?? 0), b0 + row.at).run()
        if (p.blocks.length) p.flush()
        return `<td class="${side(a)}"${span > 1 ? ` colspan="${span}"` : ''}>${p.blocks.length ? p.blocks.join('') : p.cur}</td>`
      })
      html += `<tr class="${rule}" ${this.where(b0 + row.at)}>${cells.join('')}</tr>`
      rule = ''
    }
    if (!html) this.note('This table has no rows', at)
    this.push(`<div${this.look('tablewrap', base === 'longtable' && 'long', this.align === 'center' && 'mid')}><table class="${spec.includes('|') ? 'grid' : ''}${rule ? ` end-${rule}` : ''}"><tbody>${html}</tbody></table></div>`)
  }
}

export function render(files: FileEntry[], main: FileEntry | undefined, library = ''): Result {
  if (!main) { const c = new Ctx(files); return { html: '', foot: [], page: finish(c), notes: [], outline: [] } }
  const src = main.content, start = /^((?:[^%\n]|\\%)*)\\begin\{document\}/m.exec(src)
  const i = start ? start.index + start[1].length : -1, head = i < 0 ? '' : src.slice(0, i), clean = head.replace(/(^|[^\\])%[^\n]*/g, '$1')
  const cls = /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/.exec(clean), opts = splitOptions(cls?.[1])
  const babel = [...clean.matchAll(/\\usepackage\s*(?:\[([^\]]*)\])?\s*\{babel\}/g)].at(-1), langs = splitOptions(babel?.[1])
  // babel: the last language named is the one the document starts in.
  const named = [...Object.keys(opts), ...Object.keys(langs)].filter((k) => isGerman(k) || /english|british|american|french|spanish|italian|dutch/.test(k))
  const german = isGerman(langs.main ?? /\\setmainlanguage(?:\[[^\]]*\])?\{([^}]*)\}/.exec(clean)?.[1] ?? named.at(-1) ?? (/\\usepackage(\[[^\]]*\])?\{n?german\}/.test(clean) ? 'ngerman' : ''))
  const pass = (prev?: Ctx) => {
    const c = new Ctx(files, prev)
    c.cls = cls?.[2].trim() ?? 'article'
    c.opts = opts
    c.base = baseSize(c.cls, opts)
    // With T1 encoding and no other font named, TeX uses the European Computer Modern cuts.
    c.fonts = /\\usepackage\s*\[[^\]]*T1[^\]]*\]\s*\{fontenc\}/.test(clean) && !/\{(lmodern|cfr-lm)\}/.test(clean) ? 'ec' : 'cm'
    c.chapters = /^(report|book|scrreprt|scrbook|memoir)$/.test(c.cls)
    if (/^(half|full|yes|true)/.test(opts.parskip ?? '')) { c.indent = 0; c.parskip = c.base * (opts.parskip.startsWith('half') ? 0.6 : 1.2) * UNIT.pt }
    if (c.cls === 'beamer' || c.cls === 'letter') { c.indent = 0; c.parskip = c.base * 0.7 * UNIT.pt; if (c.cls === 'beamer') c.style = 'empty' }
    c.german = german
    c.authorYear = /style\s*=\s*(apa|authoryear)|\\bibliographystyle\{(apa\w*|plainnat|abbrvnat|agsm|chicago)\}|\\usepackage(\[(?![^\]]*numbers)[^\]]*\])?\{natbib\}/.test(src)
    for (const e of [library, ...files.filter((f) => /\.bib$/i.test(f.name)).map((f) => f.content)].flatMap(parseBib)) c.bib.set(e.key, e)
    prev?.manual.forEach((k) => c.manual.add(k))
    c.quiet = true
    if (head) new Parser(c, head, main.name).run()
    c.body = true
    c.quiet = !prev
    const p = new Parser(c, i < 0 ? src : src.slice(i), main.name, head.split('\n').length).run()
    p.flush()
    if (i < 0 && prev && src.trim()) c.notes.unshift({ file: main.name, line: 1, msg: '\\begin{document} is missing' })
    c.quiet = true
    return { c, html: p.blocks.join('\n') }
  }
  const { c, html } = pass(pass().c)
  c.german = german
  return { html, foot: c.foot, page: finish(c), notes: c.notes, outline: c.outline }
}

function finish(c: Ctx): Layout {
  const f = c.fancy, text = (s: string) => new Parser(c, s, '', 1, true).inline(s), zero = (name: string) => /^\s*0/.test(c.macros.get(name)?.body ?? '')
  const page = c.layout()
  return {
    ...page, indent: c.indent ?? page.indent, stretch: c.stretch, skip: c.parskip, lang: c.german ? 'de' : 'en', style: c.style, koma: c.cls.startsWith('scr'), slides: c.cls === 'beamer',
    fancy: { hl: text(f.hl), hc: text(f.hc), hr: text(f.hr), fl: text(f.fl), fc: text(f.fc), fr: text(f.fr), rule: !zero('headrulewidth'), footRule: c.macros.has('footrulewidth') && !zero('footrulewidth') },
  }
}
