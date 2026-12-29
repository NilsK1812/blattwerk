/** Everything that is asked about collections of the library. */
import { useMemo, useState, type ReactNode } from 'react'
import { getData, patchProjects, update, useData, usePrefs, type Collection, type Data, type FileEntry, type Project } from './store'
import { useT } from './i18n'
import { many } from './Git'
import { Dialog, Icon } from './ui'
import { begun, choiceOf, hushed, named, neat, offered, outside, shelvesOf, sorted, sortedInto, type Choice } from './collections'
import { plain } from './latex/bib'
import { field, usesIn, type Entry } from './latex/sources'
import { bibCall, shelfOf, takeOver, targetOf } from './latex/shelf'

export const titleOf = (e: Entry) => plain(field(e, 'title')) || e.key
const listed = (names: string[], de: boolean) => new Intl.ListFormat(de ? 'de' : 'en').format(names)
const quoted = (names: string[], de: boolean) => listed(names.map((n) => (de ? `„${n}“` : `“${n}”`)), de)
const needsBib = (files: FileEntry[], de: boolean) => (de ? 'Dafür muss der Text eine .bib-Datei nennen, zum Beispiel mit $.' : 'For that, the text has to name a .bib file, for example with $.').replace('$', () => bibCall(files)!)
/** Its sources that are really there. */
export const countsOf = (library: string, all: Collection[]) => { const here = new Set(shelfOf(library).entries.map((e) => e.key)); return new Map(all.map((c) => [c.id, c.keys.filter((k) => here.has(k)).length])) }

/** The question into which collection something goes. `at`: chosen before. `hint`: a name for a new one. */
export function useChoice(at?: string, hint = '') {
  const t = useT(), { lang } = usePrefs(), { collections } = useData(), [said, setSaid] = useState<Choice | null>(null)
  const like = hint ? named(collections, hint) : undefined
  const choice: Choice = said ?? (at && collections.some((c) => c.id === at) ? { id: at } : like ? { id: like.id } : hint || !collections.length ? { name: hint } : {})
  const fresh = choice.name !== undefined, old = fresh && named(collections, choice.name!)
  return {
    choice, ready: !!choice.id || !!neat(choice.name ?? ''), node: <>
      {collections.length > 0 && <label className="field">{t('In collection')}<select value={fresh ? '+' : choice.id ?? ''} onChange={(e) => setSaid(e.target.value === '+' ? { name: hint } : { id: e.target.value })}>
        {!fresh && !choice.id && <option value="" disabled>{t('Please choose')}</option>}
        {sorted(collections, lang).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="+">{t('New collection')}…</option></select></label>}
      {fresh && <label className="field">{t('Name of the new collection')}<input spellCheck={false} maxLength={200} value={choice.name} onChange={(e) => setSaid({ name: e.target.value })} /></label>}
      {old && <p className="hint">{t('This collection is there already and is used.')}</p>}
    </>,
  }
}

interface Tick { id: string; name: string; note?: string; count?: number }
/** A list with ticks. From a certain length on it can be searched. */
function Ticks({ list, on, half, label, onTick }: { list: Tick[]; on: Set<string>; half?: Set<string>; label: string; onTick: (id: string, yes: boolean) => void }) {
  const t = useT(), { lang } = usePrefs(), [typed, setTyped] = useState(''), want = typed.trim().toLowerCase(), shown = list.filter((x) => x.name.toLowerCase().includes(want))
  return <>
    {list.length > 8 && <label className="past-find"><Icon name="search" size={18} /><input value={typed} spellCheck={false} autoComplete="off" aria-label={t('Search')} placeholder={t('Search')} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} /></label>}
    <div className="coll-pick" role="group" aria-label={label}>{shown.map((x) => (
      <label key={x.id}><input type="checkbox" checked={on.has(x.id)} ref={(el) => { if (el) el.indeterminate = !!half?.has(x.id) && !on.has(x.id) }} onChange={(e) => onTick(x.id, half?.has(x.id) && !on.has(x.id) ? true : e.target.checked)} /><span>{x.name}{x.note && <small>{x.note}</small>}</span>{x.count !== undefined && <small>{x.count.toLocaleString(lang)}</small>}</label>))}
      {!shown.length && <p className="hint">{t('Nothing found.')}</p>}</div>
  </>
}
const flip = (old: Set<string>, id: string, yes: boolean) => { const next = new Set(old); if (yes) next.add(id); else next.delete(id); return next }

export function NameCollection({ old, onOk, onClose }: { old?: Collection; onOk: (name: string) => void; onClose: () => void }) {
  const t = useT(), { collections } = useData(), [name, setName] = useState(old?.name ?? ''), bad = named(collections, name, old?.id) ? 'There is already a collection with this name.' : ''
  return (
    <Dialog title={t(old ? 'Rename collection' : 'New collection')} onClose={onClose} onSubmit={() => { if (neat(name) && !bad) { onOk(neat(name)); onClose() } }}
      actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={!neat(name) || !!bad}>{t(old ? 'Rename' : 'Create')}</button></>}>
      <label className="field">{t('Name')}<input maxLength={200} value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} /></label>
      {bad && <p className="error" role="alert">{t(bad)}</p>}
      <p className="hint">{t('The name stays on this computer. It stands in no project and on no server.')}</p>
    </Dialog>
  )
}

/** Puts some sources into collections and takes them out of others. What only a part of them is in stays as it is until it is ticked. */
export function SortIn({ keys, onSave, onClose }: { keys: string[]; onSave: (change: (d: Data) => Data) => void; onClose: () => void }) {
  const t = useT(), { lang } = usePrefs(), de = lang === 'de', { collections, library } = useData(), counts = useMemo(() => countsOf(library, collections), [library, collections])
  const inside = useMemo(() => new Map(collections.map((c) => { const has = new Set(c.keys); return [c.id, keys.filter((k) => has.has(k)).length] })), [collections, keys])
  const [on, setOn] = useState(() => new Set(collections.filter((c) => inside.get(c.id) === keys.length).map((c) => c.id))), [half, setHalf] = useState(() => new Set(collections.filter((c) => inside.get(c.id)! > 0 && inside.get(c.id)! < keys.length).map((c) => c.id)))
  const [name, setName] = useState<string | null>(collections.length ? null : ''), idle = !neat(name ?? '') && collections.every((c) => half.has(c.id) || on.has(c.id) === (inside.get(c.id) === keys.length))
  const submit = () => {
    if (idle) return
    onSave((d) => { const at = neat(name ?? '') ? begun(d, { name: name! }) : null, off = new Set(collections.filter((c) => !on.has(c.id) && !half.has(c.id)).map((c) => c.id)); if (at) off.delete(at.id); return sortedInto(at?.data ?? d, keys, at ? new Set([...on, at.id]) : on, off) })
    onClose()
  }
  return (
    <Dialog title={de ? `${many(keys.length, 'Quelle', 'Quellen')} einsortieren` : `Sort ${many(keys.length, 'source', 'sources')} into collections`} onClose={onClose} onSubmit={submit}
      actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={idle}>{t('Apply')}</button></>}>
      {collections.length > 0 && <Ticks label={t('Collections')} on={on} half={half} onTick={(id, yes) => { setOn(flip(on, id, yes)); setHalf(flip(half, id, false)) }}
        list={sorted(collections, lang).map((c) => ({ id: c.id, name: c.name, count: counts.get(c.id), note: half.has(c.id) ? (de ? `${inside.get(c.id)} von ${keys.length} sind schon darin` : `${inside.get(c.id)} of ${keys.length} are in it already`) : undefined }))} />}
      {name === null ? <button type="button" className="text-button coll-new" onClick={() => setName('')}>{t('New collection')}…</button> : <label className="field coll-new">{t('Name of the new collection')}<input autoFocus maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></label>}
      <p className="hint">{t('A source can be in several collections. It is stored only once.')}</p>
    </Dialog>
  )
}

/** From a collection: the projects that use it. */
export function UseIn({ of, onSave, onClose }: { of: Collection; onSave: (change: (d: Data) => Data) => void; onClose: () => void }) {
  const t = useT(), { lang } = usePrefs(), de = lang === 'de', { projects, collections } = useData(), uses = (p: Project) => !!shelvesOf(p, collections)?.some((c) => c.id === of.id)
  const [on, setOn] = useState(() => new Set(projects.filter(uses).map((p) => p.id))), order = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' })
  const list = projects.filter((p) => !p.trashed || uses(p)).sort((a, b) => order.compare(a.title, b.title)), changed = list.filter((p) => uses(p) !== on.has(p.id))
  const others = (p: Project) => sorted(shelvesOf(p, collections)?.filter((c) => c.id !== of.id) ?? [], lang).map((c) => c.name)
  const note = (p: Project) => { const some = shelvesOf(p, collections), rest = others(p); return !some ? t('uses the whole library') : !some.length ? t('uses no collection') : rest.length ? `${t(uses(p) ? 'also uses' : 'uses')}: ${listed(rest, de)}` : undefined }
  const less = changed.filter((p) => on.has(p.id) && !shelvesOf(p, collections)), whole = changed.filter((p) => !on.has(p.id) && !others(p).length), names = (some: Project[]) => quoted(some.map((p) => p.title), de)
  const submit = () => {
    onSave((d) => ({ ...d, projects: d.projects.map((p) => { if (!changed.some((c) => c.id === p.id)) return p; const rest = (shelvesOf(p, d.collections) ?? []).map((c) => c.id).filter((id) => id !== of.id); return { ...p, shelves: choiceOf('some', on.has(p.id) ? [...rest, of.id] : rest) } }) }))
    onClose()
  }
  return (
    <Dialog title={de ? `„${of.name}“ in Projekten verwenden` : `Use “${of.name}” in projects`} onClose={onClose} onSubmit={submit}
      actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={!changed.length}>{t('Save')}</button></>}>
      {list.length ? <Ticks label={t('Projects')} on={on} onTick={(id, yes) => setOn(flip(on, id, yes))} list={list.map((p) => ({ id: p.id, name: p.trashed ? `${p.title} (${t('Trash')})` : p.title, note: note(p) }))} /> : <p>{t('There are no projects yet.')}</p>}
      <div role="status">{less.length > 0 && <p className="coll-say">{de ? `In ${names(less)} werden danach nur noch Quellen aus dieser Sammlung vorgeschlagen, nicht mehr die ganze Bibliothek.` : `In ${names(less)}, only sources of this collection will be suggested, no longer the whole library.`}</p>}
        {whole.length > 0 && <p className="coll-say">{de ? `In ${names(whole)} gilt danach wieder „Ganze Bibliothek“, weil keine andere Sammlung gewählt ist.` : `In ${names(whole)}, “Whole library” applies again, because no other collection is chosen.`}</p>}</div>
    </Dialog>
  )
}

/** What a project uses, in a few words. */
export function Uses({ project, onPick }: { project: Project; onPick: () => void }) {
  const t = useT(), { lang } = usePrefs(), { collections, library } = useData(), some = shelvesOf(project, collections)
  if (!library.trim() && !collections.length) return null
  return <p className="from"><span>{t('From the library')}:</span> <b>{!some ? t('Whole library') : some.length ? sorted(some, lang).map((c) => c.name).join(', ') : t('No collection')}</b> <button type="button" className="text-button" onClick={onPick}>{t('Choose collections')}</button></p>
}

type How = 'all' | 'some' | 'none'
/** In a project: which collections it uses. */
export function ChooseShelves({ project, files, onFile, onClose }: { project: Project; files: () => FileEntry[]; onFile: (f: FileEntry) => void; onClose: () => void }) {
  const t = useT(), { lang } = usePrefs(), de = lang === 'de', { collections, library } = useData(), now = shelvesOf(project, collections)
  const [how, setHow] = useState<How>(!now ? 'all' : now.length ? 'some' : 'none'), [on, setOn] = useState(() => new Set(now?.map((c) => c.id))), [taking, setTaking] = useState(false)
  const counts = useMemo(() => countsOf(library, collections), [library, collections]), bib = shelfOf(library).entries, target = targetOf(project.files)
  const shelves = choiceOf(how, on), out = useMemo(() => outside({ shelves }, project.files, library, collections), [how, on, project.files, library, collections])
  const radio = (id: How, name: string, note: string) => <label className="radio"><input type="radio" name="shelves" checked={how === id} onChange={() => setHow(id)} /><span>{t(name)}<small>{note}</small></span></label>
  if (taking) return <TakeOver keys={offered({ shelves }, collections)!} files={files} library={library} onTake={(f) => { onFile(f); setTaking(false) }} onClose={() => setTaking(false)} />
  return (
    <Dialog key="choose" title={de ? `Sammlungen für „${project.title}“` : `Collections for “${project.title}”`} onClose={onClose} onSubmit={() => { patchProjects([project.id], () => ({ shelves })); onClose() }}
      actions={<>{how === 'some' && on.size > 0 && target && <button type="button" className="text-button coll-take" onClick={() => setTaking(true)}>{de ? `In ${target.name} übernehmen` : `Put into ${target.name}`}…</button>}<button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button">{t('Save')}</button></>}>
      {radio('all', 'Whole library', de ? `Beim Zitieren ${bib.length === 1 ? 'wird die eine Quelle' : `werden alle ${bib.length.toLocaleString(lang)} Quellen`} vorgeschlagen.` : `All ${many(bib.length, 'source', 'sources')} are suggested when citing.`)}
      {radio('some', 'Only these collections', t('The sources of the project and those of these collections are suggested.'))}
      {collections.length ? <div className="coll-sub"><Ticks label={t('Collections')} on={how === 'some' ? on : new Set()} onTick={(id, yes) => { setHow('some'); setOn(flip(how === 'some' ? on : new Set(), id, yes)) }} list={sorted(collections, lang).map((c) => ({ id: c.id, name: c.name, count: counts.get(c.id) }))} /></div>
        : <p className="hint coll-sub">{t('There are no collections yet. You create them in the library.')} <a className="text-button" href="#/library">{t('To the library')}</a></p>}
      {radio('none', 'None', t('Only the sources of the project are suggested.'))}
      <div role="status">{how === 'some' && !on.size && <p className="warning">{t('Nothing is ticked. When you save, “Whole library” applies.')}</p>}
        {out.length > 0 && <p className="coll-say">{de ? `Auch zitiert: ${many(out.length, 'Quelle', 'Quellen')} von außerhalb deiner Auswahl.` : `Also cited: ${many(out.length, 'source', 'sources')} from outside your choice.`}</p>}</div>
      <p className="hint">{t('Whatever you cite always gets into the PDF, also from other collections.')}</p>
      {bib.length > 0 && bibCall(project.files) && <p className="hint">{needsBib(project.files, de)}</p>}
    </Dialog>
  )
}
/** Copies the sources of collections into the .bib file of a project, once and only when somebody asks for it. */
function TakeOver({ keys, files, library, onTake, onClose }: { keys: Set<string>; files: () => FileEntry[]; library: string; onTake: (f: FileEntry) => void; onClose: () => void }) {
  const t = useT(), de = usePrefs().lang === 'de', [now] = useState(files), got = useMemo(() => takeOver(now, library, keys), [now, library, keys]), n = got.fresh.length
  return (
    <Dialog key="take" title={t('Take sources into the project')} onClose={onClose} onSubmit={() => { const last = takeOver(files(), library, keys).file; if (last) onTake(last); else onClose() }}
      actions={<><button type="button" className="button plain" onClick={onClose}>{t('Back')}</button><button className="button" disabled={!got.file}>{de ? `${many(n, 'Quelle', 'Quellen')} übernehmen` : `Take ${many(n, 'source', 'sources')}`}</button></>}>
      <p>{n ? (de ? `${many(n, 'Quelle kommt', 'Quellen kommen')} in ${got.name}.` : `${many(n, 'source goes', 'sources go')} into ${got.name}.`) : t('The project has all of these sources already.')} {t('This is a copy made once: what you change in the library later does not come along.')}</p>
      {n > 0 && got.there > 0 && <p>{de ? `${many(got.there, 'Quelle ist', 'Quellen sind')} schon im Projekt und ${got.there === 1 ? 'bleibt' : 'bleiben'}, wie ${got.there === 1 ? 'sie ist' : 'sie sind'}.` : `${many(got.there, 'source is', 'sources are')} in the project already and ${got.there === 1 ? 'stays as it is' : 'stay as they are'}.`}</p>}
      {got.clash.length > 0 && <><p className="warning">{t('The project has something else under these keys. It stays, and these sources do not come along:')}</p><ul className="names">{got.clash.slice(0, 30).map((e) => <li key={e.at}>{titleOf(e)} (<code>{e.key}</code>)</li>)}{got.clash.length > 30 && <li>…</li>}</ul></>}
      {n > 0 && !got.file && <p className="error" role="alert">{t('They can’t be put into the .bib file for certain. Please copy them there yourself.')}</p>}
      {n > 0 && usesIn(now).all && <p className="warning">{t('The text contains \\nocite{*}. All of them will then stand in the bibliography.')}</p>}
      <p className="hint">{t('The names of your collections do not come along.')}</p>
    </Dialog>
  )
}

/** One hint for all cited sources from collections the project does not use. */
export function Outside({ project, list, onChoose }: { project: Project; list: Entry[]; onChoose: () => void }) {
  const t = useT(), { lang } = usePrefs(), de = lang === 'de', { collections } = useData(), only = offered(project, collections), fresh = list.filter((e) => only && !only.has(e.key) && !project.quiet?.includes(e.key))
  if (!fresh.length) return null
  const one = fresh.length === 1 ? fresh[0] : null, homes = one ? collections.filter((c) => c.keys.includes(one.key)) : [], lost = fresh.filter((e) => !collections.some((c) => c.keys.includes(e.key))).length, loose = lost === fresh.length, title = one && (de ? `„${titleOf(one)}“` : `“${titleOf(one)}”`)
  const connect = () => { if (homes.length === 1) patchProjects([project.id], (p) => ({ shelves: [...(shelvesOf(p, getData().collections) ?? []).map((c) => c.id), homes[0].id] })); else onChoose() }
  // Without a .bib file in the text the library does not get into the PDF.
  const pdf = bibCall(project.files) ? `${de ? (one ? 'Ins PDF kommt die Quelle noch nicht.' : 'Ins PDF kommen sie noch nicht.') : one ? 'The source does not get into the PDF yet.' : 'They do not get into the PDF yet.'} ${needsBib(project.files, de)}`
    : de ? (one ? 'Im PDF steht die Quelle trotzdem.' : 'Im PDF stehen sie trotzdem.') : one ? 'The source is in the PDF all the same.' : 'They are in the PDF all the same.'
  let say: ReactNode
  if (one && homes.length === 1) say = de ? <>{title} ({one.key}) ist in der Sammlung <b>{homes[0].name}</b>. Dieses Projekt nutzt sie nicht. {pdf}</> : <>{title} ({one.key}) is in the collection <b>{homes[0].name}</b>, which this project does not use. {pdf}</>
  else if (one) say = homes.length ? (de ? `${title} (${one.key}) ist in Sammlungen, die dieses Projekt nicht nutzt. ${pdf}` : `${title} (${one.key}) is in collections this project does not use. ${pdf}`) : de ? `${title} (${one.key}) ist in keiner Sammlung. ${pdf}` : `${title} (${one.key}) is in no collection. ${pdf}`
  else say = loose ? (de ? `${fresh.length} zitierte Quellen sind in keiner Sammlung. ${pdf}` : `${fresh.length} cited sources are in no collection. ${pdf}`) : de ? `${fresh.length} zitierte Quellen sind in anderen Sammlungen${lost ? ' oder in keiner' : ''}. ${pdf}` : `${fresh.length} cited sources are in other collections${lost ? ' or in none' : ''}. ${pdf}`
  return (
    <div className="tell" role="status"><p>{say}</p><div>
      <button type="button" className="text-button" onClick={connect}>{homes.length === 1 ? t('Connect collection') : `${t(loose ? 'Put into a collection' : 'Choose collections')}…`}</button>
      <button type="button" className="text-button" onClick={() => patchProjects([project.id], (p) => hushed(p, list))}>{t('Leave it')}</button>
    </div></div>
  )
}
/** Which of the other collections the project shall use from now on. */
export function Connect({ project, list, onClose }: { project: Project; list: Entry[]; onClose: () => void }) {
  const t = useT(), { lang } = usePrefs(), de = lang === 'de', { collections } = useData(), some = list.filter((e) => !project.quiet?.includes(e.key))
  const homes = sorted(collections, lang).map((c) => { const has = new Set(c.keys); return { c, n: some.filter((e) => has.has(e.key)).length } }).filter((x) => x.n), held = new Set(homes.flatMap((x) => x.c.keys)), loose = some.filter((e) => !held.has(e.key))
  const [on, setOn] = useState(new Set<string>(homes.length === 1 ? [homes[0].c.id] : [])), mine = shelvesOf(project, collections) ?? [], [put, setPut] = useState(homes.length === 0), into = useChoice(mine.length === 1 ? mine[0].id : undefined), ready = put ? into.ready : on.size > 0
  const submit = () => {
    if (!ready) return
    update((d) => {
      const at = put && loose.length ? begun(d, into.choice) : null, next = at ? sortedInto(at.data, loose.map((e) => e.key), new Set([at.id]), new Set()) : d
      return { ...next, projects: next.projects.map((p) => (p.id === project.id ? { ...p, shelves: [...new Set([...(shelvesOf(p, d.collections) ?? []).map((c) => c.id), ...on, ...(at ? [at.id] : [])])] } : p)) }
    })
    onClose()
  }
  return (
    <Dialog title={t('Connect collections')} onClose={onClose} onSubmit={submit} actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={!ready}>{t('Connect')}</button></>}>
      <ul className="names">{[...some].sort((a, b) => titleOf(a).localeCompare(titleOf(b), lang, { numeric: true })).slice(0, 12).map((e) => <li key={e.at}>{titleOf(e)} <small>{e.key}</small></li>)}{some.length > 12 && <li>{de ? `und ${some.length - 12} weitere` : `and ${some.length - 12} more`}</li>}</ul>
      {homes.length > 0 && <Ticks label={t('Collections')} on={on} onTick={(id, yes) => setOn(flip(on, id, yes))} list={homes.map(({ c, n }) => ({ id: c.id, name: c.name, note: de ? `${n} von ${some.length} ${n === 1 ? 'ist' : 'sind'} darin` : `${n} of ${some.length} ${n === 1 ? 'is' : 'are'} in it` }))} />}
      {loose.length > 0 && <>{homes.length > 0 && <label className="remarks-along"><input type="checkbox" checked={put} onChange={(e) => setPut(e.target.checked)} /><span>{de ? `${many(loose.length, 'Quelle ist', 'Quellen sind')} in keiner Sammlung. Einsortieren` : `${many(loose.length, 'source is', 'sources are')} in no collection. Sort in`}</span></label>}{put && into.node}</>}
      <p className="hint">{t('Connected collections are suggested when citing.')}</p>
    </Dialog>
  )
}
