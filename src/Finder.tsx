/** One field for everything in a project: its files, every command, and the text itself. */
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useT } from './i18n'
import { Icon } from './ui'
import type { FileEntry } from './store'

export interface Line { file: string; line: number; text: string }
/** Lines that contain something, upper and lower case alike. */
export function linesWith(files: FileEntry[], what: string, most: number): Line[] {
  const q = what.trim().toLowerCase(), out: Line[] = []
  if (q) for (const f of files) if (!f.data) for (const [i, text] of f.content.split('\n').entries()) if (text.toLowerCase().includes(q)) { out.push({ file: f.name, line: i + 1, text: text.trim() }); if (out.length === most) return out }
  return out
}

export interface Command { group: string; label: string; run: () => void }
interface Row { group: string; label: string; more?: string; run: () => void }
const FEW = 30

export function Finder({ files, commands, onFile, onLine, onAll, onClose }: {
  files: FileEntry[]; commands: Command[]; onFile: (name: string) => void; onLine: (file: string, line: number) => void
  /** Shows every line that was found in the panel on the left. Small windows have none, so more of them stand here. */
  onAll?: (what: string) => void; onClose: () => void
}) {
  const t = useT()
  const box = useRef<HTMLDialogElement>(null), list = useRef<HTMLDivElement>(null), gone = useRef(false)
  const [text, setText] = useState(''), [at, setAt] = useState(0), what = useDeferredValue(text), id = useId()
  useEffect(() => { if (!box.current!.open) box.current!.showModal() }, [])
  const rows = useMemo<Row[]>(() => {
    const words = what.toLowerCase().split(/\s+/).filter(Boolean), fits = (s: string) => words.every((w) => s.toLowerCase().includes(w))
    const lines = what.trim().length > 1 ? linesWith(files, what, onAll ? FEW + 1 : 200) : []
    return [
      ...files.filter((f) => fits(f.name)).slice(0, words.length ? FEW : 6).map((f) => ({ group: t('Files'), label: f.name, run: () => onFile(f.name) })),
      ...commands.filter((c) => fits(`${c.group} ${c.label}`)).map((c) => ({ group: t('Commands'), label: c.label, more: c.group, run: c.run })),
      ...(onAll ? lines.slice(0, FEW) : lines).map((l) => ({ group: t('Text'), label: l.text, more: `${l.file}, ${l.line}`, run: () => onLine(l.file, l.line) })),
      ...(onAll && lines.length > FEW ? [{ group: t('Text'), label: t('Show all matches'), run: () => onAll(what) }] : []),
    ]
  }, [what, files, commands])
  const now = Math.min(at, rows.length - 1)
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [now, rows])
  // Closed first, so that a command can put the cursor where it belongs.
  const run = (r?: Row) => { if (!r) return; gone.current = true; box.current!.close(); onClose(); r.run() }
  return (
    <dialog ref={box} className="finder" aria-label={t('Search')} onClose={() => { if (!gone.current) onClose() }} onPointerDown={(e) => { if (e.target === box.current) box.current.close() }}>
      <div className="finder-field">
        <Icon name="search" />
        <input autoFocus type="text" role="combobox" aria-expanded aria-controls={id} aria-activedescendant={now >= 0 ? `${id}-${now}` : undefined} aria-label={t('Find a file, command or text')} placeholder={t('Find a file, command or text')} spellCheck={false} value={text}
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
