import { lazy, Suspense, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { useT } from './i18n'
import { Icon, Menu, type Item } from './ui'
import { paginate } from './latex/pages'
import type { Result } from './latex/render'
import type { Built } from './tex'

/** Only the Mac app makes real PDFs, so a browser never loads this part. */
const PdfView = lazy(() => import('./PdfView'))
/** The real PDF. `running` tells what LaTeX is doing right now. */
export interface Real { on: boolean; built: Built | null; running: string; onSwitch: (on: boolean) => void; onCancel: () => void }

export interface PreviewApi { show: (file: string, line: number) => void; where: () => { file: string; line: number } | null; ready: () => Promise<void> }
type Zoom = 'width' | 'height' | number
const STEPS = [0.5, 0.75, 1, 1.5, 2, 4]
const GAP = 20

const sizes = new Map<string, [number, number]>()
/** Pictures need their size before the text is broken into pages. */
async function measurePictures(html: string) {
  const fresh = [...html.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]).filter((src) => !sizes.has(src))
  await Promise.all([...new Set(fresh)].map(async (src) => {
    const img = new Image()
    img.src = src
    await img.decode().catch(() => {})
    sizes.set(src, [img.naturalWidth, img.naturalHeight])
  }))
  return html.replace(/<img src="([^"]+)"/g, (all, src) => { const s = sizes.get(src); return s?.[0] ? `${all} width="${s[0]}" height="${s[1]}"` : all })
}
let fonts: Promise<unknown> | undefined
const loadFonts = () => (fonts ??= Promise.all(['500 16px "CMU Serif"', '700 16px "CMU Serif"', 'italic 500 16px "CMU Serif"', '700 16px "CMU Sans Serif"', '500 16px "CMU Typewriter Text"'].map((f) => document.fonts.load(f, 'aä„').catch(() => {}))))

export function Preview({ result, real, notes, busy, auto, api, grow, children, onAuto, onCompile, onNotes, onPdf, onZip, onGoto }: {
  result: Result; real?: Real; notes: number; busy: boolean; auto: boolean; api: Ref<PreviewApi>; grow: number; children?: ReactNode
  onAuto: (v: boolean) => void; onCompile: () => void; onNotes: () => void; onPdf: () => void; onZip: () => void; onGoto: (file: string, line: number) => void
}) {
  const t = useT()
  const bench = useRef<HTMLDivElement>(null)
  const paper = useRef<HTMLElement>(null)
  const desk = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<Zoom>('width')
  const [room, setRoom] = useState({ w: 0, h: 0 })
  const [invert, setInvert] = useState(false)
  const [again, setAgain] = useState(0)
  const pdf = useRef<PreviewApi>(null)
  const [sheet, setSheet] = useState({ w: 794, h: 1123 })
  const on = !!real?.on
  // Settles once the sheets show the latest result, so printing never catches an older version.
  const done = useRef<{ promise: Promise<void>; end: () => void }>(null)

  useEffect(() => {
    if (on) return
    let live = true
    const before = done.current
    let end = () => {}
    done.current = { promise: new Promise<void>((r) => { end = () => { r(); before?.end() } }), end: () => end() }
    ;(async () => {
      const [html] = await Promise.all([measurePictures(result.html), loadFonts()])
      if (!live || !bench.current || !paper.current) return
      const sheets = paginate(bench.current, html, result.foot, result.page)
      const look = bench.current.style.cssText, side = `${bench.current.classList.contains('koma') ? ' koma' : ''}${bench.current.classList.contains('slides') ? ' slides' : ''}`
      paper.current.style.cssText = look
      paper.current.lang = result.page.lang
      paper.current.replaceChildren(...sheets.map((s, i) => {
        const slot = document.createElement('div')
        slot.className = 'slot'
        slot.setAttribute('role', 'group')
        slot.setAttribute('aria-label', `${i + 1} / ${sheets.length}`)
        s.className += side
        slot.append(s)
        return slot
      }))
      done.current!.end()
    })()
    return () => { live = false }
  }, [result, again, on])

  // Letters outside the basic set arrive in their own font file; once it is there, lines may break differently.
  useEffect(() => {
    const redo = (e: Event) => { if ((e as FontFaceSetLoadEvent).fontfaces.some((f) => /CMU/.test(f.family))) setAgain((n) => n + 1) }
    document.fonts.addEventListener('loadingdone', redo)
    return () => document.fonts.removeEventListener('loadingdone', redo)
  }, [])

  // The print window needs to know the paper size, which only a style sheet can say.
  const { w, h } = on ? sheet : result.page
  useEffect(() => {
    const s = document.createElement('style')
    s.textContent = `@page { size: ${(w / 96).toFixed(3)}in ${(h / 96).toFixed(3)}in; margin: 0 }`
    document.head.append(s)
    return () => s.remove()
  }, [w, h])

  useLayoutEffect(() => {
    const d = desk.current!
    const see = () => setRoom({ w: d.clientWidth, h: d.clientHeight })
    see()
    const o = new ResizeObserver(see)
    o.observe(d)
    return () => o.disconnect()
  }, [])
  const edge = room.w < 440 ? 8 : GAP
  const scale = Math.max(0.1, zoom === 'width' ? (room.w - 2 * edge) / w : zoom === 'height' ? (room.h - 2 * 12) / h : zoom)
  const old = useRef(scale)
  useLayoutEffect(() => {
    const d = desk.current!
    if (old.current > 0) d.scrollTop *= scale / old.current
    old.current = scale
  }, [scale])

  const reveal = (el: Element) => {
    const d = desk.current!, still = matchMedia('(prefers-reduced-motion: reduce)').matches
    d.scrollTo({ top: d.scrollTop + el.getBoundingClientRect().top - d.getBoundingClientRect().top - d.clientHeight / 3, behavior: still ? 'auto' : 'smooth' })
  }
  useImperativeHandle(api, () => ({
    ready: () => done.current?.promise ?? Promise.resolve(),
    show(file, line) {
      if (on) { pdf.current?.show(file, line); return }
      let best: HTMLElement | null = null
      paper.current!.querySelectorAll<HTMLElement>('[data-line]').forEach((x) => { if (x.dataset.file === file && Number(x.dataset.line) <= line && Number(x.dataset.line) >= Number(best?.dataset.line ?? 0)) best = x })
      if (!best) return
      reveal(best)
      ;(best as HTMLElement).animate([{ backgroundColor: '#ffe58a' }, { backgroundColor: 'transparent' }], 1400)
    },
    where() {
      if (on) return pdf.current?.where() ?? null
      const top = desk.current!.getBoundingClientRect().top
      const x = [...paper.current!.querySelectorAll<HTMLElement>('[data-line]')].find((e) => e.getBoundingClientRect().bottom > top + 4)
      return x ? { file: x.dataset.file!, line: Number(x.dataset.line) } : null
    },
  }))

  const step = (by: number) => { const next = by > 0 ? STEPS.find((x) => x > scale + 0.01) : [...STEPS].reverse().find((x) => x < scale - 0.01); setZoom(next ?? (by > 0 ? 4 : 0.25)) }
  const pct = `${Math.round(scale * 100)}%`
  const zooms: Item[] = [
    { label: t('Zoom in'), onPick: () => step(1) }, { label: t('Zoom out'), onPick: () => step(-1) },
    { label: t('Fit to width'), selected: zoom === 'width', onPick: () => setZoom('width') }, { label: t('Fit to height'), selected: zoom === 'height', onPick: () => setZoom('height') },
    { kind: 'line' }, ...STEPS.map((z): Item => ({ label: `${z * 100}%`, selected: zoom === z, onPick: () => setZoom(z) })),
  ]

  return (
    <section className="preview" aria-label={t('Preview')} style={{ flexGrow: grow }}>
      <div className="preview-bar">
        <div className="compile">
          {real?.running
            ? <button type="button" onClick={real.onCancel}>{t('Cancel')}</button>
            : <button type="button" onClick={onCompile} aria-busy={busy}>{t('Recompile')}</button>}
          <Menu className="compile-more" label={t('Compile options')} items={[
            ...(real ? [
              { kind: 'head', label: t('Shown on the right') }, { label: t('PDF from LaTeX'), selected: on, onPick: () => real.onSwitch(true) }, { label: t('Quick preview'), selected: !on, onPick: () => real.onSwitch(false) },
              ...(on ? [] : [{ kind: 'line' }]),
            ] as Item[] : []),
            ...(on ? [] : [
              { kind: 'head', label: t('Auto compile') },
              { label: t('On'), selected: auto, onPick: () => onAuto(true) }, { label: t('Off'), selected: !auto, onPick: () => onAuto(false) },
            ] as Item[]),
          ]}><Icon name="chevron" size={18} /></Menu>
        </div>
        <button type="button" className="tool" aria-label={`${t('Notes')} (${notes})`} title={t('Notes')} onClick={onNotes}><Icon name="log" size={18} />{notes > 0 && <span className="tool-count">{notes}</span>}</button>
        <button type="button" className="tool" aria-label={t('Download PDF')} title={t('Download PDF')} onClick={onPdf}><Icon name="download" size={18} /></button>
        <span className="grow" />
        <button type="button" className="tool" aria-pressed={invert} aria-label={t('Invert colors')} title={t('Invert colors')} onClick={() => setInvert(!invert)}><Icon name="invert" size={18} /></button>
        <Menu className="tool zoom" place="right" label={`${t('Zoom')} ${pct}`} items={zooms}>{pct}<span className="caret" aria-hidden /></Menu>
        <Menu className="tool" place="right" label={t('More')} items={[
          { label: t('Download PDF'), onPick: onPdf }, { label: t('Download .zip file'), onPick: onZip },
        ]}><Icon name="dots" size={18} /></Menu>
      </div>
      {real?.running && <p className="running" role="status"><i aria-hidden />{real.running}</p>}
      {children}
      <div className={`desk${invert ? ' inverted' : ''}`} ref={desk} tabIndex={0} aria-label={t('Preview')} style={{ ['--zoom' as string]: scale, ['--edge' as string]: `${edge}px` }}>
        {on && (real!.built
          ? <Suspense><PdfView built={real!.built} scale={scale} desk={desk} api={pdf} onSize={(w, h) => setSheet((s) => (s.w === w && s.h === h ? s : { w, h }))} onGoto={onGoto} /></Suspense>
          : !real!.running && <p className="no-pdf">{t('There is no PDF yet. Click “Recompile”, or look under “Notes” if there was a mistake.')}</p>)}
        <article ref={paper} className="paper" hidden={on}
          onClick={(e) => {
            const a = (e.target as Element).closest('a[data-jump]')
            if (!a) return
            e.preventDefault()
            const id = a.getAttribute('href')!.slice(1), target = [...paper.current!.querySelectorAll('[id]')].find((x) => x.id === id)
            if (target) reveal(target.closest('.eq, figure, li, h2, h3, h4, h5') ?? target)
          }}
          onDoubleClick={(e) => {
            const el = (e.target as Element).closest<HTMLElement>('[data-line]')
            if (el) onGoto(el.dataset.file!, Number(el.dataset.line))
          }} />
      </div>
      <div ref={bench} className="bench" aria-hidden />
    </section>
  )
}
