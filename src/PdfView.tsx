/** Shows the real PDF page by page. Only pages near the window are drawn, and an old page stays until the new one is ready. */
// The form for older browsers: with Tauri the page runs in the one of the system, and that can be some years behind.
import { useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from 'react'
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentLoadingTask, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs'
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { Here, PreviewApi } from './Preview'
import type { Built, Sync } from './tex'
import { areasOn, type Area } from './latex/place'

GlobalWorkerOptions.workerSrc = worker
/** Points in the PDF to the pixels of the page at 100 %. */
export const PX = 96 / 72
/** More pixels than this per page would only cost memory. */
const MOST = 20e6

interface Row { file: number; line: number; left: number; right: number; y: number }
const rowsOf = (s: Sync, page: number) => { const p = s.pages[page] ?? [], out: Row[] = []; for (let i = 0; i < p.length; i += 5) out.push({ file: p[i], line: p[i + 1], left: p[i + 2], right: p[i + 3], y: p[i + 4] }); return out }

interface Loaded { doc: PDFDocumentProxy; pages: PDFPageProxy[]; sync: Sync }

function Page({ page, doc, scale, label, root, here, onLink }: { here: Area[]; page: PDFPageProxy; doc: PDFDocumentProxy; scale: number; label: string; root: RefObject<HTMLDivElement | null>; onLink: (doc: PDFDocumentProxy, dest: unknown) => void }) {
  const slot = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const base = page.getViewport({ scale: PX })
  useEffect(() => {
    const o = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: root.current, rootMargin: '800px 0px' })
    o.observe(slot.current!)
    return () => o.disconnect()
  }, [])
  useEffect(() => {
    const at = sheet.current!
    if (!near) { at.replaceChildren(); return }
    let live = true, task: RenderTask | null = null
    const wait = setTimeout(async () => {
      const sharp = Math.min(scale * PX * devicePixelRatio, Math.sqrt(MOST / (page.view[2] * page.view[3] || 1)))
      const canvas = document.createElement('canvas'), view = page.getViewport({ scale: sharp })
      canvas.width = Math.floor(view.width); canvas.height = Math.floor(view.height)
      try {
        task = page.render({ canvas, viewport: view })
        await task.promise
        const text = document.createElement('div'), links = document.createElement('div')
        text.className = 'pdf-text'; links.className = 'pdf-links'
        await new TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport: base }).render()
        for (const a of await page.getAnnotations()) {
          if (a.subtype !== 'Link' || !(a.url || a.dest)) continue
          const [x1, y1] = base.convertToViewportPoint(a.rect[0], a.rect[1]), [x2, y2] = base.convertToViewportPoint(a.rect[2], a.rect[3]), el = document.createElement('a')
          el.style.cssText = `left:${Math.min(x1, x2)}px;top:${Math.min(y1, y2)}px;width:${Math.abs(x2 - x1)}px;height:${Math.abs(y2 - y1)}px`
          if (a.url) { el.href = a.url; el.target = '_blank'; el.rel = 'noreferrer'; el.title = a.url } else { el.href = '#'; el.onclick = (e) => { e.preventDefault(); onLink(doc, a.dest) } }
          links.append(el)
        }
        if (live) at.replaceChildren(canvas, text, links)
      } catch { /* a newer drawing took over */ }
    }, at.childElementCount ? 60 : 0)
    return () => { live = false; clearTimeout(wait); task?.cancel() }
  }, [page, near, scale])
  return (
    <div ref={slot} className="slot" role="group" aria-label={label} style={{ ['--w' as string]: `${base.width}px`, ['--h' as string]: `${base.height}px` }}>
      <div ref={sheet} className="sheet pdf-sheet" style={{ width: base.width, height: base.height }} />
      {here.map((b, i) => <div key={i} className="pdf-here" style={{ left: (b.left - 8) * PX * scale, width: (b.right - b.left + 16) * PX * scale, top: (b.top - 11) * PX * scale, height: (b.bottom - b.top + 16) * PX * scale }} />)}
    </div>
  )
}

export default function PdfView({ built, scale, desk, api, here, onSize, onGoto }: {
  built: Built; here: Here | null; scale: number; desk: RefObject<HTMLDivElement | null>; api: Ref<PreviewApi>; onSize: (w: number, h: number, pages: number) => void; onGoto: (file: string, line: number) => void
}) {
  const paper = useRef<HTMLElement>(null)
  const [now, setNow] = useState<Loaded | null>(null)
  const shown = useRef<PDFDocumentLoadingTask | null>(null)
  useEffect(() => {
    let live = true
    // pdf.js takes the bytes away, so it gets a copy.
    const task = getDocument({ data: built.pdf.slice(), wasmUrl: new URL('pdf/wasm/', document.baseURI).href, standardFontDataUrl: new URL('pdf/fonts/', document.baseURI).href })
    void (async () => {
      const doc = await task.promise, pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)))
      if (!live) return
      const first = pages[0].getViewport({ scale: PX }), before = shown.current
      onSize(first.width, first.height, pages.length)
      setNow({ doc, pages, sync: built.sync })
      shown.current = task
      setTimeout(() => void before?.destroy(), 4000)
    })().catch(() => {})
    return () => { live = false; if (shown.current !== task) void task.destroy() }
  }, [built])
  useEffect(() => () => { void shown.current?.destroy() }, [])

  const slots = () => [...paper.current!.querySelectorAll<HTMLElement>('.slot')]
  const scrollTo = (page: number, y: number) => {
    const s = slots()[page], d = desk.current
    if (!s || !d) return
    d.scrollTo({ top: d.scrollTop + s.getBoundingClientRect().top - d.getBoundingClientRect().top + y * PX * scale - d.clientHeight / 3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  const follow = async (doc: PDFDocumentProxy, dest: unknown) => {
    const to = typeof dest === 'string' ? await doc.getDestination(dest) : (dest as unknown[] | null)
    if (!Array.isArray(to)) return
    const page = typeof to[0] === 'number' ? to[0] : await doc.getPageIndex(to[0] as never), high = now?.pages[page]?.view[3] ?? 0
    scrollTo(page, typeof to[3] === 'number' ? high - to[3] : 0)
  }
  useImperativeHandle(api, () => ({
    ready: () => Promise.resolve(),
    show(file, line) {
      const f = now?.sync.files.indexOf(file) ?? -1
      if (!now || f < 0) return
      // The line itself, otherwise the last one before it that left something on a page.
      let best: { page: number; row: Row } | null = null
      const far = (r: Row) => (r.line <= line ? line - r.line : 1e6 + r.line - line)
      now.sync.pages.forEach((_, page) => rowsOf(now.sync, page).forEach((row) => { if (row.file === f && (!best || far(row) < far(best.row))) best = { page, row } }))
      if (!best) return
      const { page, row } = best as { page: number; row: Row }, mark = document.createElement('div')
      scrollTo(page, row.y)
      mark.className = 'pdf-mark'
      mark.style.top = `${(row.y - 11) * PX * scale}px`
      mark.style.height = `${15 * PX * scale}px`
      slots()[page]?.append(mark)
      mark.animate([{ opacity: 0.55 }, { opacity: 0 }], 1800).onfinish = () => mark.remove()
    },
    where() {
      const top = desk.current!.getBoundingClientRect().top
      for (const [page, s] of slots().entries()) {
        const box = s.getBoundingClientRect()
        if (!now || box.bottom <= top + 4) continue
        const from = (top - box.top) / (PX * scale), row = rowsOf(now.sync, page).filter((r) => r.y > from + 6).sort((a, b) => a.y - b.y)[0]
        if (row) return { file: now.sync.files[row.file], line: row.line }
      }
      return null
    },
  }), [now, scale])

  return (
    <article ref={paper} className="paper pdf"
      onDoubleClick={(e) => {
        const s = (e.target as Element).closest<HTMLElement>('.slot'), page = s ? slots().indexOf(s) : -1
        if (!now || !s || page < 0) return
        const box = s.getBoundingClientRect(), x = (e.clientX - box.left) / (PX * scale), y = (e.clientY - box.top) / (PX * scale)
        const off = (r: Row) => Math.abs(r.y - 3 - y) * 4 + Math.max(0, r.left - x, x - r.right), row = rowsOf(now.sync, page).sort((a, b) => off(a) - off(b))[0]
        if (row) onGoto(now.sync.files[row.file], row.line)
      }}>
      {now?.pages.map((p, i) => <Page key={i} page={p} doc={now.doc} scale={scale} root={desk} here={here ? areasOn(now.sync.pages[i] ?? [], now.sync.files.indexOf(here.file), here) : []} label={`${i + 1} / ${now.pages.length}`} onLink={(d, x) => void follow(d, x)} />)}
    </article>
  )
}
