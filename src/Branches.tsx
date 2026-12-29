import { useEffect, useRef, useState, type ReactNode } from 'react'
import { isPending, onDisk, settled, turnOver, usePrefs, type Project } from './store'
import { useT } from './i18n'
import { mac, type GitBranch, type GitBranches, type GitChange, type GitLost, type GitNews, type GitNo, type GitState } from './mac'
import { Dialog, Icon, Menu } from './ui'
import { many, useWhy, when } from './Git'
import { nameOf } from './Comments'
import { renaming, standOn, waiting } from './remarks'

const git = mac?.git!
type Step = { kind: 'new' } | { kind: 'rename'; name: string } | { kind: 'save'; to: string; how: 'go' | 'get' | 'merge'; saved?: true } | { kind: 'merge'; from: string; news: GitNews } | { kind: 'drop'; name: string; lost: GitLost } | null
/** Spaces do not work in the name of a branch. */
const goodBranch = (x: string) => x.trim().normalize('NFC').replace(/\s+/g, '-')

/** Several short names or sums, one below the other. */
function Rows({ all }: { all: { key: string; text: string; end: ReactNode }[] }) {
  return <ul className="branch-list" tabIndex={all.length > 6 ? 0 : undefined}>{all.map((x) => <li key={x.key}><span>{x.text}</span><small>{x.end}</small></li>)}</ul>
}

/** All branches of a project and what can be done with them. One window at a time; what is cancelled leads back to the list. */
export function Branches({ project, state, refresh, note, setNote, onSay, onWho, onMerge, onClose }: {
  project: Project; state: GitState; refresh: () => Promise<void>; note: string; setNote: (x: string) => void; onSay: (text: string) => void; onWho: () => void; onMerge: (news: GitNews, from: string) => void; onClose: () => void
}) {
  const t = useT(), { lang } = usePrefs(), { why } = useWhy(), de = lang === 'de', id = project.id, now = state.branch ?? ''
  const [list, setList] = useState<GitBranches | null>(null), [step, setStep] = useState<Step>(null), [bad, setBad] = useState(''), [say, setSay] = useState(''), [busy, setBusy] = useState<'' | 'work' | 'net'>('')
  const [name, setName] = useState(''), working = useRef(false), alive = useRef(true)
  const to = (x: Step, name = '') => { setStep(x); setName(name); setBad(''); setSay('') }
  const work = async (what: 'work' | 'net', job: () => Promise<void>) => {
    if (working.current) return
    working.current = true; setBusy(what); setBad(''); setSay('')
    try { await job() } catch (e) {
      if (!alive.current) return
      if ((e as GitNo)?.kind === 'who') { onClose(); onWho() } else setBad(why(e))
    } finally { working.current = false; if (alive.current) setBusy('') }
  }
  const load = async (look = false) => { const got = await git.branches(id, look); if (alive.current) setList(got); return got }
  useEffect(() => { alive.current = true; void work('work', async () => { await load() }); return () => { alive.current = false } }, [])

  /** Everything typed has to be on the disk first. */
  const stored = async () => { await settled(); if (isPending()) throw { kind: 'pending' } satisfies GitNo }
  const go = async (to: string, far: boolean) => {
    await stored()
    // The comments that are begun have to wait in their branch before the new texts come in.
    const got = await onDisk(async () => { const x = await git.switch(id, to, far); if (!x.git && !x.no) standOn(id, to, null); return x }, id)
    if (got.git) throw got.git
    if (got.no) throw { kind: 'other' } satisfies GitNo
    turnOver(id)
    await refresh()
    onSay(de ? `Du bist jetzt in „${to}“.` : `You are in “${to}” now.`); onClose()
  }
  const compare = async (from: string) => {
    await stored()
    const news = await git.compare(id, from).catch((e: GitNo) => { if (e.kind === 'inside') return null; throw e })
    if (news) to({ kind: 'merge', from, news })
    else { to(null); setSay(de ? `Alles aus „${from}“ ist schon in „${now}“.` : `Everything in “${from}” is in “${now}” already.`) }
  }
  /** What is not saved yet is asked about first, and then it goes on by itself. */
  const start = (how: 'go' | 'get' | 'merge', name: string) => {
    if (state.changes.length) { to({ kind: 'save', how, to: name }); return }
    void work(how === 'get' ? 'net' : 'work', async () => {
      try { await (how === 'merge' ? compare(name) : go(name, how === 'get')) } catch (e) { if ((e as GitNo)?.kind !== 'unsaved') throw e; await refresh(); to({ kind: 'save', how, to: name }) }
    })
  }
  const saveFirst = (how: 'go' | 'get' | 'merge', name: string) => work(how === 'get' ? 'net' : 'work', async () => {
    await stored()
    // Someone else can have saved in the meantime; then there is nothing left to do here.
    await git.save(id, note).then(() => setNote(''), (e: GitNo) => { if (e.kind !== 'nothing') throw e })
    setStep({ kind: 'save', how, to: name, saved: true })
    try { await refresh(); await (how === 'merge' ? compare(name) : go(name, how === 'get')) } catch (e) {
      // The state stays, so only the rest is left to do.
      to(null); void load().catch(() => {}); throw e
    }
  })
  const begin = () => work('work', async () => {
    const branch = goodBranch(name)
    await stored(); await git.begin(id, branch); standOn(id, branch, null, true)
    await refresh(); onSay(de ? `„${branch}“ ist angelegt, und du bist jetzt dort.` : `“${branch}” is made, and you are there now.`); onClose()
  })
  const rename = (from: string) => work('work', async () => {
    const branch = goodBranch(name)
    renaming(id, from, branch)
    try { await git.rename(id, from, branch) } catch (e) { renaming(id, '', ''); throw e }
    await refresh(); await load(); to(null)
  })
  const drop = (x: string, lost: GitLost) => work('net', async () => {
    try { await git.drop(id, x, lost.id) } catch (e) { to(null); throw e } finally { await refresh() }
    await load(); to(null); setSay(de ? `„${x}“ ist gelöscht.` : `“${x}” is deleted.`)
  })

  const about = (b: GitBranch) => `${b.note} · ${when(b.at, lang)}${b.who !== state.who?.[0] ? `, ${b.who}` : ''}`
  const more = (b: GitBranch) => b.now
    ? !list!.remote ? '' : b.more ? (de ? `${many(b.more, 'Stand', 'Stände')} noch nicht auf GitHub` : `${many(b.more, 'state', 'states')} not on GitHub yet`) : t('Everything is on GitHub')
    : b.more ? (de ? `${many(b.more, 'Stand, der', 'Stände, die')} nicht in „${now}“ ${b.more === 1 ? 'ist' : 'sind'}` : `${many(b.more, 'state', 'states')} that ${b.more === 1 ? 'is' : 'are'} not in “${now}”`) : de ? `Alles davon ist auch in „${now}“` : `All of it is in “${now}” too`
  const wait = busy === 'net' && <button type="button" className="button plain branch-left" onClick={() => void git.stop()}>{t('Cancel')}</button>
  const error = <>{bad && <p className="error" role="alert">{bad}</p>}{say && <p className="git-say" role="status">{say}</p>}</>
  const back = <button type="button" className="button plain" disabled={!!busy} onClick={() => to(null)}>{t('Cancel')}</button>
  const shut = () => to(null)

  if (step?.kind === 'new' || step?.kind === 'rename') {
    const branch = goodBranch(name), fresh = step.kind === 'new', n = state.changes.length, same = !fresh && branch === step.name
    return (
      <Dialog key={step.kind} busy={!!busy} title={fresh ? t('New branch') : de ? `„${step.name}“ umbenennen` : `Rename “${step.name}”`} onClose={shut} onSubmit={() => { if (branch && !same) void (fresh ? begin() : rename(step.name)) }}
        actions={<>{back}<button className="button" disabled={!branch || same || !!busy}>{t(fresh ? 'Make it and go there' : 'Rename')}</button></>}>
        <div className="branch-ask">
          {fresh && <p>{de ? `Ein Zweig ist eine eigene Spur für einen Versuch. „${now}“ bleibt dabei, wie es ist.` : `A branch is a track of its own for trying something. “${now}” stays as it is.`}</p>}
          <label className="field">{t('Name')}<input value={name} maxLength={200} spellCheck={false} autoComplete="off" onChange={(e) => { setName(e.target.value); setBad('') }} /></label>
          {error}
          {branch !== name.trim().normalize('NFC') && <p className="hint">{de ? <>Heißt dann <b>{branch}</b>, denn Leerzeichen gehen hier nicht.</> : <>Will be called <b>{branch}</b>, because spaces do not work here.</>}</p>}
          {fresh ? <>
            <p className="hint">{t('When you upload it, the name can be seen on GitHub.')}</p>
            <p className="hint">{de ? `Beginnt beim letzten Stand von „${now}“.` : `Begins at the last state of “${now}”.`}{n > 0 && (de ? ` Deine ${n === 1 ? 'ungesicherte Änderung kommt' : `${n} ungesicherten Änderungen kommen`} mit.` : ` Your ${n === 1 ? 'unsaved change comes' : `${n} unsaved changes come`} along.`)}</p>
          </> : <p className="hint">{t('The new name only counts on this computer. If the branch is on GitHub, it keeps its old name there, and you go on uploading to it.')}</p>}
        </div>
      </Dialog>
    )
  }
  if (step?.kind === 'save') {
    const n = state.changes.length, what = n === 1 ? (de ? 'Eine Datei ist' : 'One file is') : de ? `${n} Dateien sind` : `${n} files are`
    return (
      <Dialog key="save" busy={!!busy} title={step.how === 'merge' ? (de ? `„${step.to}“ in „${now}“ übernehmen` : `Take “${step.to}” into “${now}”`) : de ? `Zu „${step.to}“ wechseln` : `Go to “${step.to}”`} onClose={shut} onSubmit={() => { if (note.trim()) void saveFirst(step.how, step.to) }}
        actions={<>{wait || back}<button className="button" disabled={!note.trim() || !!busy}>{t(step.how === 'merge' ? 'Save and go on' : 'Save and switch')}</button></>}>
        <div className="branch-ask">
          {/* The panel looks by itself as well and can know it before the answer to saving is here. */}
          {step.saved || (busy && !n) ? <p role="status">{t('The state is saved. Now it goes on…')}</p> : <>
          <p>{de ? `${what} noch in keinem Stand. Sichere sie zuerst in „${now}“, damit nichts verloren geht.` : `${what} not in any state yet. Save ${n === 1 ? 'it' : 'them'} in “${now}” first, so that nothing gets lost.`}</p>
          <Rows all={state.changes.map((c) => ({ key: c.name, text: nameOf(t, c.name), end: c.state === 'gone' ? t('deleted') : c.plus === undefined ? t(c.state === 'new' ? 'new' : 'changed') : `${c.plus || !c.minus ? `+${c.plus}` : ''}${c.minus ? ` −${c.minus}` : ''}` }))} />
          <label className="field">{t('What have you changed?')}<input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
          </>}
          {error}
        </div>
      </Dialog>
    )
  }
  if (step?.kind === 'merge') {
    const { from, news } = step, asked = new Set(news.asks.map((a) => a.name)), kind = (c: GitChange) => t(asked.has(c.name) ? 'changed on both sides' : c.state === 'gone' ? 'deleted' : c.state)
    return (
      <Dialog key="merge" title={de ? `„${from}“ in „${now}“ übernehmen` : `Take “${from}” into “${now}”`} onClose={shut} onSubmit={() => { onClose(); onMerge(news, from) }} actions={<>{back}<button className="button">{t('Continue')}</button></>}>
        <div className="branch-ask">
          <p>{de ? `„${now}“ bekommt ${many(news.count, 'Stand', 'Stände')} aus „${from}“. „${from}“ selbst bleibt, wie es ist.` : `“${now}” gets ${many(news.count, 'state', 'states')} from “${from}”. “${from}” itself stays as it is.`}</p>
          <Rows all={news.files.map((c) => ({ key: c.name, text: nameOf(t, c.name), end: kind(c) }))} />
          {asked.size > 0 && <p className="hint">{t('Where both have changed the same place, you decide in the next step. Until then nothing is changed.')}</p>}
        </div>
      </Dialog>
    )
  }
  if (step?.kind === 'drop') {
    const { name: x, lost } = step, notes = waiting(id, x)
    if (lost.count) return (
      <Dialog key="keep" title={de ? `„${x}“ lässt sich noch nicht löschen` : `“${x}” can not be deleted yet`} onClose={shut} onSubmit={() => start('merge', x)} actions={<><button type="button" className="button plain" onClick={shut}>{t('Close')}</button><button className="button">{de ? `In „${now}“ übernehmen…` : `Take into “${now}”…`}</button></>}>
        <div className="branch-ask">
          <p>{de ? `${many(lost.count, 'Stand liegt', 'Stände liegen')} nur in diesem Zweig. Mit ihm ${lost.count === 1 ? 'wäre er' : 'wären sie'} weg:` : `${many(lost.count, 'state is', 'states are')} only in this branch. ${lost.count === 1 ? 'It' : 'They'} would be gone with it:`}</p>
          <Rows all={lost.only.map((s) => ({ key: s.id, text: s.name, end: when(s.at, lang) }))} />
          {lost.count > lost.only.length && <p className="hint">{de ? `und ${lost.count - lost.only.length} weitere` : `and ${lost.count - lost.only.length} more`}</p>}
          {lost.no && <p className="hint">{t('Blattwerk could not look on GitHub whether they are there:')} {why(lost.no)}</p>}
          <p className="hint">{de ? `Übernimm „${x}“ zuerst in einen anderen Zweig, oder wechsle dorthin und lade ihn hoch.` : `Take “${x}” into another branch first, or go there and upload it.`}</p>
        </div>
      </Dialog>
    )
    return (
      <Dialog key="drop" busy={!!busy} title={de ? `„${x}“ löschen?` : `Delete “${x}”?`} onClose={shut} onSubmit={() => void drop(x, lost)} actions={<>{wait || <button type="button" className="button plain" autoFocus disabled={!!busy} onClick={shut}>{t('Cancel')}</button>}<button className="button danger" disabled={!!busy}>{t('Delete branch')}</button></>}>
        <div className="branch-ask">
          <p>{lost.there ? t('GitHub has all states of it. Blattwerk has just looked there.') : lost.by ? (de ? `Alle Stände davon liegen auch in „${lost.by}“. Es geht also nur der Name verloren.` : `All states of it are in “${lost.by}” too. So only the name gets lost.`) : t('All states of it are in other branches too. So only the name gets lost.')}</p>
          {notes > 0 && <p>{de ? `${notes === 1 ? 'Ein angefangener Kommentar zieht' : `${notes} angefangene Kommentare ziehen`} nach „${now}“ um.` : `${notes === 1 ? 'One unsaved comment moves' : `${notes} unsaved comments move`} to “${now}”.`}</p>}
          <p className="hint">{t('Nothing changes on GitHub. If the branch is there, it stays there.')}</p>
        </div>
      </Dialog>
    )
  }
  const rows = (list?.all.length ?? 0) + (list?.far?.length ?? 0)
  return (
    <Dialog key="list" busy={!!busy && !!list} title={t('Branches')} onClose={onClose}
      actions={<>{wait || list?.remote && <button type="button" className="button plain branch-left" disabled={!!busy} onClick={() => void work('net', async () => { await load(true); await refresh() })}>{t('Look on GitHub')}</button>}
        <button type="button" className="button plain" disabled={!!busy} onClick={onClose}>{t('Close')}</button><button type="button" className="button" autoFocus disabled={!!busy || !list || !state.states.length} title={state.states.length ? undefined : t('Save a first state before you begin a branch.')} onClick={() => to({ kind: 'new' })}>{t('New branch…')}</button></>}>
      <div className="branches" data-short={rows < 8 || undefined}>
        {error}
        {list && <ul>{list.all.map((b) => (
          <li key={b.name} aria-current={b.now || undefined}>
            {b.now ? <Icon name="check" size={18} /> : <span />}
            <span><b>{b.name}</b><small>{about(b)}</small><small>{more(b)}</small></span>
            {b.now ? <i>{t('You are here')}</i> : b.away ? <i>{t('open in another folder')}</i> : <button type="button" className="button plain small" disabled={!!busy} aria-label={de ? `Zu „${b.name}“ wechseln` : `Switch to “${b.name}”`} onClick={() => start('go', b.name)}>{t('Switch')}</button>}
            <Menu className="icon-button" place="right" label={de ? `Mehr zu „${b.name}“` : `More about “${b.name}”`} items={[
              ...(b.now ? [] : [{ label: de ? `In „${now}“ übernehmen…` : `Take into “${now}”…`, disabled: !!busy, onPick: () => start('merge', b.name) }]),
              { label: t('Rename…'), disabled: !!busy || b.away, onPick: () => to({ kind: 'rename', name: b.name }, b.name) },
              ...(b.now ? [] : [{ kind: 'line' as const }, { label: t('Delete…'), danger: true, disabled: !!busy || b.away, onPick: () => void work('net', async () => { const lost = await git.lost(id, b.name); to({ kind: 'drop', name: b.name, lost }) }) }]),
            ]}><Icon name="dots" size={18} /></Menu>
          </li>
        ))}</ul>}
        {list?.far && <>
          <h3>{t('Only on GitHub')}</h3>
          {list.far.length ? <ul>{list.far.map((b) => <li key={b.name}><Icon name="cloud" size={18} /><span><b>{b.name}</b><small>{about(b)}</small></span><button type="button" className="button plain small" disabled={!!busy} aria-label={`${t('Get and switch')}: ${b.name}`} onClick={() => start('get', b.name)}>{t('Get and switch')}</button><span /></li>)}</ul> : <p className="hint">{t('There are no other branches there.')}</p>}
        </>}
      </div>
    </Dialog>
  )
}
