/** Pictures that are pasted or dropped into the text: which ones there are, how they get a form LaTeX can read, and what is written for them. */
import type { FileEntry } from './store'
import { closeGroup } from './latex/scan'
import { folderOf, labelsIn, pathFrom, uncomment } from './latex/project'
import { sameName } from './names'

const PICTURE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|heic|heif|tiff?)$/i
/** The pictures in what was pasted or dropped. A PDF counts only as a file, and copied text always goes first. */
export function picturesIn(d: DataTransfer | null, pasted: boolean): File[] {
  if (!d) return []
  const files = [...d.files].filter((f) => f.type.startsWith('image/') || PICTURE.test(f.name) || /\.pdf$/i.test(f.name)), said = pasted ? d.getData('text/plain').trim() : ''
  // The Finder adds the names of copied files as text; Word and Excel add a picture of copied text.
  return !said || said.split(/[\r\n]+/).every((line) => files.some((f) => line === f.name || line.endsWith(`/${f.name}`))) ? files : []
}

const starts = (b: Uint8Array, ...x: number[]) => x.every((v, i) => b[i] === v)
/** What a file really is, whatever its name says. */
const kindOf = (b: Uint8Array) => (starts(b, 0x89, 0x50, 0x4e, 0x47) ? 'png' : starts(b, 0xff, 0xd8, 0xff) ? 'jpg' : starts(b, 0x25, 0x50, 0x44, 0x46) ? 'pdf' : '')
/** Phones store photos sideways with a note how to turn them. LaTeX does not read that note. */
function turned(b: Uint8Array) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  for (let i = 2; i + 10 < b.length && b[i] === 0xff;) {
    const size = v.getUint16(i + 2)
    if (b[i + 1] === 0xe1 && v.getUint32(i + 4) === 0x45786966) {
      const t = i + 10, end = Math.min(b.length, i + 2 + size)
      if (t + 8 > end) return false
      const little = v.getUint16(t) === 0x4949, at = t + v.getUint32(t + 4, little)
      if (at + 2 > end) return false
      for (let n = v.getUint16(at, little), k = at + 2; n > 0 && k + 12 <= end; n--, k += 12) if (v.getUint16(k, little) === 0x112) return v.getUint16(k + 8, little) > 1
      return false
    }
    if (b[i + 1] === 0xda) return false
    i += 2 + size
  }
  return false
}
async function redraw(f: Blob, as: 'image/png' | 'image/jpeg'): Promise<Blob> {
  const url = URL.createObjectURL(f)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    // Drawings without a size of their own get one, and enough points to be sharp on paper.
    const w = img.naturalWidth || 800, h = img.naturalHeight || 600, k = Math.min(f.type === 'image/svg+xml' ? Math.max(1, 2000 / Math.max(w, h)) : 1, 8000 / Math.max(w, h)), c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k))
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    return await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('empty'))), as, 0.95))
  } finally { URL.revokeObjectURL(url) }
}
const dataUrl = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(b) })

export interface Picture { stem: string; ending: 'png' | 'jpg' | 'pdf'; data: string }
const MIME = { png: 'image/png', jpg: 'image/jpeg', pdf: 'application/pdf' }
export const TOO_BIG = 50 * 1024 * 1024
/** Brings a picture into a form LaTeX can read. PNG, JPEG and PDF stay as they are, byte for byte. */
export async function takePicture(f: File): Promise<Picture | 'big' | 'unknown'> {
  if (f.size > TOO_BIG) return 'big'
  const b = new Uint8Array(await f.arrayBuffer())
  let kind = kindOf(b) as Picture['ending'] | '', blob: Blob = f
  try {
    if (!kind) { blob = await redraw(/\.svg$/i.test(f.name) && f.type !== 'image/svg+xml' ? new Blob([b], { type: 'image/svg+xml' }) : f, 'image/png'); kind = 'png' }
    else if (kind === 'jpg' && turned(b)) blob = await redraw(f, 'image/jpeg')
  } catch { return 'unknown' }
  const stem = f.name.replace(/\.\w+$/, '').normalize('NFC').replace(/[äöüÄÖÜß]/g, (c) => ({ ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' })[c]!).normalize('NFD').replace(/\p{M}/gu, '')
  return { stem: stem.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 80) || 'image', ending: kind, data: (await dataUrl(blob)).replace(/^data:[^;,]*/, `data:${MIME[kind]}`) }
}

/** Gives every picture a place in the folder “images” next to the main file, under a name nothing else has. */
export function placePictures(all: Picture[], files: FileEntry[], root = ''): FileEntry[] {
  const top = folderOf(root), dirs = new Set(files.flatMap((f) => f.name.split('/').slice(0, -1).map((_, i, x) => x.slice(0, i + 1).join('/'))))
  let dir = ''
  for (let n = 1; !dir; n++) { const want = `${top}images${n > 1 ? `-${n}` : ''}`; if (!files.some((f) => sameName(f.name, want))) dir = [...dirs].find((d) => sameName(d, want)) ?? want }
  const taken = files.map((f) => f.name)
  return all.map((p) => {
    let name = `${dir}/${p.stem}.${p.ending}`
    for (let n = 2; taken.some((x) => sameName(x, name)); n++) name = `${dir}/${p.stem}-${n}.${p.ending}`
    taken.push(name)
    return { name, content: '', data: p.data }
  })
}
const path = (f: FileEntry, root = '') => pathFrom(folderOf(root), f.name)
/** The code for the pictures, with the first caption ready to be typed. */
export function figures(fresh: FileEntry[], files: FileEntry[], root: string | undefined, caption: string) {
  const used = new Set(files.flatMap((f) => labelsIn(f).map((l) => l.name)))
  return fresh.map((f, i) => {
    const stem = f.name.split('/').at(-1)!.replace(/\.\w+$/, '')
    let label = `fig:${stem}`
    for (let n = 2; used.has(label); n++) label = `fig:${stem}-${n}`
    used.add(label)
    return `\\begin{figure}[htbp]\n\t\\centering\n\t\\includegraphics[width=0.8\\textwidth]{${path(f, root)}}\n\t\\caption{\${${i + 1}:${caption}}}\n\t\\label{${label}}\n\\end{figure}\n`
  })
}
export const onlyPictures = (fresh: FileEntry[], root?: string) => fresh.map((f) => `\\includegraphics[width=0.8\\textwidth]{${path(f, root)}}`)

/** Pictures need a package. Says where its line goes, or nothing when it is there already. */
export function packageAt(files: FileEntry[], root: FileEntry | undefined): number | null {
  if (!root || files.some((f) => !f.data && /\.(tex|sty|cls)$/i.test(f.name) && /\\(usepackage|RequirePackage)\s*(\[[^\]]*\])?\s*\{[^}]*\b(graphicx|graphics|pdfpages|adjustbox|tikz|svg)\b[^}]*\}/.test(uncomment(f.content)))) return null
  const s = uncomment(root.content), m = /\\documentclass\s*(\[[^\]]*\])?\s*\{/.exec(s), e = m ? closeGroup(s, m.index + m[0].length - 1) : -1
  if (!m || e < 0 || /\{beamer\}/.test(s.slice(m.index, e))) return null
  const line = root.content.indexOf('\n', e)
  return line < 0 ? root.content.length : line
}

const FLOAT = /^(sub|wrap|sideways)?figure\*?$/, AFTER = /^((wrap|sideways)?table|tabular|tabularx|longtable|equation|align|gather|multline|eqnarray|displaymath|math|array|verbatim|lstlisting|minted|tikzpicture|thebibliography|filecontents|comment|acronym|titlepage)\*?$/
/** Where a picture that was put at `at` can stand: never before the start or after the end of the document, nor inside a table or a formula. */
export function spotFor(text: string, at: number): { at: number; bare: boolean; before?: boolean } {
  const s = uncomment(text), begin = /\\begin\s*\{document\}/.exec(s), end = /\\end\s*\{document\}/.exec(s)
  if (begin && at < begin.index + begin[0].length) return { at: begin.index + begin[0].length, bare: false }
  if (end && at > end.index) return { at: end.index, bare: false, before: true }
  const open: { name: string; from: number }[] = []
  for (const m of s.slice(0, at).matchAll(/\\(begin|end)\s*\{([^}\n]*)\}/g)) if (m[1] === 'begin') open.push({ name: m[2], from: m.index }); else { const i = open.findLastIndex((x) => x.name === m[2]); if (i >= 0) open.length = i }
  // In a caption there is no room for a picture, and right there the cursor stands after the last one was put in.
  const inner = open.findLast((x) => FLOAT.test(x.name)), said = inner && [...s.slice(inner.from, at).matchAll(/\\caption\*?\s*(\[[^\]]*\])?\s*\{/g)].at(-1)
  const shut = said ? closeGroup(s, inner.from + said.index + said[0].length - 1) : 0, caption = !!said && (shut < 0 || !s.slice(shut, at).includes('\n'))
  const block = open.find((x) => AFTER.test(x.name) || (caption && FLOAT.test(x.name)))
  if (block) { const e = s.indexOf(`\\end{${block.name}}`, at); return { at: e < 0 ? at : e + block.name.length + 6, bare: false } }
  return { at, bare: open.some((x) => FLOAT.test(x.name)) }
}
