import { useMemo, useRef, useState } from 'react'
import { useT } from './i18n'
import { mac } from './mac'
import { useChoice } from './Shelves'
import type { Choice } from './collections'
import { Dialog } from './ui'
import { parseBib, plain } from './latex/bib'
import { findSame, goodKey, makeKey, readId, show, toBib, type Source } from './latex/lookup'

/** A place sources can go to: a .bib file of the project, or the library. */
export interface Target { id: string; name: string; text: string }

export const KINDS: Record<string, string> = { article: 'Article', book: 'Book', incollection: 'Chapter in a book', inproceedings: 'Conference paper', proceedings: 'Conference volume', phdthesis: 'Dissertation', techreport: 'Report', misc: 'Other',
  report: 'Report', thesis: 'Thesis', mastersthesis: 'Thesis', inbook: 'Chapter in a book', conference: 'Conference paper', collection: 'Collection', online: 'Website', electronic: 'Website', www: 'Website', manual: 'Manual', unpublished: 'Unpublished' }
const SAY = {
  none: 'No catalogue knows this number. Please check it, or paste the entry as BibTeX in your library.',
  offline: 'There is no connection to the catalogues. Are you online?',
  busy: 'The catalogue is busy right now. Please try again in a minute.',
  other: 'The catalogue gave an answer that can not be used. Please try again later.',
}

/** Looks up a source by its number. Nothing is sent before the button is pressed, and then only the number. */
export function Lookup({ targets, at, onAdd, onClose }: { targets: Target[]; /** The collection that is chosen before. */ at?: string; /** Without an entry, the source that has this key already only comes into the collection. */ onAdd: (target: string, entry: string | null, into: Choice | undefined, key: string) => void; onClose: () => void }) {
  const t = useT()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [bad, setBad] = useState('')
  const [found, setFound] = useState<Source | null>(null)
  const [key, setKey] = useState('')
  const [target, setTarget] = useState(targets[0].id)
  const open = useRef(true), into = useChoice(at)
  const taken = useMemo(() => new Set(targets.flatMap((x) => parseBib(x.text).map((e) => e.key))), [targets])
  const same = useMemo(() => found && findSame(found, targets), [found, targets]), shelf = target === '' && !!found, there = shelf && same?.where === targets.find((x) => x.id === '')!.name

  const look = async () => {
    const id = readId(typed)
    if (!id) return setBad('This is not a valid DOI or ISBN. Please check the digits.')
    setBusy(true); setBad('')
    const got = await mac!.lookup(id).catch(() => ({ problem: 'other' as const, source: undefined }))
    if (!open.current) return
    setBusy(false)
    if (!got.source) return setBad(SAY[got.problem ?? 'other'])
    setFound(got.source)
    setKey(makeKey(got.source, taken))
  }
  const wrong = !found ? '' : !goodKey(key.trim()) ? 'The key can’t be empty or contain spaces, commas or brackets.' : taken.has(key.trim()) ? 'This key is already taken.' : ''
  const close = () => { open.current = false; onClose() }
  const submit = () => {
    if (busy) return
    if (!found) return void look()
    if (there) sort(); else add()
  }
  const add = () => { if (found && !wrong && !(shelf && !into.ready)) { onAdd(target, toBib(found, key.trim()), shelf ? into.choice : undefined, key.trim()); close() } }
  const sort = () => { if (into.ready) { onAdd(target, null, into.choice, same!.entry.key); close() } }
  const f = found?.fields ?? {}, people = (s = '') => s.split(' and ').filter(Boolean).map(show)
  const where = f.journal ?? f.booktitle ?? f.series
  const lines: [string, string | undefined][] = [
    ['Title', f.title], ['Author', people(f.author).join('; ')], ['Editor', people(f.editor).join('; ')], ['Year', f.year], ['Published in', [where, f.volume && `${f.volume}${f.number ? ` (${f.number})` : ''}`, f.pages && `${t('p.')} ${f.pages.replace('--', '–')}`].filter(Boolean).join(', ')],
    ['Publisher', [f.publisher ?? f.school ?? f.institution, f.address].filter(Boolean).join(', ')], ['Edition', f.edition], ['DOI', f.doi], ['ISBN', f.isbn], ['Kind', found ? t(KINDS[found.type] ?? 'Other') : ''],
  ]
  return (
    <Dialog title={t('Add source by DOI or ISBN')} onClose={close} onSubmit={submit}
      actions={<><button type="button" className="button plain" onClick={close}>{t('Cancel')}</button>
        {there && <button type="button" className="button plain" disabled={!!wrong || !into.ready} onClick={add}>{t('Add anyway')}</button>}
        <button className="button" disabled={busy || !typed.trim() || (!!wrong && !there) || (shelf && !into.ready)}>{busy ? `${t('Searching')}…` : t(!found ? 'Look up' : there ? 'Put into the collection' : same ? 'Add anyway' : 'Add')}</button></>}>
      <label className="field">{t('DOI or ISBN')}<input autoFocus spellCheck={false} disabled={busy} value={typed} placeholder="10.1000/xyz123 · 978-3-16-148410-0" onChange={(e) => { setTyped(e.target.value); setBad(''); setFound(null) }} /></label>
      {bad && <p className="error" role="alert">{t(bad)}</p>}
      {!found && <p className="hint">{t('Only this number is sent, and only when you press “Look up”: a DOI to Crossref and DataCite, an ISBN to the German National Library and Open Library.')}</p>}
      {found && (
        <>
          {same && <p className="warning" role="alert">{t('You already have this source:')} <b>{plain(same.entry.fields.title ?? same.entry.key)}</b> (<code>{same.entry.key}</code>, {same.where})</p>}
          <dl className="found">{lines.filter(([, x]) => x).map(([a, b]) => <div key={a}><dt>{t(a)}</dt><dd>{b}</dd></div>)}</dl>
          <label className="field">{t('Key for \\cite')}<input spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} /></label>
          {wrong && <p className="error" role="alert">{t(wrong)}</p>}
          {targets.length > 1 && <label className="field">{t('Add to')}<select value={target} onChange={(e) => setTarget(e.target.value)}>{targets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
          {shelf && into.node}
        </>
      )}
    </Dialog>
  )
}
