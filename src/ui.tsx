import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent as Pressed, type ReactNode } from 'react'
import {
  ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUUpLeftIcon, ArrowUUpRightIcon, CaretDownIcon, CaretLeftIcon, CaretRightIcon, ChatCenteredTextIcon, CheckIcon, CircleHalfIcon, CloudCheckIcon, ClockCounterClockwiseIcon, CopyIcon, DotsThreeIcon, DotsThreeVerticalIcon,
  DownloadSimpleIcon, FilePdfIcon, FilesIcon, FileTextIcon, GearIcon, GitBranchIcon, ArrowUpIcon, LayoutIcon, LinkBreakIcon, MagnifyingGlassIcon, PlusIcon, QuestionIcon, TextAaIcon, TextBIcon, TextIndentIcon, TextItalicIcon, UploadSimpleIcon, XIcon,
} from '@phosphor-icons/react'
import copy from '@material-symbols/svg-400/rounded/content_copy-fill.svg?raw'
import download from '@material-symbols/svg-400/rounded/download.svg?raw'
import pdf from '@material-symbols/svg-400/rounded/picture_as_pdf-fill.svg?raw'
import more from '@material-symbols/svg-400/rounded/more_vert.svg?raw'
import search from '@material-symbols/svg-400/rounded/search.svg?raw'
import down from '@material-symbols/svg-400/rounded/arrow_downward_alt.svg?raw'
import close from '@material-symbols/svg-400/rounded/close.svg?raw'
import add from '@material-symbols/svg-400/rounded/add.svg?raw'
import upload from '@material-symbols/svg-400/rounded/upload.svg?raw'
import file from '@material-symbols/svg-400/rounded/description.svg?raw'
import fileFull from '@material-symbols/svg-400/rounded/description-fill.svg?raw'
import chevron from '@material-symbols/svg-400/rounded/keyboard_arrow_down.svg?raw'
import dots from '@material-symbols/svg-400/rounded/more_horiz.svg?raw'
import undo from '@material-symbols/svg-400/rounded/undo.svg?raw'
import redo from '@material-symbols/svg-400/rounded/redo.svg?raw'
import tidy from '@material-symbols/svg-400/rounded/format_indent_increase.svg?raw'
import bold from '@material-symbols/svg-400/rounded/format_bold.svg?raw'
import italic from '@material-symbols/svg-400/rounded/format_italic.svg?raw'
import right from '@material-symbols/svg-400/rounded/arrow_forward.svg?raw'
import left from '@material-symbols/svg-400/rounded/arrow_back.svg?raw'
import layout from '@material-symbols/svg-400/rounded/space_dashboard.svg?raw'
import help from '@material-symbols/svg-400/rounded/help.svg?raw'
import settings from '@material-symbols/svg-400/rounded/settings.svg?raw'
import history from '@material-symbols/svg-400/rounded/history.svg?raw'
import git from '@material-symbols/svg-400/rounded/fork_right.svg?raw'
import up from '@material-symbols/svg-400/rounded/arrow_upward_alt.svg?raw'
import spelling from '@material-symbols/svg-400/rounded/spellcheck.svg?raw'
import comment from '@material-symbols/svg-400/rounded/comment.svg?raw'
import check from '@material-symbols/svg-400/rounded/check.svg?raw'
import lost from '@material-symbols/svg-400/rounded/link_off.svg?raw'
import cloud from '@material-symbols/svg-400/rounded/cloud_done.svg?raw'
import invert from '@material-symbols/svg-400/rounded/invert_colors.svg?raw'
import { useT } from './i18n'
import { useNew, usePrefs } from './store'

const shapes = { copy, download, pdf, more, search, down, close, add, upload, file, fileFull, chevron, dots, undo, redo, tidy, bold, italic, right, left, layout, help, settings, invert, history, spelling, git, up, comment, check, lost, cloud, log: fileFull }
/** The same signs for the new interface. */
const drawn = {
  copy: CopyIcon, download: DownloadSimpleIcon, pdf: FilePdfIcon, more: DotsThreeVerticalIcon, search: MagnifyingGlassIcon, down: ArrowDownIcon, close: XIcon, add: PlusIcon, upload: UploadSimpleIcon, file: FileTextIcon, fileFull: FilesIcon,
  chevron: CaretDownIcon, dots: DotsThreeIcon, undo: ArrowUUpLeftIcon, redo: ArrowUUpRightIcon, tidy: TextIndentIcon, bold: TextBIcon, italic: TextItalicIcon, right: ArrowRightIcon, left: ArrowLeftIcon, layout: LayoutIcon, help: QuestionIcon,
  settings: GearIcon, invert: CircleHalfIcon, history: ClockCounterClockwiseIcon, spelling: TextAaIcon, git: GitBranchIcon, up: ArrowUpIcon, comment: ChatCenteredTextIcon, check: CheckIcon, lost: LinkBreakIcon, cloud: CloudCheckIcon, log: FileTextIcon,
}
export function Icon({ name, size = 20, className = '' }: { name: keyof typeof shapes; size?: number; className?: string }) {
  const Drawn = drawn[name]
  if (useNew()) return <Drawn size={name === 'chevron' ? 12 : 16} className={className} aria-hidden />
  return <span className={`icon icon-${name} ${className}`} aria-hidden style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: shapes[name] }} />
}

export function useMedia(query: string) {
  return useSyncExternalStore(
    (f) => { const m = matchMedia(query); m.addEventListener('change', f); return () => m.removeEventListener('change', f) },
    () => matchMedia(query).matches,
  )
}

export type Item =
  | { kind: 'line' }
  | { kind: 'head'; label: string; muted?: boolean }
  | { kind?: 'item'; label: string; /** One line below that says what it does. */ note?: string; icon?: ReactNode; end?: ReactNode; keys?: string; selected?: boolean; indent?: boolean; danger?: boolean; disabled?: boolean; href?: string; onPick?: () => void; sub?: Item[] }

interface MenuProps {
  items: Item[]
  label?: string
  className?: string
  /** Which corner of the button the list hangs from */
  place?: 'left' | 'right' | 'above' | 'above right' | 'side' | 'middle'
  children: ReactNode | ((open: boolean) => ReactNode)
}

export function Menu({ items, label, className = '', place = 'left', children }: MenuProps) {
  const [open, setOpen] = useState(false)
  const [sub, setSub] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const byKeyboard = useRef(false)
  const id = useId()
  const t = useT()
  const shown = sub === null ? items : (items[sub] as { sub?: Item[] })?.sub ?? []
  const shut = (focus = false) => { setOpen(false); setSub(null); if (focus) button.current?.focus() }

  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) shut() }
    // Only one list is open at a time, however the next one was opened.
    const other = (e: Event) => { if ((e as CustomEvent).detail !== id) shut() }
    document.dispatchEvent(new CustomEvent('menu-open', { detail: id }))
    document.addEventListener('menu-open', other)
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    // Escape closes only this list, whatever has the focus, and never the panel behind it.
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); shut(true) } }
    document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('menu-open', other); document.removeEventListener('keydown', esc, true); document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away) }
  }, [open])
  useEffect(() => {
    if (open && byKeyboard.current) box.current?.querySelector<HTMLElement>('[role^=menuitem]')?.focus()
  }, [open, sub])

  const keys = (e: React.KeyboardEvent) => {
    if (!open) return
    const all = [...(box.current?.querySelectorAll<HTMLElement>('[role^=menuitem]') ?? [])], i = all.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length]?.focus() }
    else if (e.key === 'ArrowUp') { e.preventDefault(); all[(i <= 0 ? all.length : i) - 1]?.focus() }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); all.at(e.key === 'Home' ? 0 : -1)?.focus() }
  }

  return (
    <div className="menu" ref={box} onKeyDown={keys}>
      <button
        ref={button} type="button" className={className} aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
        onPointerDown={() => { byKeyboard.current = false }} onKeyDown={(e) => { if (/^(Enter| |ArrowDown)$/.test(e.key)) byKeyboard.current = true; if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true) } }}
        onClick={() => { if (open) shut(); else setOpen(true) }}
      >
        {typeof children === 'function' ? children(open) : children}
      </button>
      {open && (
        <div className={`menu-list ${place}`} role="menu" id={id}>
          {sub !== null && (
            <button type="button" role="menuitem" className="menu-item" onClick={() => setSub(null)}>
              <span className="menu-icon"><CaretLeftIcon size={16} /></span>{(items[sub] as { label: string }).label}
            </button>
          )}
          {shown.map((it, i) => {
            if (it.kind === 'line') return <div key={i} className="menu-line" role="separator" />
            if (it.kind === 'head') return <div key={i} className={`menu-head${it.muted ? ' muted' : ''}`}>{it.label}</div>
            const inner = (
              <>
                {(it.icon || it.indent) && <span className="menu-icon">{it.icon}</span>}
                <span className="menu-text">{it.label}{it.note && <small>{it.note}</small>}</span>
                {it.selected && !it.end && <CheckIcon size={14} weight="bold" />}
                {it.end}
                {it.keys && <kbd>{it.keys}</kbd>}
                {it.sub && <CaretRightIcon size={14} weight="bold" />}
              </>
            )
            const cls = `menu-item${it.selected && it.icon ? ' selected' : ''}${it.danger ? ' danger' : ''}`
            return it.href
              ? <a key={i} role="menuitem" className={cls} href={it.href} onClick={() => shut()}>{inner}</a>
              : <button key={i} type="button" role="menuitem" className={cls} aria-haspopup={it.sub ? 'menu' : undefined} aria-disabled={it.disabled || undefined}
                  onClick={(e) => { if (it.disabled) return; if (it.sub) { byKeyboard.current = e.detail === 0; setSub(i) } else { shut(true); it.onPick?.() } }}>{inner}</button>
          })}
          {sub !== null && !shown.length && <div className="menu-head muted">{t('No projects here yet.')}</div>}
        </div>
      )}
    </div>
  )
}

/** A long list of rows of one height, of which only those that can be seen are drawn. Arrow keys choose, also from the search field above it. */
export function useRows(count: number, high: number, open: (i: number) => void) {
  const box = useRef<HTMLDivElement>(null), [sel, setSel] = useState(0), [top, setTop] = useState(0)
  const from = Math.max(0, Math.floor(top / high) - 6), to = Math.min(count, from + 32)
  const go = (i: number) => {
    const n = Math.max(0, Math.min(count - 1, i)), b = box.current
    setSel(n)
    if (b) b.scrollTop = Math.min(n * high, Math.max(b.scrollTop, (n + 1) * high - b.clientHeight + 8))
  }
  const keys = (e: Pressed) => {
    const inText = e.target instanceof HTMLInputElement
    const to = { ArrowDown: sel + 1, ArrowUp: sel - 1, PageDown: sel + 10, PageUp: sel - 10, ...(inText ? {} : { Home: 0, End: count - 1 }) }[e.key]
    if (to !== undefined) { e.preventDefault(); go(to) } else if (e.key === 'Enter' && e.target === box.current) { e.preventDefault(); open(sel) }
  }
  const reset = () => { setSel(0); setTop(0); box.current?.scrollTo(0, 0) }
  return { box, sel, setSel, from, to, keys, reset, onScroll: (e: { currentTarget: HTMLElement }) => setTop(e.currentTarget.scrollTop) }
}
/** Marks what was searched for. */
export function Hit({ text, find }: { text: string; find: string }) {
  const low = text.toLowerCase(), i = find && low.length === text.length ? low.indexOf(find.toLowerCase()) : -1
  return i < 0 ? <>{text}</> : <>{text.slice(0, i)}<mark>{text.slice(i, i + find.length)}</mark>{text.slice(i + find.length)}</>
}

export function Dialog({ title, onClose, children, actions, onSubmit, wide = false, busy = false }: {
  /** Something is under way that only a button of its own can stop. */
  busy?: boolean
  wide?: boolean; title: string; onClose: () => void; children?: ReactNode; actions: ReactNode; onSubmit?: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const t = useT()
  useEffect(() => {
    const d = ref.current!
    if (d.open) return
    d.showModal()
    // The browser would take the first button, the one for closing: typing at once would do nothing, and Enter would close.
    d.querySelector<HTMLElement>('.dialog-body input:is(:not([type]), [type=email], [type=radio]:checked), .dialog-body textarea, footer button')?.focus()
  }, [])
  // React also tells of a dialog that was opened from inside this one. That one closes alone.
  return (
    <dialog ref={ref} className={`dialog${wide ? ' wide' : ''}`} aria-labelledby={id} onClose={(e) => { if (e.target === ref.current) onClose() }} onCancel={(e) => { if (busy) e.preventDefault() }} onKeyDown={(e) => { if (busy && e.key === 'Escape') e.preventDefault() }} onPointerDown={(e) => { if (e.target === ref.current && !busy) ref.current.close() }}>
      <form method="dialog" onSubmit={(e) => { if (onSubmit) { e.preventDefault(); onSubmit() } }}>
        <header>
          <h2 id={id}>{title}</h2>
          {!busy && <button type="button" className="icon-button" aria-label={t('Close')} onClick={() => ref.current?.close()}><Icon name="close" /></button>}
        </header>
        {children && <div className="dialog-body">{children}</div>}
        <footer>{actions}</footer>
      </form>
    </dialog>
  )
}

export function AskDialog({ title, label, value = '', ok, onOk, onClose, check, children }: {
  title: string; label: string; value?: string; ok: string; onOk: (v: string) => void; onClose: () => void; check?: (v: string) => string; children?: ReactNode
}) {
  const [v, setV] = useState(value)
  const t = useT()
  const bad = check?.(v.trim()) ?? ''
  return (
    <Dialog title={title} onClose={onClose} onSubmit={() => { if (v.trim() && !bad) { onOk(v.trim()); onClose() } }}
      actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={!v.trim() || !!bad}>{ok}</button></>}>
      <label className="field">{label}<input autoFocus value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()} /></label>
      {bad && <p className="error" role="alert">{bad}</p>}
      {children}
    </Dialog>
  )
}

export function Note({ title, text, onClose }: { title: string; text: string; onClose: () => void }) {
  return <Dialog title={title} onClose={onClose} actions={<button className="button" autoFocus>OK</button>}><p>{text}</p></Dialog>
}

export function Leaf() {
  return <svg width="22" height="25" viewBox="0 0 30 34" aria-hidden><path d="M3 30C0 15 9 4 29 2c1 17-8 28-22 26" fill="currentColor" /><path d="M2 33C7 22 13 15 21 10" stroke="var(--bg)" strokeWidth="2.4" fill="none" strokeLinecap="round" /></svg>
}
/** Neutral placeholder mark: a simple leaf and the name of this version. */
export function Logo({ tagline = true }: { tagline?: boolean }) {
  const { lang } = usePrefs()
  return (
    <span className="logo">
      <span className="logo-name">
        <svg width="30" height="34" viewBox="0 0 30 34" aria-hidden><path d="M3 30C0 15 9 4 29 2c1 17-8 28-22 26" fill="currentColor" /><path d="M2 33C7 22 13 15 21 10" stroke="var(--bg)" strokeWidth="2.4" fill="none" strokeLinecap="round" /></svg>
        Blattwerk
      </span>
      {tagline && <span className="logo-line">{lang === 'de' ? <>Dein Platz für <b>LaTeX-Texte</b></> : <>Your <b>LaTeX writing</b> space</>}</span>}
    </span>
  )
}

export function Flag({ lang }: { lang: 'en' | 'de' }) {
  return (
    <svg className="flag" width="24" height="24" viewBox="0 0 24 24" aria-hidden>
      {lang === 'de'
        ? <><path fill="#262626" d="M1 4h22v6H1z" /><path fill="#d8232a" d="M1 9.3h22v6H1z" /><path fill="#f6c51b" d="M1 14.7h22V20H1z" /></>
        : <><path fill="#27468f" d="M1 4h22v16H1z" /><path stroke="#fff" strokeWidth="3" d="m1 4 22 16M23 4 1 20" /><path stroke="#fff" strokeWidth="5" d="M12 4v16M1 12h22" /><path stroke="#d8232a" strokeWidth="3" d="M12 4v16M1 12h22" /></>}
    </svg>
  )
}
