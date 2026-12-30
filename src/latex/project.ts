/** What the files of a project have in common: which one LaTeX starts with, how they name each other, and what they define. */
import type { FileEntry } from '../store'
import { plain } from './bib'
import { closeGroup } from './scan'

/** A main.tex can also be a mere chapter of another document, so it only comes first if it begins one itself. */
export const mainFile = (files: FileEntry[]): FileEntry | undefined =>
  files.find((f) => f.name === 'main.tex' && /^[^%\n]*(\\documentclass|\\begin\s*\{document\})/m.test(f.content)) ??
  files.find((f) => /\.tex$/i.test(f.name) && /^[^%\n]*\\documentclass/m.test(f.content)) ??
  files.find((f) => f.name === 'main.tex') ??
  files.find((f) => /\.tex$/i.test(f.name))
/** The file LaTeX starts with: the open one if it is a whole document, otherwise the project's main file. */
export const rootOf = (files: FileEntry[], current: string) => { const f = files.find((x) => x.name === current); return f && /\.tex$/i.test(f.name) && /^[^%\n]*\\documentclass/m.test(f.content) ? f : mainFile(files) }

/** The folder of a file, with a slash at the end, or nothing. */
export const folderOf = (name = '') => name.slice(0, name.lastIndexOf('/') + 1)
export interface Row { path: string; label: string; depth: number; folder: boolean }
/** The lines of the file list: folders first, and what is in them only if they are open. Folders end with a slash. */
export function rowsOf(names: string[], open: ReadonlySet<string>, folder = '', depth = 0): Row[] {
  const inside = names.filter((n) => n.startsWith(folder)).map((n) => n.slice(folder.length)), sort = (x: string[]) => x.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const folders = sort([...new Set(inside.filter((n) => n.includes('/')).map((n) => n.slice(0, n.indexOf('/'))))])
  return [
    ...folders.flatMap((label) => { const path = `${folder}${label}/`; return [{ path, label, depth, folder: true }, ...(open.has(path) ? rowsOf(names, open, path, depth + 1) : [])] }),
    ...sort(inside.filter((n) => !n.includes('/'))).map((label) => ({ path: folder + label, label, depth, folder: false })),
  ]
}
/** Every folder a file lies in. */
export const foldersOf = (name: string) => [...name.matchAll(/\//g)].map((m) => name.slice(0, m.index + 1))
/** How a file is named from a folder of the project. */
export function pathFrom(folder: string, name: string) {
  const a = folder.split('/').filter(Boolean), b = name.split('/')
  let n = 0
  while (n < a.length && n < b.length - 1 && a[n] === b[n]) n++
  return [...a.slice(n).map(() => '..'), ...b.slice(n)].join('/')
}
/** The file a path in the text means, or nothing. */
export function fileAt(files: FileEntry[], folder: string, path: string, endings: string[] = ['.tex']) {
  const out: string[] = []
  for (const x of `${folder}${path.trim()}`.split('/')) { if (x === '..') out.pop(); else if (x && x !== '.') out.push(x) }
  const name = out.join('/')
  return files.find((f) => f.name === name) ?? files.find((f) => endings.some((e) => f.name === name + e))
}

/** The text without comments. Every other letter stays at its place. */
export const uncomment = (s: string) => s.replace(/(^|[^\\])((?:\\\\)*)%[^\n]*/gm, (all, a: string, b: string) => (a + b).padEnd(all.length))
export const remember = <T,>(make: (f: FileEntry) => T) => { const known = new WeakMap<FileEntry, T>(); return (f: FileEntry) => { if (!known.has(f)) known.set(f, make(f)); return known.get(f)! } }

export interface Label { name: string; kind: '' | 'Figure' | 'Table' | 'Formula' | 'Code'; text: string }
const KINDS: [RegExp, Label['kind']][] = [[/^(sub|wrap|SC|sideways)?figure\*?$/, 'Figure'], [/^((sub|wrap|sideways)?table|longtable|xltabular)\*?$/, 'Table'], [/^(equation|align|alignat|gather|multline|eqnarray|flalign|subequations)\*?$/, 'Formula'], [/^(lstlisting|listing|algorithm)$/, 'Code']]
/** All marks in one file that can be referred to, each with the caption or heading it belongs to. */
export const labelsIn = remember((f: FileEntry): Label[] => {
  if (f.data || !/\.(tex|tikz)$/i.test(f.name)) return []
  const s = uncomment(f.content), out: (Label & { box?: Box })[] = []
  interface Box { name: string; kind: Label['kind']; text: string }
  const open: Box[] = []
  let heading = ''
  const re = /\\(begin|end)\s*\{([^}\n]*)\}|\\(part|chapter|addchap|(?:sub){0,2}section|addsec|(?:sub)?paragraph|caption|captionof|label)\*?(?![a-zA-Z])\s*(\{(?:figure|table)\}(?=\s*[[{]))?\s*(\[[^\]]*\])?\s*\{|(?<=[[,\s])label\s*=\s*\{?([^\s,{}\]]+)/g
  for (let m; (m = re.exec(s));) {
    const [, side, env, cmd, , , option] = m, box = open.findLast((b) => b.kind)
    if (side === 'begin') open.push({ name: env, kind: KINDS.find(([r]) => r.test(env))?.[1] ?? '', text: '' })
    else if (side === 'end') { const i = open.findLastIndex((b) => b.name === env); if (i >= 0) open.length = i }
    else if (option) { if (box?.kind === 'Code') out.push({ name: option, kind: 'Code', text: '', box }) }
    else {
      const from = re.lastIndex - 1, to = closeGroup(s, from), text = to < 0 ? '' : s.slice(from + 1, to - 1)
      if (cmd === 'label') { if (text.trim() && !/[\n#\\]/.test(text)) out.push({ name: text.trim(), kind: box?.kind ?? '', text: heading, box }) }
      else {
        const said = plain(text.replace(/\\(label|footnote|index)\s*\{[^{}]*\}/g, ''))
        if (/^caption/.test(cmd)) { if (box) box.text = said } else heading = said
      }
    }
  }
  return out.map(({ box, name, kind, text }) => ({ name, kind, text: box ? box.text : text }))
})

/** A command or environment a project defines itself. `args` are the ones in braces. */
export interface Own { name: string; args: number; env: boolean }
const spec = (s: string) => (s.replace(/\{[^{}]*\}/g, '').match(/[mrv]/g) ?? []).length
export const ownIn = remember((f: FileEntry): Own[] => {
  if (f.data || !/\.(tex|sty|cls|tikz|def)$/i.test(f.name)) return []
  const s = uncomment(f.content), out: Own[] = []
  const add = (name: string, args = 0, env = false) => { if (name) out.push({ name, args, env }) }
  // The first argument is the optional one when it comes with a default.
  const count = (n?: string, preset?: string) => Math.max(0, Number(n ?? 0) - (preset ? 1 : 0))
  for (const m of s.matchAll(/\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand)\*?\s*\{?\s*\\([a-zA-Z@]+)\s*\}?\s*(?:\[(\d)\])?\s*(\[)?/g)) add(m[1], count(m[2], m[3]))
  for (const m of s.matchAll(/\\DeclareMathOperator\*?\s*\{?\s*\\([a-zA-Z@]+)/g)) add(m[1])
  for (const m of s.matchAll(/\\DeclarePairedDelimiter(?:X|XPP)?\s*\{?\s*\\([a-zA-Z@]+)/g)) add(m[1], 1)
  for (const m of s.matchAll(/\\(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand\s*\{?\s*\\([a-zA-Z@]+)\s*\}?\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)) add(m[1], spec(m[2]))
  for (const m of s.matchAll(/\\(?:long\s*)?(?:def|gdef|edef)\s*\\([a-zA-Z@]+)((?:#\d)*)\s*\{/g)) add(m[1], m[2].length / 2)
  for (const m of s.matchAll(/\\(?:re)?newenvironment\*?\s*\{([^{}]+)\}\s*(?:\[(\d)\])?\s*(\[)?/g)) add(m[1].trim(), count(m[2], m[3]), true)
  for (const m of s.matchAll(/\\(?:New|Renew|Provide|Declare)DocumentEnvironment\s*\{([^{}]+)\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)) add(m[1].trim(), spec(m[2]), true)
  for (const m of s.matchAll(/\\(?:newtheorem\*?|declaretheorem(?:\s*\[[^\]]*\])?|newtcolorbox(?:\s*\[[^\]]*\])?)\s*\{([^{}]+)\}\s*(?:\[(\d)\])?\s*(\[)?/g)) add(m[1].trim(), count(m[2], m[3]), true)
  return out
})
