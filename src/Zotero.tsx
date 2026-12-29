import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePrefs, type FileEntry } from './store'
import { useT } from './i18n'
import { mac } from './mac'
import { many } from './Git'
import { linked, linksIn, nameOfLine, type Joined, type Line } from './links'
import { Dialog, Icon, useRows } from './ui'
import { plain, searchable } from './latex/bib'
import { field, finds, names, readBib, taken } from './latex/sources'
import { below, bring, compare, fetchAll, formOf, here, look, meet, nameOfFound, noOf, present, settle, shelves, sourcesOf, type Ask, type Brought, type Changed, type Collection, type Diff, type Found, type Met, type No, type Remote, type Shelf } from './latex/zotero'
import { Clashes, LABELS, type Answer } from './Sources'
import { freeKey } from './latex/shelf'
import { useChoice } from './Shelves'
import type { Choice } from './collections'

interface Props { files: FileEntry[]; library: string; name: string; /** The files as they are at this very moment. */ now: () => FileEntry[]; onChange: (next: FileEntry[], /** Only for the library. */ into?: { choice: Choice; keys: string[]; moved: Map<string, string> }) => void; onClose: () => void }

/** What helps, for each reason. The names of the setting are those of Zotero itself. */
const HELP: Record<Exclude<No, 'stopped'>, [string, string]> = {
  none: ['Zotero was not found', 'Zotero does not seem to be installed on this computer. You get it for free at zotero.org. After that, open it and try again.'],
  closed: ['Zotero is not open', 'Open Zotero and wait until your library is shown. Then try again.'],
  old: ['This Zotero is too old', 'Blattwerk can read from Zotero 7 or newer. Update Zotero, then try again.'],
  off: ['Zotero does not allow access yet', 'Zotero is running, but does not let other programs read yet. This is how you turn it on:'],
  strange: ['This is not Zotero', 'Another program answers where Zotero usually does. End it or restart your computer, open Zotero and try again.'],
  slow: ['Zotero takes too long', 'Zotero did not answer in time. Perhaps it is still busy starting or syncing. Try again in a moment.'],
  cut: ['The answer was cut off', 'Zotero stopped in the middle of its answer. Nothing was changed. Try again.'],
  big: ['The answer is too big', 'Zotero sent more than Blattwerk reads at once. Nothing was changed. Try a smaller collection.'],
  bad: ['The answer can’t be used', 'Zotero sent something that Blattwerk can’t read for certain. Nothing was changed. Try again, or restart Zotero.'],
  missing: ['This is no longer in Zotero', 'The collection or group was deleted in the meantime. Nothing was changed. Try again to see the current state.'],
  moving: ['Zotero is changing right now', 'Your library changed while it was being read, perhaps because it is syncing. Nothing was changed. Try again in a moment.'],
}
function Help({ no, onAgain, onClose }: { no: Exclude<No, 'stopped'>; onAgain: () => void; onClose: () => void }) {
  const t = useT(), [title, text] = HELP[no]
  return (
    <Dialog key="help" title={t(title)} onClose={onClose} onSubmit={onAgain} actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" autoFocus>{t('Try again')}</button></>}>
      <p>{t(text)}</p>
      {no === 'off' && <><ol className="zot-steps">{['Open the settings in Zotero.', 'Go to “Advanced”.', 'Tick “Allow other applications on this computer to communicate with Zotero”.'].map((x) => <li key={x}>{t(x)}</li>)}</ol>
        <p className="hint">{t('After that, all programs on this computer can read your Zotero library, not only Blattwerk. You can remove the tick at any time.')}</p></>}
    </Dialog>
  )
}

/** Asks Zotero for as long as the window is open, and only for what was wanted last. */
function useZotero() {
  const run = useRef(0), [no, setNo] = useState<No | null>(null), [busy, setBusy] = useState<{ have: number; all: number } | null>(null)
  useEffect(() => () => { run.current = -1 }, [])
  const go = async <T,>(job: (ask: Ask, step: (have: number, all: number) => void) => Promise<T>): Promise<T | undefined> => {
    if (run.current < 0) return
    const mine = ++run.current, live = () => { if (run.current !== mine) throw 'stopped' }
    setNo(null); setBusy({ have: 0, all: 0 })
    try {
      const got = await job(async (w) => { live(); const x = await mac!.zotero(w); live(); return x }, (have, all) => { if (run.current === mine) setBusy({ have, all }) })
      live(); setBusy(null)
      return got
    } catch (e) { if (run.current === mine) { setBusy(null); setNo(noOf(e)) } }
  }
  return { go, no, busy, setNo }
}
function Busy({ at, text }: { at: { have: number; all: number }; text: string }) {
  const { lang } = usePrefs(), num = (n: number) => n.toLocaleString(lang)
  return <p className="zot-busy" role="status">{text}{at.all > 0 && ` ${num(at.have)} / ${num(at.all)}`}<progress value={at.all ? at.have : undefined} max={at.all || undefined} /></p>
}
const keysOf = (library: string) => readBib(library).entries.map((e) => e.key)
const HOW = 'This could not be changed without touching something else. Please change it in the text.'

/** What could not be taken as it is in Zotero. */
function Left({ got, onClose }: { got: Brought; onClose: () => void }) {
  const t = useT(), list = (x: Found[]) => <ul className="names">{x.slice(0, 50).map((f) => <li key={f.item}>{f.title || f.item}</li>)}{x.length > 50 && <li>…</li>}</ul>
  return (
    <Dialog key="left" title={t('Taken from Zotero')} onClose={onClose} onSubmit={onClose} actions={<button className="button" autoFocus>{t('Close')}</button>}>
      {got.left.length > 0 && <><p className="warning">{t('These sources can’t be read for certain and were left out:')}</p>{list(got.left)}</>}
      {got.less.length > 0 && <><p>{t('These sources were taken without a value that does not belong into a .bib file, such as a path on this computer or an unknown command:')}</p>{list(got.less)}</>}
    </Dialog>
  )
}
const Damaged = ({ files }: { files: FileEntry[] }) => { const t = useT(); return linked(files).broken ? <p className="warning">{t('The file with the marks of Zotero is damaged. It is laid aside as it is as soon as something is taken. Until then sources may be unknown here.')}</p> : null }

const HIGH = 48
/** Sources to pick, one by one or a whole collection. */
export function FromZotero({ files, library, name, now, onChange, onClose, shelf: own = false, at }: Props & { /** The collection that is open. */ at?: string; /** Into the library: nothing is connected, and what is there already can be taken once more. */ shelf?: boolean }) {
  const t = useT(), { lang } = usePrefs(), de = lang === 'de', { go, no, busy } = useZotero()
  const [all, setAll] = useState<Shelf[] | null>(null), [place, setPlace] = useState<{ shelf: number; item: string }>({ shelf: 0, item: '' })
  const [lists, setLists] = useState(new Map<string, Found[]>()), [picked, setPicked] = useState(new Map<string, Found>()), [joins, setJoins] = useState(new Map<string, { line: Joined; items: Found[] }>())
  const [typed, setTyped] = useState(''), want = useDeferredValue(typed.trim()), [got, setGot] = useState<Brought | null>(null), [bad, setBad] = useState(''), [taking, setTaking] = useState(false)
  const project = useMemo(() => here(files), [files]), id = `${place.shelf} ${place.item}`, shelf = all?.[place.shelf], list = lists.get(id)
  // The collection in Zotero from which something was ticked last, otherwise the one that is shown.
  const [source, setSource] = useState(''), shownName = shelf?.collections.find((c) => c.item === place.item)?.name ?? '', into = useChoice(at, own ? (picked.size ? source : shownName) : '')
  const form = useMemo(() => formOf(files), [files]), [known, setKnown] = useState(new Map<string, Met>()), [clash, setClash] = useState<{ rows: Parameters<typeof bring>[3]; met: Met[] } | null>(null)
  // Whether what is there says the same is asked on the side. Until it is known, the source can be picked, and it is compared later on.
  useEffect(() => {
    if (!own || !list) return
    let live = true
    const some = list.filter((f) => present(project, f))
    void (async () => {
      for (let i = 0; i < some.length && live; i += 50) {
        const part = some.slice(i, i + 50), rows = await fetchAll(mac!.zotero, part, form)
        if (live) setKnown((old) => { const next = new Map(old); for (const f of part) { const m = meet(project, f, rows.get(f.item), form); if (m) next.set(nameOfFound(f), m) } return next })
      }
    })().catch(() => {})
    return () => { live = false }
  }, [own, list, project, form])
  const open = async (shelf: number, item: string, from = all) => {
    setPlace({ shelf, item }); setTyped('')
    const s = from![shelf]
    if (lists.has(`${shelf} ${item}`)) return
    const items = await go((ask, step) => sourcesOf(ask, s.group, item ? below(s.collections, item) : null, step))
    if (items) setLists((old) => new Map(old).set(`${shelf} ${item}`, items))
  }
  const begin = async () => { const x = await go((ask) => shelves(ask)); if (x) { setAll(x); await open(0, '', x) } }
  useEffect(() => { void begin() }, [])
  const lines = useMemo(() => {
    const order = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' })
    return (list ?? []).map((f) => { const id = nameOfFound(f), there = present(project, f), met = there && own ? known.get(id) : undefined; return { f, id, there, met, have: there && (!own || (!!met?.diffs && !met.diffs.length)), hay: searchable(`${f.title} ${f.author} ${f.year} ${f.key}`) } }).sort((a, b) => order.compare(a.f.who || '\uffff', b.f.who || '\uffff') || order.compare(a.f.title, b.f.title))
  }, [list, project, lang, known])
  const shut = (l: { have: boolean }) => l.have && !own
  const shown = useMemo(() => lines.filter((l) => finds(l.hay, want)), [lines, want]), free = shown.filter((l) => !shut(l)), on = free.filter((l) => picked.has(l.id)).length
  const toggle = (some: typeof lines, yes: boolean) => { if (yes) setSource(shownName); setPicked((old) => { const next = new Map(old); for (const l of some) if (yes && !shut(l)) next.set(l.id, l.f); else next.delete(l.id); return next }) }
  const { box, sel, setSel, from, to, keys, reset, onScroll } = useRows(shown.length, HIGH, (i) => { const l = shown[i]; if (l) toggle([l], !picked.has(l.id)) })
  useEffect(reset, [id, want])
  const parts = shelf && place.item ? below(shelf.collections, place.item) : [], libs = new Set(list?.map((f) => f.lib)), lib = shelf?.group ? `g${shelf.group}` : [...libs][0]
  const line: Joined | null = !own && place.item && lib ? { type: 'collection', lib, item: place.item } : null, joined = !!line && project.joined.some((x) => x.item === line.item)
  const joining = !!line && joins.has(nameOfLine(line))
  const join = (yes: boolean) => { setJoins((old) => { const next = new Map(old); if (yes) next.set(nameOfLine(line!), { line: line!, items: list! }); else next.delete(nameOfLine(line!)); return next }); toggle(lines, yes) }
  const submit = async () => {
    if (taking || (!picked.size && !joins.size) || (own && !into.ready)) return
    setBad(''); setTaking(true)
    const some = [...picked.values()], form = formOf(now()), rows = await go((ask, step) => fetchAll(ask, some, form, step))
    setTaking(false)
    if (!rows) return
    const at = here(now()), met = own ? some.flatMap((f) => { const m = meet(at, f, rows.get(f.item), form); return m?.diffs?.length ? [m] : [] }) : []
    if (met.length) return setClash({ rows, met })
    take(rows)
  }
  /** The keys that second sources get, as the window shows them. */
  const seconds = useMemo(() => { const used = taken(files.find((f) => f.name === name)?.content ?? '', [...picked.values()].map((f) => f.key)); return new Map((clash?.met ?? []).map(({ f, e }) => { const free = freeKey(e.key, used); used.add(free.toLowerCase()); return [nameOfFound(f), free] })) }, [clash])
  const take = (rows: Parameters<typeof bring>[3], answers?: Map<string, Answer>) => {
    const some = [...picked.values()], form = formOf(now())
    // Whatever was taken out of a whole collection by hand does not come back as new.
    const before = now(), h = here(before), more: Line[] = [...joins.values()].flatMap(({ line, items }) => [line, ...items.filter((f) => !picked.has(nameOfFound(f)) && !present(h, f)).map((f): Line => ({ type: 'source', lib: f.lib, item: f.item }))]).filter((x) => x.type === 'collection' || !h.links.has(nameOfLine(x)))
    const out = bring(before, name, some, rows, form, keysOf(library), more, answers && new Map([...answers].map(([id, a]) => [id, a === 'both' ? { key: seconds.get(id)! } : a])))
    if (!out) return setBad(HOW)
    // Whoever is there already only comes into the collection; values that were taken over do not make another source of it.
    if (own) { const after = here(out.files); onChange(out.files, { choice: into.choice, keys: some.flatMap((f) => after.find(f)?.e.key ?? []), moved: new Map((clash?.met ?? []).map(({ e }) => [e.key, e.key])) }) } else onChange(out.files)
    if (out.left.length || out.less.length) setGot(out); else onClose()
  }
  if (got) return <Left got={got} onClose={onClose} />
  if (clash) {
    const fresh = [...picked.values()].filter((f) => !present(project, f)).length
    return <Clashes from="zotero" bad={bad} onClose={onClose} onOk={(answers) => take(clash.rows, answers)} rest={fresh ? (de ? `${many(fresh, 'weitere ist', 'weitere sind')} neu.` : `${many(fresh, 'more is', 'more are')} new.`) : ''}
      list={clash.met.map(({ f, e, diffs }) => { const id = nameOfFound(f); return { id, title: f.title || e.key, key: e.key, free: seconds.get(id)!, can: diffs!.some((d) => !d.fixed), fixed: diffs!.some((d) => d.fixed), rows: diffs!.filter((d) => d.there).map((d) => ({ name: d.name, was: d.here, now: d.there })) } })} />
  }
  if (no && no !== 'stopped') return <Help no={no} onClose={onClose} onAgain={() => { if (all) void open(place.shelf, place.item); else void begin() }} />
  const nav = (n: number, s: Shelf, above: string, deep: number): ReactNode => s.collections.filter((c) => (above ? c.above === above : !s.collections.some((x) => x.item === c.above))).sort((a, b) => a.name.localeCompare(b.name, lang)).map((c: Collection) => (
    <div key={c.item}><button type="button" aria-current={place.shelf === n && place.item === c.item ? 'true' : undefined} style={{ paddingLeft: 10 + Math.min(deep, 5) * 16 }} onClick={() => void open(n, c.item)}><span title={c.name}>{c.name}</span>{c.size > 0 && <small>{c.size.toLocaleString(lang)}</small>}</button>{deep < 30 && nav(n, s, c.item, deep + 1)}</div>))
  const n = own ? picked.size : [...picked.keys()].filter((id) => !present(project, picked.get(id)!)).length
  return (
    <Dialog key="pick" title={t('Sources from Zotero')} onClose={onClose} onSubmit={() => void submit()}
      actions={<><span className="zot-say">{(de ? 'Kommt in $. In Zotero ändert sich nichts.' : 'Goes into $. Nothing changes in Zotero.').replace('$', () => (!own ? name : de ? 'die Bibliothek' : 'the library'))}</span><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button>
        <button className="button" disabled={taking || !!busy || (!n && !joins.size) || (own && !into.ready)}>{taking ? `${t('Reading')}…` : n || !joins.size ? (de ? `${many(n, 'Quelle', 'Quellen')} übernehmen` : `Take ${many(n, 'source', 'sources')}`) : t('Connect collection')}</button></>}>
      <Damaged files={files} />
      <div className="zot">
        <nav aria-label={t('Collections')}>{all?.map((s, i) => <div key={s.group ?? 0}><button type="button" aria-current={place.shelf === i && !place.item ? 'true' : undefined} onClick={() => void open(i, '')}><span>{s.group ? `${t('Group')}: ${s.name}` : t('My library')}</span></button>{nav(i, s, '', 1)}</div>)}</nav>
        <div>
          <label className="past-find"><Icon name="search" size={18} /><input value={typed} spellCheck={false} autoComplete="off" aria-label={t('Search sources')} placeholder={t('Search sources')} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} /></label>
          {busy && <Busy at={busy} text={t('Reading from Zotero')} />}
          {list && !busy && <>
            {line && !joined && <label className="zot-all"><input type="checkbox" checked={joining} onChange={(e) => join(e.target.checked)} /><span>{t('Take the whole collection and connect it')}<small>{t('When comparing, Blattwerk then also shows sources that are new in it.')} {parts.length > 1 ? (de ? `${many(parts.length - 1, 'Untersammlung gehört', 'Untersammlungen gehören')} dazu.` : `${many(parts.length - 1, 'collection below it belongs', 'collections below it belong')} to it.`) : t('Collections below it would belong to it.')} {t('You can end this under “Compare with Zotero”.')}</small></span></label>}
            {(!line || joined) && <label className="zot-all"><input type="checkbox" disabled={!free.length} checked={!!free.length && on === free.length} ref={(x) => { if (x) x.indeterminate = on > 0 && on < free.length }} onChange={(e) => toggle(free, e.target.checked)} /><span>{t('Select all')}{joined && <small>{t('This collection is connected. You can end this under “Compare with Zotero”.')}</small>}</span></label>}
            <div className="zot-list" ref={box} role="listbox" aria-multiselectable tabIndex={0} aria-label={t('Sources')} aria-activedescendant={shown[sel] ? `zot-${sel}` : undefined} onScroll={onScroll} onKeyDown={(e) => { if (e.key === ' ') { e.preventDefault(); const l = shown[sel]; if (l) toggle([l], !picked.has(l.id)) } else keys(e) }}>
              <div role="presentation" style={{ height: shown.length * HIGH }}>{shown.slice(from, to).map((l, k) => { const i = from + k, yes = picked.has(l.id) && !shut(l); return (
                <div key={l.id} id={`zot-${i}`} role="option" aria-selected={yes} aria-disabled={shut(l) || undefined} aria-posinset={i + 1} aria-setsize={shown.length} data-on={i === sel || undefined} className="zot-row" style={{ top: i * HIGH }} onClick={() => { setSel(i); toggle([l], !yes) }}>
                  <input type="checkbox" tabIndex={-1} aria-hidden checked={yes} disabled={shut(l)} readOnly /><span title={l.f.title}>{l.f.title || '–'}<small>{[l.f.who, l.f.key, l.there && !own && t('Already in the project')].filter(Boolean).join(' · ')}{l.there && own && <> · {l.have ? <b>{t('Already there, only comes into the collection')}</b> : <b>{t(l.met?.diffs ? 'Already there, with differences' : 'Already there')}</b>}</>}</small></span><span>{l.f.year}</span>
                </div>) })}</div>
              {!shown.length && <p>{t(list.length ? 'Nothing found.' : 'There are no sources here.')}</p>}
            </div>
          </>}
        </div>
      </div>
      {own && into.node}
      {bad && <p className="error" role="alert">{t(bad)}</p>}
    </Dialog>
  )
}

const label = (t: (s: string) => string, d: Diff) => (LABELS[d.name] ? t(LABELS[d.name]) : d.name)
/** Everything that differs between the project and Zotero. Nothing happens before the person has decided. */
export function WithZotero({ files, library, name, now, onChange, onClose }: Props) {
  const t = useT(), { lang } = usePrefs(), de = lang === 'de', { go, no, busy } = useZotero()
  const [remote, setRemote] = useState<Remote | null>(null), [off, setOff] = useState(new Set<string>()), [flip, setFlip] = useState(new Set<string>()), [take, setTake] = useState(new Map<string, Found>()), [loose, setLoose] = useState(new Map<string, Joined>())
  const [most, setMost] = useState(200), [bad, setBad] = useState(''), [got, setGot] = useState<Brought | null>(null), [taking, setTaking] = useState(false)
  const begin = async () => { setRemote(null); const x = await go((ask, step) => look(now(), ask, step)); if (x) setRemote(x) }
  useEffect(() => { void begin() }, [])
  const plan = useMemo(() => remote && compare(files, name, remote), [remote, files, name]), joined = useMemo(() => linksIn(files).list.filter((x): x is Joined => x.type === 'collection'), [files])
  const swap = <T,>(set: (f: (old: Set<T>) => Set<T>) => void, x: T) => set((old) => { const next = new Set(old); if (!next.delete(x)) next.add(x); return next })
  const theirs = (x: Changed, d: Diff) => !d.fixed && !off.has(nameOfLine(x.link)) && d.both === flip.has(`${nameOfLine(x.link)} ${d.name}`)
  const submit = async () => {
    if (taking || !remote || !plan) return
    setBad(''); setTaking(true)
    const some = [...take.values()], form = formOf(now()), rows = some.length ? await go((ask, step) => fetchAll(ask, some, form, step)) : new Map()
    setTaking(false)
    if (!rows) return
    // The project may have changed since the window was opened. Then the person sees the new state first.
    const before = now()
    if (before !== files) return setBad('The project was changed in the meantime. Please look at it once more.')
    const out = settle(before, name, plan, remote, { fields: new Map(plan.changed.map((x) => [nameOfLine(x.link), new Set(x.diffs.filter((d) => theirs(x, d)).map((d) => d.name))])), take: new Set(take.keys()), loose: [...loose.values()] }, rows, form, keysOf(library))
    if (!out) return setBad(HOW)
    onChange(out.files)
    if (out.left.length || out.less.length) setGot(out); else onClose()
  }
  if (got) return <Left got={got} onClose={onClose} />
  if (no && no !== 'stopped') return <Help no={no} onClose={onClose} onAgain={() => (remote ? void submit() : void begin())} />
  const one = plan?.changed.filter((x) => !x.diffs.some((d) => d.both)) ?? [], two = plan?.changed.filter((x) => x.diffs.some((d) => d.both)) ?? []
  const n = (plan?.changed.filter((x) => x.diffs.some((d) => theirs(x, d))).length ?? 0) + take.size, open = !!plan && (plan.changed.length + plan.fresh.length + loose.size + take.size > 0)
  const show = (v: string) => plain(v) || v || t('empty'), title = (x: Changed) => <>{x.found.title || x.e.key}<small>{x.e.key}</small></>
  const head = (text: string, count: number) => <h3>{text} <span>· {count.toLocaleString(lang)}</span></h3>
  const pick = (list: { found: Found; from?: string }[]) => list.slice(0, most).map(({ found: f, from }) => { const id = nameOfFound(f); return <li key={id}><label><input type="checkbox" checked={take.has(id)} onChange={() => setTake((old) => { const next = new Map(old); if (!next.delete(id)) next.set(id, f); return next })} /><span>{f.title || f.item}<small>{[f.who, f.year, f.key, from && `„${from}“`].filter(Boolean).join(' · ')}</small></span></label></li> })
  const long = plan ? Math.max(one.length, two.length, plan.fresh.length, plan.earlier.length, plan.gone.length, plan.unread.length) : 0
  const plainList = (list: { e: { key: string } & Parameters<typeof names>[0] }[], text: string) => <ul>{list.slice(0, most).map(({ e }) => <li key={e.key}><span>{plain(field(e, 'title')) || e.key}<small>{e.key} · {text}</small></span></li>)}</ul>
  return (
    <Dialog key="sync" title={t('Compare with Zotero')} onClose={onClose} onSubmit={() => (open ? void submit() : onClose())}
      actions={<>{plan && <span className="zot-say">{de ? `${many(plan.same, 'Quelle ist', 'Quellen sind')} gleich.` : `${many(plan.same, 'source is', 'sources are')} the same.`}</span>}
        {(open || !plan) && <button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button>}
        {plan && <button className="button" disabled={taking || !!busy}>{taking ? `${t('Reading')}…` : n ? (de ? `${many(n, 'Quelle', 'Quellen')} übernehmen` : `Take over ${many(n, 'source', 'sources')}`) : t(open ? 'Remember decision' : 'Close')}</button>}</>}>
      {busy && <Busy at={busy} text={t('Reading from Zotero')} />}
      {plan && remote && <div className="zot-sync">
        <Damaged files={files} />
        {plan.away > 0 && <p className="warning">{de ? `${many(plan.away, 'Quelle stammt', 'Quellen stammen')} aus einer Bibliothek, die nicht in diesem Zotero ist, zum Beispiel aus der einer anderen Person oder aus einer Gruppe, in der du nicht bist. Dort lässt sich nichts vergleichen, und im Projekt bleibt alles, wie es ist.` : `${many(plan.away, 'source comes', 'sources come')} from a library that is not in this Zotero, for example that of another person or of a group you are not in. Nothing can be compared there, and everything stays as it is in the project.`}</p>}
        {!plan.away && remote.away.size > 0 && <p className="warning">{t('A connected collection lies in a library that is not in this Zotero. Nothing can be compared there.')}</p>}
        {one.length > 0 && <section>{head(t('Changed in Zotero'), one.length)}<ul>{one.slice(0, most).map((x) => { const id = nameOfLine(x.link), can = x.diffs.some((d) => !d.fixed); return <li key={id}><label><input type="checkbox" disabled={!can} checked={can && !off.has(id)} onChange={() => swap(setOff, id)} /><span>{title(x)}</span></label>
          <dl>{x.diffs.map((d) => <div key={d.name}><dt>{label(t, d)}</dt><dd>{d.here ? <><del>{show(d.here)}</del> → {show(d.there)}</> : <>{t('new:')} {show(d.there)}</>}{d.fixed && <small>{t('Made of an abbreviation or of several pieces. It can only be changed in the text.')}</small>}</dd></div>)}</dl></li> })}</ul></section>}
        {two.length > 0 && <section>{head(t('Changed here and in Zotero'), two.length)}<ul>{two.slice(0, most).map((x) => { const id = nameOfLine(x.link); return <li key={id}><span>{title(x)}</span>{x.diffs.map((d) => { const its = theirs(x, d), key = `${id} ${d.name}`; return (
          <fieldset key={d.name}><legend>{label(t, d)}</legend>
            <label><input type="radio" name={key} checked={!its} onChange={() => { if (its) swap(setFlip, key) }} /><i>{t('Here')}</i><span>{show(d.here)}</span></label>
            <label><input type="radio" name={key} disabled={d.fixed} checked={its} onChange={() => { if (!its) swap(setFlip, key) }} /><i>{t('In Zotero')}</i><span>{show(d.there)}</span></label>
            {d.fixed && <small>{t('Made of an abbreviation or of several pieces. It can only be changed in the text.')}</small>}
          </fieldset>) })}</li> })}</ul></section>}
        {plan.fresh.length > 0 && <section>{head(t('New in connected collections'), plan.fresh.length)}<button type="button" className="text-button" onClick={() => setTake((old) => { const next = new Map(old), all = plan.fresh.every((x) => old.has(nameOfFound(x.found))); for (const x of plan.fresh) if (all) next.delete(nameOfFound(x.found)); else next.set(nameOfFound(x.found), x.found); return next })}>{t('Select all or none')}</button><ul>{pick(plan.fresh)}</ul></section>}
        {plan.gone.length > 0 && <section>{head(t('No longer in Zotero'), plan.gone.length)}{plainList(plan.gone, t('stays in the project'))}</section>}
        {plan.unread.length > 0 && <section>{head(t('Can’t be read for certain'), plan.unread.length)}{plainList(plan.unread, t('stays in the project'))}</section>}
        {plan.earlier.length > 0 && <details><summary>{t('Not taken before, or deleted in the project')} · {plan.earlier.length.toLocaleString(lang)}</summary><ul>{pick(plan.earlier.map((found) => ({ found })))}</ul></details>}
        {long > most && <button type="button" className="text-button" onClick={() => setMost(most + 1000)}>{t('Show more')}</button>}
        {joined.length > 0 && <section>{head(t('Connected collections'), joined.length)}<ul>{joined.map((x) => { const id = nameOfLine(x), l = remote.lists.find((y) => nameOfLine(y.line) === id), gone = remote.lost.some((y) => nameOfLine(y) === id), end = loose.has(id); return (
          <li key={id} className="zot-joined"><span>{l?.name ?? t(gone ? 'No longer in Zotero' : 'In another library')}<small>{end ? t('Will be ended. The sources stay in the project.') : l ? (l.parts ? (de ? `mit ${many(l.parts, 'Untersammlung', 'Untersammlungen')}` : `with ${many(l.parts, 'collection', 'collections')} below it`) : t('without collections below it')) : t('stays in the project')}</small></span>
            <button type="button" className="text-button" onClick={() => setLoose((old) => { const next = new Map(old); if (!next.delete(id)) next.set(id, x); return next })}>{t(end ? 'Keep connection' : 'End connection')}</button></li>) })}</ul></section>}
        {plan.elsewhere > 0 && <p className="hint">{de ? `${many(plan.elsewhere, 'Quelle steht', 'Quellen stehen')} in einer anderen .bib-Datei. Öffne diese, um sie abzugleichen.` : `${many(plan.elsewhere, 'source is', 'sources are')} in another .bib file. Open that one to compare them.`}</p>}
        {plan.many > 0 && <p className="hint">{de ? `Bei ${many(plan.many, 'Quelle', 'Quellen')} gibt es den Schlüssel mehrmals. Sie ${plan.many === 1 ? 'wird' : 'werden'} nicht angefasst.` : `The key of ${many(plan.many, 'source', 'sources')} is there more than once. Nothing is changed there.`}</p>}
        {plan.changed.length + plan.fresh.length > 0 && <p className="hint">{t('What you do not take over is remembered. Blattwerk only asks again when it changes in Zotero once more. Sources you do not take stay available under “Not taken before”.')}</p>}
        {!open && !plan.gone.length && !plan.away && !plan.unread.length && <p>{t('Everything is as it is in Zotero.')}</p>}
      </div>}
      {bad && <p className="error" role="alert">{t(bad)}</p>}
    </Dialog>
  )
}
