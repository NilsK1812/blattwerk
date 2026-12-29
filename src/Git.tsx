import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getData, isPending, onDisk, settled, turnOver, usePrefs, type FileEntry, type Project } from './store'
import { ago, here, useT } from './i18n'
import { mac, type GitAnswer, type GitAsk, type GitNews, type GitNo, type GitSaved, type GitState, type GitUpload } from './mac'
import { Dialog, Icon, Menu, type Item } from './ui'
import { joined as joinedLinks, LINKS, read as readLinks } from './links'
import { COMMENTS, fresher, joined, read, standOn } from './remarks'
import { howManySay, nameOf } from './Comments'
import { LackDialog, lacking, type Lack } from './Share'

/** What differs is only shown on request, so its tools are loaded then. */
const Look = lazy(() => import('./GitLook').then((m) => ({ default: m.Look })))
const Timeline = lazy(() => import('./Timeline').then((m) => ({ default: m.Timeline })))
const Branches = lazy(() => import('./Branches').then((m) => ({ default: m.Branches })))
const Decide = lazy(() => import('./GitLook').then((m) => ({ default: m.Decide })))

const git = mac?.git
/** Everything the person has typed is on the disk, or nothing goes on. */
const stored = async () => { await settled(); if (isPending()) throw { kind: 'pending' } satisfies GitNo }

/** What Git knows about a project. Looked at again whenever a file or the window changes. */
export function useGit(project: Project) {
  const [state, setState] = useState<GitState | null>(null)
  // Kept here, so that looking at another panel does not lose it.
  const [note, setNote] = useState('')
  const turn = useRef(0)
  const refresh = async () => {
    if (!git) return
    const mine = ++turn.current
    await settled()
    const got = await git.show(project.id).catch(() => null)
    if (mine !== turn.current || !got) return
    const names = got.names ? [...got.names, ...(got.branch ? [got.branch] : [])] : got.found === 'none' ? [] : null
    // Another program can have changed the branch as well.
    if (standOn(project.id, got.branch, names)) turnOver(project.id)
    setState(got)
  }
  useEffect(() => { const wait = setTimeout(() => void refresh(), 600); return () => clearTimeout(wait) }, [project.files])
  useEffect(() => { const f = () => void refresh(); addEventListener('focus', f); return () => { turn.current++; removeEventListener('focus', f) } }, [])
  return { state, refresh, note, setNote }
}

/** What went wrong and what to do about it. `$` stands for a file or a setting. */
const WHY: Record<string, [string, string]> = {
  missing: ['Git is not installed on this computer. Everything else works without it. On a Mac, open the Terminal and enter “xcode-select --install”, or get it from git-scm.com.', 'Auf diesem Computer ist Git nicht installiert. Alles andere geht auch ohne. Auf einem Mac öffnest du das Terminal und gibst „xcode-select --install“ ein, oder du holst es von git-scm.com.'],
  old: ['The installed Git is too old. Blattwerk needs version 2.31 or newer, for example from git-scm.com.', 'Das installierte Git ist zu alt. Blattwerk braucht Version 2.31 oder neuer, zum Beispiel von git-scm.com.'],
  setting: ['This folder has the Git setting “$”. Blattwerk does not know it as harmless: it could start a program or lead somewhere else. So Git stays off here, and your files stay as they are. If you do not need it, remove it from the file “.git/config”, then look again.', 'In diesem Ordner steht die Git-Einstellung „$“. Blattwerk kennt sie nicht als harmlos: Sie könnte ein Programm starten oder woanders hinführen. Darum bleibt Git hier aus, deine Dateien bleiben, wie sie sind. Brauchst du sie nicht, entferne sie aus der Datei „.git/config“ und sieh dann noch einmal nach.'],
  elsewhere: ['The Git of this folder leads to another place on the disk. For safety Blattwerk does not follow it. Git works here in a normal folder with a “.git” of its own.', 'Das Git dieses Ordners führt an eine andere Stelle auf der Festplatte. Zur Sicherheit folgt Blattwerk dem nicht. Es geht mit einem normalen Ordner, der ein eigenes „.git“ hat.'],
  partial: ['This folder only holds a part of its states. Get all of them with another Git program first (git fetch --unshallow).', 'In diesem Ordner liegt nur ein Teil der Stände. Hole erst alle mit einem anderen Git-Programm (git fetch --unshallow).'],
  busy: ['Another Git program is working in this folder right now, or was cut off there. Nothing has been changed. Wait until it is done. If no other program is running, the file “$” is left over, and you can delete it yourself.', 'Gerade arbeitet ein anderes Git-Programm in diesem Ordner, oder es wurde dort unterbrochen. Es wurde nichts verändert. Warte, bis es fertig ist. Läuft kein anderes Programm, ist die Datei „$“ übrig geblieben, und du kannst sie selbst löschen.'],
  open: ['In another Git program something is still half done here, for example joining two sides. Finish or cancel it there first. Until then Blattwerk changes nothing.', 'In einem anderen Git-Programm ist hier noch etwas offen, zum Beispiel das Zusammenführen zweier Seiten. Beende es erst dort oder brich es ab. Bis dahin ändert Blattwerk nichts.'],
  branch: ['This folder shows an earlier state and has no active branch. Pick a branch in your other Git program first. Until then Blattwerk changes nothing.', 'Dieser Ordner zeigt einen früheren Stand, und kein Zweig ist aktiv. Wähle erst in deinem anderen Git-Programm einen Zweig. Bis dahin ändert Blattwerk nichts.'],
  staged: ['In another Git program you have prepared a different text of “$”. So that it does not get lost, save it there or take it back first.', 'In einem anderen Git-Programm hast du für „$“ einen anderen Text vorgemerkt. Damit er nicht verloren geht, sichere ihn erst dort oder nimm ihn zurück.'],
  pending: ['A question about a changed file is still open, or something could not be saved yet. Please clear that up first.', 'Eine Frage zu einer geänderten Datei ist noch offen, oder etwas konnte noch nicht gespeichert werden. Bitte kläre das zuerst.'],
  unsaved: ['There are changes you have not saved as a state yet. Save the state first, then try again. That way nothing gets lost.', 'Es gibt Änderungen, die du noch nicht als Stand gesichert hast. Sichere erst den Stand und versuche es dann noch einmal. So geht nichts verloren.'],
  nothing: ['There is nothing new to save or upload.', 'Es gibt nichts Neues zu sichern oder hochzuladen.'],
  gone: ['This branch does not exist any more.', 'Diesen Zweig gibt es nicht mehr.'],
  inside: ['Everything of this branch is here already.', 'Alles aus diesem Zweig ist schon hier.'],
  first: ['Save a first state before you begin a branch.', 'Sichere erst einen Stand, bevor du einen Zweig anlegst.'],
  name: ['A branch can not be called “$”, here or on Windows. Letters, numbers, “-” and “/” always work.', '„$“ geht nicht als Name für einen Zweig, hier oder unter Windows. Buchstaben, Zahlen, „-“ und „/“ gehen immer.'],
  taken: ['There is a branch “$” already. Names that only differ in upper and lower case or lie inside each other do not work side by side.', 'Einen Zweig „$“ gibt es schon. Namen, die sich nur in Groß- und Kleinschreibung unterscheiden oder ineinander liegen, gehen nicht nebeneinander.'],
  known: ['The name “$” is in use on GitHub, or another branch uploads to it. This one would get mixed up with it, so please choose another name. If it has been deleted on GitHub, click “Look on GitHub” first.', 'Den Namen „$“ gibt es auf GitHub schon, oder ein anderer Zweig lädt dorthin hoch. Beide würden vermischt, darum nimm bitte einen anderen Namen. Wurde er auf GitHub gelöscht, klicke zuerst auf „Auf GitHub nachsehen“.'],
  there: ['By now there is a branch “$” on GitHub that has nothing to do with yours. Nothing has been sent. Rename yours, then you can upload it.', 'Auf GitHub gibt es inzwischen einen Zweig „$“, der nichts mit deinem zu tun hat. Es wurde nichts gesendet. Benenne deinen um, dann kannst du ihn hochladen.'],
  unsent: ['This branch is not on GitHub yet, so there is nothing to get. Upload it first.', 'Dieser Zweig ist noch nicht auf GitHub, darum gibt es nichts zu holen. Lade ihn erst hoch.'],
  inuse: ['The branch “$” is open in another folder. Blattwerk leaves it alone there.', 'Der Zweig „$“ ist in einem anderen Ordner offen. Dort lässt Blattwerk ihn in Ruhe.'],
  inway: ['“$” lies in the folder but is in no state, and the other branch has a different file there. So that yours does not get lost, nothing has been changed. Rename it or put it somewhere else, then try again.', '„$“ liegt im Ordner, ist aber in keinem Stand, und der andere Zweig hat dort eine andere Datei. Damit deine nicht verloren geht, wurde nichts verändert. Benenne sie um oder lege sie woandershin, dann versuche es noch einmal.'],
  folder: ['“$” is a file on one side and a folder on the other. Both can not stay side by side. Nothing has been changed. Give one of them another name and save that as a state, or take the other version.', '„$“ ist auf einer Seite eine Datei und auf der anderen ein Ordner. Beides nebeneinander geht nicht. Es wurde nichts verändert. Gib einem davon einen anderen Namen und sichere das als Stand, oder nimm die andere Fassung.'],
  only: ['By now there are states that are only in “$”. It has not been deleted.', 'Inzwischen gibt es Stände, die nur in „$“ liegen. Er wurde nicht gelöscht.'],
  here: ['You are in this branch. Switch to another one first.', 'Du bist gerade in diesem Zweig. Wechsle erst in einen anderen.'],
  current: ['There is nothing new on GitHub.', 'Auf GitHub gibt es nichts Neues.'],
  empty: ['There is nothing on GitHub yet. Upload your state first.', 'Auf GitHub liegt noch nichts. Lade erst deinen Stand hoch.'],
  who: ['Please enter a name and an e-mail address.', 'Bitte gib einen Namen und eine E-Mail-Adresse an.'],
  address: ['This is no address Blattwerk can use. It has to begin with https:// or look like git@github.com:name/project.git.', 'Diese Adresse kann Blattwerk nicht verwenden. Sie muss mit https:// beginnen oder so aussehen: git@github.com:name/projekt.git.'],
  secret: ['There is a name, a password or a key in this address. Leave that out: Git asks for the sign-in itself, and Blattwerk stores no passwords.', 'In dieser Adresse steht ein Name, ein Passwort oder ein Schlüssel. Lass das weg: Nach der Anmeldung fragt Git selbst, und Blattwerk speichert keine Passwörter.'],
  noremote: ['This project is not connected to GitHub yet.', 'Dieses Projekt ist noch nicht mit GitHub verbunden.'],
  offline: ['There is no connection. Check your internet and try again. Nothing has been changed.', 'Es gibt keine Verbindung. Prüfe dein Internet und versuche es noch einmal. Es wurde nichts verändert.'],
  login: ['Git is not signed in, or this account may not use the project. Sign in once with the program GitHub Desktop, or enter “gh auth login” in the Terminal, then try again. Nothing has been changed.', 'Git ist nicht angemeldet, oder dieses Konto darf das Projekt nicht benutzen. Melde dich einmal mit dem Programm GitHub Desktop an oder gib im Terminal „gh auth login“ ein, dann versuche es noch einmal. Es wurde nichts verändert.'],
  host: ['Your computer does not know this server yet. Connect to it once in the Terminal (ssh -T git@github.com) and check its key there, or use the address that begins with https://.', 'Dein Computer kennt diesen Server noch nicht. Verbinde dich einmal im Terminal mit ihm (ssh -T git@github.com) und prüfe dort seinen Schlüssel, oder nimm die Adresse, die mit https:// beginnt.'],
  notfound: ['There is nothing at this address, or your account may not see it. Check the address and whether Git is signed in.', 'Unter dieser Adresse gibt es nichts, oder dein Konto darf es nicht sehen. Prüfe die Adresse und ob Git angemeldet ist.'],
  certificate: ['The connection is not safe, because the certificate of the server is wrong. Nothing has been sent.', 'Die Verbindung ist nicht sicher, weil das Zertifikat des Servers nicht stimmt. Es wurde nichts gesendet.'],
  newer: ['There is a newer state on GitHub. Get it first, then you can upload. Nothing has been overwritten.', 'Auf GitHub liegt ein neuerer Stand. Hole ihn zuerst, dann kannst du hochladen. Es wurde nichts überschrieben.'],
  refused: ['GitHub did not accept the upload. This branch may be protected, or signed states may be required. Nothing has been changed there.', 'GitHub hat das Hochladen nicht angenommen. Vielleicht ist dieser Zweig geschützt, oder es sind signierte Stände verlangt. Dort wurde nichts verändert.'],
  private: ['GitHub does not accept your states, because they would make your private e-mail address public. Enter the hidden address GitHub gives you (Settings, Emails) and save new states with it.', 'GitHub nimmt deine Stände nicht an, weil sie deine private E-Mail-Adresse öffentlich machen würden. Trage die verdeckte Adresse ein, die GitHub dir gibt (Settings, Emails), und sichere neue Stände damit.'],
  big: ['A saved state holds the file “$”, which is larger than 100 MB. GitHub does not take it, not even if you have deleted it since. Nothing has been sent. Another Git program can take it out of the earlier states; Blattwerk does not change earlier states.', 'In einem gesicherten Stand steckt die Datei „$“, die größer als 100 MB ist. GitHub nimmt sie nicht an, auch wenn du sie inzwischen gelöscht hast. Es wurde nichts gesendet. Aus den früheren Ständen kann sie nur ein anderes Git-Programm entfernen, Blattwerk verändert frühere Stände nicht.'],
  filter: ['“$” belongs to an additional program, for example Git LFS. Blattwerk can not handle that. Use another Git program for it.', '„$“ gehört zu einem Zusatzprogramm, zum Beispiel Git LFS. Damit kann Blattwerk nicht umgehen. Nimm dafür ein anderes Git-Programm.'],
  link: ['“$” is no normal file but a link or a project of its own. Blattwerk does not bring that in, so nothing has been changed.', '„$“ ist keine normale Datei, sondern eine Verknüpfung oder ein eigenes Projekt. So etwas holt Blattwerk nicht, darum wurde nichts verändert.'],
  names: ['The name “$” can not exist on this computer, or there are two files whose names count as the same here. Nothing has been changed. Rename the file on the other side.', 'Den Namen „$“ kann es auf diesem Computer nicht geben, oder zwei Dateien heißen hier gleich. Es wurde nichts verändert. Benenne die Datei auf der anderen Seite um.'],
  above: ['This project lies in a larger folder with Git. Uploading would send everything in it, so that is not possible here.', 'Dieses Projekt liegt in einem größeren Ordner mit Git. Beim Hochladen ginge alles daraus mit, darum geht das hier nicht.'],
  moved: ['Something has changed in the meantime. Nothing has been changed or sent. Please look again.', 'Inzwischen hat sich etwas geändert. Es wurde nichts verändert und nichts gesendet. Bitte sieh noch einmal nach.'],
  stopped: ['Cancelled.', 'Abgebrochen.'],
  history: ['The current text could not be kept in the version history first, so nothing has been changed.', 'Der jetzige Text konnte nicht zuerst im Versionsverlauf gesichert werden, darum wurde nichts verändert.'],
  slow: ['That took too long and was stopped.', 'Das hat zu lange gedauert und wurde beendet.'],
  away: ['The folder of this project can not be reached right now.', 'Der Ordner dieses Projekts ist gerade nicht erreichbar.'],
  denied: ['A file can not be written to. Nothing has been changed.', 'Eine Datei lässt sich nicht beschreiben. Es wurde nichts verändert.'],
  full: ['There is not enough space on the disk. Nothing has been changed.', 'Auf der Festplatte ist nicht genug Platz. Es wurde nichts verändert.'],
}
const LEFT: Record<string, [string, string]> = {
  big: ['larger than 100 MB, GitHub does not take that', 'größer als 100 MB, das nimmt GitHub nicht an'], filter: ['belongs to an additional program such as Git LFS', 'gehört zu einem Zusatzprogramm wie Git LFS'], link: ['a link, no normal file', 'eine Verknüpfung, keine normale Datei'],
}
export function useWhy() {
  const { lang } = usePrefs()
  const de = lang === 'de' ? 1 : 0
  return {
    why: (e: unknown) => { const no = e as GitNo; return here((WHY[no?.kind]?.[de] ?? ['That did not work. Nothing has been lost.', 'Das hat nicht geklappt. Es ist nichts verloren gegangen.'][de]).replaceAll('$', () => no?.what ?? '')) },
    left: (x: { name: string; why: string }) => `${x.name}: ${LEFT[x.why][de]}`,
  }
}
/** “1 state” or “3 states”, in the language of the page. */
export const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`

type Ask = { kind: 'look'; file: string } | { kind: 'state'; saved: GitSaved } | { kind: 'past'; saved?: GitSaved } | { kind: 'who'; then?: () => void } | { kind: 'connect' | 'off' } | { kind: 'branches' } | { kind: 'lack'; lack: Lack } | { kind: 'upload'; plan: GitUpload } | { kind: 'decide'; news: GitNews; notes: GitAnswer[]; from?: string } | null

/** If one side can not be read, it stays in its own state. Mine is saved there as well, because nothing is fetched before that. */
const together = ({ name, base, mine, theirs }: GitAsk): GitAnswer => {
  const bad = (f: FileEntry | null) => !f || f.data !== undefined
  // Both stay if one of them is damaged, so that nothing in it is lost.
  if (name === LINKS && mine && theirs) return readLinks(mine).broken || readLinks(theirs).broken ? { name, pick: 'both' } : { name, pick: 'text', text: joinedLinks(base, mine, theirs) }
  return bad(theirs) ? { name, pick: 'mine' } : bad(mine) ? { name, pick: mine ? 'both' : 'theirs' } : { name, pick: 'text', text: joined(base, mine!, theirs!) }
}

/** Changes, saving, uploading and getting, and the last states. The same in both interfaces. */
export function GitPanel({ project, state, refresh, note, setNote, onRestore }: ReturnType<typeof useGit> & { project: Project; onRestore: (files: FileEntry[]) => void }) {
  const t = useT(), { lang } = usePrefs(), { why, left } = useWhy()
  const de = lang === 'de', id = project.id
  const [busy, setBusy] = useState<'' | 'work' | 'up' | 'down'>('')
  const [say, setSay] = useState<{ text: string; bad?: boolean } | null>(null)
  const [ask, setAsk] = useState<Ask>(null)
  const alive = useRef(true), working = useRef(false)
  // An upload goes on when another project is opened. Until it is through, nothing is known about this one.
  const [late, setLate] = useState(false)
  useEffect(() => { const wait = setTimeout(() => setLate(true), 1500); return () => clearTimeout(wait) }, [])
  useEffect(() => { alive.current = true; void refresh(); return () => { alive.current = false } }, [])
  // How many comments an upload would send that are not there yet.
  const [going, setGoing] = useState(0), head = state?.states[0]?.id, near = state?.near ?? null, ahead = state?.remote != null && !!state.ahead
  const sent = async () => {
    const at = (x: string | null | undefined) => (x ? git!.file(id, x, false, COMMENTS).then((f) => f, () => null) : null), [mine, theirs] = await Promise.all([at(head), at(near)])
    return fresher(read(mine), read(theirs))
  }
  useEffect(() => {
    let live = true
    if (!ahead || !git) { setGoing(0); return }
    void sent().then((x) => { if (live) setGoing(x) })
    return () => { live = false }
  }, [id, head, near, ahead])
  if (!git) return null
  const run = async (what: 'work' | 'up' | 'down', job: () => Promise<string | void>) => {
    if (working.current) return
    working.current = true; setBusy(what); setSay(null)
    let got: { text: string; bad?: boolean } | null = null, who = false
    try { const text = await job(); if (text) got = { text } } catch (e) {
      const kind = (e as GitNo)?.kind
      if (kind === 'who') who = true
      else got = { text: why(e), bad: kind !== 'current' && kind !== 'stopped' }
    }
    // Uploading may have reached GitHub just before it was stopped.
    await refresh()
    working.current = false
    if (alive.current) { setBusy(''); setSay(got); if (who) setAsk({ kind: 'who' }) }
  }
  const on = (yes: boolean) => run('work', async () => { await stored(); await git.on(id, yes) })
  const save = () => run('work', async () => { await stored(); await git.save(id, note); setNote(''); return t('State saved.') })
  const send = (plan: GitUpload) => run('up', async () => { await git.upload(id, plan.head); return t('Uploaded.') })
  const lacks = () => { const now = getData(); return lacking(now.projects.filter((p) => p.id === id), now.library)[0] as Lack | undefined }
  const upload = async (anyway = false) => {
    const lack = lacks()
    if (lack && !anyway) return setAsk({ kind: 'lack', lack })
    let plan: GitUpload | undefined
    await run('work', async () => { plan = await git.plan(id); setGoing(await sent()) })
    // The first time the person sees everything before it goes out.
    if (plan && (plan.first || plan.fresh || plan.news.length)) setAsk({ kind: 'upload', plan })
    else if (plan) await send(plan)
  }
  const take = (news: GitNews, answers: GitAnswer[], from?: string) => run('work', async () => {
    const got = await onDisk(() => git.take(id, news.token, answers, from ? (de ? `„${from}“ in „${state?.branch}“ übernommen` : `Took “${from}” into “${state?.branch}”`) : t('Brought together with GitHub'), from))
    if (got.git) throw got.git
    if (got.no) throw { kind: 'other' } satisfies GitNo
    const n = many(news.files.length, de ? 'Datei' : 'file', de ? 'Dateien' : 'files')
    if (from) return de ? `${n} aus „${from}“ übernommen. Der Text von vorher liegt im Versionsverlauf.` : `Took ${n} from “${from}”. The text from before is in the version history.`
    return de ? `${n} geholt. Der Text von vorher liegt im Versionsverlauf.` : `Got ${n}. The text from before is in the version history.`
  })
  const get = async () => {
    let news: GitNews | undefined
    await run('down', async () => { await stored(); news = await git.fetch(id) })
    if (news) await bring(news)
  }
  const bring = async (news: GitNews, from?: string) => {
    // Comments and the marks of Zotero are brought together one by one. Nobody has to look at their files.
    const own = (a: GitAsk) => a.name === COMMENTS || a.name === LINKS, notes = news.asks.filter(own).map(together), asks = news.asks.filter((a) => !own(a))
    if (asks.length) setAsk({ kind: 'decide', news: { ...news, asks }, notes, from })
    else await take(news, notes, from)
  }

  const shut = () => setAsk(null)
  const none = !state || state.no?.kind === 'missing' || state.no?.kind === 'old'
  const message = say && <p className={say.bad ? 'git-say error' : 'git-say'} role={say.bad ? 'alert' : 'status'}>{say.text}</p>
  const again = <button type="button" className="button plain git-wide" disabled={!!busy} onClick={() => void run('work', async () => {})}>{t('Look again')}</button>
  if (!state) return late ? <div className="git"><p role="status">{t('Git is still working, perhaps for another project.')}</p><button type="button" className="button plain git-wide" onClick={() => void git.stop()}>{t('Cancel')}</button></div> : null
  if (none || !state.on) return (
    <div className="git">
      {none && state.no ? <><p>{why(state.no)}</p>{again}</> : <>
        <p>{state.found === 'own' ? t('This folder already uses Git. Blattwerk only touches it when you say so.') : state.found === 'above' ? t('This project lies in a larger folder that uses Git. You can save states here, but only of this project. Uploading does not work here.')
          : t('With Git you keep states of your project under a short note, can look at them later and get files back. If you like, you also upload them to GitHub.')}</p>
        <p>{t('The version history stays as it is and works without Git, too.')}</p>
        <button type="button" className="button git-wide" disabled={!!busy} onClick={() => void on(true)}>{t(state.found === 'none' ? 'Turn on Git' : 'Use Git here')}</button>
      </>}
      {message}
    </div>
  )
  const blocked = !!state.no, own = state.found === 'own', n = state.ahead, fresh = !n && !state.there && !!state.states.length
  const more: Item[] = [
    ...(own ? [{ label: t(state.remote === null ? 'Connect to GitHub…' : 'Change the address…'), disabled: blocked, onPick: () => setAsk({ kind: 'connect' }) }] : []),
    { label: t('Name and e-mail…'), onPick: () => setAsk({ kind: 'who' }) }, { label: t('Look again'), onPick: () => void run('work', async () => {}) }, { kind: 'line' }, { label: t('Turn off Git'), onPick: () => setAsk({ kind: 'off' }) },
  ]
  return (
    <div className="git">
      {state.branch && (own ? <button type="button" className="git-branch" title={state.branch} disabled={!!busy} aria-label={`${t('Branch')}: ${state.branch}`} onClick={() => setAsk({ kind: 'branches' })}><Icon name="git" size={18} /><span>{state.branch}</span><Icon name="chevron" size={16} /></button>
        : <p className="git-branch" title={state.branch} aria-label={`${t('Branch')}: ${state.branch}`}><Icon name="git" size={18} /><span>{state.branch}</span></p>)}
      <div className="git-head"><h3>{t('Changes')}</h3><Menu className="icon-button" place="right" label={t('More')} items={more}><Icon name="dots" size={18} /></Menu></div>
      {state.no && <p className="git-say error" role="alert">{why(state.no)}</p>}
      {state.changes.length ? (
        <ul className="git-files">
          {state.changes.map((c) => (
            <li key={c.name}><button type="button" title={c.name} aria-current={ask?.kind === 'look' && ask.file === c.name ? 'true' : undefined} onClick={() => setAsk({ kind: 'look', file: c.name })}><span>{nameOf(t, c.name)}</span>
              {c.state === 'gone' ? <small className="minus">{t('deleted')}</small> : c.plus === undefined || c.name === COMMENTS ? <small>{t(c.state === 'new' ? 'new' : 'changed')}</small> : <small>{(c.plus > 0 || !c.minus) && <b className="plus">+{c.plus}</b>} {!!c.minus && <b className="minus">−{c.minus}</b>}</small>}</button></li>
          ))}
        </ul>
      ) : !blocked && <p className="git-none">{t('Nothing has changed since the last state.')}</p>}
      {state.left.length > 0 && <div className="git-say"><p>{t('Not saved along:')}</p><ul>{state.left.map((x) => <li key={x.name}>{left(x)}</li>)}</ul></div>}
      {state.changes.length > 0 && <textarea className="git-note" rows={2} maxLength={1000} value={note} disabled={blocked} aria-label={t('What have you changed?')} placeholder={t('What have you changed?')} onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && note.trim()) { e.preventDefault(); void save() } }} />}
      <button type="button" className="button git-wide git-save" disabled={blocked || !!busy || !note.trim() || !state.changes.length} onClick={() => void save()}>{t('Save state')}</button>
      {busy === 'up' || busy === 'down' ? <button type="button" className="button plain git-wide" onClick={() => void git.stop()}>{t(busy === 'up' ? 'Uploading…' : 'Getting…')} {t('Cancel')}</button>
        : !own ? null : state.remote === null ? <button type="button" className="button plain git-wide" disabled={blocked || !!busy} onClick={() => setAsk({ kind: 'connect' })}>{t('Connect to GitHub…')}</button> : <>
          {going > 0 && n > 0 && <p className="git-none">{howManySay(going, de)}</p>}
          <button type="button" className="button plain git-wide" disabled={blocked || !!busy || (!n && !fresh)} onClick={() => void upload()}><Icon name="up" size={18} />{fresh ? t('Upload this branch') : n ? (de ? `${many(n, 'Stand', 'Stände')} hochladen` : `Upload ${many(n, 'state', 'states')}`) : t('Everything is uploaded')}</button>
          <button type="button" className="button plain git-wide" disabled={blocked || !!busy} title={state.remote} onClick={() => void get()}><Icon name="down" size={18} />{state.behind ? (de ? `${many(state.behind, 'neuen Stand', 'neue Stände')} holen` : `Get ${many(state.behind, 'new state', 'new states')}`) : t('Get new states')}</button>
        </>}
      {message}
      {state.states.length > 0 && <>
        <h3>{t('Last states')}</h3>
        <ul className="git-states">
          {state.states.slice(0, 10).map((s) => <li key={s.id}><button type="button" onClick={() => setAsk({ kind: 'state', saved: s })}><span title={s.name}>{s.name}</span><small title={`${new Date(s.at).toLocaleString(lang)}, ${s.who}`}>{when(s.at, lang)}{s.who !== state.who?.[0] && `, ${s.who}`}</small></button></li>)}
        </ul>
        <button type="button" className="button plain git-wide" onClick={() => setAsk({ kind: 'past' })}>{t('Show all states')}</button>
      </>}
      {/* The panel can itself lie in a window, and forms must not lie in each other. */}
      {createPortal(<>
        {ask?.kind === 'look' && <Suspense><Look project={project} state={state} file={ask.file} onClose={shut} /></Suspense>}
        {ask?.kind === 'past' && <Suspense><Timeline id={id} onOpen={(saved) => setAsk({ kind: 'past', saved })} onClose={shut} /></Suspense>}
        {(ask?.kind === 'state' || ask?.kind === 'past') && ask.saved && <Suspense><Look project={project} state={state} saved={ask.saved} onClose={() => setAsk(ask.kind === 'past' ? { kind: 'past' } : null)} onRestore={onRestore} /></Suspense>}
        {ask?.kind === 'branches' && <Suspense><Branches project={project} state={state} refresh={refresh} note={note} setNote={setNote} onSay={(text) => setSay({ text })} onWho={() => setAsk({ kind: 'who' })} onMerge={(news, from) => void bring(news, from)} onClose={shut} /></Suspense>}
        {ask?.kind === 'decide' && <Suspense><Decide news={ask.news} names={ask.from ? [state.branch!, ask.from] : undefined} onClose={() => { shut(); setSay({ text: t('Cancelled. Your files are as they were.') }) }} onOk={(answers) => { const { news, notes, from } = ask; shut(); void take(news, [...answers, ...notes], from) }} /></Suspense>}
        {ask?.kind === 'who' && <Who now={state.who} onClose={shut} onOk={(name, mail) => { shut(); void run('work', async () => { await git.name(id, name, mail); return t('The name counts for this project from now on.') }) }} />}
        {ask?.kind === 'connect' && <Connect onClose={shut} onOk={async (url) => { await git.connect(id, url); await refresh() }} />}
        {ask?.kind === 'off' && (
          <Dialog title={t('Turn off Git?')} onClose={shut} onSubmit={() => { shut(); void on(false) }} actions={<><button type="button" className="button plain" onClick={shut}>{t('Cancel')}</button><button className="button">{t('Turn off Git')}</button></>}>
            <p>{t('Blattwerk no longer uses Git for this project. Your files and all saved states stay in the folder, and you can turn it on again at any time.')}</p>
          </Dialog>
        )}
        {ask?.kind === 'lack' && <LackDialog lack={ask.lack} onClose={shut} onAnyway={() => { shut(); void upload(true) }} onTake={() => { const f = lacks()?.file; shut(); if (!f) return; onRestore([f]); setSay({ text: (de ? 'Die Quellen stehen jetzt in $. Sichere einen Stand, dann kannst du hochladen.' : 'The sources are now in $. Save a state, then you can upload it.').replace('$', () => f.name) }) }} />}
        {ask?.kind === 'upload' && <First plan={ask.plan} going={going} onClose={shut} onOk={() => { const { plan } = ask; shut(); void send(plan) }} />}
      </>, document.body)}
    </div>
  )
}

export function when(at: number, lang: 'en' | 'de') {
  const d = new Date(at), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5), time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
  if (days < 1) return ago(at, lang)
  return `${days === 1 ? (lang === 'de' ? 'gestern' : 'yesterday') : days < 7 ? d.toLocaleDateString(lang, { weekday: 'long' }) : d.toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`
}

function Who({ now, onClose, onOk }: { now: [string, string] | null; onClose: () => void; onOk: (name: string, mail: string) => void }) {
  const t = useT()
  const [name, setName] = useState(now?.[0] ?? ''), [mail, setMail] = useState(now?.[1] ?? '')
  const good = !!name.trim() && !/^-|[<>]/.test(name.trim()) && /^[^\s<>-][^\s<>]*@[^\s<>]+$/.test(mail.trim())
  return (
    <Dialog title={t('Who saves the states?')} onClose={onClose} onSubmit={() => { if (good) onOk(name.trim(), mail.trim()) }} actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={!good}>{t('Save')}</button></>}>
      <p className="git-gap">{t('Both stand in every state and can be seen by everyone who sees the project on GitHub. They only count for this project.')}</p>
      <label className="field">{t('Name')}<input value={name} maxLength={200} autoComplete="off" onChange={(e) => setName(e.target.value)} /></label>
      <label className="field">{t('E-mail')}<input type="email" value={mail} maxLength={200} autoComplete="off" onChange={(e) => setMail(e.target.value)} /></label>
    </Dialog>
  )
}

function Connect({ onClose, onOk }: { onClose: () => void; onOk: (url: string) => Promise<void> }) {
  const t = useT(), { why } = useWhy()
  const [url, setUrl] = useState(''), [bad, setBad] = useState(''), [busy, setBusy] = useState(false)
  const go = async () => { if (busy) return; setBusy(true); try { await onOk(url); onClose() } catch (e) { setBad(why(e)); setBusy(false) } }
  return (
    <Dialog title={t('Connect to GitHub')} onClose={onClose} onSubmit={() => { if (url.trim()) void go() }} actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button" disabled={!url.trim() || busy}>{t('Connect')}</button></>}>
      <p className="git-gap">{t('Create an empty repository on github.com first, best a private one, and copy its address here. Nothing is uploaded yet.')}</p>
      <label className="field">{t('Address')}<input value={url} maxLength={1000} spellCheck={false} autoComplete="off" placeholder="https://github.com/name/projekt.git" onChange={(e) => { setUrl(e.target.value); setBad('') }} /></label>
      {bad && <p className="error" role="alert">{bad}</p>}
    </Dialog>
  )
}

/** Everything that goes out the first time. */
function First({ plan, going, onClose, onOk }: { plan: GitUpload; going: number; onClose: () => void; onOk: () => void }) {
  const t = useT(), { lang } = usePrefs(), known = !plan.first, short = known && plan.fresh, all = short ? plan.news : [...plan.files, ...plan.old], notes = all.includes(COMMENTS), links = all.includes(LINKS)
  return (
    <Dialog title={t(short ? 'Upload this branch for the first time' : known ? 'This goes along for the first time' : 'First upload')} onClose={onClose} onSubmit={onOk} actions={<><button type="button" className="button plain" autoFocus onClick={onClose}>{t('Cancel')}</button><button className="button">{t('Upload now')}</button></>}>
      {short && <p className="git-gap">{t('A new branch is made on GitHub. The other branches there do not change.')}</p>}
      <dl className="git-first">
        <dt>{t('Goes to')}</dt><dd>{plan.to}</dd>
        {plan.fresh && <><dt>{t('Name of the branch')}</dt><dd>{plan.branch}</dd><dt>{t('New states')}</dt><dd>{plan.count}</dd></>}
        {plan.who.length > 0 && <><dt>{t('Name and e-mail in the states')}</dt><dd>{plan.who.map((x) => <span key={x}>{x}</span>)}</dd></>}
        {notes && <><dt>{t('Comments')}{going > 0 && ` (${going})`}</dt><dd>{lang === 'de' ? 'Wer das Projekt auf GitHub sehen darf, kann sie lesen. Auch gelöschte bleiben in früheren Ständen stehen.' : 'Whoever may see the project on GitHub can read them. Deleted ones stay in earlier states, too.'}</dd></>}
        {links && <><dt>{t('Marks of Zotero')}</dt><dd>{t('A small file says which sources come from Zotero: the marks of the entries and the values that were taken. No files, notes or tags. Whoever may see the project on GitHub can read it.')}</dd></>}
        {!short && <><dt>{t('Files')} ({plan.files.length})</dt><dd className="git-list" tabIndex={0}>{plan.files.map((x) => <span key={x}>{nameOf(t, x)}</span>)}</dd>
        {plan.old.length > 0 && <><dt>{t('Only in earlier states, but sent along')} ({plan.old.length})</dt><dd className="git-list" tabIndex={0}>{plan.old.map((x) => <span key={x}>{nameOf(t, x)}</span>)}</dd></>}</>}
      </dl>
      <p>{t('Whoever may see the project on GitHub sees all of this.')}{plan.signs && ` ${t('Your Git asks for signed states. Those from Blattwerk are not signed.')}`}</p>
    </Dialog>
  )
}

/** How many files have changed, for each project that uses Git. */
export function useChanges(of: unknown) {
  const [counts, setCounts] = useState<Record<string, number>>({})
  useEffect(() => {
    let live = true
    const look = () => void git?.counts().then((x) => { if (live) setCounts(x) }, () => {})
    const wait = setTimeout(look, 300)
    addEventListener('focus', look)
    return () => { live = false; clearTimeout(wait); removeEventListener('focus', look) }
  }, [of])
  const de = usePrefs().lang === 'de'
  return (id: string) => (counts[id] ? <b className="git-count">{many(counts[id], de ? 'Änderung' : 'change', de ? 'Änderungen' : 'changes')}</b> : null)
}
