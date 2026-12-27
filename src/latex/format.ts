/**
 * Tidies LaTeX code with tex-fmt without ever changing what LaTeX reads. Three steps, all here and all without the program itself:
 * `prepare` hides everything the program must not judge (code blocks, \verb, comments, brackets without a partner) behind dots of the same length;
 * `edits` takes from its answer only spaces and line breaks, one gap at a time, and only where LaTeX sees the same as before;
 * `same` compares the finished text with the old one again, on its own.
 */
import type { FileEntry } from '../store'
import type { TextChange } from '../sync'
import { closeGroup } from './scan'

export interface Style { indent: 2 | 4 | 'tab'; wrap: 0 | 80 | 100 | 120 }
export const INDENTS = [2, 4, 'tab'] as const, WRAPS = [0, 80, 100, 120] as const
export const goodStyle = (x: unknown): x is Style => { const { indent, wrap } = (x ?? {}) as Record<string, unknown>; return INDENTS.some((v) => v === indent) && WRAPS.some((v) => v === wrap) }
export const canFormat = (name: string) => /\.(tex|bib|sty|cls)$/i.test(name)

/** Text that stays letter by letter. A gap inside of it, or a `keep` one, is never touched. */
interface Span { from: number; to: number; kind: 'code' | 'comment' }
interface Read {
  spans: Span[]
  /** Places that only confuse the program: brackets and environments without a partner. */
  hide: number[]
  /** Where a bracket or an environment has no partner. */
  broken: number | null
  /** Spaces, line ends or % mean something else in this file. */
  special: boolean
  /** Line ends count here, so there may never be more or fewer. */
  lines: boolean
}
export interface Known { blocks: Set<string>; inline: Set<string>; short: Set<string> }

const BLOCKS = 'verbatim verbatim* Verbatim Verbatim* BVerbatim BVerbatim* LVerbatim LVerbatim* SaveVerbatim VerbatimOut VerbatimWrite spverbatim verbatimtab lstlisting minted comment alltt filecontents filecontents* luacode luacode* luacodestar pycode pyblock pyverbatim pyconsole sagesilent sageblock sageverbatim asy asydef gnuplot lilypond tcblisting tcboutputlisting markdown macrocode macrocode* Sinput Soutput Scode Highlighting'
const INLINE = 'verb Verb lstinline mint mintinline url nolinkurl path href'
/** Code blocks and commands with literal text that the project defines itself, in any of its files. */
export function known(texts: string[]): Known {
  const blocks = new Set(BLOCKS.split(' ')), inline = new Set(INLINE.split(' ')), short = new Set<string>()
  for (const s of texts) {
    if (!/\\(lstnew|new|Renew|renew|New|Provide|Declare|Define|Custom|Recustom|Make|lstMake|exclude|special)/.test(s)) continue
    for (const m of s.matchAll(/\\(?:lstnewenvironment|(?:Define|Custom|Recustom)VerbatimEnvironment|(?:re)?newtcblisting|(?:New|Renew|Provide|Declare)TCBListing|excludecomment|specialcomment)\s*(?:\[[^\]]*\]\s*)*\{([^{}]+)\}/g)) blocks.add(m[1].trim())
    for (const m of s.matchAll(/\\newminted\s*(?:\[([^\]]+)\])?\s*\{([^{}]+)\}/g)) { const n = m[1] ?? `${m[2]}code`; blocks.add(n).add(`${n}*`) }
    for (const m of s.matchAll(/\\newmintinline\s*(?:\[([^\]]+)\])?\s*\{([^{}]+)\}/g)) inline.add(m[1] ?? `${m[2]}inline`)
    for (const m of s.matchAll(/\\newmint\s*(?:\[([^\]]+)\])?\s*\{([^{}]+)\}/g)) inline.add(m[1] ?? m[2])
    for (const m of s.matchAll(/\\(?:New|Renew|Provide|Declare)DocumentCommand\s*\{?\s*\\([a-zA-Z@]+)\s*\}?\s*\{([^{}]*)\}/g)) if (/(^|\s|\+)v/.test(m[2])) inline.add(m[1])
    for (const m of s.matchAll(/\\(?:re)?newenvironment\*?\s*\{([^{}]+)\}/g)) {
      // One that opens a code block passes on its own body as code.
      const from = s.slice(m.index + m[0].length).search(/\{/), end = from < 0 ? -1 : closeGroup(s, m.index + m[0].length + from)
      if (end > 0 && /\\(verbatim|Verbatim|VerbatimEnvironment|lstlisting|minted|alltt|comment|obeylines|obeyspaces)(?![a-zA-Z])/.test(s.slice(m.index, end))) blocks.add(m[1].trim())
    }
    for (const m of s.matchAll(/\\(?:MakeShortVerb|DefineShortVerb|lstMakeShortInline)\*?\s*(?:\[[^\]]*\])?\s*\{?\s*\\?([^\s\\{}a-zA-Z])/g)) short.add(m[1])
  }
  return { blocks, inline, short }
}

const WHITE = /[ \t\n]/, bib = (name: string) => /\.bib$/i.test(name)
const lineAt = (s: string, at: number) => { let n = 1; for (let i = s.indexOf('\n'); i >= 0 && i < at; i = s.indexOf('\n', i + 1)) n++; return n }
const lineEnd = (s: string, i: number) => { const e = s.indexOf('\n', i); return e < 0 ? s.length : e }

/** The end of the literal argument of a command, or -1. */
export function literalEnd(s: string, i: number, name: string) {
  const stop = lineEnd(s, i), blanks = () => { while (s[i] === ' ' || s[i] === '\t') i++ }
  if (s[i] === '*') i++
  if (name !== 'verb') blanks()
  if (name !== 'verb' && s[i] === '[') { const e = closeGroup(s, i, '[', ']'); if (e < 0) return -1; i = e; blanks() }
  if (/^mint(inline)?$/.test(name) && s[i] === '{') { const e = closeGroup(s, i); if (e < 0) return -1; i = e; blanks() }
  if (i >= stop) return -1
  if (s[i] === '{' && name !== 'verb') { let deep = 0; for (; i < s.length; i++) { if (s[i] === '{') deep++; else if (s[i] === '}' && !--deep) return i + 1; else if (s[i] === '\n' && s[i + 1] === '\n') return -1 } return -1 }
  const e = s.indexOf(s[i], i + 1)
  return e < 0 || e >= stop ? -1 : e + 1
}

function read(s: string, name: string, own: Known): Read {
  const spans: Span[] = [], hide: number[] = [], inBib = bib(name)
  const open: { kind: '{' | '[' | 'env'; at: number; name?: string }[] = []
  let broken: number | null = null, special = false, lines = false
  const lone = () => { hide.push(open.pop()!.at) }
  const wrong = (at: number) => { broken ??= at }
  const close = () => { while (open.length && open[open.length - 1].kind !== '{') lone(); return !!open.pop() }
  const bracket = (at: number) => { if (open[open.length - 1]?.kind === '[') open.pop(); else hide.push(at) }
  const span = (from: number, to: number, kind: Span['kind'] = 'code') => { if (to > from) spans.push({ from, to, kind }) }
  for (let i = 0; i < s.length;) {
    const c = s[i]
    if (c === '\n') {
      // A bracket that is still open when the paragraph ends was only a character in the text.
      const m = /(?:[ \t]*\n)+/y
      m.lastIndex = i + 1
      if (m.test(s)) { while (open[open.length - 1]?.kind === '[') lone(); i = m.lastIndex } else i++
    }
    else if (inBib && c === '%' && !open.length && !s.slice(s.lastIndexOf('\n', i - 1) + 1, i).trim()) { span(i, lineEnd(s, i)); i = lineEnd(s, i) }
    else if (c === '%' && !inBib) { let to = lineEnd(s, i); while (/[ \t]/.test(s[to - 1])) to--; span(i, to, 'comment'); i = to }
    else if (own.short.has(c) && !inBib) { const e = s.indexOf(c, i + 1); if (e > 0 && e < lineEnd(s, i)) { span(i, e + 1); i = e + 1 } else i++ }
    else if (c === '{') { open.push({ kind: '{', at: i }); i++ }
    else if (c === '}') { if (!close()) wrong(i); i++ }
    else if (c === '[' || c === '(') { open.push({ kind: '[', at: i }); i++ }
    else if (c === ']' || c === ')') { bracket(i); i++ }
    else if (c !== '\\' || inBib) i++
    else {
      const word = /\\([a-zA-Z@]+)/y
      word.lastIndex = i
      const cmd = word.exec(s)?.[1], after = i + 1 + (cmd?.length ?? 1)
      if (!cmd) {
        const next = s[i + 1]
        // The space of "\ " belongs to the command.
        if (next === ' ' || next === '\t') span(i, i + 2)
        else if (next === '\n') { let to = i + 1; while (WHITE.test(s[to] ?? '')) to++; span(i, to) }
        else if (next === '[' || next === '(' || next === '{') open.push({ kind: '[', at: i + 1 })
        else if (next === ']' || next === ')' || next === '}') bracket(i + 1)
        i = after
      } else if (cmd === 'begin' || cmd === 'end') {
        const m = /\s*\{([^{}\n]*)\}/y
        m.lastIndex = after
        const env = m.exec(s)?.[1].trim(), past = m.lastIndex
        if (env === undefined) { hide.push(i); i = after; continue }
        if (cmd === 'begin' && own.blocks.has(env)) {
          const end = s.indexOf(`\\end{${env}}`, past)
          if (end < 0) { wrong(i); span(past, s.length); break }
          hide.push(i)
          span(past, end + env.length + 6)
          i = end + env.length + 6
          continue
        }
        if (cmd === 'begin') open.push({ kind: 'env', at: i, name: env })
        else {
          while (open[open.length - 1]?.kind === '[') lone()
          const top = open[open.length - 1]
          if (top?.kind === 'env' && top.name === env) open.pop()
          // Inside of a definition, one half of an environment is normal.
          else if (open.some((x) => x.kind === '{')) hide.push(i)
          else wrong(top?.at ?? i)
          if (env === 'document' && !open.some((x) => x.kind === '{')) { let from = past, to = s.length; while (WHITE.test(s[from] ?? '')) from++; while (WHITE.test(s[to - 1] ?? '')) to--; if (from < to) span(past, to); break }
        }
        i = past
      } else if (cmd === 'left' || cmd === 'right') {
        if (cmd === 'left') open.push({ kind: '[', at: i }); else bracket(i)
        const d = /[ \t]*\\?[()[\]{}]?/y
        d.lastIndex = after
        d.exec(s)
        for (let k = after; k < d.lastIndex; k++) if (/[()[\]{}]/.test(s[k])) hide.push(k)
        i = Math.max(after, d.lastIndex)
      } else if (own.inline.has(cmd)) {
        const end = literalEnd(s, after, cmd)
        // After \newcommand, \let and the like the command is only named.
        if (end > 0) { span(i, end); i = end } else if (/^(verb|Verb|lstinline)$/.test(cmd) && /[^\s\\}]/.test(s[after] ?? ' ')) { span(i, lineEnd(s, i)); i = lineEnd(s, i) } else i = after
      } else {
        if (cmd === 'obeylines' || cmd === 'obeycr' || cmd === 'endlinechar') lines = true
        if (cmd === 'obeyspaces' || cmd === 'obeywhitespace') special = true
        if (/^(cat|lc|uc|sf|math|del)(code|char)$/.test(cmd) || cmd === 'char') {
          const m = /\s*`(\\?)(\^\^[A-Z]|[\s\S])/y
          m.lastIndex = after
          const x = m.exec(s)
          if (x) { if (cmd === 'catcode' && /^(\^\^[MI]|[\s%\\])$/.test(x[2])) special = true; span(after, m.lastIndex); i = m.lastIndex; continue }
          if (cmd === 'catcode' && /^\s*(9|10|13|32|37|92)(?!\d)/.test(s.slice(after, after + 12))) special = true
        }
        i = after
      }
    }
  }
  while (open.length) { const x = open[open.length - 1]; if (x.kind !== '[') wrong(x.at); lone() }
  return { spans, hide, broken, special, lines }
}

/** What stays between two letters means nothing, a space or a new paragraph. After a comment the line end belongs to the comment. */
const count = (gap: string) => gap.split('\n').length - 1
const sense = (gap: string, afterComment: boolean) => { const n = count(gap); return n > 1 ? 'P' : afterComment ? '' : gap ? 'S' : '' }

export type Trouble = { problem: 'broken'; line: number } | { problem: 'special' }
/** `ask` is what the program gets. `masked` is the same with every letter at its old place. */
export interface Prepared { text: string; masked: string; ask: string; name: string; read: Read; own: Known }

export function prepare(name: string, text: string, files: FileEntry[]): Prepared | Trouble {
  const own = known([text, ...files.filter((f) => f.name !== name && f.data === undefined && /\.(tex|sty|cls|def|cfg)$/i.test(f.name)).map((f) => f.content)]), r = read(text, name, own)
  if (r.special) return { problem: 'special' }
  if (r.broken !== null) return { problem: 'broken', line: lineAt(text, r.broken) }
  const out = text.split('')
  const cover = (from: number, to: number) => { for (let i = from; i < to; i++) if (out[i] !== '\n') out[i] = '.' }
  // The program calls more characters a space than LaTeX does, and would take them away.
  for (let i = 0; i < out.length; i++) if (/[^\S \t\n]|\x85/.test(out[i]) || (bib(name) && /[\\%]/.test(out[i]))) out[i] = '.'
  for (const s of r.spans) cover(s.kind === 'code' ? s.from : s.from + 1, s.to)
  for (const at of r.hide) out[at] = '.'
  const masked = out.join('')
  // It would break a long line at the spaces behind a comment, and it does not see that a line of spaces is empty.
  return { text, masked, ask: masked.replace(/[ \t]+$/gm, ''), name, read: r, own }
}

/** The smallest change from one gap to the other, so that the cursor and the lines around it stay. */
function swap(out: TextChange[], from: number, a: string, b: string) {
  if (a === b) return
  let p = 0, q = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p++
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++
  out.push({ from: from + p, to: from + a.length - q, insert: b.slice(p, b.length - q) })
}

/**
 * The changes to make, in the order of the text, or null when the program changed more than spaces and line ends.
 * `chosen` says whether a line (counted from 1) may change; without it, all may.
 */
export function edits(p: Prepared, answer: string, style: Style, chosen: (line: number) => boolean = () => true): TextChange[] | null {
  const { text, masked, read: { spans, lines } } = p, out: TextChange[] = []
  let i = 0, j = 0, line = 1, at = 0
  for (;;) {
    let a = i, b = j
    while (a < masked.length && WHITE.test(masked[a])) a++
    while (b < answer.length && WHITE.test(answer[b])) b++
    const old = text.slice(i, a), fresh = answer.slice(j, b), last = a >= masked.length, n = count(old), m = count(fresh)
    if (last !== b >= answer.length) return null
    while (at < spans.length && spans[at].to < i) at++
    const kept = spans[at], still = !!old && !!kept && kept.from <= i && kept.to >= a, after = !!kept && kept.kind === 'comment' && kept.to === i
    if (old && !still) {
      if (last) {
        const want = lines ? '\n'.repeat(n) : n > 1 && !/\\end\{document\}\s*$/.test(text) ? '\n\n' : '\n'.repeat(Math.min(n, 1))
        if (i > 0 && chosen(line)) swap(out, i, old, want)
      } else if (n) {
        const first = old.indexOf('\n'), end = old.lastIndexOf('\n') + 1, here = chosen(line), there = chosen(line + n)
        if (here) swap(out, i, old.slice(0, first), '')
        if (here && there) swap(out, i + first, old.slice(first, end), '\n'.repeat(lines ? n : Math.min(n, 2)))
        if (there && m) swap(out, i + end, old.slice(end), fresh.slice(fresh.lastIndexOf('\n') + 1))
      } else if (i === 0) { if (chosen(1)) swap(out, 0, old, fresh.slice(fresh.lastIndexOf('\n') + 1)) }
      else if (m === 1 && style.wrap && !lines && !after && !bib(p.name) && chosen(line)) swap(out, i, old, fresh.slice(fresh.indexOf('\n')))
    } else if (!old && i === 0 && fresh && !last && chosen(1)) swap(out, 0, '', fresh.slice(fresh.lastIndexOf('\n') + 1))
    line += n
    if (last) return out
    if (masked[a] !== answer[b]) return null
    i = a + 1; j = b + 1
  }
}

/** Whether these lines are nothing but literal text. */
export function onlyCode(p: Prepared, first: number, last: number) {
  const lines = p.text.split('\n'), from = lines.slice(0, first - 1).reduce((n, l) => n + l.length + 1, 0), to = from + lines.slice(first - 1, last).join('\n').length
  return p.read.spans.some((s) => s.kind === 'code' && s.from <= from && s.to >= to)
}

export function apply(text: string, list: TextChange[]) {
  let out = '', at = 0
  for (const e of list) { out += text.slice(at, e.from) + e.insert; at = e.to }
  return out + text.slice(at)
}

/** What LaTeX reads: every letter, every piece of literal text, and what the gaps in between mean. */
function meaning(s: string, name: string, own: Known) {
  const { spans, broken, special } = read(s, name, own), out: string[] = []
  let at = 0, i = 0, comment = false
  while (i < s.length) {
    while (at < spans.length && spans[at].to <= i) at++
    const x = spans[at]
    if (x && x.from <= i) { out.push(`<${s.slice(i, x.to)}>`); comment = x.kind === 'comment'; i = x.to; continue }
    let e = i
    while (e < s.length && WHITE.test(s[e]) && !(x && e >= x.from)) e++
    // Spaces before the first letter and after the last line mean nothing.
    if (e > i) { const gap = s.slice(i, e); out.push(i === 0 ? '' : e === s.length ? (count(gap) > 1 && !/\\end\{document\}\s*$/.test(s) ? '|P' : '') : `|${sense(gap, comment)}`); i = e; continue }
    out.push(s[i++]); comment = false
  }
  return { text: out.join('').replace(/\|(?![PS])/g, ''), broken, special }
}
export function same(p: Prepared, after: string) {
  const bare = (s: string) => s.replace(/[ \t\n]+/g, ''), a = meaning(p.text, p.name, p.own), b = meaning(after, p.name, p.own)
  return bare(p.text) === bare(after) && a.text === b.text && b.broken === null && !b.special
}
