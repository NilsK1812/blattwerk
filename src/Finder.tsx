/** One field for everything: files or projects, every command, and the text itself. */
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useT } from './i18n'
import { Icon, type Item } from './ui'
import { keyName, mac, useCommand } from './mac'
import { papers } from './remarks'
import type { FileEntry } from './store'

export interface Line { file: string; line: number; text: string }
/** Lines that contain something, upper and lower case alike. */
export function linesWith(files: FileEntry[], what: string, most: number): Line[] {
  const q = what.trim().toLowerCase(), out: Line[] = []
  if (q) for (const f of papers(files)) if (!f.data) for (const [i, text] of f.content.split('\n').entries()) if (text.toLowerCase().includes(q)) { out.push({ file: f.name, line: i + 1, text: text.trim() }); if (out.length === most) return out }
  return out
}

export interface Row { group: string; label: string; more?: string; run: () => void }
/** Everything that stands in a menu can be found by its name too. */
export const asCommands = (menus: [string, Item[]][]): Row[] => menus.flatMap(([more, items]) => items.flatMap((x) => (x.kind === 'line' || x.kind === 'head' || x.disabled || x.sub ? [] : [{ group: '', more, label: x.label, run: () => { if (x.href) location.hash = x.href; else x.onPick?.() } }])))
/** Opens it from the menu of the app, or in a browser with the key itself. */
export function useFind(on: boolean, open: () => void) {
  useCommand('palette', open)
  useEffect(() => {
    if (!on || mac) return
    const f = (e: KeyboardEvent) => { if ((/Mac|iP/.test(navigator.platform) ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) { e.preventDefault(); open() } }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [on])
}
/** The field at the top that opens it. */
export function FindButton({ hint, onClick }: { hint: string; onClick: () => void }) {
  return <button type="button" className="top-find" title={hint} onClick={onClick}><Icon name="search" /><span>{hint}</span><kbd>{keyName(useT(), 'palette')}</kbd></button>
}
const FEW = 30

export function Finder({ hint, things, commands, text: search, onAll, onClose }: {
  hint: string
  /** What stands first: files, or projects. */
  things: Row[]; commands: Row[]; text: (what: string, most: number) => Row[]
  /** Shows every line that was found in the panel on the left. Where there is none, more of them stand here. */
  onAll?: (what: string) => void; onClose: () => void
}) {
  const t = useT()
  const box = useRef<HTMLDialogElement>(null), list = useRef<HTMLDivElement>(null), gone = useRef(false)
  const [text, setText] = useState(''), [at, setAt] = useState(0), what = useDeferredValue(text), id = useId()
  useEffect(() => { if (!box.current!.open) box.current!.showModal() }, [])
  const rows = useMemo<Row[]>(() => {
    const words = what.toLowerCase().split(/\s+/).filter(Boolean), fits = (s: string) => words.every((w) => s.toLowerCase().includes(w))
    const lines = what.trim().length > 1 ? search(what, onAll ? FEW + 1 : 200) : []
    return [
      ...things.filter((x) => fits(x.label)).slice(0, words.length ? FEW : 6),
      ...commands.filter((x) => fits(`${x.more} ${x.label}`)).map((x) => ({ ...x, group: t('Commands') })),
      ...(onAll ? lines.slice(0, FEW) : lines),
      ...(onAll && lines.length > FEW ? [{ group: t('Text'), label: t('Show all matches'), run: () => onAll(what) }] : []),
    ]
  }, [what, things, commands])
  const now = Math.min(at, rows.length - 1)
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [now, rows])
  // Closed first, so that a command can put the cursor where it belongs.
  const run = (r?: Row) => { if (!r) return; gone.current = true; box.current!.close(); onClose(); r.run() }
  return (
    <dialog ref={box} className="finder" aria-label={t('Search')} onClose={() => { if (!gone.current) onClose() }} onPointerDown={(e) => { if (e.target === box.current) box.current.close() }}>
      <div className="finder-field">
        <Icon name="search" />
        <input autoFocus type="text" role="combobox" aria-expanded aria-controls={id} aria-activedescendant={now >= 0 ? `${id}-${now}` : undefined} aria-label={hint} placeholder={hint} spellCheck={false} value={text}
          onChange={(e) => { setText(e.target.value); setAt(0) }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((now + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % Math.max(1, rows.length)) } else if (e.key === 'Enter') { e.preventDefault(); run(rows[now]) }
          }} />
      </div>
      <div className="finder-list" ref={list} role="listbox" id={id} aria-label={t('Search')}>
        {rows.map((r, i) => (
          <div key={i}>
            {r.group !== rows[i - 1]?.group && <h2 aria-hidden>{r.group}</h2>}
            <div role="option" id={`${id}-${i}`} aria-selected={i === now} className="finder-row" onPointerMove={() => { if (i !== now) setAt(i) }} onClick={() => run(r)}><span>{r.label}</span>{r.more && <small>{r.more}</small>}</div>
          </div>
        ))}
        {!rows.length && <p role="status">{t('Nothing found.')}</p>}
      </div>
    </dialog>
  )
}
