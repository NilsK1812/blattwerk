import { useEffect, useMemo, useRef, useState } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'
import { StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { unifiedMergeView } from '@codemirror/merge'
import { colors, escaped, look } from './CodeArea'
import { getData, isPending, settled, usePrefs, type FileEntry, type Project } from './store'
import { here, useT } from './i18n'
import { mac, type History as Kept, type OldFile, type Version } from './mac'
import { Dialog, Icon } from './ui'
import { legible } from './links'
import { COMMENTS, readable } from './remarks'
import { nameOf } from './Comments'

const tints = EditorView.theme({
  '&': { height: 'auto', minHeight: '100%' },
  '.cm-changedLine, .cm-inlineChangedLine': { backgroundColor: 'var(--came) !important' },
  '.cm-changedText': { background: 'var(--came-word) !important' },
  '.cm-deletedChunk': { backgroundColor: 'var(--went) !important', paddingLeft: '6px' },
  '.cm-deletedChunk .cm-deletedText, .cm-deletedText': { background: 'var(--went-word) !important', textDecoration: 'none' },
  '.cm-changedLineGutter': { background: 'var(--add) !important' },
  '.cm-deletedLineGutter': { background: 'var(--danger) !important' },
  '.cm-collapsedLines': { background: 'var(--sel)', color: 'var(--soft)', padding: '3px 6px' },
})
/** Two states of a text in one: what went is red, what came is green. */
export function Compare({ before, after, name, label }: { before: string; after: string; name: string; label: string }) {
  const host = useRef<HTMLDivElement>(null)
  const t = useT()
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: after,
        extensions: [
          EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': label }), lineNumbers(), EditorView.lineWrapping, look, tints,
          ...(/\.(tex|sty|cls|bib|tikz)$/i.test(name) ? [StreamLanguage.define(stex), escaped, syntaxHighlighting(colors)] : []),
          EditorState.phrases.of({ '$ unchanged lines': t('$ unchanged lines') }),
          unifiedMergeView({ original: before, mergeControls: false, gutter: true, highlightChanges: true, syntaxHighlightDeletions: true, collapseUnchanged: { margin: 3, minSize: 5 }, diffConfig: { scanLimit: 2000, timeout: 1500 } }),
        ],
      }),
    })
    return () => v.destroy()
  }, [before, after, name, label])
  return <div className="compare" ref={host} />
}

const text = (f?: FileEntry | null) => !f || f.data === undefined
/** The same file in two states, as text or as pictures. */
export function Pair({ a, b, name }: { a?: FileEntry | null; b?: FileEntry | null; name: string }) {
  const t = useT()
  if (text(a) && text(b)) return <Compare before={readable(legible(a))?.content ?? ''} after={readable(legible(b))?.content ?? ''} name={name} label={nameOf(t, name)} />
  const picture = (f?: FileEntry | null) => (f?.data?.startsWith('data:image/') ? <img src={f.data} alt="" /> : <span>{f ? t('This file can’t be shown here.') : '–'}</span>)
  return <div className="history-pictures"><figure>{picture(a)}<figcaption>{t('before')}</figcaption></figure><figure>{picture(b)}<figcaption>{t('after')}</figcaption></figure></div>
}

type State = 'new' | 'gone' | 'changed'
interface Row { name: string; state: State; left?: boolean }
const rows = (a: OldFile[], b: OldFile[]): Row[] => {
  const x = new Map(a.map((f) => [f.name, f])), y = new Map(b.map((f) => [f.name, f]))
  return [...new Set([...x.keys(), ...y.keys()])].sort((m, n) => m.localeCompare(n, undefined, { numeric: true })).flatMap((name) => {
    const p = x.get(name), q = y.get(name)
    return p && q && p.hash === q.hash ? [] : [{ name, state: !p ? 'new' as const : !q ? 'gone' as const : 'changed' as const, left: p?.left || q?.left }]
  })
}

/** Everything that was kept of a project: look at it, compare it, name it, and bring it back. */
export default function History({ project, onRestore, onClose }: { project: Project; onRestore: (files: FileEntry[], whole?: string[]) => void; onClose: () => void }) {
  const t = useT()
  const { lang } = usePrefs()
  const de = lang === 'de'
  const [kept, setKept] = useState<Kept | null>(null)
  const [picked, setPicked] = useState('')
  const [against, setAgainst] = useState<'now' | 'before'>('now')
  const [file, setFile] = useState('')
  const [sure, setSure] = useState<'file' | 'project' | 'delete' | null>(null)
  const [naming, setNaming] = useState<{ id: string; text: string } | null>(null)
  const [say, setSay] = useState<{ text: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [pair, setPair] = useState<{ key: string; a?: FileEntry; b?: FileEntry; bad?: boolean } | null>(null)

  const alive = useRef(true)
  const read = async () => { await settled(); const got = await mac!.versions(project.id); if (alive.current) setKept(got); return got }
  useEffect(() => () => { alive.current = false }, [])
  useEffect(() => { read().catch(() => setSay({ text: t('The history could not be read.'), bad: true })) }, [project.files])

  const list = kept?.versions ?? [], at = Math.max(0, list.findIndex((v) => v.id === picked)), v: Version | undefined = list[at], older = list[at + 1]
  const now = kept?.now ?? []
  const sinceThen = useMemo(() => (v ? rows(v.files, now) : []), [v, now])
  const shown = useMemo(() => (!v ? [] : against === 'now' ? sinceThen : rows(older?.files ?? [], v.files)), [v, older, against, sinceThen])
  const row = shown.find((r) => r.name === file) ?? shown[0]
  const other = v && row && sinceThen.find((r) => r.name === row.name)
  const canFile = !!other && other.state !== 'new' && !other.left

  const key = v && row ? `${v.id}|${against}|${row.name}|${kept?.now.find((f) => f.name === row.name)?.hash}` : ''
  useEffect(() => {
    if (!v || !row || row.left) return setPair(null)
    let live = true
    const from = (id: string) => mac!.versionFiles(project.id, id, [row.name]).then((x) => x[0])
    const a = row.state === 'new' ? undefined : from(against === 'now' ? v.id : older.id)
    const b = row.state === 'gone' ? undefined : against === 'now' ? getData().projects.find((p) => p.id === project.id)?.files.find((f) => f.name === row.name) : from(v.id)
    Promise.all([a, b]).then(([x, y]) => { if (live) setPair({ key, a: x, b: y }) }, () => { if (live) setPair({ key, bad: true }) })
    return () => { live = false }
  }, [key])

  const when = (n: number) => {
    const d = new Date(n), today = new Date(), day = (x: Date) => x.toDateString(), time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
    const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1)
    return `${day(d) === day(today) ? t('Today') : day(d) === day(yesterday) ? t('Yesterday') : d.toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })}, ${time}`
  }
  const kind = (x: Version) => t(x.name ? 'Named version' : x.why === 'before' ? 'Before restoring' : x.why === 'format' ? 'Before formatting' : 'Saved automatically')
  const work = async (job: () => Promise<void>, failed: string) => {
    if (busy) return
    setBusy(true); setSay(null)
    try { await job() } catch { if (alive.current) setSay({ text: t(failed), bad: true }) } finally { if (alive.current) { setBusy(false); setSure(null) } }
  }
  const restore = (whole: boolean) => work(async () => {
    await settled()
    if (isPending()) throw new Error('not saved')
    const files = await mac!.versionFiles(project.id, v.id, whole ? undefined : [row!.name])
    if (!whole && !files.length) throw new Error('not kept')
    // Only when the current state is safe, anything is changed.
    await mac!.addVersion(project.id, null)
    onRestore(files, whole ? v.files.map((f) => f.name) : undefined)
    await settled()
    const stuck = isPending()
    await read().catch(() => {})
    setSay(stuck ? { text: t('The files are back, but could not be saved yet.'), bad: true } : { text: t('Done. The state from before is in the history as well.') })
  }, 'Nothing has been restored, because the current state could not be kept first or this version can not be read.')
  const saveName = () => {
    const name = naming?.text.trim()
    if (!naming || !name) return
    void work(async () => {
      if (naming.id) await mac!.nameVersion(project.id, naming.id, name)
      else {
        await settled()
        if (isPending()) throw new Error('not saved')
        setPicked(await mac!.addVersion(project.id, name))
      }
      setNaming(null)
      await read()
    }, 'The name could not be saved.')
  }
  const remove = () => work(async () => { await mac!.dropVersion(project.id, v.id); setPicked(older?.id ?? ''); await read() }, 'This version could not be deleted.')

  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`
  // Today's comments stay when a whole project comes back.
  const texts = sinceThen.filter((r) => r.name !== COMMENTS)
  const back = texts.filter((r) => r.state !== 'new' && !r.left).length, out = texts.filter((r) => r.state === 'new').length, left = sinceThen.filter((r) => r.left && r.state !== 'new').length
  const effect = sure === 'delete'
    ? (de ? 'Diesen Stand löschen? Das lässt sich nicht rückgängig machen. Dein Projekt selbst bleibt, wie es ist.' : 'Delete this version? This can’t be undone. Your project itself stays as it is.')
    : sure === 'file' ? row?.name === COMMENTS ? t('Deleted comments come back. Today’s comments stay as they are.') : (de ? `„${row?.name}“ bekommt den Inhalt von damals. Der jetzige Stand wird vorher gesichert.` : `“${row?.name}” gets its content from back then. The current state is kept first.`)
      : sure === 'project' ? [
        back ? (de ? `${n(back, 'Datei bekommt', 'Dateien bekommen')} den Inhalt von damals.` : `${n(back, 'file gets its', 'files get their')} content from back then.`) : '',
        out ? (de ? `${n(out, 'Datei, die', 'Dateien, die')} es damals noch nicht gab, ${out === 1 ? 'kommt' : 'kommen'} in den macOS-Papierkorb.` : `${n(out, 'file that', 'files that')} did not exist yet ${out === 1 ? 'goes' : 'go'} to the macOS Trash.`) : '',
        left ? (de ? `${n(left, 'sehr große Datei ist', 'sehr große Dateien sind')} nicht im Verlauf und ${left === 1 ? 'bleibt' : 'bleiben'}, wie ${left === 1 ? 'sie ist' : 'sie sind'}.` : `${n(left, 'very large file is', 'very large files are')} not in the history and ${left === 1 ? 'stays as it is' : 'stay as they are'}.`) : '',
        sinceThen.length > texts.length || now.some((f) => f.name === COMMENTS) ? t('Today’s comments stay as they are.') : '',
        de ? 'Der jetzige Stand wird vorher gesichert.' : 'The current state is kept first.',
      ].filter(Boolean).map(here).join(' ') : ''
  const run = () => { if (sure === 'delete') void remove(); else if (sure) void restore(sure === 'project') }

  const size = (kept?.size ?? 0) / 1048576
  const ready = pair?.key === key ? pair : null
  return (
    <Dialog wide title={t('Version history')} onClose={onClose} onSubmit={() => { if (naming) saveName(); else if (sure) run() }}
      actions={sure
        ? <><p className="history-sure" role="alert">{effect}</p><button type="button" className="button plain" autoFocus disabled={busy} onClick={() => setSure(null)}>{t('Cancel')}</button><button type="button" className={`button${sure === 'delete' ? ' danger' : ''}`} disabled={busy} onClick={run}>{t(sure === 'delete' ? 'Delete' : 'Restore')}</button></>
        : <><p className="hint history-sure">{size >= 0.1 && `${size.toLocaleString(lang, { maximumFractionDigits: 1 })} MB`}</p>
          <button type="button" className="button plain" disabled={busy || !canFile} onClick={() => { setSay(null); setSure('file') }}>{t(row?.name === COMMENTS ? 'Bring back deleted comments' : 'Restore this file')}</button>
          <button type="button" className="button" disabled={busy || !v?.files.length || !(back + out)} onClick={() => { setSay(null); setSure('project') }}>{t('Restore the whole project')}</button></>}>
      <div className="history">
        <div className="history-side">
          {naming && !naming.id
            ? <div className="history-name"><input autoFocus maxLength={200} value={naming.text} aria-label={t('Name of this version')} placeholder={t('Name of this version')} onChange={(e) => setNaming({ ...naming, text: e.target.value })} /><button type="button" className="button small" disabled={!naming.text.trim() || busy} onClick={saveName}>{t('Save')}</button></div>
            : <button type="button" className="button plain history-keep" onClick={() => setNaming({ id: '', text: '' })}><Icon name="add" size={18} />{t('Keep the current state')}</button>}
          <ul className="history-list" aria-label={t('Versions')}>
            {list.map((x) => (
              <li key={x.id}><button type="button" aria-current={x.id === v?.id ? 'true' : undefined} onClick={() => { setPicked(x.id); setSure(null); setSay(null); if (naming?.id) setNaming(null) }}><b>{x.name ?? when(x.at)}</b><span>{x.name ? when(x.at) : kind(x)}</span></button></li>
            ))}
          </ul>
        </div>
        <div className="history-view">
          {say && <p className={say.bad ? 'error' : 'history-done'} role={say.bad ? 'alert' : 'status'}>{say.text}</p>}
          {kept?.trouble && <p className="error">{t('The latest version could not be kept, or an older one is damaged. Is there enough space on the disk?')}</p>}
          {v ? (
            <>
              <div className="history-head">
                {naming?.id === v.id
                  ? <div className="history-name"><input autoFocus maxLength={200} value={naming.text} aria-label={t('Name of this version')} onChange={(e) => setNaming({ ...naming, text: e.target.value })} /><button type="button" className="button small" disabled={!naming.text.trim() || busy} onClick={saveName}>{t('Save')}</button></div>
                  : <><h3>{v.name ?? when(v.at)}</h3><button type="button" className="text-button" onClick={() => setNaming({ id: v.id, text: v.name ?? '' })}>{t(v.name ? 'Rename' : 'Give it a name')}</button><button type="button" className="text-button" onClick={() => { setSay(null); setSure('delete') }}>{t('Delete')}</button></>}
              </div>
              <div className="history-against" role="group" aria-label={t('Compare with')}>
                <span>{t('Compare with')}:</span>
                <button type="button" aria-pressed={against === 'now'} onClick={() => setAgainst('now')}>{t('the current state')}</button>
                <button type="button" aria-pressed={against === 'before'} disabled={!older} onClick={() => setAgainst('before')}>{t('the version before it')}</button>
              </div>
              {shown.length ? (
                <>
                  <ul className="history-files" aria-label={t('Files')}>
                    {shown.map((r) => <li key={r.name}><button type="button" aria-pressed={r === row} onClick={() => { setFile(r.name); setSure(null) }}><i data-state={r.state}>{t(r.state === 'new' ? 'new' : r.state === 'gone' ? 'deleted' : 'changed')}</i>{nameOf(t, r.name)}</button></li>)}
                  </ul>
                  <p className="hint history-key"><span className="came" /> {t(against === 'now' ? 'added since then' : 'added in this version')} <span className="went" /> {t(against === 'now' ? 'removed since then' : 'removed in this version')}</p>
                  <div className="history-text">
                    {row?.left ? <p>{t('This file is too large for the history.')}</p>
                      : ready?.bad ? <p className="error">{t('This version of the file is damaged and can not be read.')}</p>
                        : !ready ? null
                          : <Pair a={ready.a} b={ready.b} name={row!.name} />}
                  </div>
                </>
              ) : <p className="history-none">{t(against === 'now' ? 'This version is the same as the current state.' : 'Nothing changed in this version.')}</p>}
            </>
          ) : kept && <p className="history-none">{t('There are no earlier versions yet. While you write, one is kept about every five minutes.')}</p>}
        </div>
      </div>
    </Dialog>
  )
}
