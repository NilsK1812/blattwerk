import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { usePrefs, type FileEntry } from './store'
import { useT } from './i18n'
import { mac } from './mac'
import { Dialog, Hit, Icon, useRows } from './ui'
import { KINDS } from './Lookup'
import { plain } from './latex/bib'
import { goodKey } from './latex/lookup'
import { again, bibIn, change, field, finds, goodValue, hay, lineAt, missing, names, needsOf, readBib, remove, twice, useOf, usedBy, usesIn, yearOf, type Entry, type Field, type Uses } from './latex/sources'

/** As high as the rows are in styles.css. */
const HIGH = 56
const LABELS: Record<string, string> = { title: 'Title', author: 'Author', editor: 'Editor', year: 'Year', date: 'Date', journal: 'Journal', journaltitle: 'Journal', booktitle: 'Book title', publisher: 'Publisher', school: 'University', institution: 'Institution', volume: 'Volume', number: 'Issue', pages: 'Pages', edition: 'Edition', doi: 'DOI', isbn: 'ISBN', url: 'URL' }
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
export function Sources({ files, library, name, onOpen, onAdd, onText, onUndo, onRedo }: {
  files: FileEntry[]; library: string; name: string; onOpen: (e: Entry, before: Entry[]) => void; onAdd?: () => void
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
  const lines = useMemo<Line[]>(() => {
    const order = new Intl.Collator(lang, { numeric: true, sensitivity: 'base' }), dir = sort.down ? -1 : 1
    const fits = (e: Entry) => finds(row(e).hay, want)
    // What is empty stands at the end, in both directions.
    const sorted = (some: Entry[]) => some.filter(fits).map((e) => [e, row(e)[sort.by]] as const).sort(([, a], [, b]) => (!a || !b ? Number(!a) - Number(!b) : dir * order.compare(a, b))).map(([e]) => e)
    if (show === 'twice') return all.groups.filter((g) => g.entries.some(fits)).flatMap((g) => [{ why: WHY[g.why] }, ...g.entries.map((e) => ({ e }))])
    return sorted(bib.entries.filter((e) => show === 'all' || (show === 'lack' ? row(e).lack.length : row(e).loose))).map((e) => ({ e }))
  }, [all, want, show, sort, lang])
  const open = (i: number) => { const e = lines[i]?.e; if (e) onOpen(e, bib.entries) }
  const { box, sel, setSel, from, to, keys, reset, onScroll } = useRows(lines.length, HIGH, open)
  useEffect(reset, [want, show, sort])
  const count = (f: (r: ReturnType<typeof row>) => unknown) => bib.entries.filter((e) => f(row(e))).length, num = (n: number) => n.toLocaleString(lang)
  const chips: [Show, string][] = [['all', `${t('All')} ${num(bib.entries.length)}`], ['twice', `${t('Duplicate')} ${num(count((r) => r.twice))}`], ['lack', `${t('Incomplete')} ${num(count((r) => r.lack.length))}`], ['loose', uses.doubt ? t('Not cited') : `${t('Not cited')} ${num(count((r) => r.loose))}`]]
  const active = lines[sel] ? `source-${sel}` : undefined
  return (
    <div className="code bib" onKeyDown={(e) => {
      // In the app the menu does this.
      if (!mac && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); if (e.shiftKey) onRedo(); else onUndo() } else keys(e)
    }}>
      <div className="bib-bar">
        <label className="past-find"><Icon name="search" size={18} />
          <input value={typed} spellCheck={false} autoComplete="off" role="combobox" aria-expanded aria-controls="bib-list" aria-activedescendant={active} aria-label={t('Search sources')} placeholder={t('Search sources')} onChange={(e) => setTyped(e.target.value)} />
          {typed && <button type="button" className="icon-button" aria-label={t('Clear search')} onClick={(e) => { setTyped(''); e.currentTarget.closest('label')!.querySelector('input')!.focus() }}><Icon name="close" size={18} /></button>}</label>
        {onAdd && <button type="button" className="button plain" onClick={onAdd}>{t('By DOI or ISBN')}</button>}
        <div className="bib-chips" role="group" aria-label={t('Show')}>{chips.map(([id, name]) => <button key={id} type="button" aria-pressed={show === id} onClick={() => setShow(id)}>{name}</button>)}</div>
      </div>
      {text !== null && bib.broken.length > 0 && <p className="bib-broken" role="status">{t('Blattwerk can’t read these places for certain and leaves them alone:')} {bib.broken.slice(0, 5).map((at) => lineAt(text, at)).map((n) => <button key={n} type="button" className="text-button" onClick={() => onText(n)}>{t('Line')} {n}</button>)}{bib.broken.length > 5 && ' …'}</p>}
      {show !== 'twice' && <div className="bib-head">{([['who', 'Author'], ['title', 'Title'], ['year', 'Year']] as [By, string][]).map(([id, name]) => (
        <button key={id} type="button" aria-label={`${t('Sort by')} ${t(name)}`} aria-pressed={sort.by === id} data-down={(sort.by === id && sort.down) || undefined} onClick={() => setSort({ by: id, down: sort.by === id && !sort.down })}>{t(name)}{sort.by === id && <Icon name="chevron" size={14} />}</button>))}</div>}
      <div className="bib-list" id="bib-list" ref={box} role="listbox" tabIndex={0} aria-label={t('Sources')} aria-activedescendant={active} onScroll={onScroll}>
        <div role="presentation" style={{ height: lines.length * HIGH }}>
          {lines.slice(from, to).map((l, k) => {
            const i = from + k, top = i * HIGH
            if (!l.e) return <div key={i} id={`source-${i}`} role="option" aria-disabled aria-selected={i === sel} className="bib-why" style={{ top }}>{t(l.why)}</div>
            const r = row(l.e), said = [r.lack.length ? `${t('Missing')}: ${r.lack.map((n) => label(t, n)).join(', ')}` : '', r.twice && show !== 'twice' ? t('duplicate') : ''].filter(Boolean).join(' · '), rest = `${l.e.key} · ${kind(t, l.e.type)}`
            return (
              <div key={i} id={`source-${i}`} role="option" className="bib-row" aria-selected={i === sel} aria-posinset={i + 1} aria-setsize={lines.length} style={{ top }} onClick={() => { setSel(i); open(i) }}>
                <span title={r.who}>{r.who ? <Hit text={r.who} find={want} /> : '–'}</span>
                <span title={r.title}>{r.title ? <Hit text={r.title} find={want} /> : '–'}<small title={[said, rest].filter(Boolean).join(' · ')}>{said && <><em>{said}</em> · </>}<Hit text={rest} find={want} /></small></span>
                <span>{r.year || '–'}</span>
              </div>
            )
          })}
        </div>
        {show === 'loose' && uses.doubt ? <p>{t('It is not certain here which sources the text cites, so none is listed.')} {doubt(t, uses)}</p>
          : show === 'loose' && uses.all ? <p>{t('\\nocite{*} takes all sources into the bibliography.')}</p>
          : !lines.length && <p>{t(!bib.entries.length ? 'There are no sources yet.' : 'Nothing found.')}</p>}
      </div>
    </div>
  )
}

/** Fields by name, and by number where a name is there more than once. */
const slots = (e: Entry | null) => { const seen = new Map<string, number>(); return new Map((e?.fields ?? []).map((f, i): [string, { f: Field; i: number }] => { const n = seen.get(f.name) ?? 0; seen.set(f.name, n + 1); return [n ? `${f.name} ${n + 1}` : f.name, { f, i }] })) }
const read = (s?: { f: Field }) => (s?.f.value ?? '').replace(/\r\n/g, '\n')

/** One source with all its fields. What was typed stays, whatever happens to the file in the meantime. */
export function EditSource({ files, library, name, entry, before, onSave, onNew, onClose }: {
  files: FileEntry[]; library: string; name: string; entry: Entry; before: Entry[]
  /** Exchanges the text of the file, but only if it is still the one that was shown. */
  onSave: (was: string, next: string) => boolean
  onNew: (source: string) => void; onClose: () => void
}) {
  const t = useT(), { text, bib, uses, by, known, find } = useBib(files, library, name)
  const [typed, setTyped] = useState<Record<string, string>>({}), [key, setKey] = useState(entry.key), [bad, setBad] = useState(''), [sure, setSure] = useState(false)
  const now = useMemo(() => again(entry, before, bib.entries), [bib]), was = useMemo(() => slots(entry), [entry]), is = slots(now), moved = !!now && now.raw !== entry.raw
  const [more] = useState(() => {
    const lack = missing(entry, find), wide = needsOf(entry.type)
    return [...lack, ...['title', 'author', 'year', 'doi'].filter((n) => !field(entry, ...(wide.find((g) => g.includes(n)) ?? [n])) && !lack.includes(n))].filter((n) => !was.has(n))
  })
  const rank = (n: string) => { const i = ORDER.indexOf(n); return i < 0 ? ORDER.length : i }
  const all = [...new Set([...was.keys(), ...is.keys(), ...more])].filter((n) => is.has(n) || more.includes(n) || typed[n] !== undefined || !now).sort((a, b) => rank(a) - rank(b))
  const there = (n: string) => (now ? read(is.get(n)) : read(was.get(n))), value = (n: string) => typed[n] ?? there(n)
  /** Changed here and in the file, to something else. */
  const clash = (n: string) => !!now && typed[n] !== undefined && read(is.get(n)) !== read(was.get(n)) && typed[n] !== read(is.get(n))
  const type = (n: string, v: string) => { setBad(''); setTyped(({ [n]: _, ...rest }) => (v === there(n) ? rest : { ...rest, [n]: v })) }
  const lack = now ? missing(now, find) : [], clashes = all.filter(clash), wrong = all.filter((n) => typed[n] !== undefined && !goodValue(typed[n]))
  const use = useOf(now ?? entry, uses, by), others = [...new Set(use.by.map((x) => x.key))]
  const locked = !now ? '' : use.times ? t(use.times === 1 ? 'The text uses it once, so it stays as it is.' : 'The text uses it $ times, so it stays as it is.').replace('$', String(use.times))
    : others.length ? t('Other sources refer to it, so it stays as it is: $').replace('$', () => others.join(', ')) : !use.sure ? `${t('It is not certain whether the text uses it, so it can only be changed there.')} ${doubt(t, uses)}` : ''
  const fresh = key.trim(), badKey = (now && (locked || fresh === entry.key)) ? '' : !goodKey(fresh) ? 'The key can’t be empty or contain spaces, commas or brackets.' : known.has(fresh) || (!now && bib.broken.length > 0 && text!.includes(fresh)) ? 'This key is already taken.' : ''
  const plan = (e: Entry, at: Map<string, { i: number }>) => {
    const old = new Map<number, string>(), made = new Map<string, string>()
    for (const [n, v] of Object.entries(typed)) { const s = at.get(n); if (s) old.set(s.i, v); else made.set(n.replace(/ \d+$/, ''), v) }
    return { key: now && locked ? e.key : fresh, old, fresh: made }
  }
  const HOW = 'This could not be changed without touching something else. Please change it in the text.'
  const put = (next: string | null) => { if (next === null) setBad(HOW); else if (next === text || onSave(text!, next)) onClose() }
  const submit = () => {
    if (sure && now) return put(remove(text!, now))
    if (wrong.length || badKey) return
    if (now) return put(change(text!, now, plan(now, is)))
    const alone = readBib(entry.raw).entries[0], next = change(entry.raw, alone, plan(alone, was))
    if (next === null) setBad(HOW); else { onNew(next); onClose() }
  }
  const gone = !now && <p className="warning" role="alert">{t('This source is no longer in the file, or its place can’t be read for certain any more. What you typed is still here, and you can add it as a new source.')}</p>
  const news = moved && <p className="warning" role="alert">{t('This source was changed elsewhere in the meantime. What you typed is still here.')}</p>
  if (sure && now) return (
    <Dialog key="sure" title={t('Delete source?')} onClose={() => setSure(false)} onSubmit={submit}
      actions={<><button type="button" className="button plain" autoFocus onClick={() => setSure(false)}>{t('Back')}</button><button className="button danger">{t('Delete')}</button></>}>
      {news}
      <ul className="names"><li>{plain(field(now, 'title')) || now.key} (<code>{now.key}</code>)</li></ul>
      {bib.entries.filter((e) => e.key === now.key).length > 1 ? <p>{t('Another source with the same key stays.')}</p> : <>
        {use.times > 0 && <p className="warning">{t(use.times === 1 ? 'The text uses it once. LaTeX will not find it there any more.' : 'The text uses it $ times. LaTeX will not find it there any more.').replace('$', String(use.times))}</p>}
        {others.length > 0 && <p className="warning">{t('Other sources refer to it: $').replace('$', () => others.join(', '))}</p>}
        {!use.times && (use.sure ? !others.length && <p>{t(uses.all ? 'The text does not name it, but \\nocite{*} takes it into the bibliography.' : 'The text does not cite it.')}</p> : <p className="warning">{t('It is not certain whether the text uses it.')} {doubt(t, uses)}</p>)}
      </>}
      <p>{t('Undo brings it back.')}</p>
      {bad && <p className="error" role="alert">{t(bad)}</p>}
    </Dialog>
  )
  return (
    <Dialog key="edit" title={t('Edit source')} onClose={onClose} onSubmit={submit}
      actions={<>{now && <button type="button" className="button plain bib-gone" onClick={() => { setBad(''); setSure(true) }}>{t('Delete source')}</button>}
        <button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={wrong.length > 0 || !!badKey}>{t(!now ? 'Add as a new source' : clashes.length ? 'Use what I typed' : 'Apply')}</button></>}>
      {gone}{news}
      <p className="hint bib-kind">{kind(t, entry.type)}</p>
      <div className="bib-fields">
        {all.map((n) => {
          const f = (now ? is : was).get(n)?.f, v = value(n), fixed = f?.kind === 'fixed', no = lack.includes(n) && !v.trim(), long = v.includes('\n') || v.length > 90
          return (
            <div key={n} className="bib-field" data-wide={long || /^(title|author|editor)$/.test(n) || undefined} data-no={no || wrong.includes(n) || undefined}>
              <label className="field">{label(t, n)}
                {long ? <textarea rows={Math.min(8, Math.ceil(v.length / 60))} readOnly={fixed} value={v} onChange={(e) => type(n, e.target.value)} /> : <input spellCheck={false} readOnly={fixed} value={fixed ? (now ?? entry).raw.slice(f.from - (now ?? entry).at, f.to - (now ?? entry).at) : v} onChange={(e) => type(n, e.target.value)} />}</label>
              {no && <small>{t('Missing for this kind of source')}</small>}
              {wrong.includes(n) && <small role="alert">{t('The braces in here have no counterpart, or a backslash stands at the end.')}</small>}
              {fixed && <small>{t('Made of an abbreviation or of several pieces. It can only be changed in the text.')}</small>}
              {n === 'author' && !fixed && !no && !wrong.includes(n) && <small>{t('Put “and” between several names.')}</small>}
              {clash(n) && <small role="alert">{t('In the file it is now “$”.').replace('$', () => there(n))} <button type="button" className="text-button" onClick={() => type(n, there(n))}>{t('Take this')}</button></small>}
            </div>
          )
        })}
        <div className="bib-field" data-wide data-no={!!badKey || undefined}>
          <label className="field">{t('Key for \\cite')}<input spellCheck={false} readOnly={!!locked} value={now && locked ? now.key : key} onChange={(e) => { setBad(''); setKey(e.target.value) }} /></label>
          {locked && <small>{locked}</small>}{badKey && <small role="alert">{t(badKey)}</small>}
        </div>
      </div>
      {bad && <p className="error" role="alert">{t(bad)}</p>}
    </Dialog>
  )
}
