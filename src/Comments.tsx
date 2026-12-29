import { useEffect, useMemo, useRef, useState } from 'react'
import { getData, patchProjects, uid, useData, usePrefs, useTurn, type FileEntry, type Project } from './store'
import { useT } from './i18n'
import { Dialog, Icon, Menu } from './ui'
import { anchor, ASIDE, COMMENTS, commentsIn, draftsOf, forgetPlace, keepDrafts, place, write, type Comment, type Draft, type Span } from './remarks'
import { LINKS } from './links'
import { many, when } from './Git'
import { countOf, intoSay, lacking, Lacks, lackSay } from './Share'

type Picked = { text: string; from: number; to: number } | null
/** Everything that has to stay while another panel is shown. */
export function useComments(project: Project) {
  const now = commentsIn(project.files), [on, setOn] = useState(''), [done, setDone] = useState(false), [gone, setGone] = useState<Comment | null>(null), [, again] = useState(0)
  const open = draftsOf(project.id), [risk, setRisk] = useState(false), turn = useTurn(project.id)
  // In another branch nothing of this comes back.
  useEffect(() => { setGone(null); setOn('') }, [turn])
  const setDrafts = (list: Draft[]) => { setRisk(!keepDrafts(project.id, list)); again((n) => n + 1) }
  const change = (f: (list: Comment[]) => Comment[]) => patchProjects([project.id], (p) => ({ files: write(p.files, f(commentsIn(p.files).list)), modified: Date.now() }))
  return {
    ...now, on, setOn, done, setDone, gone, open, risk,
    /** Begins a comment on what is selected. One that has no words yet makes room. */
    start(file: string, at: NonNullable<Picked>) {
      const c: Comment = { id: uid(), file, ...anchor(at.text, [at.from, at.to]), text: '', made: Date.now(), changed: Date.now() }
      setDrafts([...open.filter((d) => !d.fresh || d.c.text.trim()), { c, fresh: true }]); setDone(false); setOn(c.id)
    },
    edit: (c: Comment) => { setDrafts([...open.filter((d) => d.c.id !== c.id), { c, fresh: false }]); setOn(c.id) },
    type: (id: string, text: string) => setDrafts(open.map((d) => (d.c.id === id ? { ...d, c: { ...d.c, text } } : d))),
    leave: (id: string) => setDrafts(open.filter((d) => d.c.id !== id)),
    save({ c }: Draft) {
      const text = c.text.trim(), changed = Date.now()
      if (!text) return
      // One that went in the meantime is written anew, so that the words do not get lost.
      change((all) => (all.some((x) => x.id === c.id) ? all.map((x) => (x.id === c.id ? { ...x, text, changed } : x)) : [...all, { ...c, text, changed }]))
      setDrafts(draftsOf(project.id).filter((d) => d.c.id !== c.id))
    },
    tick: (c: Comment) => change((all) => all.map((x) => (x.id === c.id ? { ...x, done: !c.done, changed: Date.now() } : x))),
    remove(c: Comment) { change((all) => all.filter((x) => x.id !== c.id)); setDrafts(open.filter((d) => d.c.id !== c.id)); setGone(c) },
    back() { const c = gone; if (c) { change((all) => (all.some((x) => x.id === c.id) ? all : [...all, c])); setGone(null); setDone(!!c.done); setOn(c.id) } },
    /** The person says where it belongs. */
    put(c: Comment, file: string, at: NonNullable<Picked>) {
      const now = { file, twin: undefined, ...anchor(at.text, [at.from, at.to]) }
      forgetPlace(c.id)
      if (open.some((d) => d.fresh && d.c.id === c.id)) setDrafts(open.map((d) => (d.c.id === c.id ? { ...d, c: { ...d.c, ...now } } : d)))
      else change((all) => all.map((x) => (x.id === c.id ? { ...x, ...now, changed: Date.now() } : x)))
      setOn(c.id)
    },
  }
}
type Comments = ReturnType<typeof useComments>

/** All comments of a project: first those without a place, then file by file in the order of the text. What stands in them is only ever shown as text. */
export function CommentsPanel({ k, project, onGoto, onStart, picked }: { k: Comments; project: Project; onGoto: (c: Comment, at: Span) => void; onStart: () => void; picked: () => { file: string; at: Picked } }) {
  const t = useT(), { lang } = usePrefs(), de = lang === 'de'
  const [hint, setHint] = useState(''), box = useRef<HTMLDivElement>(null)
  // The cursor went into a place in the text: its comment comes into view.
  useEffect(() => { box.current?.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest' }) }, [k.on])
  const all = useMemo(() => [...k.list, ...k.open.filter((d) => !k.list.some((c) => c.id === d.c.id)).map((d) => d.c)].map((c) => ({ c, at: place(project.files, c) })), [project.files, k.list, k.open])
  const shown = all.filter(({ c }) => !!c.done === k.done || k.open.some((d) => d.c.id === c.id)), found = shown.filter((x): x is { c: Comment; at: Span } => Array.isArray(x.at)), lost = shown.filter((x) => !Array.isArray(x.at))
  const files = [...new Set(found.map((x) => x.c.file))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const count = (done: boolean) => k.list.filter((c) => !!c.done === done).length, aside = project.files.filter((f) => ASIDE.test(f.name)).map((f) => f.name)
  const why = (c: Comment, at: unknown) => (at === 'nofile' ? (de ? `Die Datei ${c.file} gibt es nicht mehr.` : `The file ${c.file} is no longer there.`) : at === 'many' ? (de ? `Dieser Text steht jetzt mehrmals in ${c.file}.` : `This text now stands in ${c.file} more than once.`) : de ? `Dieser Text steht nicht mehr in ${c.file}.` : `This text is no longer in ${c.file}.`)
  const put = (c: Comment) => { const { file, at } = picked(); if (at) { setHint(''); k.put(c, file, at) } else setHint(t('Select the text it belongs to first.')) }
  const card = ({ c, at }: { c: Comment; at: unknown }) => {
    const d = k.open.find((x) => x.c.id === c.id), here = k.on === c.id, quote = <q>{c.quote.replace(/\s+/g, ' ')}</q>
    return (
      <li key={c.id} className="remark" data-on={here || undefined} data-lost={!Array.isArray(at) || undefined}>
        <button type="button" className="remark-go" aria-current={here ? 'true' : undefined} onClick={() => { k.setOn(c.id); if (Array.isArray(at)) onGoto(c, at as Span) }}>{quote}{!d && <p>{c.text}</p>}</button>
        {!Array.isArray(at) && <p className="remark-why">{why(c, at)}</p>}
        {d ? <>
          <textarea rows={3} autoFocus maxLength={20000} value={d.c.text} aria-label={t('Comment')} placeholder={t('Your comment')} onFocus={() => k.setOn(c.id)} onChange={(e) => k.type(c.id, e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); k.save(d) } }} />
          <div className="remark-do"><button type="button" className="button small" disabled={!d.c.text.trim()} onClick={() => k.save(d)}>{t('Save')}</button><button type="button" className="button plain small" onClick={() => k.leave(c.id)}>{t('Cancel')}</button></div>
        </> : <div className="remark-end"><small title={new Date(c.made).toLocaleString(lang)}>{when(c.made, lang)}</small>
          <button type="button" className="icon-button" aria-label={t(c.done ? 'Reopen' : 'Resolve')} title={t(c.done ? 'Reopen' : 'Resolve')} onClick={() => k.tick(c)}><Icon name={c.done ? 'undo' : 'check'} size={18} /></button>
          <Menu className="icon-button" place="right" label={t('More')} items={[{ label: t('Edit'), onPick: () => k.edit(c) }, { label: t('Delete'), danger: true, onPick: () => k.remove(c) }]}><Icon name="dots" size={18} /></Menu></div>}
        {!Array.isArray(at) && <div className="remark-do"><button type="button" className="button plain small" onClick={() => put(c)}>{t('Set to the selected text')}</button>{!d && <button type="button" className="button plain small" onClick={() => k.remove(c)}>{t('Delete')}</button>}</div>}
      </li>
    )
  }
  return (
    <div className="remarks" ref={box}>
      <div className="remarks-head">
        <div role="group" aria-label={t('Comments')}>{[false, true].map((done) => <button key={String(done)} type="button" aria-pressed={k.done === done} onClick={() => k.setDone(done)}>{t(done ? 'Resolved' : 'Open')} {count(done)}</button>)}</div>
        <button type="button" className="icon-button" aria-label={t('Comment on the selected text')} title={t('Comment on the selected text')} onClick={onStart}><Icon name="add" size={20} /></button>
      </div>
      {k.gone && <p className="remarks-say" role="status">{t('Comment deleted.')} <button type="button" className="text-button" onClick={k.back}>{t('Undo')}</button></p>}
      {k.risk && <p className="remarks-say error" role="alert">{t('Unsaved comments can’t be kept on this computer at the moment. Please save yours before you close Blattwerk.')}</p>}
      {hint && <p className="remarks-say error" role="alert">{hint}</p>}
      {k.broken !== 0 && <p className="remarks-say error" role="alert">{de ? 'Die Datei mit den Kommentaren ist beschädigt. Was lesbar ist, steht hier. Bei der nächsten Änderung wird sie unverändert beiseitegelegt und nicht überschrieben.' : 'The file with the comments is damaged. What can be read is shown here. With the next change it is laid aside as it is and not overwritten.'}</p>}
      {aside.length > 0 && <p className="remarks-say">{de ? `Eine beschädigte Kommentardatei liegt unverändert im Projekt: ${aside.join(', ')}` : `A damaged file with comments lies in the project as it was: ${aside.join(', ')}`}</p>}
      {lost.length > 0 && <><h3 className="remarks-lost"><Icon name="lost" size={18} />{t('Place not found')}</h3><ul>{lost.map(card)}</ul></>}
      {files.map((f) => <section key={f}><h3>{f}</h3><ul>{found.filter((x) => x.c.file === f).sort((a, b) => a.at[0] - b.at[0]).map(card)}</ul></section>)}
      {!shown.length && <p className="remarks-none">{t(k.done ? 'No resolved comments.' : 'Select some text and choose “Comment”. Comments stay in the project and never appear in the PDF.')}</p>}
    </div>
  )
}

/** Asks whether comments go along, and whether sources from the library do. Without any, nothing has to be asked. */
export function ZipDialog({ list, onTake, onOk, onClose }: { list: Project[]; onTake: (p: Project, f: FileEntry) => void; onOk: (comments: boolean, list: Project[]) => void; onClose: () => void }) {
  const t = useT(), de = usePrefs().lang === 'de', { library } = useData(), [along, setAlong] = useState(false), n = howMany(list), [lacks] = useState(() => lacking(list, library)), [into, setInto] = useState(true), can = lacks.some((l) => l.file)
  const submit = () => {
    // What is there now counts, not what was there when the window was opened.
    const { projects, library } = getData(), now = list.map((p) => projects.find((x) => x.id === p.id) ?? p), fresh = new Map(into ? lacking(now, library).flatMap((l) => (l.file ? [[l.p.id, l.file] as const] : [])) : [])
    for (const p of now) { const f = fresh.get(p.id); if (f) onTake(p, f) }
    onOk(along, now.map((p) => { const f = fresh.get(p.id); return f ? { ...p, files: withFile(p.files, f) } : p })); onClose()
  }
  return (
    <Dialog title={t('Download .zip file')} onClose={onClose} onSubmit={submit} actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button">{t('Download')}</button></>}>
      {lacks.length > 0 && <div className="lacks">
        <p>{lackSay(countOf(lacks), de)} {t('Whoever gets the .zip file does not have them otherwise:')}</p>
        <Lacks lacks={lacks} />
        {can && <label className="remarks-along"><input type="checkbox" checked={into} onChange={(e) => setInto(e.target.checked)} /><span>{intoSay(lacks, de)}<small>{t('After that they also stand in the project. In the library they stay.')}</small></span></label>}
      </div>}
      {n > 0 && <><p className="git-gap">{de ? `Hier ${n === 1 ? 'gibt es einen Kommentar' : `gibt es ${n} Kommentare`}. Wer die .zip-Datei bekommt, kann mitgenommene Kommentare lesen.` : `There ${n === 1 ? 'is one comment' : `are ${n} comments`}. Whoever gets the .zip file can read the comments that go along.`}</p>
        <label className="remarks-along"><input type="checkbox" checked={along} onChange={(e) => setAlong(e.target.checked)} />{t('Take the comments along')}</label></>}
    </Dialog>
  )
}
export const withFile = (files: FileEntry[], f: FileEntry) => (files.some((x) => x.name === f.name) ? files.map((x) => (x.name === f.name ? f : x)) : [...files, f])
/** Whether there is anything to ask before a .zip file is made. */
export const zipAsks = (list: Project[], library: string) => howMany(list) > 0 || lacking(list, library).length > 0
/** A damaged file counts too: there may be words in it. */
export const howMany = (list: Project[]) => list.reduce((n, p) => { const { list, other, broken } = commentsIn(p.files); return n + (list.length || (other.length || broken || p.files.some((f) => ASIDE.test(f.name)) ? 1 : 0)) }, 0)
export const nameOf = (t: (s: string) => string, file: string) => (file === COMMENTS ? t('Comments') : file === LINKS ? t('Marks of Zotero') : file)
export const howManySay = (n: number, de: boolean) => many(n, de ? 'neuer oder geänderter Kommentar geht' : 'new or changed comment goes', de ? 'neue oder geänderte Kommentare gehen' : 'new or changed comments go') + (de ? ' beim Hochladen mit.' : ' along with the upload.')
