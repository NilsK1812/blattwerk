/** Everything about where projects lie. Folders are only ever chosen in the window of macOS; this side gets a key and a name to show. */
import { useEffect, useState } from 'react'
import { addProject, dropProjects, onDisk, type FileEntry, type Project } from './store'
import { useT } from './i18n'
import { mac, useCommand, type No, type Spot } from './mac'
import { AskDialog, Dialog, Note } from './ui'

const WHY: Record<No, string> = {
  system: 'This folder belongs to the system or to a program.', home: 'This is your whole home folder. Choose a folder inside it.', drive: 'A whole drive can’t be a project. Choose a folder on it.',
  nested: 'One project can’t lie inside another one. This folder is in a project or contains one.', taken: 'This folder is already in the list as a project of its own.', missing: 'This folder is not there any more.',
  readonly: 'This folder can only be read, not written to.', same: 'The project already lies in this folder.', special: 'There is something in this folder that can’t be copied.',
  changed: 'Another program changed something in the folder in the meantime. Try it again.', stopped: 'You have stopped it.', cloud: 'Some files in this folder are still in iCloud. In the Finder, right-click the folder, choose “Download Now” and try again when it is done.',
  full: 'There is not enough space there.', denied: 'macOS does not let Blattwerk into this folder. Allow it in System Settings under Privacy & Security, Files & Folders.', away: 'The folder of the project can’t be reached.',
  locked: 'This folder can only be read, not written to.', trash: 'That did not work.', unread: 'That did not work.', other: 'That did not work.',
}
const pick = (what: 'project' | 'place', id?: string) => mac!.pick(what, id).catch((): Spot => ({ label: '', no: 'other' }))
const useWhere = () => {
  const [where, setWhere] = useState<{ label: string; own: boolean; away: boolean } | null>(null), look = () => void mac?.where().then(setWhere, () => {})
  useEffect(look, [])
  return { where, look }
}

/** A new project: its name and, in the Mac app, its place. */
export function Create({ head, title = '', files, onClose }: { head: string; title?: string; files: (title: string) => FileEntry[]; onClose: () => void }) {
  const t = useT(), { where } = useWhere()
  const [spot, setSpot] = useState<Spot | null>(null)
  const change = async () => { const got = await pick('place'); if (got) setSpot((old) => (got.no ? { ...old, label: old?.label ?? where?.label ?? '', no: got.no } : got)) }
  return (
    <AskDialog title={head} label={t('Project name')} value={title} ok={t('Create')} onClose={onClose} onOk={(v) => { location.hash = `#/project/${addProject(v, files(v), spot?.into)}` }}>
      {where && <div className="spot"><div><b>{t('Location')}</b><bdi>{spot?.label || where.label}</bdi></div><button type="button" className="button plain" onClick={() => void change()}>{t('Change…')}</button></div>}
      {where?.away && !spot?.into && <p className="hint">{t('The chosen folder for new projects can’t be reached right now, so this one is used.')}</p>}
      {spot?.no && <p className="error" role="alert">{t(WHY[spot.no])}</p>}
    </AskDialog>
  )
}

/** Where new projects go, for the settings. It counts at once, like the other switches there. */
export function DefaultPlace() {
  const t = useT(), { where, look } = useWhere()
  const [no, setNo] = useState<No | undefined>()
  const set = async (into: string | null) => { const got = await onDisk(() => mac!.setBase(into)); setNo(got.no); look() }
  const change = async () => { const got = await pick('place'); if (got?.no) setNo(got.no); else if (got?.into) await set(got.into) }
  return where && (
    <>
      <div className="spot"><div><b>{t('Folder for new projects')}</b><bdi>{where.label}</bdi></div><button type="button" className="button plain" onClick={() => void change()}>{t('Change…')}</button></div>
      {where.away && <p className="hint">{t('The chosen folder for new projects can’t be reached right now, so this one is used.')}</p>}
      {no && <p className="error" role="alert">{t(WHY[no])}</p>}
      <p className="hint">{t('Projects you already have stay where they are.')} {where.own && <button type="button" className="text-button" onClick={() => void set(null)}>{t('Use the usual folder')}</button>}</p>
    </>
  )
}

export function useOpenFolder() {
  const t = useT()
  const [no, setNo] = useState<No | undefined>()
  const open = async () => {
    const got = await pick('project')
    if (!got) return
    const out = got.into ? await onDisk(() => mac!.openFolder(got.into!)) : got
    if (out.no) setNo(out.no)
    else if ('id' in out && out.id) location.hash = `#/project/${out.id}`
  }
  useCommand('openFolder', () => void open())
  return { open: () => void open(), node: no && <Note title={t('This folder can’t be used')} text={`${t(WHY[no])} ${t('Nothing has been changed.')}`} onClose={() => setNo(undefined)} /> }
}
export function useReveal() {
  const t = useT()
  const [gone, setGone] = useState(false)
  return { show: (id: string) => void mac?.reveal(id).then((ok) => setGone(!ok), () => setGone(true)), node: gone && <Note title={t('Not available')} text={t(WHY.away)} onClose={() => setGone(false)} /> }
}

/** `Escape` and a click next to it do not close this one while files are being copied; only stopping does. */
export function MoveProject({ project, onClose }: { project: Project; onClose: () => void }) {
  const t = useT(), { where } = useWhere()
  const [spot, setSpot] = useState<Spot | null>(null)
  const [done, setDone] = useState<number | null>(null)
  const [stopping, setStopping] = useState(false)
  const [end, setEnd] = useState<{ no?: No; left?: string } | null>(null)
  useEffect(() => mac!.onMove(setDone), [])
  const choose = async () => { const got = await pick('place'); if (got) setSpot(got) }
  const go = async () => {
    setDone(0)
    const got = await onDisk(() => mac!.move(project.id, spot!.into!))
    if (got.no || got.left) setEnd(got); else onClose()
  }
  if (end) return <Note title={t(end.no ? 'The project was not moved' : 'Move project')} text={end.no ? `${t(WHY[end.no])} ${t('Nothing has been changed.')}` : `${t('The project has been moved. The original could not be put in the Trash and is still here:')} ${end.left}`} onClose={onClose} />
  const busy = done !== null, from = project.place ?? (where ? `${where.label}/…` : '')
  return (
    <Dialog title={t('Move project')} busy={busy} onClose={onClose} onSubmit={() => { if (spot?.into && !busy) void go() }}
      actions={busy
        ? <button type="button" className="button plain" disabled={stopping} onClick={() => { setStopping(true); void mac!.stopMove() }}>{t(stopping ? 'Stopping' : 'Cancel')}</button>
        : <><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={!spot?.into}>{t('Move')}</button></>}>
      <ul className="names"><li>{project.title}</li></ul>
      <div className="spot"><div><b>{t('From')}</b><bdi>{from}</bdi></div></div>
      <div className="spot"><div><b>{t('To')}</b><bdi>{spot?.into ? spot.label : '–'}</bdi></div>{!busy && <button type="button" className="button plain" autoFocus onClick={() => void choose()}>{t('Choose folder…')}</button>}</div>
      {spot?.no && <p className="error" role="alert">{t(WHY[spot.no])}</p>}
      {busy ? <><p role="status">{t('Copying and checking')}…</p><progress className="words-bar" max={1} value={done} aria-label={t('Copying and checking')} /></> : <p className="hint">{t('The project folder is copied completely and checked. Only then the original goes to the macOS Trash.')}</p>}
    </Dialog>
  )
}

export function Away({ project, onRemove, onClose }: { project: Project; onRemove: () => void; onClose: () => void }) {
  const t = useT()
  const [no, setNo] = useState<No | undefined>()
  const find = async () => {
    const got = await pick('project', project.id)
    if (!got) return
    const out = got.into ? await onDisk(() => mac!.locate(project.id, got.into!)) : got
    if (out.no) setNo(out.no); else onClose()
  }
  return (
    <Dialog title={`${project.title}: ${t('Not available')}`} onClose={onClose}
      actions={<><button type="button" className="button plain" onClick={onRemove}>{t('Remove from list')}</button><button type="button" className="button" autoFocus onClick={() => void find()}>{t('Find folder…')}</button></>}>
      <div className="spot"><div><b>{t('Location')}</b><bdi>{project.place}</bdi></div></div>
      <p>{t('The folder of this project can’t be reached. If it is on another drive, connect that drive. If you have moved or renamed the folder, look for it here.')}</p>
      {no && <p className="error" role="alert">{t(WHY[no])}</p>}
    </Dialog>
  )
}

/** For projects outside of the usual folder: only out of the list, or into the Trash with all files. */
export function Remove({ list, onClose }: { list: Project[]; onClose: () => void }) {
  const t = useT()
  const [files, setFiles] = useState(false)
  const run = async () => {
    onClose()
    if (files) dropProjects(list.map((p) => p.id)); else await onDisk(() => mac!.leave(list.map((p) => p.id)))
  }
  const choice = (on: boolean, label: string, about: string) => (
    <label className="choice"><input type="radio" name="remove" checked={files === on} autoFocus={!on} onChange={() => setFiles(on)} /><span><b>{t(label)}</b><small>{t(about)}</small></span></label>
  )
  return (
    <Dialog title={t(list.length === 1 ? 'Remove project?' : 'Remove projects?')} onClose={onClose} onSubmit={() => void run()}
      actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className={`button${files ? ' danger' : ''}`}>{t(files ? 'Move to trash' : 'Remove from list')}</button></>}>
      <ul className="names">{list.map((p) => <li key={p.id}>{p.title} <span className="place">{p.place}</span></li>)}</ul>
      {choice(false, 'Remove from list', 'The files stay in their folder. Open the folder again to bring back the project with its tags and versions.')}
      {/* Of a folder that is not there nothing can go to the Trash. */}
      {!list.some((p) => p.away) && choice(true, 'Move to the Trash of the Mac', 'The folder and all files in it go to the macOS Trash.')}
    </Dialog>
  )
}
