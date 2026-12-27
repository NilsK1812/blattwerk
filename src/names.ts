/** File names a Mac disk can hold. */
import type { FileEntry } from './store'

export const sameName = (a: string, b: string) => fold(a) === fold(b)
const fold = (s: string) => s.normalize('NFC').toLowerCase()
/** Files the app never shows: they belong to macOS or are its own unfinished ones. */
export const HIDDEN = /^(\.DS_Store|\.localized|\._.*|\.blattwerk-.*|Icon\r)$/
const cut = (s: string) => { let out = s; while (new TextEncoder().encode(out).length > 240) out = out.slice(1); return out }
/** A name without empty steps, steps upwards or hidden folders. */
export const goodName = (name: string) => {
  const parts = name.replace(/\0/g, '').split('/').filter((x) => x.trim() && x !== '.' && x !== '..')
  return parts.map((x, i) => cut(i < parts.length - 1 ? x.replace(/^\./, '_') : HIDDEN.test(x) ? `_${x}` : x)).join('/') || 'file'
}
/** Makes sure every file of a project can lie next to the others; upper and lower case count as the same. */
export function tidy(files: FileEntry[]): FileEntry[] {
  const taken = new Set<string>(), dirs = new Set<string>()
  let same = true
  const out = files.map((f) => {
    let name = goodName(f.name)
    const ups = () => name.split('/').slice(0, -1).map((_, i, all) => fold(all.slice(0, i + 1).join('/')))
    if (ups().some((x) => taken.has(x))) name = name.replaceAll('/', '-')
    const [, stem, end = ''] = /^(.*?)(\.\w+)?$/s.exec(name)!
    for (let n = 2; taken.has(fold(name)) || dirs.has(fold(name)); n++) name = `${stem}-${n}${end}`
    taken.add(fold(name))
    ups().forEach((x) => dirs.add(x))
    if (name === f.name) return f
    same = false
    return { ...f, name }
  })
  return same ? files : out
}
