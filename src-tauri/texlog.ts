/** Reads what Tectonic, biber and LaTeX say, and finds the place in the project it belongs to. */
import { closeGroup } from '../src/latex/scan'
import { readBib } from '../src/latex/bib'
import type { Kind, Spot, Sync, TexNote } from '../src/tex'

declare const process: { platform: string }
/** The build puts the system in here. */
export const MAC = process.platform === 'darwin', WIN = process.platform === 'win32'
/** As on most disks, upper and lower case and the two ways to write an umlaut count as the same. */
const fold = (s: string) => s.normalize('NFC').toLowerCase()

type Texts = Map<string, string>
/** Everything below counts with the slashes of macOS and Linux. */
const plain = (path: string) => (WIN ? path.replace(/^\\\\\?\\/, '').replaceAll('\\', '/') : path)
const lineAt = (text: string, at: number) => text.slice(0, at).split('\n').length
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The first place in the project a pattern matches, the file with this name first. */
function find(texts: Texts, pattern: RegExp, first = ''): { file: string; line: number } | null {
  for (const [file, text] of [...texts].sort(([a], [b]) => Number(b === first) - Number(a === first))) {
    if (!/\.(tex|sty|cls|tikz)$/i.test(file)) continue
    const m = pattern.exec(text)
    if (m) return { file, line: lineAt(text, m.index) }
  }
  return null
}
/** LaTeX leaves out the ending of files it was told to read. */
function project(name: string, texts: Texts) {
  const n = plain(name).replace(/^\.\//, '').normalize('NFC'), all = [...texts.keys()]
  return all.find((f) => f.normalize('NFC') === n) ?? all.find((f) => f.normalize('NFC') === `${n}.tex`) ?? all.find((f) => n.endsWith(`/${f}`) || n.endsWith(`/${f.replace(/\.tex$/, '')}`)) ?? ''
}
function openBracket(command: string, texts: Texts) {
  for (const [file, text] of texts) {
    if (!/\.tex$/i.test(file)) continue
    const all = new RegExp(`${escape(command)}\\*?\\s*(\\[[^\\]]*\\]\\s*)?\\{`, 'g')
    for (let m; (m = all.exec(text));) if (closeGroup(text, all.lastIndex - 1) < 0) return { file, line: lineAt(text, m.index) }
  }
  return null
}

const RULES: [RegExp, Kind][] = [
  [/Undefined control sequence/, 'undefined'], [/File [`'"]([^'"]+)' not found/, 'missing'], [/Unable to load picture or PDF file ['`"]([^'"]*)/, 'picture'], [/Unknown graphics extension: ([^.]*\.\S+?)\.?$|Cannot determine size of graphic in (\S+)/, 'picture'],
  [/(\\begin\{.*?\}).*ended by (\\end\{.*?\})/, 'ended'], [/File ended while scanning (?:use|text|definition) of (\\?\S+)/, 'open'], [/Paragraph ended before (\\\S+)/, 'paragraph'],
  [/Too many }'s|Extra }, or forgotten|Extra \\endgroup/, 'extra'], [/Environment (\S+) undefined/, 'environment'], [/Missing \$ inserted|Display math should end|allowed only in math mode/, 'math'], [/Missing [{}] inserted/, 'brace'],
  [/Extra alignment tab|Misplaced alignment tab|Misplaced \\omit|Misplaced \\noalign/, 'alignment'], [/Missing number|Illegal unit of measure|Dimension too large/, 'number'], [/missing \\item/, 'item'], [/Double (super|sub)script/, 'double'],
  [/Command (\\\S+) already defined/, 'defined'], [/Option clash for package (\S+?)\.?$/, 'clash'], [/Unknown option [`'"]([^'"]+)/, 'option'], [/Missing \\begin\{document\}/, 'nobegin'], [/Can be used only in preamble/, 'preamble'], [/no line here to end/, 'linebreak'],
  [/Operation not permitted|Permission denied|\(os error (?:5|13)\)/, 'outside'], [/TeX capacity exceeded|Interwoven|Unable to (?:grow|allocate)/, 'big'],
]

export function failure(out: string, texts: Texts, main: string): TexNote {
  const note = (kind: Kind, raw: string, at: { file: string; line: number } | null = null, arg?: string): TexNote => ({ file: at?.file || main, line: at?.line ?? 0, kind, arg, raw: raw.trim(), error: true })
  const net = /failed to download "([^"]+)"/.exec(out) ?? (/failed to lookup address|error sending request|dns error|please check your network/.test(out) ? /failure fetching "([^"]+)"/.exec(out) ?? [out, ''] : null)
  if (net) return note('offline', 'network', net[1] ? find(texts, new RegExp(`\\{[^}]*\\b${escape(net[1].replace(/\.\w+$/, ''))}\\b[^}]*\\}`), main) : null, net[1] || undefined)

  // biber reads a copy with another name; which file it was stands in the line before.
  const bib = /ERROR - BibTeX subsystem: [^\n]*?, line (\d+), (.*)/.exec(out)
  if (bib) { const file = project([...out.slice(0, bib.index).matchAll(/Found BibTeX data source '([^']+)'/g)].at(-1)?.[1] ?? '', texts); return note('source', bib[2], file ? { file, line: Number(bib[1]) } : null) }
  const lost = /ERROR - Cannot find '([^']+)'/.exec(out)
  if (lost) return note('missing', lost[0], find(texts, new RegExp(escape(lost[1].replace(/\.bib$/, ''))), main), lost[1])
  if (/external tool (?:exited|failed)|ERROR - /.test(out)) return note('biber', /ERROR - (.*)/.exec(out)?.[1] ?? 'biber')
  if (/no legal \\end found/.test(out)) return note('noend', 'no legal \\end found', { file: main, line: (texts.get(main) ?? '').trimEnd().split('\n').length })

  const all = [...out.matchAll(/^error: (.*)$/gm)].map((m) => m[1]).filter((l) => !/^(something bad happened|the \S+ engine had)/.test(l))
  if (!all.length) return note('dead', out.trim().split('\n').at(-1) ?? '')
  const placed = /^(.+?):(\d+): (.*)$/.exec(all[0]), said = (placed?.[3] ?? all[0]).replace(/^!\s*/, '')
  const file = placed ? project(placed[1], texts) : ''
  // The mistake shows inside a package: the line of the document is then further down in the report.
  const own = /^l\.(\d+) (.*)$/m.exec(out), at = placed && file ? { file, line: Number(placed[2]) } : null
  for (const [pattern, kind] of RULES) {
    const m = pattern.exec(said)
    if (!m) continue
    let arg = m[1] ?? m[2]
    if (kind === 'undefined') {
      const from = out.lastIndexOf('Undefined control sequence'), shown = out.slice(from).split('\n').slice(1, 12).find((l) => /\\[A-Za-z@]+\s*$|\\.\s*$/.test(l))
      arg = (shown && /(\\[A-Za-z@]+|\\.)\s*$/.exec(shown)?.[1]) || (own && /(\\[A-Za-z@]+)/.exec(own[2])?.[1]) || '…'
      return note(kind, said, at ?? find(texts, new RegExp(`${escape(arg)}(?![A-Za-z@])`), main), arg)
    }
    if (kind === 'missing' && /\.(sty|cls)$/.test(arg)) return note('package', said, find(texts, new RegExp(`\\\\(?:usepackage|RequirePackage|documentclass|LoadClass)\\s*(?:\\[[^\\]]*\\])?\\s*\\{[^}]*\\b${escape(arg.replace(/\.\w+$/, ''))}\\b`), main) ?? at, arg.replace(/\.sty$/, ''))
    if (kind === 'missing' && at && /\.(png|jpe?g|pdf|eps)$/i.test(arg)) return note('picture', said, at, arg)
    if (kind === 'ended') return note(kind, said, at, `${m[1]} / ${m[2]}`)
    if (kind === 'open') return note(kind, said, openBracket(arg, texts) ?? at, arg)
    return note(kind, said, at, arg)
  }
  return note('other', said, at, said.replace(/^(LaTeX|Package \S+) Error: /, ''))
}

/** LaTeX breaks the line of the text where it stumbled: what stands before the break ends with the mistake. First inside of a command, then in the file. */
const before = (block: string) => [/^<argument> (.*)$/m, /^l\.\d+ (.*)$/m].map((x) => x.exec(block)?.[1].replaceAll('^^I', '\t').replace(/^\.\.\./, '').trimEnd() ?? '')
/** The last command, sign or word of it. */
const ending = (s: string) => /(\\(?:begin|end)\s*\{[^{}]*\}|\\[A-Za-z@]+\*?|\\.|[^\s])$/u.exec(s)?.[1] ?? ''
/** Finds what LaTeX has quoted. It writes spaces in its own way, and a bibliography changes upper and lower case. The last hit counts. */
function seek(text: string, quoted: string, least: number): { at: number; text: string } | null {
  const end = ending(quoted)
  if (!end) return null
  for (const n of [32, 16, 8, 6]) {
    const tail = quoted.slice(-Math.max(n, end.length)).trim()
    if (tail.length < least) return null
    const m = [...text.matchAll(new RegExp(tail.split(/\s+/).map(escape).join('\\s*'), 'gi'))].at(-1)
    if (m) { const stop = m.index + m[0].length, from = stop - end.length; if (text.slice(from, stop).toLowerCase() === end.toLowerCase()) return { at: from, text: text.slice(from, stop) } }
  }
  return null
}
const spotIn = (text: string, hit: { at: number; text: string }): { line: number; spot: Spot } => ({ line: lineAt(text, hit.at), spot: { at: hit.at - text.lastIndexOf('\n', hit.at - 1) - 1, text: hit.text } })
/** These are never printed as text, so a sign in them is no mistake. */
const SILENT = /^(url|doi|eprint|file|abstract\w*|keywords|crossref|urldate|date-\w+|bdsk-.*)$/
/** The place in a .bib file. With `key` it has to be in that source; without, the quoted text alone has to be clear enough. */
function inSources(texts: Texts, quoted: string[], key?: string): { file: string; line: number; spot?: Spot } | null {
  let source: { file: string; line: number } | null = null
  for (const [file, text] of texts) if (/\.bib$/i.test(file)) for (const e of readBib(text).entries) {
    if (key !== undefined && e.key !== key) continue
    source ??= { file, line: lineAt(text, e.at) }
    const shown = e.fields.filter((f) => !SILENT.test(f.name))
    for (const q of quoted) for (const f of shown) { const hit = seek(text.slice(f.from, f.to), q, key === undefined ? 6 : 1); if (hit) return { file, ...spotIn(text, { ...hit, at: hit.at + f.from }) } }
    // The style may have put the words in another order, but the sign itself is still there.
    const sign = key === undefined ? '' : quoted.map(ending).find((x) => /^[&_^#$]$/.test(x))
    if (sign) for (const f of shown) { const m = new RegExp(`(?<!\\\\)${escape(sign)}`).exec(text.slice(f.from, f.to)); if (m) return { file, ...spotIn(text, { at: f.from + m.index, text: sign }) } }
  }
  return key === undefined ? null : source
}
/** Adds what exactly is wrong in the line of a note. */
export function pinned(note: TexNote, block: string, texts: Texts): TexNote {
  const text = texts.get(note.file), from = block.search(/^! /m)
  if (text === undefined || note.line < 1) return note
  const lines = text.split('\n'), start = (n: number) => lines.slice(0, n).reduce((sum, l) => sum + l.length + 1, 0)
  for (const [i, q] of before(from < 0 ? block : block.slice(from)).entries()) {
    // An argument can begin some lines earlier than where LaTeX noticed.
    const first = i === 0 ? Math.max(0, note.line - 30) : note.line - 1, at = start(first), hit = seek(text.slice(at, start(note.line)), q, 1)
    if (hit) return { ...note, ...spotIn(text, { ...hit, at: hit.at + at }) }
  }
  return note
}
/** All mistakes of the last run, when LaTeX went on in spite of them. `list`: the bibliography LaTeX has read, which nobody wrote by hand. */
export function mistakes(out: string, log: string, list: string, texts: Texts, main: string): TexNote[] {
  const last = out.slice(Math.max(0, out.lastIndexOf('note: Running TeX'), out.lastIndexOf('note: Rerunning TeX'))), blocks = log.split(/^(?=! )/m).slice(1), found = new Map<string, TexNote>()
  let next = 0
  for (const [all, name, n, said] of last.matchAll(/^error: (.+?):(\d+): (.*)$/gm)) {
    const same = blocks.findIndex((b, i) => i >= next && new RegExp(`^l\\.${n}(?: |$)`, 'm').test(b) && b.slice(2, 40).startsWith(said.replace(/^!\s*/, '').slice(0, 30)))
    const block = same < 0 ? '' : blocks[same]
    if (same >= 0) next = same + 1
    let note = failure(`${all}\n${block}`, texts, main)
    if (project(name, texts)) note = pinned(note, block, texts)
    const quoted = before(block), key = /\.bbl$/i.test(name) ? [...list.split('\n').slice(0, Number(n)).join('\n').matchAll(/\\bibitem\s*(?:\[[\s\S]*?\]\s*(?:%\s*)?)?\{([^{}]+)\}/g)].at(-1)?.[1] : undefined
    if (!note.spot || /^\\end(\s*\{document\})?$/.test(note.spot.text)) {
      const there = key !== undefined ? inSources(texts, quoted, key) : quoted[0] ? inSources(texts, [quoted[0]]) : null
      if (there) note = { ...note, ...there }
    }
    // Something a file of LaTeX's own, such as the table of contents, has taken from the text.
    if (!note.line) for (const [file, text] of texts) { const hit = /\.tex$/i.test(file) && quoted.map((q) => seek(text, q, 6)).find(Boolean); if (hit) { note = { ...note, file, ...spotIn(text, hit) }; break } }
    const id = JSON.stringify([note.file, note.line, note.kind, note.arg, note.spot?.at])
    if (!found.has(id)) found.set(id, note)
    if (found.size >= 100) break
  }
  return found.size ? [...found.values()] : [failure(out, texts, main)]
}

/** Things that do not stop LaTeX, but that one wants to know. */
export function warnings(out: string, log: string, sources: string, texts: Texts, main: string): TexNote[] {
  const list = new Map<string, TexNote>()
  // LaTeX breaks its report after 79 letters.
  const text = log.split('\n').reduce((all, l) => { const last = all.length - 1; if (last >= 0 && all[last].length > 0 && all[last].length % 79 === 0) all[last] += l; else all.push(l); return all }, [] as string[]).join('\n')
  const add = (kind: Kind, arg: string, raw: string, pattern?: RegExp, line = 0) => {
    if (list.has(kind + arg) || list.size >= 200) return
    let at = pattern ? find(texts, pattern, main) : null
    if (line && pattern) for (const [f, x] of texts) if (/\.tex$/i.test(f) && pattern.test(x.split('\n')[line - 1] ?? '')) { at = { file: f, line }; break }
    list.set(kind + arg, { file: at?.file || main, line: at?.line ?? 0, kind, arg, raw: raw.replace(/\s+/g, ' ').trim(), error: false })
  }
  const inside = (key: string, commands: string) => new RegExp(`\\\\${commands}[A-Za-z]*\\*?\\s*(?:\\[[^\\]]*\\]\\s*)*\\{[^}]*${escape(key)}[^}]*\\}`)
  const put = (kind: Kind, arg: string, raw: string, file = '', line = 0) => { if (list.size < 200) list.set(kind + arg + file + line, { file: project(file, texts) || main, line, kind, arg, raw, error: false }) }
  const style = /couldn't open style file (\S+?)(?:\.bst)?\s*$/m.exec(sources), base = /couldn't open database file (\S+)/.exec(sources)
  if (style) add('bst', style[1], style[0], /\\bibliographystyle/)
  if (base) add('missing', base[1], base[0], /\\bibliography\s*\{/)
  for (const m of sources.matchAll(/^(.*)---line (\d+) of file (\S+)/gm)) if (/\.bib$/.test(m[3])) put('source', '', m[1], m[3], Number(m[2]))
  for (const m of text.matchAll(/Reference [`']([^']+)' on page \S+ undefined(?: on input\s+line (\d+))?/g)) add('ref', m[1], m[0], inside(m[1], '[A-Za-z]*[rR]ef'), Number(m[2] ?? 0))
  for (const m of text.matchAll(/Citation [`']([^']+)' on page \S+ undefined(?: on input\s+line (\d+))?/g)) add('cite', m[1], m[0], inside(m[1], '[A-Za-z]*[cC]ite'), Number(m[2] ?? 0))
  for (const m of out.matchAll(/WARN - I didn't find a database entry for '([^']+)'/g)) add('cite', m[1], m[0], inside(m[1], '[A-Za-z]*[cC]ite'))
  for (const m of text.matchAll(/Label [`']([^']+)' multiply defined/g)) add('label', m[1], m[0], inside(m[1], 'label'))
  for (const m of text.matchAll(/Missing character: There is no (\S+)(?: \([^)]*\))? in font/gu)) add('letter', m[1], m[0], new RegExp(escape(m[1]), 'u'))
  for (const m of text.replace(/\n\(Font\)\s*/g, ' ').matchAll(/Font shape [`']TU\/([^/]+)\/m\/n' undefined\s*using [`']TU\/(?:lmr|lmss|lmtt)\//g)) add('font', m[1], m[0])
  if (/runsystem\(.*?\)\s*\.\.\.\s*disabled/.test(out)) add('noshell', '', 'shell escape disabled', /\\(?:write18|immediate\s*\\write\s*18|usepackage(?:\[[^\]]*\])?\{minted\})/)
  return [...list.values()]
}

/** Head, foot and frame of a page carry the line LaTeX had reached when the page was full. That text stands on the next page. */
function body(rows: [number, number, number, number, number][]) {
  const frame = rows.find((r) => r[2] === 0 && r[4] === 0)
  if (!frame) return rows
  const late = rows.filter((r) => r[0] === frame[0] && r[1] === frame[1]), text = rows.filter((r) => !late.includes(r)), low = Math.max(...rows.map((r) => r[4]))
  // Only what stands below the last finished line, and is not the foot, can be the beginning of that text.
  const real = late.filter((r) => r[3] > r[2] && r[2] > 0 && r[4] < low - 4 && r[4] >= Math.max(0, ...text.filter((x) => x[4] < low - 4).map((x) => x[4])))
  return [...text, ...real]
}

/** Which line of which file stands where on the pages. Only the project's own files are of interest, not LaTeX's notes beside them. */
export function positions(raw: string, folder: string, names: string[]): Sync {
  const own = new Set(names.map(fold))
  const files: string[] = [], known = new Map<string, number>(), pages: number[][] = []
  const UNIT = 65536 * 72.27 / 72
  let rows: Map<string, [number, number, number, number, number]> | null = null
  const top = `${plain(folder)}/`
  for (const l of raw.split(/\r?\n/)) {
    if (l.startsWith('Input:')) {
      const m = /^Input:(\d+):(.*)$/.exec(l)!
      const path = plain(m[2]).replace(/\/\.\//g, '/')
      if ((WIN ? fold(path).startsWith(fold(top)) : path.startsWith(top)) && own.has(fold(path.slice(top.length)))) { known.set(m[1], files.length); files.push(path.slice(top.length)) }
    } else if (l[0] === '{') rows = new Map()
    else if (l[0] === '}') { if (rows) pages.push(body([...rows.values()]).flat()); rows = null } else if (rows && 'xkg$h('.includes(l[0])) {
      const m = /^.(\d+),(\d+)(?:,\d+)?:(-?\d+),(-?\d+)/.exec(l), f = m && known.get(m[1])
      if (!m || f === undefined || f === null) continue
      const x = Math.round(Number(m[3]) / UNIT), y = Math.round(Number(m[4]) / UNIT), key = `${f},${m[2]},${y}`, row = rows.get(key)
      if (row) { row[2] = Math.min(row[2], x); row[3] = Math.max(row[3], x) } else rows.set(key, [f, Number(m[2]), x, x, y])
    }
  }
  return { files, pages }
}
