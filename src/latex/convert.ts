import type { FileEntry } from '../store'
import { LINKED } from '../links'
import { ASIDE, COMMENTS } from '../remarks'
import { ending, mime, TEXT } from './kinds'

const tex = (s: string) =>
  s.replace(/[\\{}$&#^_%~]/g, (c) => ({ '\\': '\\textbackslash{}', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}' })[c] ?? '\\' + c)
const HEAD: Record<string, string> = { H1: 'section', H2: 'subsection', H3: 'subsubsection', H4: 'paragraph', H5: 'paragraph', H6: 'paragraph' }
const WRAP: Record<string, string> = { STRONG: 'textbf', B: 'textbf', EM: 'emph', I: 'emph', DEL: 'sout', S: 'sout', SUP: 'textsuperscript', SUB: 'textsubscript', CODE: 'texttt' }

/** Turns simple HTML (from Word or Markdown) into LaTeX, collecting embedded pictures as files. */
function walk(node: Node, files: FileEntry[]): string {
  if (node.nodeType === 3) return tex(node.textContent ?? '').replace(/\s+/g, ' ')
  if (node.nodeType !== 1) return ''
  const el = node as Element, t = el.tagName
  const inside = (e: Element) => [...e.childNodes].map((n) => walk(n, files)).join('')
  if (HEAD[t]) return `\n\n\\${HEAD[t]}{${inside(el).trim()}}\n`
  if (WRAP[t]) return `\\${WRAP[t]}{${inside(el)}}`
  switch (t) {
    case 'P': return `\n\n${inside(el).trim()}\n`
    case 'PRE': return `\n\\begin{verbatim}\n${(el.textContent ?? '').replace(/\n$/, '')}\n\\end{verbatim}\n`
    case 'BLOCKQUOTE': return `\n\\begin{quote}${inside(el)}\\end{quote}\n`
    case 'BR': return '\\\\\n'
    case 'HR': return '\n\n\\hrule\n\n'
    case 'UL': case 'OL': {
      const e = t === 'UL' ? 'itemize' : 'enumerate'
      return `\n\\begin{${e}}\n${[...el.children].map((li) => `  \\item ${inside(li).trim()}\n`).join('')}\\end{${e}}\n`
    }
    case 'A': {
      const h = el.getAttribute('href') ?? ''
      return /^(https?|mailto):/i.test(h) ? `\\href{${h.replace(/([%#])/g, '\\$1')}}{${inside(el)}}` : inside(el)
    }
    case 'IMG': {
      const src = el.getAttribute('src') ?? '', m = /^data:image\/([a-z]+)/.exec(src)
      if (!m) return ''
      const name = `images/image${files.length + 1}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`
      files.push({ name, content: '', data: src })
      return `\\includegraphics[width=0.8\\textwidth]{${name}}`
    }
    case 'TABLE': {
      const rows = [...el.querySelectorAll('tr')].map((r) => [...r.children].map((c) => inside(c).trim().replace(/\s*\n+\s*/g, ' ')))
      const cols = 'l'.repeat(Math.max(1, ...rows.map((r) => r.length)))
      return `\n\\begin{table}[h]\n\\centering\n\\begin{tabular}{${cols}}\n\\hline\n${rows.map((r) => `${r.join(' & ')} \\\\`).join('\n\\hline\n')}\n\\hline\n\\end{tabular}\n\\end{table}\n`
    }
    case 'SCRIPT': case 'STYLE': return ''
  }
  return inside(el)
}

function fromHtml(html: string, title: string): FileEntry[] {
  const pictures: FileEntry[] = []
  const body = walk(new DOMParser().parseFromString(html, 'text/html').body, pictures).replace(/\n{3,}/g, '\n\n').trim()
  return [{
    name: 'main.tex',
    content: `\\documentclass{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage{graphicx}\n\\usepackage{hyperref}\n\n\\title{${tex(title)}}\n\\date{}\n\n\\begin{document}\n\\maketitle\n\n${body}\n\n\\end{document}\n`,
  }, ...pictures]
}

export const safe = (n: string) => n.replace(/[\\/:*?"<>|]/g, '_')

export async function readFile(f: File): Promise<FileEntry> {
  if (TEXT.test(f.name)) return { name: f.name, content: await f.text() }
  const url = await new Promise<string>((ok, no) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result))
    r.onerror = () => no(r.error)
    r.readAsDataURL(f)
  })
  return { name: f.name, content: '', data: url.replace(/^data:[^;,]*/, `data:${mime(f.name)}`) }
}

export async function importFile(f: File): Promise<{ title: string; files: FileEntry[] }> {
  const title = f.name.replace(/\.\w+$/, ''), ext = ending(f.name)
  if (ext === 'zip') {
    const zip = await (await import('jszip')).default.loadAsync(f)
    const wanted = Object.values(zip.files).filter((z) => !z.dir && !/(^|\/)(__MACOSX|\.)/.test(z.name))
    let files = await Promise.all(wanted.map(async (z): Promise<FileEntry> =>
      TEXT.test(z.name)
        ? { name: z.name, content: await z.async('string') }
        : { name: z.name, content: '', data: `data:${mime(z.name)};base64,${await z.async('base64')}` }))
    const root = `${files[0]?.name.split('/')[0]}/`
    if (files.every((x) => x.name.startsWith(root))) files = files.map((x) => ({ ...x, name: x.name.slice(root.length) }))
    if (!files.some((x) => ending(x.name) === 'tex')) throw new Error('no .tex file')
    return { title, files }
  }
  if (ext === 'docx') {
    const mammoth = await import('mammoth')
    return { title, files: fromHtml((await mammoth.convertToHtml({ arrayBuffer: await f.arrayBuffer() })).value, title) }
  }
  if (ext === 'md' || ext === 'markdown') {
    const { marked } = await import('marked')
    return { title, files: fromHtml(await marked.parse(await f.text()), title) }
  }
  if (ext === 'tex') return { title, files: [{ name: 'main.tex', content: await f.text() }] }
  throw new Error('unknown type')
}

/** Comments only go along when the person wants that, and what belongs to Zotero never. */
export async function downloadZip(title: string, projects: { title: string; files: FileEntry[] }[], comments = false) {
  const zip = new (await import('jszip')).default()
  const seen = new Map<string, number>()
  for (const p of projects) {
    const n = (seen.get(p.title) ?? 0) + 1
    seen.set(p.title, n)
    const dir = projects.length > 1 ? `${safe(p.title)}${n > 1 ? ` (${n})` : ''}/` : ''
    for (const f of p.files) if (!LINKED.test(f.name) && (comments || (f.name !== COMMENTS && !ASIDE.test(f.name)))) zip.file(dir + f.name, f.data ? f.data.slice(f.data.indexOf(',') + 1) : f.content, { base64: !!f.data })
  }
  saveAs(await zip.generateAsync({ type: 'blob' }), `${safe(title)}.zip`)
}

export function saveAs(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1e4)
}
