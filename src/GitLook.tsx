import { useEffect, useRef, useState } from 'react'
import { getData, isPending, settled, usePrefs, type FileEntry, type Project } from './store'
import { useT } from './i18n'
import { mac, type GitAnswer, type GitAsk, type GitChange, type GitNews, type GitSaved, type GitState } from './mac'
import { Dialog } from './ui'
import { Pair } from './History'
import { agreed, clash, mergeParts, type Part } from './sync'
import { useWhy } from './Git'
import { COMMENTS } from './remarks'
import { nameOf } from './Comments'

const git = mac?.git!

/** What differs: between the last state and now, or between a saved state and the one before it or now. From a saved state a file can come back. */
export function Look({ project, state, file, saved, onClose, onRestore }: { project: Project; state: GitState; file?: string; saved?: GitSaved; onClose: () => void; onRestore?: (files: FileEntry[]) => void }) {
  const t = useT(), { why } = useWhy(), { lang } = usePrefs(), id = saved?.id
  const [now, setNow] = useState(false)
  const [rows, setRows] = useState<GitChange[] | null>(id ? null : state.changes)
  const [name, setName] = useState(file ?? '')
  const [pair, setPair] = useState<{ key: string; a?: FileEntry; b?: FileEntry; bad?: string } | null>(null)
  const [say, setSay] = useState<{ text: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState(false), [n, setN] = useState(0), [sure, setSure] = useState(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    if (!id) return
    let live = true
    git.rows(project.id, id, now).then((x) => { if (live) setRows(x) }, (e) => { if (live) { setRows([]); setSay({ text: why(e), bad: true }) } })
    return () => { live = false }
  }, [id, now, n])
  const row = rows?.find((r) => r.name === name) ?? rows?.[0], key = row ? `${now}|${row.name}|${row.state}|${n}` : ''
  useEffect(() => {
    if (!row) return
    let live = true
    const at = (state: string, before = false) => git.file(project.id, state, before, row.name), from = id ?? state.states[0]?.id
    const a = row.state !== 'new' && from ? at(from, !!id && !now) : undefined
    const b = row.state === 'gone' ? undefined : id && !now ? at(id) : getData().projects.find((p) => p.id === project.id)?.files.find((f) => f.name === row.name)
    Promise.all([a, b]).then(([x, y]) => { if (live) setPair({ key, a: x, b: y }) }, (e) => { if (live) setPair({ key, bad: why(e) }) })
    return () => { live = false }
  }, [key])
  const restore = async () => {
    if (busy || !row || !id) return
    setBusy(true); setSay(null); setSure(false)
    try {
      await settled()
      if (isPending()) throw { kind: 'pending' }
      const old = await git.file(project.id, id, false, row.name)
      // Only when the current text is safe, anything is changed.
      await mac!.addVersion(project.id, null).catch(() => { throw { kind: 'history' } })
      onRestore?.([old])
      await settled()
      if (isPending()) throw { kind: 'pending' }
      if (alive.current) { setSay({ text: t('Done. The text from before is in the version history.') }); setN((x) => x + 1) }
    } catch (e) { if (alive.current) setSay({ text: why(e), bad: true }) } finally { if (alive.current) setBusy(false) }
  }
  // A file this state does not have can not come back from it.
  const can = !!id && !!row && row.state !== (now ? 'new' : 'gone')
  const ready = pair?.key === key ? pair : null
  return (
    <Dialog wide title={saved ? saved.name : t('Changes since the last state')} onClose={onClose} onSubmit={() => { if (sure) void restore() }}
      actions={sure ? <><p className="history-sure" role="alert">{row?.name === COMMENTS ? t('Deleted comments come back. Today’s comments stay as they are.') : lang === 'de' ? `„${row?.name}“ bekommt den Inhalt aus diesem Stand. Der jetzige Text wird vorher im Versionsverlauf gesichert.` : `“${row?.name}” gets its content from this state. The current text is kept in the version history first.`}</p><button type="button" className="button plain" autoFocus onClick={() => setSure(false)}>{t('Cancel')}</button><button className="button">{t(row?.name === COMMENTS ? 'Bring back deleted comments' : 'Restore this file')}</button></>
        : <>{id && <button type="button" className="button plain" disabled={!can || busy} onClick={() => setSure(true)}>{t(row?.name === COMMENTS ? 'Bring back deleted comments' : 'Restore this file')}</button>}<button type="button" className="button" onClick={onClose}>{t('Close')}</button></>}>
      <div className="history git-look">
        <div className="history-side">
          {saved && <p className="hint">{new Date(saved.at).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })}, {saved.who}</p>}
          {id && <div className="history-against" role="group" aria-label={t('Compare with')}><span>{t('Compare with')}</span><button type="button" aria-pressed={!now} onClick={() => setNow(false)}>{t('the state before it')}</button><button type="button" aria-pressed={now} onClick={() => setNow(true)}>{t('the current text')}</button></div>}
          <ul className="history-files" aria-label={t('Files')}>
            {rows?.map((r) => <li key={r.name}><button type="button" aria-pressed={r === row} onClick={() => { setName(r.name); setSure(false) }}><i data-state={r.state}>{t(r.state === 'new' ? 'new' : r.state === 'gone' ? 'deleted' : 'changed')}</i>{nameOf(t, r.name)}</button></li>)}
          </ul>
        </div>
        <div className="history-view">
          {say && <p className={say.bad ? 'error' : 'history-done'} role={say.bad ? 'alert' : 'status'}>{say.text}</p>}
          {row ? <>
            <p className="hint history-key"><span className="came" /> {t('added')} <span className="went" /> {t('removed')}</p>
            <div className="history-text">{ready?.bad ? <p className="error">{ready.bad}</p> : ready && <Pair a={ready.a} b={ready.b} name={row.name} />}</div>
          </> : rows && <p className="history-none">{t(now ? 'This state is the same as the current text.' : 'Nothing changed in this state.')}</p>}
        </div>
      </div>
    </Dialog>
  )
}

type Pick = GitAnswer['pick']
/** Which text stays at a place both have changed. */
type Side = 'mine' | 'theirs' | 'both'
const joined = (p: Part) => { const gap = !p.mine || !p.theirs || /\s$/.test(p.mine) || /^\s/.test(p.theirs) ? '' : /\n/.test(p.mine + p.theirs) ? '\n' : ' '; return p.mine + gap + p.theirs }
const settle = (parts: Part[], sides: (Side | undefined)[]) => { let i = 0; return parts.map((p) => { if (!clash(p)) return agreed(p); const s = sides[i++]; return s === 'theirs' ? p.theirs : s === 'both' ? joined(p) : p.mine }).join('') }

/** Shows every file both sides have changed. Nothing is written before the person has decided about all of them. */
/** `names`: the branch the person is in and the one that comes in. Without them it is about GitHub. */
export function Decide({ news, names, onClose, onOk }: { news: GitNews; names?: [string, string]; onClose: () => void; onOk: (answers: GitAnswer[]) => void }) {
  const t = useT(), { lang } = usePrefs()
  const de = lang === 'de', [here, other] = names ?? []
  const [name, setName] = useState(news.asks[0].name)
  const [picks, setPicks] = useState<Record<string, Pick>>({})
  const [sides, setSides] = useState<Record<string, (Side | undefined)[]>>({})
  const parts = useRef(new Map<string, Part[]>())
  const text = (f: FileEntry | null): f is FileEntry => !!f && f.data === undefined
  /** Only where there is a common beginning both can be brought together. */
  const of = (a: GitAsk) => { if (!text(a.base) || !text(a.mine) || !text(a.theirs)) return null; let p = parts.current.get(a.name); if (!p) parts.current.set(a.name, p = mergeParts(a.base.content, a.mine.content, a.theirs.content, true)); return p }
  const at = (a: GitAsk) => sides[a.name] ?? []
  const open = (a: GitAsk) => { const p = of(a); return !picks[a.name] || (picks[a.name] === 'text' && !!p && p.filter(clash).some((_, i) => !at(a)[i])) }
  const left = news.asks.filter(open).length
  const a = news.asks.find((x) => x.name === name)!, p = of(a), pick = picks[name], places = p?.filter(clash) ?? []
  const merged = p && settle(p, at(a)), proposal = p && (pick ?? 'text') === 'text'
  const after = pick === 'theirs' ? a.theirs : pick === 'mine' || pick === 'both' ? a.mine : proposal ? { ...a.mine!, content: merged! } : a.theirs
  const options: [Pick, string][] = a.mine && a.theirs
    ? [...(p ? [['text', 'Bring both together'] as [Pick, string]] : []), ['mine', names ? (de ? `Fassung aus „${here}“ behalten` : `Keep the one in “${here}”`) : 'Keep mine'], ['theirs', names ? (de ? `Fassung aus „${other}“ nehmen` : `Take the one in “${other}”`) : 'Take the other one'], ['both', 'Keep both as two files']]
    : a.mine ? [['mine', 'Keep my file'], ['theirs', 'Delete it here too']] : [['theirs', 'Take the changed file'], ['mine', 'Leave it deleted']]
  const choose = (x: Pick) => setPicks({ ...picks, [name]: x })
  /** The place with a few words around it, so that it can be recognized. */
  const around = (k: number) => {
    let seen = -1
    const i = p!.findIndex((x) => clash(x) && ++seen === k)
    return [(p![i - 1] ? agreed(p![i - 1]) : '').split('\n').at(-1)!.slice(-60), (p![i + 1] ? agreed(p![i + 1]) : '').split('\n')[0].slice(0, 60)]
  }
  return (
    <Dialog wide title={names ? (de ? `„${other}“ in „${here}“ übernehmen` : `Take “${other}” into “${here}”`) : t('Both sides have changed something')} onClose={onClose} onSubmit={() => { if (!left) onOk(news.asks.map((x) => ({ name: x.name, pick: picks[x.name], ...(picks[x.name] === 'text' ? { text: settle(of(x)!, at(x)) } : {}) }))) }}
      actions={<><p className="history-sure" role="status">{left ? (de ? `Noch ${left === 1 ? 'eine Datei' : `${left} Dateien`} zu entscheiden.` : `${left === 1 ? 'One file' : `${left} files`} left to decide.`) : t('Your text from before is kept in the version history.')}</p><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={left > 0}>{t('Take over')}</button></>}>
      <p className="git-gap">{names ? (de ? `Diese Dateien wurden in „${here}“ und in „${other}“ geändert. Es wurde nichts überschrieben. Entscheide für jede Datei. Brichst du ab, bleibt alles wie vorher.` : `These files were changed in “${here}” and in “${other}”. Nothing has been overwritten. Decide for each file; if you cancel, everything stays as it was.`) : t('These files were changed here and on GitHub. Nothing has been overwritten. Decide for each file; if you cancel, everything stays as it was.')}</p>
      <div className="history git-look">
        <div className="history-side"><ul className="history-files" aria-label={t('Files')}>
          {news.asks.map((x) => <li key={x.name}><button type="button" aria-pressed={x === a} onClick={() => setName(x.name)}><i data-state={open(x) ? 'gone' : 'new'}>{t(open(x) ? 'open' : 'decided')}</i>{x.name}</button></li>)}
        </ul></div>
        <div className="history-view" key={name}>
          <fieldset className="git-options"><legend className="hidden">{name}</legend>
            {options.map(([x, label]) => <label key={x}><input type="radio" name="git-pick" checked={pick === x} onChange={() => choose(x)} />{t(label)}</label>)}
          </fieldset>
          {!a.mine || !a.theirs ? <p className="hint">{names ? (de ? `Diese Datei wurde in „${a.mine ? here : other}“ geändert und in „${a.mine ? other : here}“ gelöscht.` : `This file was changed in “${a.mine ? here : other}” and deleted in “${a.mine ? other : here}”.`) : t(a.mine ? 'You have changed this file, on the other side it was deleted.' : 'You have deleted this file, on the other side it was changed.')}</p>
            : proposal && places.length > 0 && <p className="hint">{names ? (de ? `An ${places.length === 1 ? 'einer Stelle' : `${places.length} Stellen`} steht in „${here}“ und in „${other}“ etwas anderes. Wähle${places.length === 1 ? '' : ' jeweils'}, was dort stehen soll.` : `In ${places.length === 1 ? 'one place' : `${places.length} places`} “${here}” and “${other}” say something different. Choose what shall stand there.`) : de ? (places.length === 1 ? 'An einer Stelle habt ihr beide etwas anderes geschrieben. Wähle, was dort stehen soll.' : `An ${places.length} Stellen habt ihr beide etwas anderes geschrieben. Wähle jeweils, was dort stehen soll.`) : `In ${places.length === 1 ? 'one place' : `${places.length} places`} both of you wrote something different. Choose what shall stand there.`}</p>}
          {proposal && places.length > 0 && <ol className="git-places">{places.map((x, i) => { const [l, r] = around(i); return (
            <li key={i}>{(['mine', 'theirs', 'both'] as Side[]).map((s) => <label key={s}><input type="radio" name={`git-place-${i}`} checked={at(a)[i] === s} onChange={() => { const all = [...at(a)]; all[i] = s; setSides({ ...sides, [name]: all }); choose('text') }} />
              <span><b>{s === 'both' ? t('Both') : names ? names[s === 'mine' ? 0 : 1] : t(s === 'mine' ? 'Mine' : 'The other one')}</b><code>{l}<mark>{(s === 'mine' ? x.mine : s === 'theirs' ? x.theirs : joined(x)) || t('(nothing)')}</mark>{r}</code></span></label>)}</li>
          ) })}</ol>}
          <p className="hint history-key"><span className="came" /> {names ? (de ? (proposal ? `kommt aus „${other}“` : `Fassung aus „${other}“`) : proposal ? `comes from “${other}”` : `the one in “${other}”`) : t(proposal ? 'comes from the other side' : 'the other version')} <span className="went" /> {names ? (de ? (proposal ? `fällt aus dem Text in „${here}“ weg` : `nur in „${here}“`) : proposal ? `goes from the text in “${here}”` : `only in “${here}”`) : t(proposal ? 'goes from my text' : 'only in my version')}</p>
          <div className="history-text"><Pair a={a.mine} b={pick === 'mine' || pick === 'both' ? a.theirs : after} name={name} /></div>
        </div>
      </div>
    </Dialog>
  )
}
