import { lazy, Suspense, useMemo, useRef, useState } from 'react'
import { getData, update, useData, usePrefs, type Collection, type Data, type FileEntry } from './store'
import { added, begun, shelvesOf, sorted, withLibrary, withoutCollection, type Choice } from './collections'
import { apply, diff, mergeText } from './sync'
import { useT } from './i18n'
import { mac, useCommand } from './mac'
import { many } from './Git'
import { Lookup } from './Lookup'
import { Clashes, EditSource, Sources, type Clash } from './Sources'
import { countsOf, NameCollection, SortIn, titleOf, useChoice, UseIn } from './Shelves'
import { Dialog, Icon, Menu, useMedia } from './ui'
import { simple } from './latex/lookup'
import { field, join, lineAt, readBib, type Entry } from './latex/sources'
import { accept, needed, paste, shelfOf, type Pasted } from './latex/shelf'

const FromZotero = lazy(() => import('./Zotero').then((x) => ({ default: x.FromZotero })))
const NAME = 'library.bib'
type Ask = { kind: 'lookup' | 'paste' | 'zotero' } | { kind: 'text'; line?: number } | { kind: 'source'; entry: Entry | null; before: Entry[] } | { kind: 'name'; of?: Collection } | { kind: 'sort'; keys: string[] } | { kind: 'use'; of: Collection }
interface Step { was: Data; now: Data }

/** The library as the same table a .bib file of a project has, with its collections next to it. */
export function Library() {
  const t = useT(), { lang } = usePrefs(), de = lang === 'de', { library, collections, projects } = useData(), [ask, setAsk] = useState<Ask | null>(null), [said, setSaid] = useState<{ text: string; step: Step } | null>(null)
  const files = useMemo((): FileEntry[] => [{ name: NAME, content: library }], [library]), shut = () => setAsk(null), small = useMedia('(max-width: 767.98px)')
  const [view, setView] = useState('all'), open = collections.find((c) => c.id === view), at = open || view === 'loose' ? view : 'all', [picked, setPicked] = useState(new Set<string>())
  const held = useMemo(() => new Set(collections.flatMap((c) => c.keys)), [collections]), counts = useMemo(() => countsOf(library, collections), [library, collections]), all = shelfOf(library).entries, loose = useMemo(() => all.filter((e) => !held.has(e.key)).length, [all, held])
  const own = useMemo(() => new Set(open?.keys), [open]), among = useMemo(() => (at === 'all' ? undefined : at === 'loose' ? (k: string) => !held.has(k) : (k: string) => own.has(k)), [at, held, own])
  const go = (to: string) => { setView(to); setPicked(new Set()) }
  // The steps back and forth, for as long as the page is open. One step holds the library, its collections and what the projects use of them.
  const back = useRef<Step[]>([]), forth = useRef<Step[]>([])
  const put = (change: (d: Data) => Data) => { const was = getData(); update(change); const step = { was, now: getData() }; if (step.now !== was) { back.current.push(step); forth.current = []; setSaid(null) } return step }
  /** What came from elsewhere in the meantime stays. */
  const turn = (from: Step[], to: Step[], one = from.at(-1)) => {
    if (!one) return
    const now = getData()
    from.splice(from.indexOf(one), 1); setSaid(null)
    update((d) => apply(d, diff(one.now, one.was)))
    to.push({ was: now, now: getData() })
  }
  const undo = () => turn(back.current, forth.current), redo = () => turn(forth.current, back.current)
  useCommand('lookup', () => setAsk({ kind: 'lookup' })); useCommand('undo', undo); useCommand('redo', redo)
  /** The projects that would lose this source. */
  const users = (e: Entry) => { const now = getData(); return now.projects.filter((p) => needed(p.files, now.library).some((n) => n.e.at === e.at)).map((p) => (p.trashed ? `${p.title} (${t('Trash')})` : p.title)) }
  const save = (was: string, next: string, lost?: Entry, moved?: Map<string, string>) => {
    if (getData().library !== was) return false
    const step = put((d) => withLibrary(d, next, { moved }).data)
    if (lost) setSaid({ text: t('Deleted: $').replace('$', () => titleOf(lost)), step })
    return true
  }
  const asText = (next: string) => {
    const { loose } = withLibrary(getData(), next), step = put((d) => withLibrary(d, next).data)
    if (loose.length && getData().collections.length) setSaid({ text: `${t('Not in a collection now')}: ${loose.slice(0, 5).map((e) => e.key).join(', ')}${loose.length > 5 ? ' …' : ''}`, step })
  }
  const drop = (c: Collection) => { const step = put((d) => withoutCollection(d, c.id)); go('all'); setSaid({ text: t('Collection deleted: $. The sources stay.').replace('$', () => c.name), step }) }
  const used = open ? projects.filter((p) => !p.trashed && shelvesOf(p, collections)?.some((c) => c.id === open.id)).length : 0, order = sorted(collections, lang), size = (n: number) => n.toLocaleString(lang), n = open ? counts.get(open.id)! : 0
  const views: [string, string, number][] = [['all', t('All sources'), all.length], ['loose', t('Without a collection'), loose]], item = ([id, name, count]: [string, string, number]) => <button key={id} type="button" aria-current={id === at ? 'true' : undefined} title={name} onClick={() => go(id)}><span>{name}</span><small>{size(count)}</small></button>
  const top = open && <div className="coll-bar"><h2 title={open.name}>{open.name}</h2><p>{de ? many(n, 'Quelle', 'Quellen') : many(n, 'source', 'sources')}{used > 0 && ` · ${de ? `in ${many(used, 'Projekt', 'Projekten')}` : `in ${many(used, 'project', 'projects')}`}`}</p>
    <button type="button" className="button plain" onClick={() => setAsk({ kind: 'use', of: open })}>{t('Use in a project')}</button>
    <Menu className="icon-button" label={t('More')} place="right" items={[{ label: t('Rename…'), onPick: () => setAsk({ kind: 'name', of: open }) }, { label: t('Delete collection'), danger: true, onPick: () => drop(open) }]}><Icon name="dots" size={20} /></Menu></div>
  return (
    <div className="library">
      <div className="head"><h1>{t('Library')}</h1><button type="button" className="button plain" onClick={() => setAsk({ kind: 'text' })}>{t('Edit as text')}</button></div>
      <div className="coll-page">
        {small ? <select className="coll-small" aria-label={t('Collections')} value={at} onChange={(e) => (e.target.value === '+' ? setAsk({ kind: 'name' }) : go(e.target.value))}>{views.map(([id, name, count]) => <option key={id} value={id}>{name} ({size(count)})</option>)}{order.map((c) => <option key={c.id} value={c.id}>{c.name} ({size(counts.get(c.id)!)})</option>)}<option value="+">{t('New collection')}…</option></select>
          : <nav className="colls" aria-label={t('Collections')}>{views.map(item)}<h2>{t('Collections')}<button type="button" className="icon-button" aria-label={t('New collection')} title={t('New collection')} onClick={() => setAsk({ kind: 'name' })}><Icon name="add" size={18} /></button></h2>{order.map((c) => item([c.id, c.name, counts.get(c.id)!]))}
            {!order.length && <p className="hint">{t('Sort your sources, for example by work or subject. A project can then use only what belongs to it.')}</p>}</nav>}
        <Sources shelf files={files} library="" name={NAME} top={top} among={among} picked={picked} onPicked={setPicked} onSort={(keys) => setAsk({ kind: 'sort', keys })} onOpen={(entry, before) => setAsk({ kind: 'source', entry, before })} onNew={() => setAsk({ kind: 'source', entry: null, before: [] })}
          onAdd={mac && (() => setAsk({ kind: 'lookup' }))} onZotero={mac && (() => setAsk({ kind: 'zotero' }))} onPaste={() => setAsk({ kind: 'paste' })} onText={(line) => setAsk({ kind: 'text', line })} onUndo={undo} onRedo={redo} />
      </div>
      {said && <p className="undo-bar" role="status"><span>{said.text}</span><button type="button" className="text-button" onClick={() => turn(back.current, forth.current, said.step)}>{t('Undo')}</button></p>}
      {ask?.kind === 'lookup' && mac && <Lookup targets={[{ id: '', name: t('Library'), text: library }]} at={open?.id} onAdd={(_, entry, choice, key) => put((d) => added(d, choice!, entry === null ? d.library : join(d.library, entry), [key]))} onClose={shut} />}
      {ask?.kind === 'source' && <EditSource files={files} library="" name={NAME} entry={ask.entry} before={ask.before} at={open?.id} users={users} onSave={save} onNew={(source, choice) => put((d) => added(d, choice!, join(d.library, source), readBib(source).entries.map((e) => e.key)))} onClose={shut} />}
      {ask?.kind === 'paste' && <Paste at={open?.id} onSave={(next, choice, keys) => put((d) => added(d, choice, next, keys))} onClose={shut} />}
      {ask?.kind === 'text' && <AsText line={ask.line} onSave={asText} onClose={shut} />}
      {ask?.kind === 'zotero' && mac && <Suspense><FromZotero shelf at={open?.id} files={files} library="" name={NAME} now={() => [{ name: NAME, content: getData().library }]} onChange={(next, into) => put((d) => added(d, into!.choice, next.find((f) => f.name === NAME)!.content, into!.keys, into!.moved))} onClose={shut} /></Suspense>}
      {ask?.kind === 'name' && <NameCollection old={ask.of} onClose={shut} onOk={(name) => { if (ask.of) put((d) => ({ ...d, collections: d.collections.map((c) => (c.id === ask.of!.id ? { ...c, name } : c)) })); else { let id = ''; put((d) => { const x = begun(d, { name }); id = x.id; return x.data }); go(id) } }} />}
      {ask?.kind === 'sort' && <SortIn keys={ask.keys} onSave={(change) => { put(change); setPicked(new Set()) }} onClose={shut} />}
      {ask?.kind === 'use' && <UseIn of={ask.of} onSave={put} onClose={shut} />}
    </div>
  )
}

const HOW = 'This could not be changed without touching something else. Please change it in the text.'
/** Fields that would change, and those that would be dropped. */
const rows = (was: Entry, now: Entry) => {
  const value = (e: Entry, n: string) => (e.fields.findLast((f) => f.name === n)?.value ?? '').replace(/\s+/g, ' ').trim()
  return [...(was.type === now.type ? [] : [{ name: '@', was: was.type, now: now.type }]), ...[...new Set([...was.fields, ...now.fields].map((f) => f.name))].map((name) => ({ name, was: value(was, name), now: value(now, name) })).filter((r) => r.was !== r.now)]
}
const sameTitle = (p: Pasted) => simple(field(p.e, 'title')) === simple(field(p.other, 'title'))
function Paste({ at, onSave, onClose }: { at?: string; onSave: (next: string, choice: Choice, keys: string[]) => void; onClose: () => void }) {
  const t = useT(), de = usePrefs().lang === 'de', { library } = useData(), [text, setText] = useState(''), [bad, setBad] = useState(''), [met, setMet] = useState(false), into = useChoice(at)
  const got = useMemo(() => (met ? paste(library, text) : null), [met, library, text]), id = (p: Pasted) => String(p.e.at)
  const finish = (x: ReturnType<typeof paste>, answers = new Map<string, 'keep' | 'swap' | 'both'>()) => {
    const next = accept(getData().library, x, (p) => answers.get(id(p)) ?? 'keep')
    if (next === null) return setBad(HOW)
    // Whoever stays although something else was pasted only comes along when it is the same work.
    onSave(next, into.choice, x.list.flatMap((p) => { const a = p.state === 'clash' ? answers.get(id(p)) ?? 'keep' : 'swap'; return a === 'both' ? [p.free] : a === 'swap' ? [p.e.key] : sameTitle(p) ? [p.other.key] : [] }))
    onClose()
  }
  const submit = () => {
    if (!text.trim() || !into.ready) return
    const x = paste(getData().library, text), lines = x.bib.broken.map((at) => lineAt(text, at))
    if (lines.length) return setBad(`${t('These places can’t be read for certain. Often a brace is missing there. Nothing has been taken over yet:')} ${t('Line')} ${lines.slice(0, 5).join(', ')}${lines.length > 5 ? ' …' : ''}`)
    if (!x.list.length && !x.bib.rest.length) return setBad('No BibTeX entry found in this text.')
    if (x.list.some((p) => p.state === 'clash')) { setBad(''); setMet(true) } else finish(x)
  }
  if (got) {
    const count = (s: Pasted['state']) => got.list.filter((p) => p.state === s).length, fresh = count('new'), same = count('same')
    const clash = (p: Pasted): Clash => ({ id: id(p), title: titleOf(p.e), key: p.e.key, other: !p.old || !sameTitle(p) ? titleOf(p.other) : undefined, free: p.free, can: !!p.old, rows: p.old ? rows(p.old, p.e) : [] })
    return <Clashes from="paste" list={got.list.filter((p) => p.state === 'clash').map(clash)} bad={bad} onClose={onClose} onOk={(answers) => finish(got, answers)}
      rest={[fresh && (de ? `${many(fresh, 'weitere ist', 'weitere sind')} neu` : `${many(fresh, 'more is', 'more are')} new`), same && (de ? `${many(same, 'ist', 'sind')} gleich` : `${many(same, 'is', 'are')} the same`)].filter(Boolean).join(', ')} />
  }
  return (
    <Dialog key="paste" title={t('Paste BibTeX')} onClose={onClose} onSubmit={submit} actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={!text.trim() || !into.ready}>{t('Add')}</button></>}>
      <label className="field">{t('Paste BibTeX entries')}<textarea className="bib-text" rows={9} spellCheck={false} value={text} onChange={(e) => { setText(e.target.value); setBad('') }} placeholder={'@book{key2024,\n  author = {…},\n  title = {…},\n  year = {2024}\n}'} /></label>
      {into.node}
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
