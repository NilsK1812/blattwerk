/**
 * Counts the words of a document the way a word processor does: whatever stands between two spaces and has a letter or a digit.
 * Headings, footnotes, captions and tables count. Commands, formulas, program code, drawings, citations and the bibliography do not.
 */
import type { FileEntry } from '../store'
import { plain } from './bib'
import { closeGroup, findEnd } from './scan'
import { fileAt, folderOf } from './project'

export interface Part { title: string; words: number; file: string; line: number }
export interface Count { total: number; parts: Part[]; by: 'chapter' | 'section' | '' }

const HEADS: Record<string, number> = { part: 0, chapter: 1, addchap: 1, section: 2, addsec: 2 }
export const list = (s: string) => new Set(s.split(/\s+/))
/** Nothing in these is text. */
export const SILENT = list('equation align alignat flalign gather multline eqnarray math displaymath subequations array verbatim Verbatim lstlisting minted listing alltt comment tikzpicture pgfpicture forest circuitikz thebibliography filecontents algorithmic algorithm2e picture')
/** How many arguments of an environment are settings. */
export const FRAMES: Record<string, number> = { tabular: 1, 'tabular*': 2, tabularx: 2, tabulary: 2, xltabular: 2, longtable: 1, tblr: 1, longtblr: 1, minipage: 1, wrapfigure: 2, wraptable: 2, subfigure: 1, subtable: 1, multicols: 1, spacing: 1, otherlanguage: 1, 'otherlanguage*': 1, adjustbox: 1, column: 1, addmargin: 1, adjustwidth: 2, list: 2, textblock: 1, hyphenrules: 1 }
/** How many arguments of a command are settings; what comes after them is text again. */
export const DROP: Record<string, number> = Object.fromEntries([
  [1, 'label usepackage RequirePackage documentclass PassOptionsToPackage includegraphics includepdf includestandalone includeonly vspace hspace pagestyle thispagestyle pagenumbering bibliographystyle bibliography addbibresource selectlanguage url nolinkurl path color pagecolor index hyphenation hypersetup geometry graphicspath stepcounter refstepcounter value newcounter newlength newsavebox tikzset pgfplotsset lstset captionsetup sisetup usetikzlibrary KOMAoptions enlargethispage setstretch linespread foreignlanguage textcolor colorbox href hyperlink hypertarget scalebox parbox raisebox adjustbox rotatebox cline cmidrule si unit ensuremath tag phantom hphantom vphantom todo missingfigure lstinputlisting externaldocument acro theoremstyle DeclareGraphicsExtensions input include markright setmainfont setsansfont setmonofont arrayrulecolor rowcolor cellcolor columncolor bibitem usetheme usecolortheme vskip acresetall bookmarksetup'],
  [2, 'setcounter addtocounter setlength addtolength settowidth rule fontsize colorlet fcolorbox newcommand renewcommand providecommand DeclareRobustCommand DeclareMathOperator newtheorem newcolumntype multicolumn multirow resizebox markboth addtocontents setkomafont addtokomafont newglossaryentry DeclareAcronym inputminted mintinline pdfbookmark import subimport acrodef titlespacing'],
  [3, 'definecolor newenvironment renewenvironment addcontentsline newacronym NewDocumentCommand RenewDocumentCommand ProvideDocumentCommand DeclareDocumentCommand'], [4, 'NewDocumentEnvironment'], [5, 'titleformat'],
].flatMap(([n, names]) => (names as string).split(' ').map((x) => [x, n as number])))
/** These print one word that stands somewhere else. */
const ONE = /^([aAiI]?[cC](s|l|f|p|sp|lp|fp)?|[gG]ls(pl)?|acr(short|long|full)|num|ang)$/, UNIT = /^(SI|qty)$/
const WORDS: Record<string, string> = { LaTeX: 'LaTeX', LaTeXe: 'LaTeX', TeX: 'TeX', BibTeX: 'BibTeX', today: 'x', ss: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', aa: 'å', AA: 'Å', i: 'i', j: 'j', textendash: '–', textemdash: '—', slash: '/' }
/** These end a word, even without a space next to them. */
const APART = list('footnote footnotetext caption captionof subcaption item par newline linebreak pagebreak newpage clearpage subsection subsubsection paragraph subparagraph minisec marginpar quad qquad space enspace thinspace hfill hfil title author date and tabularnewline title subtitle acro bibitem frametitle framesubtitle multicolumn multirow')

export const words = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length

export function count(files: FileEntry[], root: FileEntry | undefined): Count {
  const bits: { level: number; title: string; file: string; line: number; text: string[] }[] = [{ level: -1, title: '', file: root?.name ?? '', line: 1, text: [] }]
  const say = (s: string) => { bits[bits.length - 1].text.push(s) }
  const top = folderOf(root?.name), open: FileEntry[] = []
  // Goes on from the heading before: from the top each time, a very long file takes minutes.
  let seen = '', at = 0, line = 1
  const lineAt = (s: string, i: number) => {
    if (s !== seen || i < at) { seen = s; at = 0; line = 1 }
    for (let n = s.indexOf('\n', at); n >= 0 && n < i; n = s.indexOf('\n', n + 1)) line++
    at = i
    return line
  }

  const read = (f: FileEntry | undefined) => {
    if (!f || f.data || open.includes(f) || open.length > 20) return
    open.push(f)
    const s = f.content, a = /^(?:[^%\n]|\\%)*?\\begin\s*\{document\}/m.exec(s), from = a ? a.index + a[0].length : 0, b = a && findEnd(s, from, 'document')
    if (!a && /\\documentclass/.test(s) && f !== root) { open.pop(); return }
    walk(f, s, from, b ? b[0] : s.length)
    open.pop()
  }
  const blank = (s: string, i: number) => { const m = /[^\S\n]*(\n[^\S\n]*)?/y; m.lastIndex = i; return i + m.exec(s)![0].length }
  const options = (s: string, i: number) => { while (s[i] === '[') { const e = closeGroup(s, i, '[', ']'); if (e < 0) break; i = e } return i }
  /** Steps over arguments, with the options before each of them. */
  const skip = (s: string, i: number, n: number) => {
    for (; n > 0; n--) {
      let k = options(s, i)
      if (s[k] !== '{') k = options(s, blank(s, k))
      if (s[k] === '{') { const e = closeGroup(s, k); if (e < 0) return i; i = e }
      else if (s[k] === '\\') i = k + (/\\([a-zA-Z@]+|.)/sy.exec(s.slice(k, k + 80))?.[0].length ?? 1)
      else return i
    }
    return i
  }

  function walk(f: FileEntry, s: string, i: number, to: number) {
    while (i < to) {
      const c = s[i]
      if (c === '%') { const e = s.indexOf('\n', i); if (e < 0) return; i = e + 1; while (s[i] === ' ' || s[i] === '\t') i++; continue }
      if (c === '$') {
        const mark = s[i + 1] === '$' ? '$$' : '$'
        let e = i + mark.length
        while (e < to && !s.startsWith(mark, e)) e += s[e] === '\\' ? 2 : 1
        // A lonely sign is not the start of a formula.
        i = e < to && !/\n\s*\n/.test(s.slice(i, e)) ? e + mark.length : i + 1
        continue
      }
      if (c === '\\') { i = command(f, s, i); continue }
      // Shorthands of German texts: "- and "" only allow a line break, "= and "~ are hyphens.
      if (c === '"' && /[-"=~|]/.test(s[i + 1] ?? '')) { if (/[=~]/.test(s[i + 1])) say('-'); i += 2; continue }
      if (c === '&' || c === '~') say(' ')
      else if (c !== '{' && c !== '}') say(c)
      i++
    }
  }

  function command(f: FileEntry, s: string, i: number): number {
    const m = /^\\([a-zA-Z@]+)(\*?)/.exec(s.slice(i, i + 60))
    if (!m) {
      const c = s[i + 1] ?? ''
      if (c === '(' || c === '[') { const e = s.indexOf(c === '(' ? '\\)' : '\\]', i); return e < 0 ? i + 2 : e + 2 }
      if (c === '\\') { say(' '); const k = i + 2 + (s[i + 2] === '*' ? 1 : 0); return options(s, k) }
      if (/["'`^~=.]/.test(c)) return blank(s, i + 2)
      if (/[,;: \n]/.test(c)) say(' ')
      else if (/[&%$#_]/.test(c)) say(c)
      return i + 2
    }
    const [all, name, star] = m
    let k = i + all.length
    if (name === 'begin') {
      const e = /^\s*\{([^}\n]*)\}/.exec(s.slice(k, k + 80))
      if (!e) return k
      k += e[0].length
      say(' ')
      if (SILENT.has(e[1].replace(/\*$/, ''))) return findEnd(s, k, e[1], /^(verbatim|Verbatim|lstlisting|minted|comment|filecontents)/.test(e[1]))?.[1] ?? s.length
      return options(s, skip(s, k, FRAMES[e[1]] ?? 0))
    }
    if (name === 'end') { say(' '); return k + (/^\s*\{[^}\n]*\}/.exec(s.slice(k, k + 80))?.[0].length ?? 0) }
    if (name === 'verb' || (name === 'lstinline' && s[options(s, k)] !== '{')) { k = options(s, k); const e = s.indexOf(s[k], k + 1); return e < 0 ? k : e + 1 }
    if (name === 'iffalse') { const e = s.indexOf('\\fi', k); return e < 0 ? s.length : e + 3 }
    if (name === 'def' || name === 'gdef' || name === 'edef') { const e = s.indexOf('{', k), z = e < 0 ? -1 : closeGroup(s, e); return z < 0 ? k : z }
    if (name === 'let') return skip(s, blank(s, k), 2)
    if (/^(input|include|subfile|subfileinclude|InputIfFileExists)$/.test(name)) {
      const e = /^\s*(?:\{([^}\n]*)\}|([^\s{}\\]+))/.exec(s.slice(k, k + 400))
      if (!e) return k
      say(' ')
      const path = e[1] ?? e[2]
      read(fileAt(files, top, path) ?? fileAt(files, folderOf(f.name), path))
      say(' ')
      return k + e[0].length
    }
    if (Object.hasOwn(HEADS, name)) {
      const from = options(s, blank(s, k)), to = s[from] === '{' ? closeGroup(s, from) : -1
      if (to < 0) return k
      const raw = s.slice(from + 1, to - 1).replace(/\\(label|footnote|index|\w*cite\w*)\s*(\[[^\]]*\])*\{[^{}]*\}/g, '')
      bits.push({ level: HEADS[name], title: plain(raw), file: f.name, line: lineAt(s, i), text: [] })
      walk(f, s, from + 1, to - 1)
      say(' ')
      return to
    }
    if (Object.hasOwn(WORDS, name)) { say(WORDS[name]); if (name.length > 2) return k; return /\s/.test(s[k] ?? '') ? blank(s, k) : k }
    if (/cites$/i.test(name)) { for (let e = skip(s, k, 1); e !== k; e = skip(s, k, 1)) k = e; return k }
    if (/cite/i.test(name) || (/ref$/i.test(name) && name !== 'href' && name !== 'hyperref')) return skip(s, k, 1)
    if (ONE.test(name) && s[k] === '{') { say('x'); return skip(s, k, 1) }
    if (UNIT.test(name)) { say('x'); return skip(s, k, 2) }
    if (name === 'cmidrule') k += /^\s*\([^)]*\)/.exec(s.slice(k, k + 40))?.[0].length ?? 0
    if (APART.has(name)) say(' ')
    if (Object.hasOwn(DROP, name)) return options(s, skip(s, k, DROP[name] + (star && name === 'titlespacing' ? 2 : 0)))
    // The word an item starts with is text, any other option is a setting.
    if (name === 'item') return k
    k = options(s, k)
    if (APART.has(name) && s[blank(s, k)] === '{') { const from = blank(s, k), to = closeGroup(s, from); if (to > 0) { walk(f, s, from + 1, to - 1); say(' '); return to } }
    return k
  }

  read(root)
  const deepest = bits.some((b) => b.level === 1) ? 1 : 2, parts: Part[] = []
  let text: string[] = []
  bits.forEach((b, i) => {
    text.push(...b.text)
    const next = bits[i + 1]
    if (next && next.level > deepest) return
    parts.push({ title: b.title, file: b.file, line: b.line, words: words(text.join('')) })
    text = []
  })
  // A section inside a chapter belongs to the chapter before it.
  const starts = bits.filter((b, i) => i === 0 || b.level <= deepest)
  const out = parts.map((p, i) => ({ ...p, title: starts[i].title, file: starts[i].file, line: starts[i].line })).filter((p, i) => i > 0 || p.words > 0)
  return { total: out.reduce((n, p) => n + p.words, 0), parts: out, by: bits.length < 2 ? '' : deepest === 1 ? 'chapter' : 'section' }
}
