import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePrefs, type FileEntry } from './store'
import { useT } from './i18n'
import { mac } from './mac'
import { many } from './Git'
import { linked } from './links'
import { Dialog, Hit, Icon, Menu, useRows } from './ui'
import { KINDS } from './Lookup'
import { useChoice } from './Shelves'
import type { Choice } from './collections'
import { plain } from './latex/bib'
import { goodKey, makeKey } from './latex/lookup'
import { again, bibIn, blank, change, field, finds, goodValue, hay, lineAt, missing, names, needsOf, readBib, remove, taken, twice, useOf, usedBy, usesIn, written, yearOf, type Entry, type Field, type Uses } from './latex/sources'

/** As high as the rows are in styles.css. */
const HIGH = 56
export const LABELS: Record<string, string> = { title: 'Title', author: 'Author', editor: 'Editor', year: 'Year', date: 'Date', journal: 'Journal', journaltitle: 'Journal', booktitle: 'Book title', publisher: 'Publisher', school: 'University', institution: 'Institution', volume: 'Volume', number: 'Issue', pages: 'Pages', edition: 'Edition', doi: 'DOI', isbn: 'ISBN', url: 'URL', urldate: 'Accessed on' }
/** The kinds a new source can have, and the fields that are asked for. */
const NEW: Record<string, string[]> = {
  book: ['title', 'author', 'editor', 'year', 'publisher', 'edition', 'isbn', 'doi'], article: ['title', 'author', 'year', 'journal', 'volume', 'number', 'pages', 'doi'], online: ['title', 'author', 'year', 'url', 'urldate'],
  incollection: ['title', 'author', 'editor', 'year', 'booktitle', 'publisher', 'pages', 'doi'], inproceedings: ['title', 'author', 'year', 'booktitle', 'publisher', 'pages', 'doi'],
  phdthesis: ['title', 'author', 'year', 'school', 'url', 'doi'], mastersthesis: ['title', 'author', 'year', 'school', 'url'], techreport: ['title', 'author', 'year', 'institution', 'number', 'url', 'doi'], misc: ['title', 'author', 'year', 'url', 'doi'],
}
const ORDER = Object.keys(LABELS), WHY = { key: 'Same key', doi: 'Same DOI', isbn: 'Same ISBN', title: 'Same title and year' }
type T = (s: string) => string
const label = (t: T, name: string) => (LABELS[name] ? t(LABELS[name]) : name), kind = (t: T, type: string) => (KINDS[type] ? t(KINDS[type]) : `@${type}`)
/** Why it is not certain what the text cites. */
const doubt = (t: T, u: Uses) => ({ '': t('The key also stands elsewhere in the text.'), none: t('This project has no .tex file.'), made: t('A command in $ puts keys together.').replace('$', () => u.what), file: t('A part of the text is not in this project: $').replace('$', () => u.what) })[u.doubt]

/** A .bib file together with everything that uses it: the text, the other .bib files and the library. */
function useBib(files: FileEntry[], library: string, name: string) {
  const file = files.find((f) => f.name === name && f.data === undefined), resting = useDeferredValue(files)
  const shelf = useMemo(() => readBib(library).entries, [library])
  const bib = file ? bibIn(file) : readBib('')
  const uses = useMemo(() => usesIn(resting), [resting])
  return useMemo(() => {
    const shelves = [bib.entries, ...files.filter((f) => f !== file && f.data === undefined && /\.bib$/i.test(f.name)).map((f) => bibIn(f).entries), shelf], known = new Map<string, Entry>()
    for (const e of shelves.flat()) if (!known.has(e.key)) known.set(e.key, e)
    return { text: file?.content ?? null, bib, uses, by: usedBy(shelves), known, find: (key: string) => known.get(key) }
  }, [files, bib, shelf, uses])
}

type Show = 'all' | 'twice' | 'lack' | 'loose'
type By = 'who' | 'title' | 'year'
type Line = { e: Entry; why?: undefined } | { why: string; e?: undefined }

/** The sources of a .bib file. It only shows them in another order; a click opens one. */
export function Sources({ files, library, name, shelf = false, top, among, picked, onPicked, onSort, onOpen, onNew, onAdd, onZotero, onPaste, onText, onUndo, onRedo }: {
  files: FileEntry[]; library: string; name: string; /** It is the library, which no text belongs to. */ shelf?: boolean
  /** What stands above the table. */ top?: ReactNode
  /** Only these keys. */ among?: (key: string) => boolean
  /** Sources can be ticked, to sort them into collections. */ picked?: Set<string>; onPicked?: (keys: Set<string>) => void; onSort?: (keys: string[]) => void
  onOpen: (e: Entry, before: Entry[]) => void; onNew: () => void; onAdd?: () => void; onZotero?: (what: 'zotero' | 'compare') => void; onPaste?: () => void
  /** Goes to a line of the text. */
  onText: (line: number) => void; onUndo: () => void; onRedo: () => void
}) {
  const t = useT(), { lang } = usePrefs(), { text, bib, uses, by, find } = useBib(files, library, name)
  const [typed, setTyped] = useState(''), [show, setShow] = useState<Show>('all'), [sort, setSort] = useState<{ by: By; down: boolean }>({ by: 'who', down: false })
  const want = useDeferredValue(typed.trim())
  const all = useMemo(() => {
    const groups = twice(bib.entries), double = new Set(groups.flatMap((g) => g.entries))
    return { groups, rows: new Map(bib.entries.map((e) => {
      const people = names(e), last = people.map((p) => p.last)
      const who = people.length === 1 ? [people[0].last, people[0].first].filter(Boolean).join(', ') : people.length === 2 ? last.join(' & ') : people.length ? `${last[0]} ${t('et al.')}` : ''
      const use = useOf(e, uses, by)
      return [e, { who, title: plain(field(e, 'title', 'booktitle', 'howpublished')), year: yearOf(e), lack: missing(e, find), twice: double.has(e), hay: hay(e, kind(t, e.type)), loose: !uses.all && use.sure && !use.times && !use.by.length && !/^(xdata|set)$/.test(e.type) }] as const
    })) }
  }, [bib, uses, by, find, t])
  const row = (e: Entry) => all.rows.get(e)!
  const mine = useMemo(() => (among ? bib.entries.filter((e) => among(e.key)) : bib.entries), [bib, among])
  const lines = useMemo<Line[]>(() => {
    const order = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' }), dir = sort.down ? -1 : 1
    const fits = (e: Entry) => finds(row(e).hay, want), here = new Set(mine)
    // What is empty stands at the end, in both directions.
    const sorted = (some: Entry[]) => some.filter(fits).map((e) => [e, row(e)[sort.by]] as const).sort(([, a], [, b]) => (!a || !b ? Number(!a) - Number(!b) : dir * order.compare(a, b))).map(([e]) => e)
    if (show === 'twice') return all.groups.filter((g) => g.entries.some((e) => here.has(e) && fits(e))).flatMap((g) => [{ why: WHY[g.why] }, ...g.entries.map((e) => ({ e }))])
    return sorted(mine.filter((e) => show === 'all' || (show === 'lack' ? row(e).lack.length : row(e).loose))).map((e) => ({ e }))
  }, [all, mine, want, show, sort, lang])
  const open = (i: number) => { const e = lines[i]?.e; if (e) onOpen(e, bib.entries) }
  const { box, sel, setSel, from, to, keys, reset, onScroll } = useRows(lines.length, HIGH, open)
  useEffect(reset, [want, show, sort, among])
  // Only what is still there counts as chosen.
  const ticked = useMemo(() => (picked?.size ? [...new Set(mine.map((e) => e.key))].filter((k) => picked.has(k)) : []), [mine, picked]), shownKeys = useMemo(() => (picked ? [...new Set(lines.flatMap((l) => (l.e && (!among || among(l.e.key)) ? [l.e.key] : [])))] : []), [lines, !picked, among]), on = ticked.length ? shownKeys.filter((k) => picked!.has(k)).length : 0
  const tick = (some: string[], yes: boolean) => { const next = new Set(ticked); for (const k of some) if (yes) next.add(k); else next.delete(k); onPicked!(next) }
  const count = (f: (r: ReturnType<typeof row>) => unknown) => mine.filter((e) => f(row(e))).length, num = (n: number) => n.toLocaleString(lang)
  const chips: [Show, string][] = [['all', `${t('All')} ${num(mine.length)}`], ['twice', `${t('Duplicate')} ${num(count((r) => r.twice))}`], ['lack', `${t('Incomplete')} ${num(count((r) => r.lack.length))}`], ...(shelf ? [] : [['loose', uses.doubt ? t('Not cited') : `${t('Not cited')} ${num(count((r) => r.loose))}`]] as [Show, string][])]
  const active = lines[sel] ? `source-${sel}` : undefined, zotero = linked(files), create = () => { setTyped(''); setShow('all'); onNew() }
  return (
    <div className={`code bib${picked ? ' pick' : ''}`} onKeyDown={(e) => {
      // In the app the menu does this.
      if (!mac && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); if (e.shiftKey) onRedo(); else onUndo() } else keys(e)
    }}>
      {shelf && top}
      <div className="bib-bar">
        <label className="past-find"><Icon name="search" size={18} />
          <input value={typed} spellCheck={false} autoComplete="off" role="combobox" aria-expanded aria-controls="bib-list" aria-activedescendant={active} aria-label={t('Search sources')} placeholder={t('Search sources')} onChange={(e) => setTyped(e.target.value)} />
          {typed && <button type="button" className="icon-button" aria-label={t('Clear search')} onClick={(e) => { setTyped(''); e.currentTarget.closest('label')!.querySelector('input')!.focus() }}><Icon name="close" size={18} /></button>}</label>
        {!onAdd && !onPaste ? <button type="button" className="button plain" onClick={create}>{t('New source')}</button> : (
          <Menu className={shelf ? 'button' : 'button plain'} place="right" items={[{ label: t('By hand'), note: t('Fill in yourself'), onPick: create }, ...(onAdd ? [{ label: t('By DOI or ISBN'), note: t('The details come from a catalogue'), onPick: onAdd }] : []), ...(onZotero ? [{ label: `${t('From Zotero')}…`, note: t('Single sources or a whole collection'), onPick: () => onZotero('zotero') }] : []),
            ...(onPaste ? [{ label: t('Paste BibTeX'), note: t('Text from somewhere else'), onPick: onPaste }] : []),
            ...(onZotero && (zotero.any || zotero.broken) ? [{ kind: 'line' as const }, { label: `${t('Compare with Zotero')}…`, note: (lang === 'de' ? `${many(zotero.count, 'Quelle kommt', 'Quellen kommen')} aus Zotero` : `${many(zotero.count, 'source comes', 'sources come')} from Zotero`), onPick: () => onZotero('compare') }] : [])]}>{t('Add')}<Icon name="chevron" size={14} /></Menu>)}
        <div className="bib-chips" role="group" aria-label={t('Show')}>{chips.map(([id, name]) => <button key={id} type="button" aria-pressed={show === id} onClick={() => setShow(id)}>{name}</button>)}</div>
      </div>
      {!shelf && top}
      {text !== null && bib.broken.length > 0 && <p className="bib-broken" role="status">{t('Blattwerk can’t read these places for certain and leaves them alone:')} {bib.broken.slice(0, 5).map((at) => lineAt(text, at)).map((n) => <button key={n} type="button" className="text-button" onClick={() => onText(n)}>{t('Line')} {n}</button>)}{bib.broken.length > 5 && ' …'}</p>}
      {show !== 'twice' && <div className="bib-head">{picked && <input type="checkbox" aria-label={t('Select all')} disabled={!shownKeys.length} checked={on > 0 && on === shownKeys.length} ref={(x) => { if (x) x.indeterminate = on > 0 && on < shownKeys.length }} onChange={(e) => tick(shownKeys, e.target.checked)} />}{([['who', 'Author'], ['title', 'Title'], ['year', 'Year']] as [By, string][]).map(([id, name]) => (
        <button key={id} type="button" aria-label={`${t('Sort by')} ${t(name)}`} aria-pressed={sort.by === id} data-down={(sort.by === id && sort.down) || undefined} onClick={() => setSort({ by: id, down: sort.by === id && !sort.down })}>{t(name)}{sort.by === id && <Icon name="chevron" size={14} />}</button>))}</div>}
      <div className="bib-list" id="bib-list" ref={box} role="listbox" tabIndex={0} aria-label={t('Sources')} aria-multiselectable={!!picked || undefined} aria-activedescendant={active} onScroll={onScroll} onKeyDown={(e) => { const l = lines[sel]?.e; if (e.key === ' ' && picked && l && e.target === e.currentTarget) { e.preventDefault(); tick([l.key], !picked.has(l.key)) } }}>
        <div role="presentation" style={{ height: lines.length * HIGH }}>
          {lines.slice(from, to).map((l, k) => {
            const i = from + k, top = i * HIGH
            if (!l.e) return <div key={i} id={`source-${i}`} role="option" aria-disabled aria-selected={i === sel} className="bib-why" style={{ top }}>{t(l.why)}</div>
            const r = row(l.e), said = [r.lack.length ? `${t('Missing')}: ${r.lack.map((n) => label(t, n)).join(', ')}` : '', r.twice && show !== 'twice' ? t('duplicate') : ''].filter(Boolean).join(' · '), rest = `${l.e.key} · ${kind(t, l.e.type)}`
            return (
              <div key={i} id={`source-${i}`} role="option" className="bib-row" aria-selected={picked ? picked.has(l.e.key) : i === sel} data-on={(picked && i === sel) || undefined} aria-posinset={i + 1} aria-setsize={lines.length} style={{ top }} onClick={() => { setSel(i); open(i) }}>
                {picked && <input type="checkbox" tabIndex={-1} aria-hidden checked={picked.has(l.e.key)} onChange={(e) => tick([l.e!.key], e.target.checked)} onClick={(e) => { e.stopPropagation(); setSel(i) }} />}
                <span title={r.who}>{r.who ? <Hit text={r.who} find={want} /> : '–'}</span>
                <span title={r.title}>{r.title ? <Hit text={r.title} find={want} /> : '–'}<small title={[said, rest].filter(Boolean).join(' · ')}>{said && <><em>{said}</em> · </>}<Hit text={rest} find={want} /></small></span>
                <span>{r.year || '–'}</span>
              </div>
            )
          })}
        </div>
        {show === 'loose' && uses.doubt ? <p>{t('It is not certain here which sources the text cites, so none is listed.')} {doubt(t, uses)}</p>
          : show === 'loose' && uses.all ? <p>{t('\\nocite{*} takes all sources into the bibliography.')}</p>
          : !lines.length && <p>{t(!bib.entries.length ? 'There are no sources yet.' : !mine.length ? 'There are no sources here.' : 'Nothing found.')}</p>}
      </div>
      {ticked.length > 0 && <div className="picked" role="status"><b>{num(ticked.length)} {t('selected')}</b>{on < shownKeys.length && <button type="button" className="text-button" onClick={() => tick(shownKeys, true)}>{t('Select all $').replace('$', num(shownKeys.length))}</button>}<span /><button type="button" className="button" onClick={() => onSort!(ticked)}>{t('Sort in')}…</button><button type="button" className="text-button" onClick={() => onPicked!(new Set())}>{t('Clear selection')}</button></div>}
    </div>
  )
}

/** Fields by name, and by number where a name is there more than once. */
const slots = (e: Entry | null) => { const seen = new Map<string, number>(); return new Map((e?.fields ?? []).map((f, i): [string, { f: Field; i: number }] => { const n = seen.get(f.name) ?? 0; seen.set(f.name, n + 1); return [n ? `${f.name} ${n + 1}` : f.name, { f, i }] })) }
const read = (s?: { f: Field }) => (s?.f.value ?? '').replace(/\r\n/g, '\n')

const Copy = ({ text }: { text: string }) => { const t = useT(), [done, setDone] = useState(false); return <button type="button" className="text-button" onClick={() => navigator.clipboard?.writeText(text).then(() => setDone(true), () => {})}>{t(done ? 'Copied' : 'Copy citation')}</button> }
/** One source with all its fields, or a new one. What was typed stays, whatever happens to the file in the meantime. */
export function EditSource({ files, library, name, entry: given, before, at, users, onSave, onNew, onClose }: {
  files: FileEntry[]; library: string; name: string; entry: Entry | null; before: Entry[]
  /** The collection that is open. */ at?: string
  /** Only in the library: the projects that need a source from there. */
  users?: (e: Entry) => string[]
  /** Exchanges the text of the file, but only if it is still the one that was shown. `gone` was deleted, `moved`: the key it had and has. */
  onSave: (was: string, next: string, gone?: Entry, moved?: Map<string, string>) => boolean
  onNew: (source: string, into?: Choice) => void; onClose: () => void
}) {
  const t = useT(), { text, bib, uses, by, known, find } = useBib(files, library, name)
  const [typed, setTyped] = useState<Record<string, string>>({}), [sort, setSort] = useState('book'), [bad, setBad] = useState(''), [sure, setSure] = useState(false), into = useChoice(at)
  const entry = useMemo(() => given ?? blank(sort), [given, sort]), [own, setKey] = useState(given?.key)
  const now = useMemo(() => given && again(given, before, bib.entries), [bib]), was = useMemo(() => slots(entry), [entry]), is = slots(now), moved = !!now && now.raw !== entry.raw
  const more = useMemo(() => {
    if (!given) return NEW[sort]
    const lack = missing(entry, find), wide = needsOf(entry.type)
    return [...lack, ...['title', 'author', 'year', 'doi'].filter((n) => !field(entry, ...(wide.find((g) => g.includes(n)) ?? [n])) && !lack.includes(n))].filter((n) => !was.has(n))
  }, [entry])
  const rank = (n: string) => { const i = ORDER.indexOf(n); return i < 0 ? ORDER.length : i }
  const all = [...new Set([...was.keys(), ...is.keys(), ...more, ...Object.keys(typed)])].filter((n) => is.has(n) || more.includes(n) || typed[n] !== undefined || !now).sort((a, b) => rank(a) - rank(b))
  const there = (n: string) => (now ? read(is.get(n)) : read(was.get(n))), value = (n: string) => typed[n] ?? there(n)
  /** Changed here and in the file, to something else. */
  const clash = (n: string) => !!now && typed[n] !== undefined && read(is.get(n)) !== read(was.get(n)) && typed[n] !== read(is.get(n))
  const type = (n: string, v: string) => { setBad(''); setTyped(({ [n]: _, ...rest }) => (v === there(n) ? rest : { ...rest, [n]: v })) }
  const lack = now ? missing(now, find) : [], clashes = all.filter(clash), wrong = all.filter((n) => typed[n] !== undefined && !goodValue(typed[n]))
  const alone = !!now && bib.entries.filter((e) => e.key === now.key).length < 2, needing = useMemo(() => (users && now ? users(now) : []), [now?.raw, now?.at, bib])
  const use = users ? { times: 0, by: by.get(entry.key) ?? [], sure: true } : useOf(now ?? entry, uses, by), others = [...new Set(use.by.map((x) => x.key))]
  const locked = !now ? '' : needing.length ? t('These projects need it, so it stays as it is: $').replace('$', () => needing.join(', ')) : use.times ? t(use.times === 1 ? 'The text uses it once, so it stays as it is.' : 'The text uses it $ times, so it stays as it is.').replace('$', String(use.times))
    : others.length ? t('Other sources refer to it, so it stays as it is: $').replace('$', () => others.join(', ')) : !use.sure ? `${t('It is not certain whether the text uses it, so it can only be changed there.')} ${doubt(t, uses)}` : ''
  const shut = useMemo(() => (given ? null : taken(text ?? '', known.keys())), [text, known])
  const key = own ?? makeKey({ type: sort, fields: { author: value('author'), editor: value('editor'), title: value('title'), year: /\d{4}/.exec(value('year'))?.[0] ?? '' } }, shut!)
  const fresh = key.trim(), empty = !given && !Object.values(typed).some((v) => v.trim()), badKey = (now && (locked || fresh === entry.key)) ? '' : !goodKey(fresh) ? 'The key can’t be empty or contain spaces, commas or brackets.' : shut?.has(fresh.toLowerCase()) || known.has(fresh) || (given && !now && bib.broken.length > 0 && text!.includes(fresh)) ? 'This key is already taken.' : ''
  /** A new source of the library goes into a collection. */
  const asks = !!users && !now && !into.ready
  const plan = (e: Entry, at: Map<string, { i: number }>) => {
    const old = new Map<number, string>(), made = new Map<string, string>()
    for (const n of all) { const s = at.get(n), v = typed[n]; if (v === undefined || (now && v === there(n))) continue; const field = n.replace(/ \d+$/, ''), w = written(field, v); if (s) old.set(s.i, w); else made.set(field, w) }
    return { key: now && locked ? e.key : fresh, old, fresh: made }
  }
  const HOW = 'This could not be changed without touching something else. Please change it in the text.'
  const put = (next: string | null, gone?: Entry, moved?: Map<string, string>) => { if (next === null) setBad(HOW); else if (next === text || onSave(text!, next, gone, moved)) onClose() }
  const drop = () => { setBad(''); if (users && !(alone && (needing.length || others.length))) put(remove(text!, now!), now!); else setSure(true) }
  const submit = () => {
    if (sure && now) return put(remove(text!, now), now)
    if (wrong.length || badKey || empty || asks) return
    if (now) { const p = plan(now, is); return put(change(text!, now, p), undefined, new Map([[now.key, p.key]])) }
    const bare = readBib(entry.raw).entries[0], next = change(entry.raw, bare, plan(bare, was))
    if (next === null) setBad(HOW); else { onNew(next, users && into.choice); onClose() }
  }
  const gone = given && !now && <p className="warning" role="alert">{t('This source is no longer in the file, or its place can’t be read for certain any more. What you typed is still here, and you can add it as a new source.')}</p>
  const news = moved && <p className="warning" role="alert">{t('This source was changed elsewhere in the meantime. What you typed is still here.')}</p>
  if (sure && now) return (
    <Dialog key="sure" title={t('Delete source?')} onClose={() => setSure(false)} onSubmit={submit}
      actions={<><button type="button" className="button plain" autoFocus onClick={() => setSure(false)}>{t('Back')}</button><button className="button danger">{t('Delete')}</button></>}>
      {news}
      <ul className="names"><li>{plain(field(now, 'title')) || now.key} (<code>{now.key}</code>)</li></ul>
      {needing.length > 0 && <><p className="warning">{t('These projects need it from the library. It would be missing in their bibliography:')}</p><ul className="names">{needing.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
      {!alone ? <p>{t('Another source with the same key stays.')}</p> : <>
        {use.times > 0 && <p className="warning">{t(use.times === 1 ? 'The text uses it once. LaTeX will not find it there any more.' : 'The text uses it $ times. LaTeX will not find it there any more.').replace('$', String(use.times))}</p>}
        {others.length > 0 && <p className="warning">{t('Other sources refer to it: $').replace('$', () => others.join(', '))}</p>}
        {!use.times && !users && (use.sure ? !others.length && <p>{t(uses.all ? 'The text does not name it, but \\nocite{*} takes it into the bibliography.' : 'The text does not cite it.')}</p> : <p className="warning">{t('It is not certain whether the text uses it.')} {doubt(t, uses)}</p>)}
      </>}
      <p>{t('Undo brings it back.')}</p>
      {bad && <p className="error" role="alert">{t(bad)}</p>}
    </Dialog>
  )
  return (
    <Dialog key="edit" title={t(given ? 'Edit source' : 'New source')} onClose={onClose} onSubmit={submit}
      actions={<>{now && <button type="button" className="button plain bib-gone" onClick={drop}>{t('Delete source')}</button>}
        <button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={wrong.length > 0 || !!badKey || empty || asks}>{t(!given ? 'Add' : !now ? 'Add as a new source' : clashes.length ? 'Use what I typed' : 'Apply')}</button></>}>
      {gone}{news}
      {given ? <p className="hint bib-kind">{kind(t, entry.type)}</p> : <label className="field bib-kind">{t('Kind')}<select value={sort} onChange={(e) => setSort(e.target.value)}>{Object.keys(NEW).map((n) => <option key={n} value={n}>{kind(t, n)}</option>)}</select></label>}
      <div className="bib-fields">
        {all.map((n) => {
          const f = (now ? is : was).get(n)?.f, v = value(n), fixed = f?.kind === 'fixed', no = lack.includes(n) && !v.trim(), stored = read(was.get(n)), long = stored.includes('\n') || stored.length > 90 // not by what is typed: another kind of field would lose the cursor
          return (
            <div key={n} className="bib-field" data-wide={long || /^(title|author|editor)$/.test(n) || undefined} data-no={no || wrong.includes(n) || undefined}>
              <label className="field">{label(t, n)}
                {long ? <textarea rows={Math.min(8, Math.ceil(v.length / 60))} readOnly={fixed} value={v} onChange={(e) => type(n, e.target.value)} /> : <input spellCheck={false} placeholder={!given && n === 'urldate' ? '2026-12-31' : undefined} readOnly={fixed} value={fixed ? (now ?? entry).raw.slice(f.from - (now ?? entry).at, f.to - (now ?? entry).at) : v} onChange={(e) => type(n, e.target.value)} />}</label>
              {no && <small>{t('Missing for this kind of source')}</small>}
              {wrong.includes(n) && <small role="alert">{t('The braces in here have no counterpart, or a backslash stands at the end.')}</small>}
              {fixed && <small>{t('Made of an abbreviation or of several pieces. It can only be changed in the text.')}</small>}
              {n === 'author' && !fixed && !no && !wrong.includes(n) && <small>{t('Put “and” between several names, and an institution in braces: {World Health Organization}')}</small>}
              {clash(n) && <small role="alert">{t('In the file it is now “$”.').replace('$', () => there(n))} <button type="button" className="text-button" onClick={() => type(n, there(n))}>{t('Take this')}</button></small>}
            </div>
          )
        })}
        <div className="bib-field" data-wide data-no={!!badKey || undefined}>
          <label className="field">{t('Key for \\cite')}<input spellCheck={false} readOnly={!!locked} value={now && locked ? now.key : key} onChange={(e) => { setBad(''); setKey(e.target.value) }} /></label>
          {users && now && <Copy text={`\\cite{${now.key}}`} />}
          {locked && <small>{locked}</small>}{badKey && <small role="alert">{t(badKey)}</small>}
        </div>
      </div>
      {users && !now && into.node}
      {bad && <p className="error" role="alert">{t(bad)}</p>}
    </Dialog>
  )
}

export type Answer = 'keep' | 'swap' | 'both'
export interface Clash { id: string; title: string; key: string; /** Said when it is not the same work. */ other?: string; free: string; /** The one that is there can be exchanged. */ can: boolean; rows: { name: string; was: string; now: string }[]; fixed?: boolean }
/** Whatever is there already, next to what would come. Nothing is exchanged before the person says so. */
export function Clashes({ list, from, rest, bad, onOk, onClose }: { list: Clash[]; from: 'paste' | 'zotero'; rest: string; bad?: string; onOk: (answers: Map<string, Answer>) => void; onClose: () => void }) {
  const t = useT(), [said, setSaid] = useState(new Map<string, Answer>()), [most, setMost] = useState(100)
  const of = (c: Clash) => said.get(c.id) ?? (c.other ? 'both' : 'keep'), show = (v: string) => plain(v) || v
  return (
    <Dialog key="clash" title={t('Already in the library')} onClose={onClose} onSubmit={() => onOk(new Map(list.map((c) => [c.id, of(c)])))}
      actions={<>{rest && <span className="zot-say">{rest}</span>}<button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button">{t('Take over')}</button></>}>
      <ul className="clash">{list.slice(0, most).map((c) => { const now = of(c); return (
        <li key={c.id}><h3>{c.title} <code>{c.key}</code></h3>
          {c.other && <p>{t('Another source has the same key here: $').replace('$', () => c.other!)}</p>}
          {(!c.other || now === 'swap') && <table><thead><tr><th scope="col" aria-label={t('Field')} /><th scope="col">{t('In the library')}</th><th scope="col">{t(from === 'zotero' ? 'In Zotero' : 'Pasted')}</th></tr></thead>
            <tbody>{c.rows.map((r) => <tr key={r.name}><th scope="row">{r.name === '@' ? t('Kind') : label(t, r.name)}</th><td>{r.name === '@' ? kind(t, r.was) : show(r.was) || '–'}</td><td>{r.name === '@' ? <ins>{kind(t, r.now)}</ins> : r.now ? <ins>{show(r.now)}</ins> : <em>{t('would be dropped')}</em>}</td></tr>)}</tbody></table>}
          <div className="clash-say" role="radiogroup" aria-label={c.title}>{([['keep', c.other ? 'Do not take over' : 'Keep it as it is'], ...(c.can ? [['swap', c.other ? 'Replace' : from === 'zotero' ? 'Take the details from Zotero' : 'Take the pasted one']] : []), ['both', 'Take both']] as [Answer, string][]).map(([a, text]) => (
            <label key={a}><input type="radio" name={`clash ${c.id}`} checked={now === a} onChange={() => setSaid(new Map(said).set(c.id, a))} />{t(text)}{a === 'both' && <>, {t('the new one as')} <code>{c.free}</code></>}</label>))}</div>
          {c.fixed && <small>{t('Made of an abbreviation or of several pieces. It can only be changed in the text.')}</small>}
        </li>) })}</ul>
      {list.length > most && <button type="button" className="text-button" onClick={() => setMost(most + 500)}>{t('Show more')}</button>}
      {from === 'zotero' && <p className="hint">{t('Fields that only stand in the library always stay.')}</p>}
      {bad && <p className="error" role="alert">{t(bad)}</p>}
    </Dialog>
  )
}
