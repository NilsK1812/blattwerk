import { lazy, Suspense, useMemo, useRef, useState } from 'react'
import { getData, update, useData, usePrefs, type FileEntry } from './store'
import { mergeText } from './sync'
import { useT } from './i18n'
import { mac, useCommand } from './mac'
import { many } from './Git'
import { Lookup } from './Lookup'
import { Clashes, EditSource, Sources, type Clash } from './Sources'
import { Dialog } from './ui'
import { plain } from './latex/bib'
import { simple } from './latex/lookup'
import { field, join, lineAt, readBib, type Entry } from './latex/sources'
import { accept, needed, paste, shelfOf, type Pasted } from './latex/shelf'

const FromZotero = lazy(() => import('./Zotero').then((x) => ({ default: x.FromZotero })))
const NAME = 'library.bib', titleOf = (e: Entry) => plain(field(e, 'title')) || e.key
type Ask = { kind: 'lookup' | 'paste' | 'zotero' } | { kind: 'text'; line?: number } | { kind: 'source'; entry: Entry | null; before: Entry[] }
interface Step { was: string; now: string }

/** The library as the same table a .bib file of a project has. */
export function Library() {
  const t = useT(), { library } = useData(), [ask, setAsk] = useState<Ask | null>(null), [gone, setGone] = useState<{ title: string; step: Step } | null>(null)
  const files = useMemo((): FileEntry[] => [{ name: NAME, content: library }], [library]), shut = () => setAsk(null)
  // The steps back and forth, for as long as the page is open.
  const back = useRef<Step[]>([]), forth = useRef<Step[]>([])
  const put = (next: string) => { const step = { was: getData().library, now: next }; if (step.was === next) return step; update((d) => ({ ...d, library: next })); back.current.push(step); forth.current = []; setGone(null); return step }
  /** What came from elsewhere in the meantime stays. */
  const go = (from: Step[], to: Step[], one = from.at(-1)) => {
    if (!one) return
    const was = getData().library, next = mergeText(one.now, one.was, was)
    from.splice(from.indexOf(one), 1); to.push({ was: next, now: was }); setGone(null)
    update((d) => ({ ...d, library: next }))
  }
  const undo = () => go(back.current, forth.current), redo = () => go(forth.current, back.current)
  useCommand('lookup', () => setAsk({ kind: 'lookup' })); useCommand('undo', undo); useCommand('redo', redo)
  /** The projects that would lose this source. */
  const users = (e: Entry) => { const now = getData(); return now.projects.filter((p) => needed(p.files, now.library).some((n) => n.e.at === e.at)).map((p) => (p.trashed ? `${p.title} (${t('Trash')})` : p.title)) }
  const save = (was: string, next: string, lost?: Entry) => {
    if (getData().library !== was) return false
    const step = put(next)
    if (lost) setGone({ title: titleOf(lost), step })
    return true
  }
  return (
    <div className="library">
      <div className="head"><h1>{t('Library')}</h1><button type="button" className="button plain" onClick={() => setAsk({ kind: 'text' })}>{t('Edit as text')}</button></div>
      <p className="lead">{t('Sources you keep here can be cited by key in every project.')}</p>
      <Sources shelf files={files} library="" name={NAME} onOpen={(entry, before) => setAsk({ kind: 'source', entry, before })} onNew={() => setAsk({ kind: 'source', entry: null, before: [] })}
        onAdd={mac && (() => setAsk({ kind: 'lookup' }))} onZotero={mac && (() => setAsk({ kind: 'zotero' }))} onPaste={() => setAsk({ kind: 'paste' })} onText={(line) => setAsk({ kind: 'text', line })} onUndo={undo} onRedo={redo} />
      {gone && <p className="undo-bar" role="status"><span>{t('Deleted: $').replace('$', () => gone.title)}</span><button type="button" className="text-button" onClick={() => go(back.current, forth.current, gone.step)}>{t('Undo')}</button></p>}
      {ask?.kind === 'lookup' && mac && <Lookup targets={[{ id: '', name: t('Library'), text: library }]} onAdd={(_, entry) => put(join(getData().library, entry))} onClose={shut} />}
      {ask?.kind === 'source' && <EditSource files={files} library="" name={NAME} entry={ask.entry} before={ask.before} users={users} onSave={save} onNew={(source) => put(join(getData().library, source))} onClose={shut} />}
      {ask?.kind === 'paste' && <Paste onSave={put} onClose={shut} />}
      {ask?.kind === 'text' && <AsText line={ask.line} onSave={put} onClose={shut} />}
      {ask?.kind === 'zotero' && mac && <Suspense><FromZotero shelf files={files} library="" name={NAME} now={() => [{ name: NAME, content: getData().library }]} onChange={(next) => put(next.find((f) => f.name === NAME)!.content)} onClose={shut} /></Suspense>}
    </div>
  )
}

const HOW = 'This could not be changed without touching something else. Please change it in the text.'
/** Fields that would change, and those that would be dropped. */
const rows = (was: Entry, now: Entry) => {
  const value = (e: Entry, n: string) => (e.fields.findLast((f) => f.name === n)?.value ?? '').replace(/\s+/g, ' ').trim()
  return [...(was.type === now.type ? [] : [{ name: '@', was: was.type, now: now.type }]), ...[...new Set([...was.fields, ...now.fields].map((f) => f.name))].map((name) => ({ name, was: value(was, name), now: value(now, name) })).filter((r) => r.was !== r.now)]
}
function Paste({ onSave, onClose }: { onSave: (next: string) => void; onClose: () => void }) {
  const t = useT(), de = usePrefs().lang === 'de', { library } = useData(), [text, setText] = useState(''), [bad, setBad] = useState(''), [met, setMet] = useState(false)
  const got = useMemo(() => (met ? paste(library, text) : null), [met, library, text]), id = (p: Pasted) => String(p.e.at)
  const finish = (x: ReturnType<typeof paste>, answers = new Map<string, 'keep' | 'swap' | 'both'>()) => {
    const next = accept(getData().library, x, (p) => answers.get(id(p)) ?? 'keep')
    if (next === null) setBad(HOW); else { onSave(next); onClose() }
  }
  const submit = () => {
    const x = paste(getData().library, text), lines = x.bib.broken.map((at) => lineAt(text, at))
    if (lines.length) return setBad(`${t('These places can’t be read for certain. Often a brace is missing there. Nothing has been taken over yet:')} ${t('Line')} ${lines.slice(0, 5).join(', ')}${lines.length > 5 ? ' …' : ''}`)
    if (!x.list.length && !x.bib.rest.length) return setBad('No BibTeX entry found in this text.')
    if (x.list.some((p) => p.state === 'clash')) { setBad(''); setMet(true) } else finish(x)
  }
  if (got) {
    const count = (s: Pasted['state']) => got.list.filter((p) => p.state === s).length, fresh = count('new'), same = count('same')
    const clash = (p: Pasted): Clash => { const a = simple(field(p.e, 'title')), b = simple(field(p.other, 'title')); return { id: id(p), title: titleOf(p.e), key: p.e.key, other: !p.old || a !== b ? titleOf(p.other) : undefined, free: p.free, can: !!p.old, rows: p.old ? rows(p.old, p.e) : [] } }
    return <Clashes from="paste" list={got.list.filter((p) => p.state === 'clash').map(clash)} bad={bad} onClose={onClose} onOk={(answers) => finish(got, answers)}
      rest={[fresh && (de ? `${many(fresh, 'weitere ist', 'weitere sind')} neu` : `${many(fresh, 'more is', 'more are')} new`), same && (de ? `${many(same, 'ist', 'sind')} gleich` : `${many(same, 'is', 'are')} the same`)].filter(Boolean).join(', ')} />
  }
  return (
    <Dialog key="paste" title={t('Paste BibTeX')} onClose={onClose} onSubmit={submit} actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={!text.trim()}>{t('Add')}</button></>}>
      <label className="field">{t('Paste BibTeX entries')}<textarea className="bib-text" rows={9} spellCheck={false} value={text} onChange={(e) => { setText(e.target.value); setBad('') }} placeholder={'@book{key2024,\n  author = {…},\n  title = {…},\n  year = {2024}\n}'} /></label>
      {bad && <p className="error" role="alert">{t(bad)}</p>}
    </Dialog>
  )
}

/** The whole library as it is stored, to mend what can't be read. */
function AsText({ line, onSave, onClose }: { line?: number; onSave: (next: string) => void; onClose: () => void }) {
  // A text field only knows \n.
  const t = useT(), [crlf] = useState(() => getData().library.includes('\r\n')), plainly = (s: string) => (crlf ? s.replace(/\r\n/g, '\n') : s), [was] = useState(() => plainly(getData().library)), [text, setText] = useState(was), box = useRef<HTMLTextAreaElement>(null)
  const broken = useMemo(() => (text === was ? shelfOf(text) : readBib(text)).broken.map((at) => lineAt(text, at)), [text])
  const jump = (n: number) => {
    const el = box.current!, all = text.split('\n'), from = all.slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0)
    el.focus(); el.setSelectionRange(from, from + all[n - 1].length); el.scrollTop = (n - 4) * 20
  }
  const place = (el: HTMLTextAreaElement | null) => { const first = !box.current; box.current = el; if (first && el && line) requestAnimationFrame(() => jump(line)) }
  return (
    <Dialog wide title={t('Library as text')} onClose={onClose} onSubmit={() => { const next = mergeText(was, text, plainly(getData().library)); onSave(crlf ? next.replace(/\n/g, '\r\n') : next); onClose() }} actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={text === was}>{t('Save')}</button></>}>
      <textarea ref={place} className="bib-text" aria-label={t('Library as text')} rows={20} wrap="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      {broken.length > 0 && <p className="bib-broken" role="status">{t('These places can’t be read for certain. Often a brace is missing there:')} {broken.slice(0, 8).map((n) => <button key={n} type="button" className="text-button" onClick={() => jump(n)}>{t('Line')} {n}</button>)}{broken.length > 8 && ' …'}</p>}
    </Dialog>
  )
}
