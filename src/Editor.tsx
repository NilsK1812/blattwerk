import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CheckCircleIcon, CodeIcon, FileIcon, FileTextIcon, FolderIcon, ImageIcon, ListBulletsIcon, WarningIcon, XIcon } from '@phosphor-icons/react'
import 'katex/dist/katex.min.css'
import './paper.css'
import { getData, mainFile, update, patchProjects, settled, turnOf, useTurn, useData, useNew, usePending, usePrefs, type FileEntry, type Project } from './store'
import { useT } from './i18n'
import { AskDialog, Dialog, Icon, Leaf, Menu, useMedia, type Item } from './ui'
import { About, appMenus, LanguageSetting, LookSetting, StorageWarning, ThemeSwitch } from './Shell'
import CodeArea, { type CodeApi, type Jump, type Mark, type Placed, type Trace } from './CodeArea'
import { Preview, type Here, type PreviewApi } from './Preview'
import { render, type Note } from './latex/render'
import { explain, progress, type Built, type Step, type TexNote } from './tex'
import { downloadZip, readFile } from './latex/convert'
import { barless, keyName, mac, useCommand } from './mac'
import { GitPanel, useGit } from './Git'
import { CommentsPanel, useComments, zipAsks, ZipDialog } from './Comments'
import { LINKS, took } from './links'
import { addMissing, COMMENTS, draftsOf, papers, place as placeOf, samePapers, type Comment, type Span } from './remarks'
import { DefaultPlace, MoveProject, useReveal } from './Places'
import { goodName, sameName } from './names'
import { foldersOf, rootOf, rowsOf } from './latex/project'
import { count } from './latex/words'
import { apply, canFormat, edits, goodStyle, INDENTS, onlyCode, prepare, same, WRAPS, type Style } from './latex/format'
import { useGoal, Words } from './Words'
import { GrammarPanel, GrammarSettings, useGrammar } from './Grammar'
import type { Check } from './checker'
import { languageOf, type Hit } from './latex/prose'
import { Lookup, type Target } from './Lookup'
import { EditSource, Sources } from './Sources'
import { ChooseShelves, Connect, Outside, Uses } from './Shelves'
import { added, offered, outside, shelvesOf, type Choice } from './collections'
import { join, type Entry } from './latex/sources'
import { asCommands, FindButton, Finder, linesWith, useFind, type Row } from './Finder'
import { forget } from './Cover'
import { before, type Place } from './latex/place'
import { figures, onlyPictures, packageAt, placePictures, takePicture, type Picture } from './pictures'

/** Only the app keeps earlier versions, so a browser never loads this part. */
const History = lazy(() => import('./History'))
const FromZotero = lazy(() => import('./Zotero').then((m) => ({ default: m.FromZotero }))), WithZotero = lazy(() => import('./Zotero').then((m) => ({ default: m.WithZotero })))

type View = 'both' | 'code' | 'preview' | 'files'
type Side = 'files' | 'search' | 'grammar' | 'git' | 'comments' | null
type Ask = { kind: 'title' | 'move' | 'new' | 'settings' | 'keys' | 'history' | 'words' | 'lookup' | 'grammar' | 'git' | 'comments' | 'zip' | 'find' | 'about' | 'shelves' | 'connect' } | { kind: 'zotero' | 'compare'; file: string } | { kind: 'pictures'; files: string[] } | { kind: 'flawed'; good: boolean } | { kind: 'name' | 'delete'; file: string } | { kind: 'replace'; files: FileEntry[] } | { kind: 'source'; file: string; entry: Entry | null; before: Entry[] } | null
const KEEP = 'blattwerk-editor'
/** `room` and `share`: like `side` and `split`, for the new interface. */
interface Kept extends Style { side: number; split: number; room: number; share: number; outline: number; auto: boolean; real: boolean; tidy: boolean; table: boolean }
const kept = (): Kept => { const s: Style = { indent: 2, wrap: 0 }, d = { side: 170, split: 0.5, room: 232, share: 0.474, outline: 0.5, auto: true, real: true, tidy: false, table: true, ...s }; try { const x: Kept = { ...d, ...JSON.parse(localStorage.getItem(KEEP) ?? '{}') }; return goodStyle({ indent: x.indent, wrap: x.wrap }) ? x : { ...x, ...s } } catch { return d } }

/** The steps to undo, per project and file, for as long as the page is open. */
const traces = new Map<string, Map<string, Trace>>()

/** A bar between two panes that can be dragged, or moved with the arrow keys. */
function Splitter({ label, value, onMove, down = false, children }: { label: string; value: number; onMove: (delta: number) => void; down?: boolean; children?: ReactNode }) {
  const last = useRef<number | null>(null)
  const at = (e: { clientX: number; clientY: number }) => (down ? e.clientY : e.clientX)
  return (
    <div className={`splitter${down ? ' down' : ''}`}>
      <div className="grip" role="separator" tabIndex={0} aria-label={label} aria-orientation={down ? 'horizontal' : 'vertical'} aria-valuenow={Math.round(value)}
        onPointerDown={(e) => { last.current = at(e); e.currentTarget.setPointerCapture(e.pointerId) }}
        onPointerMove={(e) => { if (last.current !== null) { onMove(at(e) - last.current); last.current = at(e) } }}
        onPointerUp={() => { last.current = null }} onPointerCancel={() => { last.current = null }}
        onKeyDown={(e) => { const d = ({ ArrowLeft: -16, ArrowUp: -16, ArrowRight: 16, ArrowDown: 16 } as Record<string, number>)[e.key]; if (d) { e.preventDefault(); onMove(d) } }}>
        <i /><i /><i /><i />
      </div>
      {children}
    </div>
  )
}

/** One request for a PDF. */
interface Job { run: Promise<'done' | 'failed' | 'cancelled'>; again: boolean; live: boolean }

/** `at`: a line that was found in the overview. */
export default function Editor({ project, pdf, at }: { project: Project; pdf: boolean; at?: { file: string; line: number } }) {
  const t = useT()
  const { library, collections } = useData()
  const { theme, lang } = usePrefs()
  const pending = usePending()
  const small = useMedia('(max-width: 991.98px)')
  /** The new interface. Both are this one component, so that nothing that is open or under way starts again when it changes. */
  const fresh = useNew(), sideKey = fresh ? 'room' as const : 'side' as const, splitKey = fresh ? 'share' as const : 'split' as const
  const [current, setCurrent] = useState(() => project.files.find((f) => f.name === at?.file)?.name ?? mainFile(project.files)?.name ?? papers(project.files)[0]?.name ?? '')
  const [tabs, setTabs] = useState<string[]>([current])
  const [view, setView] = useState<View>('both')
  const [side, setSide] = useState<Side>(() => (draftsOf(project.id).length ? 'comments' : 'files'))
  const [dims, setDims] = useState(kept)
  const [folded, setFolded] = useState({ files: false, outline: false })
  const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(new Set())
  // The open file can always be seen in the list.
  useEffect(() => setOpenFolders((x) => new Set([...x, ...foldersOf(current)])), [current])
  const [query, setQuery] = useState('')
  const [jump, setJump] = useState<Jump | null>(at ? { line: at.line, n: 1 } : null)
  const [showNotes, setShowNotes] = useState(false)
  const [ask, setAsk] = useState<Ask>(null)
  /** A .bib file that shows its text for now, because something led to a place in it. */
  const [bared, setBared] = useState(at?.file ?? '')
  const [spot, setSpot] = useState<Place>({ from: 0, to: 0 })
  const upload = useRef<HTMLInputElement>(null)
  const panes = useRef<HTMLDivElement>(null)
  const sideRef = useRef<HTMLElement>(null)
  const code = useRef<CodeApi>(null)
  const preview = useRef<PreviewApi>(null)
  useEffect(() => { try { localStorage.setItem(KEEP, JSON.stringify(dims)) } catch { /* the layout is then simply not remembered */ } }, [dims])

  // In another branch no step leads back to a text of the one before.
  const turn = useTurn(project.id), turned = useRef(turn)
  if (turned.current !== turn) { turned.current = turn; traces.delete(project.id) }
  if (!traces.has(project.id)) traces.set(project.id, new Map())
  const past = traces.get(project.id)!
  const trace = (name: string) => { if (!past.has(name)) past.set(name, {}); return past.get(name)! }
  useEffect(() => { for (const name of past.keys()) if (!project.files.some((f) => f.name === name)) past.delete(name) }, [project.files])

  // What the preview shows: the project as it was when it was last compiled.
  const [built, setBuilt] = useState({ files: project.files, current })
  const refresh = () => setBuilt({ files: latest().files, current })
  const real = !!mac && dims.real
  const stale = !samePapers(built.files, project.files)
  useEffect(() => {
    // Next to a real PDF this only keeps the outline up to date.
    if ((!dims.auto && !real) || (!stale && built.current === current)) return
    const wait = setTimeout(refresh, stale ? 350 : 0)
    return () => clearTimeout(wait)
  }, [project.files, current, dims.auto, real, built])
  const root = rootOf(built.files, built.current)
  const result = useMemo(() => render(built.files, root, library), [built.files, root, library])
  const file = project.files.find((f) => f.name === current)

  // ---- The real PDF, only in the app
  const [made, setMade] = useState<Built | null>(null)
  const [step, setStep] = useState<Step | null>(null)
  const [found, setFound] = useState<TexNote[]>([])
  /** The last run brought no PDF, so what is shown is older. */
  const [failed, setFailed] = useState(false)
  const newest = useRef<Built | null>(null)
  const job = useRef<Job | null>(null)
  /** The text the PDF on the right was made from. */
  const madeOf = useRef<{ files: FileEntry[]; main: string } | null>(null)
  const place = useRef(current)
  place.current = current
  const latest = () => { const all = getData().projects.find((p) => p.id === project.id)?.files ?? []; return { files: all, main: rootOf(all, place.current)?.name ?? '' } }
  const once = async () => {
    await settled()
    const from = latest(), then = turnOf(project.id)
    const got = await mac!.compile(project.id, from.main).catch(() => ({ state: 'failed' as const, notes: [{ file: from.main, line: 0, kind: from.main ? 'start' as const : 'nomain' as const, raw: '', error: true }], built: undefined }))
    if (got.state === 'cancelled' || then !== turnOf(project.id)) return 'cancelled' as const
    setFound(got.notes); setFailed(got.state === 'failed')
    if (got.built) { forget(project.id); setMade(got.built); newest.current = got.built; madeOf.current = from }
    return got.state
  }
  /** Asked again while LaTeX is still busy, it runs once more afterwards, with the newest text. */
  const make = () => {
    if (job.current) { job.current.again = true; return job.current.run }
    const mine = { again: false, live: true } as Job
    job.current = mine
    setStep({ step: 'prepare' })
    mine.run = (async () => {
      try {
        let state = await once()
        while (mine.again && mine.live) { mine.again = false; state = await once() }
        return state
      } finally { if (job.current === mine) { job.current = null; setStep(null) } }
    })()
    return mine.run
  }
  const stop = () => { if (!job.current) return; job.current.again = false; void mac?.cancel() }
  // ---- Formatting the open file with tex-fmt, only in the app
  const can = !!mac && !!file && file.data === undefined && canFormat(file.name)
  useEffect(() => { void mac?.formattable(can); return () => { void mac?.formattable(false) } }, [can])
  const [said, setSaid] = useState<{ file: string; text: string; bad: boolean } | null>(null)
  const tidying = useRef(false)
  /** `whole`: on creating the PDF. Then the selection does not matter, and only a problem is worth a word. */
  const tidy = async (whole = false) => {
    const app = mac
    if (!app || !file || !can || !code.current || tidying.current) return
    const name = file.name, style: Style = { indent: dims.indent, wrap: dims.wrap }, plain = (s = '') => s.replace(/\r\n?/g, '\n')
    let text = t('The code is tidy already. Nothing was changed.'), bad = false
    const no = (why: string) => { text = `${t('Nothing was changed.')} ${why}`; bad = true; return null }
    tidying.current = true
    setSaid(null)
    try {
      const done = await code.current.tidy(async (old, picked) => {
        const p = prepare(name, old, latest().files), lines = whole ? [] : picked
        if ('problem' in p) return no(p.problem === 'broken' ? t('The bracket or environment in line $ has no counterpart. Add it first, then the indentation is clear.').replace('$', String(p.line)) : t('This file gives spaces, line ends or % a meaning of their own.'))
        if (lines.length && lines.every(([a, b]) => onlyCode(p, a, b))) return no(t('The selection is in a code block, and those always stay as they are.'))
        let answer
        try { answer = await app.format(p.ask, style) } catch (e) { return no(t(/time$/.test(String(e)) ? 'Formatting took too long.' : 'The formatter could not work with this file.')) }
        const list = edits(p, answer, style, lines.length ? (n) => lines.some(([a, b]) => n >= a && n <= b) : undefined)
        if (!list || !same(p, apply(old, list))) return no(t('The result would have changed more than spaces and line ends.'))
        if (!list.length) return list
        // The state before has to be in the history, with exactly this text, or nothing happens.
        await settled()
        const safe = await app.addVersion(project.id, null, 'format').then((v) => app.versionFiles(project.id, v, [name])).then(([f]) => plain(f?.content) === old).catch(() => false)
        if (!safe) return no(t(plain(latest().files.find((f) => f.name === name)?.content) === old ? 'The current state could not be kept in the version history.' : 'You went on writing in the meantime.'))
        text = t('Code formatted.')
        return list
      })
      if (!done) no(t('You went on writing in the meantime.'))
    } catch { no(t('The formatter could not work with this file.')) } finally { tidying.current = false }
    if (bad || !whole) setSaid({ file: name, text, bad })
  }
  const compile = async () => {
    if (dims.tidy) await tidy(true)
    refresh()
    if (!mac) return
    setDims((d) => (d.real ? d : { ...d, real: true }))
    if (mode === 'code' && !small) setView('both')
    if ((await make()) === 'failed') setShowNotes(true)
  }
  useEffect(() => {
    if (!mac) return
    const off = mac.onStep((id, s) => { if (id === project.id && job.current) setStep(s) })
    void wake(true)
    return () => { off(); left.current = true; if (job.current) { job.current.live = false; stop() } }
  }, [])
  const left = useRef(false)
  /** Shows the last PDF, or makes a new one. `old`: one that no longer fits is better than none. */
  const wake = async (old: boolean) => {
    await settled()
    const from = latest(), then = turnOf(project.id), last = await mac!.lastPdf(project.id, from.main).catch(() => null)
    if (then !== turnOf(project.id)) return
    if (last && (old || last.fresh)) { setMade((m) => m ?? last); newest.current ??= last; if (last.fresh) madeOf.current ??= from }
    // What is wrong in it is not kept, so LaTeX has to say it again.
    if ((!last?.fresh || last.wrong) && real && !(old && pdf) && !left.current) void make()
  }
  const settledIn = useRef(turn)
  useEffect(() => {
    if (settledIn.current === turn) return
    settledIn.current = turn
    // Nothing of the branch before is current any more: what LaTeX is doing, its PDF, and open files that do not exist here.
    if (job.current) { job.current.live = false; stop(); job.current = null }
    setStep(null); setMade(null); newest.current = null; setFound([]); setFailed(false); setShowNotes(false); setSaid(null); setBared(''); madeOf.current = null
    const now = latest().files, has = (n: string) => now.some((f) => f.name === n), next = has(current) ? current : tabs.find(has) ?? mainFile(now)?.name ?? papers(now)[0]?.name ?? ''
    place.current = next
    setTabs((all) => [...new Set([...all.filter(has), next])]); setCurrent(next); setBuilt({ files: now, current: next })
    void wake(false)
  }, [turn])
  const all: Note[] = useMemo(() => (real ? found.map((n) => ({ file: n.file, line: n.line, msg: explain(n, lang === 'de'), error: n.error, raw: n.raw, spot: n.spot })) : result.notes), [real, found, result, lang])
  const here = useMemo<Here | null>(() => {
    if (!fresh || !spot.from || !file) return null
    const then = (real ? madeOf.current : built)?.files.find((f) => f.name === current)?.content
    return { file: current, ...(then === undefined ? spot : before(then, file.content, spot)) }
  }, [fresh, spot, file, real, made, built])
  const notes = useMemo(() => all.filter((n) => n.file === current), [all, current])
  const errors = all.filter((n) => n.error).length, broke = real ? failed : errors > 0
  const open = tabs.filter((x) => project.files.some((f) => f.name === x))

  const mode: View = small ? (view === 'both' ? 'code' : view) : view === 'files' ? 'both' : view
  /** `loose`: a text that was not written here takes the place of another. */
  const setFiles = (change: (f: FileEntry[]) => FileEntry[], loose = false) => patchProjects([project.id], (p) => ({ files: change(p.files), modified: Date.now() }), loose)
  const isBib = !!file && file.data === undefined && /\.bib$/i.test(file.name), table = isBib && dims.table && bared !== current
  const show = (name: string) => { if (name !== current) setBared(''); setTabs((all) => (all.includes(name) ? all : [...all, name])); setCurrent(name) }
  const shut = (name: string) => {
    const rest = open.filter((x) => x !== name)
    setTabs(rest)
    if (name === current) setCurrent(rest[Math.min(open.indexOf(name), rest.length - 1)] ?? '')
  }
  const goto = (name: string, line: number, spot?: Note['spot']) => {
    if (!project.files.some((f) => f.name === name)) return
    show(name)
    setBared(name)
    setJump((j) => ({ line, spot, n: (j?.n ?? 0) + 1 }))
    if (mode !== 'both') setView(small ? 'code' : 'both')
  }
  const print = async () => {
    if (!mac) { refresh(); setTimeout(() => preview.current?.ready().then(() => window.print()), 60); return }
    await settled()
    const now = latest(), fits = !job.current && madeOf.current && samePapers(madeOf.current.files, now.files) && madeOf.current.main === now.main
    const state = fits ? 'done' : await make()
    if (state === 'failed') setShowNotes(true)
    if (state === 'done' && newest.current?.wrong) setAsk({ kind: 'flawed', good: newest.current.good })
    else if (state !== 'cancelled') await mac.savePdf(project.id, state === 'failed' ? 'old' : 'new')
  }
  const zip = () => { if (zipAsks([project], library)) setAsk({ kind: 'zip' }); else void downloadZip(project.title, [project]) }
  useEffect(() => {
    if (pdf || at) history.replaceState(null, '', `#/project/${project.id}`)
    if (pdf) void print()
  }, [])

  const taken = (name: string, own = '') => (name !== own && (sameName(name, COMMENTS) || sameName(name, LINKS) || project.files.some((f) => f.name !== own && sameName(f.name, goodName(name)))) ? t('A file with this name already exists.') : '')
  const files = useRef(project.files)
  files.current = project.files
  const put = (fresh: FileEntry[]) => {
    for (const f of fresh) if (past.has(f.name)) trace(f.name).replaced = true
    setFiles((old) => [...old.map((f) => fresh.find((x) => x.name === f.name) ?? f), ...fresh.filter((x) => !old.some((f) => f.name === x.name))], true)
    show(fresh[0].name)
  }
  const add = async (list: File[]) => {
    // Upper and lower case count as the same name, as on the disk of a Mac.
    const all = (await Promise.all(list.map(readFile))).map((f) => ({ ...f, name: files.current.find((x) => sameName(x.name, f.name))?.name ?? f.name }))
    const here = (f: FileEntry) => files.current.some((x) => x.name === f.name)
    const fresh = all.filter((f) => !here(f)), known = all.filter(here)
    if (fresh.length) put(fresh)
    if (known.length) setAsk({ kind: 'replace', files: known })
  }
  /** Pictures that were pasted or dropped into the text. Nothing that is there already is replaced. */
  const pictures = async (list: File[]): Promise<Placed | null> => {
    const got = await Promise.all(list.map(takePicture)), good = got.filter((x): x is Picture => typeof x === 'object'), bad = list.filter((_, i) => typeof got[i] === 'string')
    if (bad.length) setAsk({ kind: 'pictures', files: bad.map((f) => f.name) })
    if (!good.length) return null
    const now = latest().files, root = rootOf(now, current), fresh = placePictures(good, now, root?.name), at = packageAt(now, root), here = root?.name === current
    if (at !== null && !here) trace(root!.name).replaced = true
    setFiles((old) => [...old.map((f) => (at !== null && !here && f.name === root!.name ? { ...f, content: `${f.content.slice(0, at)}\n\\usepackage{graphicx}${f.content.slice(at)}` } : f)), ...fresh])
    return { figures: figures(fresh, now, root?.name, t('Caption')), bare: onlyPictures(fresh, root?.name), pack: here ? at : null }
  }
  /** Files from an earlier version. With `whole`, everything that is not named there goes to the Trash. */
  const bringBack = (all: FileEntry[], whole?: string[]) => {
    // Today's comments always stay. Only when they are chosen themselves, deleted ones come back.
    const notes = all.find((f) => f.name === COMMENTS), old = all.filter((f) => f !== notes)
    if (notes && !whole) setFiles((x) => addMissing(x, notes))
    if (!old.length) return
    const now = latest().files, back = old.map((f) => ({ ...f, name: now.find((x) => sameName(x.name, f.name))?.name ?? f.name }))
    const next = [...now.flatMap((f) => { const o = back.find((x) => x.name === f.name); return o ? [o.content === f.content && o.data === f.data ? f : o] : !whole || f.name === COMMENTS || whole.some((n) => sameName(n, f.name)) ? [f] : [] }), ...back.filter((x) => !now.some((f) => f.name === x.name))]
    if (!papers(next).length) return
    for (const f of next) if (past.has(f.name) && !now.includes(f)) trace(f.name).replaced = true
    setFiles(() => next, true)
    if (!next.some((f) => f.name === current)) show(mainFile(next)?.name ?? papers(next)[0].name)
  }
  /** The open file comes first. */
  const targets = (): Target[] => [...project.files.filter((f) => !f.data && /\.bib$/i.test(f.name)).sort((a, b) => Number(b.name === current) - Number(a.name === current)).map((f) => ({ id: f.name, name: f.name, text: f.content })), { id: '', name: t('Library'), text: library }]
  const addSource = (to: string, entry: string | null, into?: Choice, key = '') => {
    if (!to) return update((d) => added(d, into!, entry === null ? d.library : join(d.library, entry), [key]))
    if (entry === null) return
    if (past.has(to)) trace(to).replaced = true
    setFiles((all) => all.map((f) => (f.name === to ? { ...f, content: join(f.content, entry) } : f)))
  }
  /** Sources and the marks of Zotero change together, and one step takes both back. */
  const zotero = (name: string) => ({ files: project.files, library, name, now: () => latest().files, onClose: () => setAsk(null), onChange: (next: FileEntry[]) => {
    const now = latest().files, text = (all: FileEntry[]) => all.find((f) => f.name === name)?.content
    if (past.has(name) && text(now) !== text(next)) trace(name).replaced = true
    took(project.id, name, now, next); setFiles(() => next)
  } })
  const saveSource = (name: string, was: string, next: string) => {
    if (latest().files.find((f) => f.name === name)?.content !== was) return false
    if (past.has(name)) trace(name).replaced = true
    setFiles((all) => all.map((f) => (f.name === name ? { ...f, content: next } : f)))
    return true
  }
  const resting = useDeferredValue(project.files), tally = useMemo(() => count(resting, rootOf(resting, current)), [resting, current])
  const [goal, setGoal] = useGoal(project.id)
  const only = useMemo(() => offered(project, collections), [project.shelves, collections]), uses = only && shelvesOf(project, collections)
  // Cited sources from other collections. Not before somebody rests, because on the way to one key there may be another.
  const [beyond, setBeyond] = useState<Entry[]>([])
  useEffect(() => { if (!only) return setBeyond((old) => (old.length ? [] : old)); const wait = setTimeout(() => setBeyond(outside(project, project.files, library, collections)), 700); return () => clearTimeout(wait) }, [project.files, project.shelves, library, collections])
  // ---- The grammar check, only in the app
  const speaks = useMemo(() => (mac ? languageOf(resting, rootOf(resting, current)) : undefined), [resting, current])
  const grammar = useGrammar(project.id, speaks), tex = !!file && file.data === undefined && /\.tex$/i.test(file.name), wanted = grammar.active && tex && grammar.report?.state !== 'failed' ? grammar.lang : null
  const check = useMemo<Check | null>(() => wanted && { lang: wanted, files: () => files.current, t, accept: grammar.accept, onReport: grammar.setReport, onIgnore: grammar.ignore, onWord: grammar.addWord, onOff: grammar.turnOff }, [wanted, grammar.set, project.id, lang])
  const openGrammar = () => { if (small) setAsk({ kind: 'grammar' }); else setSide('grammar') }
  const git = useGit(project), changed = git.state?.on ? git.state.changes.length : 0
  // What was begun and not saved is shown again, as soon as it is known to which branch it belongs.
  const known = !!git.state
  useEffect(() => { if (known && draftsOf(project.id).length) setSide((s) => (s === 'files' ? 'comments' : s)) }, [known])
  const openGit = () => { if (small) setAsk({ kind: 'git' }); else setSide('git') }
  // ---- Comments
  const remarks = useComments(project)
  const openComments = () => { if (small) setAsk({ kind: 'comments' }); else setSide('comments') }
  const [bare, setBare] = useState(false)
  const picked = () => (file && !file.data && !table ? code.current?.picked() ?? null : null)
  const comment = () => {
    const at = picked()
    setBare(!at)
    if (table) setBared(current)
    if (at) { remarks.start(current, at); openComments() }
  }
  const goComment = (c: Comment, span: Span) => {
    setAsk(null)
    show(c.file)
    setBared(c.file)
    setJump((j) => ({ line: 1, span, n: (j?.n ?? 0) + 1 }))
    if (mode !== 'both') setView(small ? 'code' : 'both')
  }
  const marks = useMemo<Mark[]>(() => [...remarks.list.filter((c) => (!c.done || c.id === remarks.on) && !remarks.open.some((d) => d.c.id === c.id)), ...remarks.open.map((d) => d.c)].filter((c) => c.file === current)
    .flatMap((c) => { const at = placeOf(project.files, c); return Array.isArray(at) ? [{ id: c.id, from: at[0], to: at[1], on: c.id === remarks.on }] : [] }), [project.files, current, remarks.on, remarks.open])
  const openFound = (h: Hit) => { setAsk(null); if (mode === 'preview' || small) setView(small ? 'code' : 'both'); code.current?.reveal(h) }
  const drop = (name: string) => {
    const rest = papers(project.files).filter((x) => x.name !== name)
    if (!rest.length) return
    setFiles((all) => all.filter((x) => x.name !== name))
    if (current === name) show(open.find((x) => x !== name) ?? mainFile(rest)?.name ?? rest[0].name)
  }
  const sorted = [...papers(project.files)].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const icon = (f: FileEntry) => (f.data ? <ImageIcon size={18} /> : /\.tex$/i.test(f.name) ? <Icon name="file" size={18} /> : <FileIcon size={18} />)
  const fileItems = (f: FileEntry): Item[] => [
    { label: t('Rename'), onPick: () => setAsk({ kind: 'name', file: f.name }) },
    ...(papers(project.files).length > 1 ? [{
      label: t('Delete'), danger: true, onPick: () => setAsk({ kind: 'delete', file: f.name }),
    }] : []),
  ]
  useCommand('newFile', () => setAsk({ kind: 'new' }))
  useCommand('upload', () => upload.current?.click())
  useCommand('settings', () => setAsk({ kind: 'settings' }))
  useCommand('undo', () => code.current?.undo())
  useCommand('redo', () => code.current?.redo())
  const search = () => { if (table) document.querySelector<HTMLInputElement>('.bib .past-find input')?.focus(); else code.current?.search() }
  useCommand('find', search)
  /** Small windows of the new interface have no panel for it. */
  const searchAll = () => (small && fresh ? setAsk({ kind: 'find' }) : setSide('search'))
  useCommand('searchAll', searchAll)
  useCommand('compile', () => void compile())
  useCommand('format', () => void tidy())
  useCommand('cancel', stop)
  useCommand('real', () => setDims({ ...dims, real: true }))
  useCommand('quick', () => setDims({ ...dims, real: false }))
  useCommand('pdf', () => void print())
  useCommand('zip', zip)
  useCommand('history', () => setAsk({ kind: 'history' }))
  useCommand('move', () => setAsk({ kind: 'move' }))
  const reveal = useReveal()
  useCommand('words', () => setAsk({ kind: 'words' }))
  useCommand('grammar', openGrammar)
  useCommand('git', openGit)
  useCommand('comment', comment)
  useCommand('comments', openComments)
  useCommand('lookup', () => setAsk({ kind: 'lookup' }))
  const hits = useMemo(() => (side === 'search' ? linesWith(project.files, query, 200) : []), [query, side, project.files])
  const find = () => setAsk({ kind: 'find' })
  useFind(fresh, find)

  // Nothing is written into a text that is not to be seen.
  const type = (text: string) => () => { if (table) setBared(current); else code.current?.insert(text) }
  const wrap = (a: string, b = '}') => () => { if (table) setBared(current); else code.current?.wrap(a, b) }
  const lists: Item[] = [
    { label: t('Bulleted list'), onPick: type('\\begin{itemize}\n\t\\item ${}\n\\end{itemize}\n') }, { label: t('Numbered list'), onPick: type('\\begin{enumerate}\n\t\\item ${}\n\\end{enumerate}\n') },
  ]
  /** Shown only where no menu bar of the system tells them. */
  const key = (name: Parameters<typeof keyName>[1]) => (fresh && barless ? keyName(t, name) : undefined)
  const inserts: Item[] = [
    { label: t('Inline formula'), onPick: wrap('$', '$') }, { label: t('Formula on its own line'), onPick: type('\\begin{equation}\n\t${}\n\\end{equation}\n') }, { kind: 'line' },
    { label: t('Picture'), onPick: type('\\begin{figure}\n\t\\centering\n\t\\includegraphics[width=0.8\\textwidth]{${file}}\n\t\\caption{${text}}\n\\end{figure}\n') },
    { label: t('Table'), onPick: type('\\begin{table}\n\t\\centering\n\t\\caption{${text}}\n\t\\begin{tabular}{ll}\n\t\t${a} & ${b} \\\\\n\t\\end{tabular}\n\\end{table}\n') }, { kind: 'line' },
    { label: t('Comment'), keys: key('comment'), onPick: comment }, { kind: 'line' },
    { label: t('Citation'), onPick: wrap('\\cite{') }, { label: t('Link'), onPick: type('\\href{${url}}{${text}}') }, { label: t('Cross-reference'), onPick: wrap('\\ref{') }, { label: t('Footnote'), onPick: wrap('\\footnote{') },
    ...(mac ? [{ kind: 'line' as const }, { label: `${t('Source by DOI or ISBN')}…`, onPick: () => setAsk({ kind: 'lookup' }) }] : []),
  ]
  const layouts: Item[] = ([['both', 'Code and preview'], ['code', 'Code only'], ['preview', 'Preview only']] as [View, string][]).map(([id, label]) => ({ label: t(label), selected: mode === id, onPick: () => setView(id) }))
  const projectItems: Item[] = [{ label: t('Rename'), onPick: () => setAsk({ kind: 'title' }) }, { label: t('Download PDF'), keys: key('pdf'), onPick: () => void print() }, { label: t('Download .zip file'), onPick: zip }, { label: `${t('Collections of the library')}…`, onPick: () => setAsk({ kind: 'shelves' }) }, ...(mac ? [{ label: t('Show in Finder'), keys: key('finder'), onPick: () => reveal.show(project.id) }, { label: t('Move project…'), onPick: () => setAsk({ kind: 'move' }) }] : [])]
  /** Elsewhere the menu bar of the system has them. */
  const clip: Item[] = fresh && barless ? [...([['Cut', 'cut'], ['Copy', 'copy'], ['Paste', 'paste']] as const).map(([label, name]) => ({ label: t(label), keys: key(name), onPick: () => { if (code.current) { code.current.focus(); void mac!.menu(name) } } })), { kind: 'line' }] : []
  const menus: [string, Item[]][] = [
    ['File', [
      { label: t('New file'), keys: key('newFile'), onPick: () => setAsk({ kind: 'new' }) }, { label: t('Upload files'), keys: key('upload'), onPick: () => upload.current?.click() }, { kind: 'line' },
      ...projectItems, ...(mac ? [{ label: t('Version history'), onPick: () => setAsk({ kind: 'history' }) }, { label: t('Git: states and GitHub'), onPick: openGit }] : []), { kind: 'line' }, { label: t('Back to your projects'), href: '#/' },
    ]],
    ['Edit', [{ label: t('Undo'), keys: key('undo'), onPick: () => code.current?.undo() }, { label: t('Redo'), keys: key('redo'), onPick: () => code.current?.redo() }, { kind: 'line' }, ...clip, { label: t('Find and replace'), keys: key('find'), onPick: search }, { label: t('Search all files'), keys: key('searchAll'), onPick: searchAll }, { kind: 'line' }, { label: t('Comments'), onPick: openComments }, { label: t('Count words'), onPick: () => setAsk({ kind: 'words' }) }, ...(mac ? [{ label: t('Grammar check'), onPick: openGrammar }] : [])]],
    ['Insert', inserts],
    ['View', [...layouts, { kind: 'line' }, { label: t('File tree'), selected: side === 'files', onPick: () => setSide(side === 'files' ? null : 'files') }]],
    ['Format', [
      { label: t('Bold'), keys: key('bold'), onPick: wrap('\\textbf{') }, { label: t('Italic'), keys: key('italic'), onPick: wrap('\\textit{') }, { label: t('Underlined'), onPick: wrap('\\underline{') }, { kind: 'line' },
      { label: t('Section'), onPick: wrap('\\section{') }, { label: t('Subsection'), onPick: wrap('\\subsection{') }, { kind: 'line' }, ...lists,
      ...(mac ? [{ kind: 'line' as const }, { label: t('Format code'), keys: key('format'), disabled: !can, onPick: () => void tidy() }] : []),
    ]],
    ['Help', [{ label: t('Keyboard shortcuts'), onPick: () => setAsk({ kind: 'keys' }) }, { label: t('How it works'), href: '#/help' }]],
  ]
  if (fresh) {
    const more = (name: string, ...items: Item[]) => menus.find(([n]) => n === name)![1].push({ kind: 'line' }, ...items)
    if (mac) more('View', { label: t('PDF from LaTeX'), selected: real, onPick: () => setDims({ ...dims, real: true }) }, { label: t('Quick preview'), selected: !real, onPick: () => setDims({ ...dims, real: false }) })
    more('View', { label: t('Notes'), onPick: () => setShowNotes(!showNotes) })
    for (const [name, items] of appMenus(t, () => setAsk({ kind: 'about' }))) more(name, ...items)
  }
  const settings: Item = { label: t('Settings'), keys: key('settings'), onPick: () => setAsk({ kind: 'settings' }) }
  const allMenus: Item[] = [...projectItems, { kind: 'line' }, ...menus.map(([label, items]): Item => ({ label: t(label), sub: items })), { kind: 'line' }, settings]
  const commands = (): Row[] => asCommands([[t('View'), [{ label: t('Create PDF'), onPick: () => void compile() }, ...(step ? [{ label: t('Cancel'), onPick: stop }] : [])]], [t('File'), [settings]], ...menus.map(([group, items]): [string, Item[]] => [t(group), items])])
  const views: [View, string, ReactNode][] = [['files', t('Files'), <FolderIcon size={18} />], ['code', t('Code'), <CodeIcon size={18} />], ['preview', t('Preview'), <FileTextIcon size={18} />]]
  const move = (key: 'side' | 'room' | 'split' | 'share' | 'outline') => (d: number) => setDims((x) => {
    const full = panes.current!, wide = full.querySelector('.source')!.getBoundingClientRect().width + full.querySelector('.preview')!.getBoundingClientRect().width
    if (key === 'side' || key === 'room') return { ...x, [key]: Math.min(420, Math.max(130, x[key] + d)) }
    if (key === 'split' || key === 'share') return { ...x, [key]: Math.min(0.8, Math.max(0.2, x[key] + d / Math.max(1, wide))) }
    return { ...x, outline: Math.min(0.85, Math.max(0.15, x.outline + d / Math.max(1, sideRef.current?.clientHeight ?? 1))) }
  })
  const fold = (key: 'files' | 'outline', label: string) => (
    <h2><button type="button" aria-expanded={!folded[key]} onClick={() => setFolded({ ...folded, [key]: !folded[key] })}><Icon name="chevron" size={18} className={folded[key] ? 'shut' : ''} /><span>{label}</span></button></h2>
  )

  /** The heading the cursor is under. */
  const reading = result.outline.reduce((best, h, i) => (h.file === current && h.line <= spot.to ? i : best), -1)
  const tree = (
    <>
      <section className="side-part" style={folded.files ? undefined : fresh ? { maxHeight: `${dims.outline * 100}%` } : { flex: `${dims.outline} 1 0` }} data-folded={folded.files}>
        <div className="side-head">{fold('files', t(fresh ? 'Files' : 'File tree'))}
          <button type="button" className="icon-button" aria-label={t('New file')} title={t('New file')} onClick={() => setAsk({ kind: 'new' })}><Icon name="add" size={20} /></button>
          <button type="button" className="icon-button" aria-label={t('Upload files')} title={t('Upload files')} onClick={() => upload.current?.click()}><Icon name="upload" size={18} /></button>
          {!small && !fresh && <button type="button" className="icon-button" aria-label={t('Close')} title={t('Close')} onClick={() => setSide(null)}><Icon name="close" size={20} /></button>}
        </div>
        {!folded.files && (
          <ul className="tree-files">
            {rowsOf(sorted.map((f) => f.name), openFolders).map(({ path, label, depth, folder }) => { const f = sorted.find((x) => x.name === path), style = depth ? { paddingLeft: depth * 14 } : undefined; return folder || !f ? (
              <li key={path} style={style}>
                <button type="button" className="tree-file" aria-expanded={openFolders.has(path)} title={path} onClick={() => setOpenFolders((x) => { const next = new Set(x); if (!next.delete(path)) next.add(path); return next })}><Icon name="chevron" size={18} className={openFolders.has(path) ? '' : 'shut'} />{!fresh && <FolderIcon size={18} />}<span>{label}</span></button>
              </li>
            ) : (
              <li key={path} style={style} data-on={f.name === current || undefined}>
                <button type="button" className="tree-file" aria-current={f.name === current ? 'true' : undefined} title={f.name} onClick={() => { show(f.name); setJump(null); if (small) setView('code') }}>{!fresh && icon(f)}<span>{label}</span></button>
                <Menu className="icon-button" place={small ? 'right' : 'left'} label={`${t('Actions')}: ${f.name}`} items={fileItems(f)}><Icon name="more" /></Menu>
              </li>
            ) })}
          </ul>
        )}
      </section>
      {!small && !folded.files && !folded.outline ? <Splitter down label={t('Move the divider')} value={dims.outline * 100} onMove={move('outline')} /> : <div className="splitter down still" />}
      <section className="side-part" style={folded.outline ? undefined : { flex: `${1 - dims.outline} 1 0` }} data-folded={folded.outline}>
        <div className="side-head">{fold('outline', t(fresh ? 'Outline' : 'File outline'))}</div>
        {!folded.outline && (result.outline.length ? (
          <ul className="outline">
            {result.outline.map((h, i) => <li key={i}><button type="button" title={h.text} aria-current={i === reading ? 'true' : undefined} style={{ paddingLeft: (fresh ? 12 : 34) + (h.level - 1) * 14 }} onClick={() => goto(h.file, h.line)}>{h.text}</button></li>)}
          </ul>
        ) : <p className="side-note">{t('Your sections appear here.')}</p>)}
      </section>
    </>
  )
  const searchPanel = (
    <section className="side-part search-all">
      <div className="side-head"><h2>{t('Search')}</h2>{!fresh && <button type="button" className="icon-button" aria-label={t('Close')} onClick={() => setSide('files')}><Icon name="close" size={20} /></button>}</div>
      <input type="text" autoFocus value={query} placeholder={`${t('Search all files')}…`} aria-label={t('Search all files')} onChange={(e) => setQuery(e.target.value)} />
      {query.trim() && <p className="side-note" role="status">{hits.length ? `${hits.length}${hits.length === 200 ? '+' : ''} ${t(hits.length === 1 ? 'match' : 'matches')}` : t('Nothing found.')}</p>}
      <ul className="hits">{hits.map((h, i) => <li key={i}><button type="button" onClick={() => goto(h.file, h.line)}><b>{h.file}, {t('Line')} {h.line}</b><span>{h.text}</span></button></li>)}</ul>
    </section>
  )
  const grammarPanel = (
    <section className="side-part search-all">
      <div className="side-head"><h2>{t('Grammar check')}</h2>{!fresh && <button type="button" className="icon-button" aria-label={t('Close')} onClick={() => setSide('files')}><Icon name="close" size={20} /></button>}</div>
      <GrammarPanel g={grammar} tex={tex} onOpen={openFound} />
    </section>
  )
  const gitBody = <GitPanel project={project} {...git} onRestore={bringBack} />
  const gitPanel = (
    <section className="side-part search-all">
      <div className="side-head"><h2>Git</h2>{!fresh && <button type="button" className="icon-button" aria-label={t('Close')} onClick={() => setSide('files')}><Icon name="close" size={20} /></button>}</div>
      {gitBody}
    </section>
  )
  const commentsBody = <CommentsPanel k={remarks} project={project} onGoto={goComment} onStart={comment} picked={() => ({ file: current, at: picked() })} />
  const commentsPanel = (
    <section className="side-part search-all">
      <div className="side-head"><h2>{t('Comments')}</h2>{!fresh && <button type="button" className="icon-button" aria-label={t('Close')} onClick={() => setSide('files')}><Icon name="close" size={20} /></button>}</div>
      {commentsBody}
    </section>
  )
  const unsolved = remarks.list.filter((c) => !c.done).length
  const showSide = small || side !== null
  const shapes = isBib && (
    <div className="shapes" role="group" aria-label={t('View')}>
      <button type="button" aria-pressed={table} onClick={() => { setBared(''); setDims({ ...dims, table: true }) }}>{t('Table')}</button>
      <button type="button" aria-pressed={!table} onClick={() => { setBared(''); setDims({ ...dims, table: false }) }}>{t('Text')}</button>
    </div>
  )

  return (
    <div className={`editor show-${mode}`}>
      {fresh ? (
        <header className="top">
          <div className="top-start">
            <a className="top-logo" href="#/" aria-label={t('Back to your projects')} title={t('Back to your projects')}><Leaf /></a>
            <h1><Menu className="top-name" items={allMenus}><span>{project.title}</span><Icon name="chevron" /></Menu></h1>
          </div>
          <FindButton hint={t('Find a file, command or text')} onClick={find} />
          {step ? <button type="button" className="button plain" onClick={stop}>{t('Cancel')}</button> : <button type="button" className="button" onClick={() => void compile()}>{t('Create PDF')}</button>}
        </header>
      ) : <header className="bar">
        <a className="bar-logo" href="#/" aria-label={t('Back to your projects')} title={t('Back to your projects')}><Leaf /></a>
        {!small && <nav className="bar-menus" aria-label={t('Menu')}>{menus.map(([label, items]) => <Menu key={label} className="bar-item" items={items}>{t(label)}</Menu>)}</nav>}
        <h1><Menu className="bar-title" place={small ? 'right' : 'middle'} items={small ? [...projectItems, ...(mac ? [{ label: t('Version history'), onPick: () => setAsk({ kind: 'history' }) }, { label: t('Git: states and GitHub'), onPick: openGit }, { label: t('Grammar check'), onPick: openGrammar }] : []), { label: t('Comments'), onPick: openComments }, { kind: 'line' }, { label: t('Settings'), onPick: () => setAsk({ kind: 'settings' }) }] : projectItems}><span>{project.title}</span><Icon name="chevron" size={18} /></Menu></h1>
        <div className="bar-end">
          <span className="saved" role="status">{pending ? `${t('Saving')}…` : <span className="hidden">{t('Saved')}</span>}</span>
          {!small && <Menu className="bar-item" place="right" items={layouts}><Icon name="layout" size={18} /><span>{t('Layout')}</span></Menu>}
        </div>
      </header>}
      {small && (
        <div className="views" role="group" aria-label={t('View')}>
          {views.map(([id, label, ic]) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => setView(id)}>{ic}<span>{label}</span></button>)}
        </div>
      )}
      <StorageWarning />
      <input ref={upload} type="file" multiple hidden onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = '' }} />
      <div className="panes" ref={panes}>
        {!small && (
          <nav className="rail" aria-label={t('Panels')}>
            <button type="button" aria-pressed={side === 'files'} aria-label={t('File tree')} title={t('File tree')} onClick={() => setSide(side === 'files' ? null : 'files')}><Icon name="fileFull" size={20} /></button>
            <button type="button" aria-pressed={side === 'search'} aria-label={t('Search all files')} title={t('Search all files')} onClick={() => setSide(side === 'search' ? null : 'search')}><Icon name="search" size={20} /></button>
            {mac && <button type="button" className="rail-git" aria-pressed={side === 'git'} aria-label={changed ? `Git, ${changed} ${t(changed === 1 ? 'change' : 'changes')}` : 'Git'} title={t('Git: states and GitHub')} onClick={() => setSide(side === 'git' ? null : 'git')}><Icon name="git" size={20} />{changed > 0 && <b aria-hidden>{changed > 99 ? '99+' : changed}</b>}</button>}
            <button type="button" className="rail-git rail-notes" aria-pressed={side === 'comments'} aria-label={unsolved ? `${t('Comments')}, ${unsolved} ${t('open')}` : t('Comments')} title={t('Comments')} onClick={() => setSide(side === 'comments' ? null : 'comments')}><Icon name="comment" size={20} />{unsolved > 0 && <b aria-hidden>{unsolved > 99 ? '99+' : unsolved}</b>}</button>
            {mac && <button type="button" aria-pressed={side === 'grammar'} aria-label={t('Grammar check')} title={t('Grammar check')} onClick={() => setSide(side === 'grammar' ? null : 'grammar')}><Icon name="spelling" size={20} /></button>}
            {mac && <button type="button" aria-label={t('Version history')} title={t('Version history')} onClick={() => setAsk({ kind: 'history' })}><Icon name="history" size={20} /></button>}
            <span className="grow" />
            {fresh ? <Menu place="side" label={t('Help')} items={menus.at(-1)![1]}><Icon name="help" size={20} /></Menu>
              : <button type="button" aria-label={t('Keyboard shortcuts')} title={t('Keyboard shortcuts')} onClick={() => setAsk({ kind: 'keys' })}><Icon name="help" size={20} /></button>}
            <button type="button" aria-label={t('Settings')} title={t('Settings')} onClick={() => setAsk({ kind: 'settings' })}><Icon name="settings" size={20} /></button>
          </nav>
        )}
        {showSide && <aside className="side" ref={sideRef} style={small ? undefined : { width: side === 'grammar' || side === 'git' || side === 'comments' ? Math.max(240, dims[sideKey]) : dims[sideKey] }}>{!small && side === 'search' ? searchPanel : !small && side === 'grammar' ? grammarPanel : !small && side === 'git' ? gitPanel : !small && side === 'comments' ? commentsPanel : tree}</aside>}
        {!small && (
          <Splitter label={t('Move the divider')} value={dims[sideKey]} onMove={move(sideKey)}>
          </Splitter>
        )}
        <section className="source" aria-label={t('Code')} style={{ flexGrow: mode === 'both' ? dims[splitKey] : 1 }}>
          <div className="tabs">
            {open.map((name) => (
              <div key={name} className="tab" data-on={name === current || undefined}>
                <button type="button" className="tab-name" aria-current={name === current ? 'true' : undefined} onClick={() => { show(name); setJump(null) }}><Icon name="file" size={16} /><span>{name}</span></button>
                <button type="button" className="tab-close" aria-label={`${t('Close')}: ${name}`} onClick={() => shut(name)}><XIcon size={11} /></button>
              </div>
            ))}
          </div>
          {table ? <div className="tools-bar"><span className="grow" />{shapes}</div> : file && !file.data && (fresh ? (
            <div className="tools-bar" role="toolbar" aria-label={t('Format')}>
              <button type="button" className="tool" aria-label={t('Bold')} title={t('Bold')} onClick={wrap('\\textbf{')}><Icon name="bold" /></button>
              <button type="button" className="tool" aria-label={t('Italic')} title={t('Italic')} onClick={wrap('\\textit{')}><Icon name="italic" /></button>
              <Menu className="tool" place="right" label={t('List')} items={lists}><ListBulletsIcon size={16} /></Menu>
              <button type="button" className="tool" aria-label={t('Comment on the selected text')} title={t('Comment on the selected text')} onClick={comment}><Icon name="comment" /></button>
              <Menu className="tool" place="right" label={t('More')} items={[
                { label: t('Undo'), onPick: () => code.current?.undo() }, { label: t('Redo'), onPick: () => code.current?.redo() }, { label: t('Find and replace'), onPick: search },
                ...(mac ? [{ label: t('Format code'), disabled: !can, onPick: () => void tidy() }] : []), { kind: 'line' }, ...inserts,
              ]}><Icon name="dots" /></Menu>
              {shapes}
            </div>
          ) : (
            <div className="tools-bar" role="toolbar" aria-label={t('Format')}>
              <button type="button" className="tool" aria-label={t('Undo')} title={t('Undo')} onClick={() => code.current?.undo()}><Icon name="undo" size={18} /></button>
              <button type="button" className="tool" aria-label={t('Redo')} title={t('Redo')} onClick={() => code.current?.redo()}><Icon name="redo" size={18} /></button>
              <span className="tools-line" />
              <button type="button" className="tool" aria-label={t('Bold')} title={t('Bold')} onClick={wrap('\\textbf{')}><Icon name="bold" size={18} /></button>
              <button type="button" className="tool" aria-label={t('Italic')} title={t('Italic')} onClick={wrap('\\textit{')}><Icon name="italic" size={18} /></button>
              {mac && <button type="button" className="tool" disabled={!can} aria-label={t('Format code')} title={t('Format code')} onClick={() => void tidy()}><Icon name="tidy" size={18} /></button>}
              <button type="button" className="tool" aria-label={t('Comment on the selected text')} title={t('Comment on the selected text')} onClick={comment}><Icon name="comment" size={18} /></button>
              <span className="tools-line" />
              <Menu className="tool" label={t('Insert')} items={[...lists, { kind: 'line' }, ...inserts]}><Icon name="dots" size={18} /></Menu>
              <span className="grow" />
              <button type="button" className="tool words" title={t('Count words')} onClick={() => setAsk({ kind: 'words' })}>{tally.total.toLocaleString(lang)}{goal > 0 ? ` / ${goal.toLocaleString(lang)}` : ''} {t(tally.total === 1 && !goal ? 'word' : 'words')}</button>
              <span className="tools-line" />
              <button type="button" className="tool" aria-label={t('Find and replace')} title={t('Find and replace')} onClick={search}><Icon name="search" size={18} /></button>
              {shapes}
            </div>
          ))}
          {bare && <p className="said" role="alert"><span>{t('Select the text you want to comment on first.')}</span><button type="button" className="icon-button" aria-label={t('Close')} onClick={() => setBare(false)}><Icon name="close" size={18} /></button></p>}
          {said?.file === current && <p className="said" role={said.bad ? 'alert' : 'status'}><span>{said.text}</span><button type="button" className="icon-button" aria-label={t('Close')} onClick={() => setSaid(null)}><Icon name="close" size={18} /></button></p>}
          {!bare && said?.file !== current && ask?.kind !== 'connect' && <Outside project={project} list={beyond} onChoose={() => setAsk({ kind: 'connect' })} />}
          {table && <Sources key={`table ${file.name}`} top={<Uses project={project} onPick={() => setAsk({ kind: 'shelves' })} />} files={project.files} library={library} name={file.name} onOpen={(entry, before) => setAsk({ kind: 'source', file: file.name, entry, before })} onNew={() => setAsk({ kind: 'source', file: file.name, entry: null, before: [] })} onAdd={mac && (() => setAsk({ kind: 'lookup' }))} onZotero={(kind) => setAsk({ kind, file: file.name })}
            onText={(line) => goto(file.name, line)} onUndo={() => code.current?.undo()} onRedo={() => code.current?.redo()} />}
          {file && !file.data
            ? <CodeArea hidden={table} key={`${turn}/${file.name}`} value={file.content} name={file.name} trace={trace(file.name)} notes={notes} jump={jump} label={file.name} api={code} grammar={check} look={fresh ? 'new' : 'classic'} onPlace={setSpot} onPictures={pictures} around={() => ({ files: files.current, library, only, name: file.name, root: rootOf(files.current, file.name)?.name, t })} onCompile={() => void compile()}
                marks={marks} onComment={comment} onMark={(ids) => { setBare(false); if (!ids.includes(remarks.on)) remarks.setOn(ids[0] ?? '') }}
                onChange={(content) => { setSaid(null); setFiles((all) => all.map((f) => (f.name === file.name ? { ...f, content } : f))) }} />
            : <div className="binary">{file?.data?.startsWith('data:image/') ? <img src={file.data} alt={file.name} /> : <p>{t(file ? 'This file can’t be edited as text.' : 'Pick a file on the left to write.')}</p>}</div>}
          {fresh && (
            <footer className="status">
              <button type="button" title={t('Count words')} onClick={() => setAsk({ kind: 'words' })}>{tally.total.toLocaleString(lang)}{goal > 0 ? ` / ${goal.toLocaleString(lang)}` : ''} {t(tally.total === 1 && !goal ? 'word' : 'words')}</button>
              {mac && grammar.lang && <button type="button" title={t('Grammar check')} onClick={openGrammar}>{t(grammar.lang.startsWith('de') ? 'German' : 'English')}</button>}
              <span className="grow" />
              <span role="status">{pending ? `${t('Saving')}…` : t('Saved')}</span>
              {mode === 'code' && !small && <button type="button" onClick={() => setView('both')}>{t('Show PDF')}</button>}
            </footer>
          )}
        </section>
        {!small && (fresh ? mode === 'both' : mode !== 'preview') && (
          <Splitter label={t('Move the divider')} value={dims[splitKey] * 100} onMove={mode === 'both' ? move(splitKey) : () => {}}>
            {mode === 'both' && file && !file.data && (
              <div className="sync">
                <button type="button" aria-label={t('Show this place in the preview')} title={t('Show this place in the preview')} onClick={() => preview.current?.show(current, code.current?.line() ?? 1)}><Icon name="right" size={18} /></button>
                <button type="button" aria-label={t('Show this place in the code')} title={t('Show this place in the code')} onClick={() => { const p = preview.current?.where(); if (p) goto(p.file, p.line) }}><Icon name="left" size={18} /></button>
              </div>
            )}
          </Splitter>
        )}
        <Preview api={preview} result={result} notes={all.length} busy={!real && dims.auto && stale}
          real={mac && { on: real, built: made, running: step ? progress(step, lang === 'de') : '', onSwitch: (on) => setDims({ ...dims, real: on }), onCancel: stop }}
          auto={dims.auto} grow={mode === 'both' ? 1 - dims[splitKey] : 1} fresh={fresh} here={here} layouts={small ? [] : layouts} wrong={errors}
          onAuto={(auto) => setDims({ ...dims, auto })} onCompile={() => void compile()} onNotes={() => setShowNotes(!showNotes)} onPdf={() => void print()} onZip={zip} onGoto={goto}>
          {real && made?.wrong && !step && !broke && !showNotes && <button type="button" className="flawed" onClick={() => setShowNotes(true)}><WarningIcon size={18} /><span role="status">{errors ? t(errors === 1 ? 'Created with 1 mistake' : 'Created with $ mistakes').replace('$', String(errors)) : t('This PDF contains mistakes')}</span><b>{t('Show')}</b></button>}
          {showNotes && (
            <div className="notes">
              <div className="notes-head">{all.length ? broke ? `${t('No PDF could be made from this text')} (${all.length})` : errors ? t(errors === 1 ? 'Created with 1 mistake' : 'Created with $ mistakes').replace('$', String(errors)) : `${t('Notes')} (${all.length})` : <><CheckCircleIcon size={16} /> {t('No problems found')}</>}
                <button type="button" className="icon-button" aria-label={t('Close')} onClick={() => setShowNotes(false)}><Icon name="close" size={18} /></button></div>
              <ul>{all.map((n, i) => <li key={i} data-error={n.error || undefined}><button type="button" title={n.raw} onClick={() => goto(n.file, Math.max(1, n.line), n.spot)}><b>{n.file}{n.line > 0 && `, ${t('Line')} ${n.line}`}</b> {n.msg}</button></li>)}</ul>
              {errors > 0 && !broke && <p>{t('LaTeX went on after the mistakes. Something can be missing or look wrong in the PDF.')}</p>}
              {made && broke && <p>{t('Below is the last PDF that worked.')}</p>}
            </div>
          )}
        </Preview>
      </div>
      {ask?.kind === 'title' && <AskDialog title={t('Rename')} label={t('Project name')} value={project.title} ok={t('Save')} onClose={() => setAsk(null)} onOk={(title) => patchProjects([project.id], () => ({ title }))} />}
      {ask?.kind === 'new' && <AskDialog title={t('New file')} label={t('File name')} value="chapter.tex" ok={t('Create')} check={(v) => taken(v)} onClose={() => setAsk(null)}
        onOk={(v) => { const name = goodName(/\.\w+$/.test(v) ? v : `${v}.tex`); if (!taken(name)) setFiles((f) => [...f, { name, content: '' }]); show(name); if (small) setView('code') }} />}
      {ask?.kind === 'name' && <AskDialog title={t('Rename')} label={t('File name')} value={ask.file} ok={t('Save')} check={(v) => taken(v, ask.file)} onClose={() => setAsk(null)}
        onOk={(v) => { const name = goodName(v); if (name === ask.file) return; past.set(name, trace(ask.file)); past.delete(ask.file); setFiles((all) => all.map((f) => (f.name === ask.file ? { ...f, name } : f))); setTabs((all) => all.map((x) => (x === ask.file ? name : x))); if (current === ask.file) setCurrent(name) }} />}
      {ask?.kind === 'delete' && (
        <Dialog title={t('Delete file?')} onClose={() => setAsk(null)} onSubmit={() => { drop(ask.file); setAsk(null) }}
          actions={<><button type="button" className="button plain" autoFocus onClick={() => setAsk(null)}>{t('Cancel')}</button><button className="button danger">{t('Delete')}</button></>}>
          <ul className="names"><li>{ask.file}</li></ul>
          <p>{t('This can’t be undone.')}</p>
        </Dialog>
      )}
      {ask?.kind === 'replace' && (
        <Dialog title={t(ask.files.length === 1 ? 'Replace file?' : 'Replace files?')} onClose={() => setAsk(null)} onSubmit={() => { put(ask.files); setAsk(null) }}
          actions={<><button type="button" className="button plain" autoFocus onClick={() => setAsk(null)}>{t('Cancel')}</button><button className="button danger">{t('Replace')}</button></>}>
          <ul className="names">{ask.files.map((f) => <li key={f.name}>{f.name}</li>)}</ul>
          <p>{t(ask.files.length === 1 ? 'A file with this name already exists. Its content will be replaced by the uploaded file.' : 'Files with these names already exist. Their content will be replaced by the uploaded files.')}</p>
        </Dialog>
      )}
      {ask?.kind === 'flawed' && (
        <Dialog title={t('This PDF contains mistakes')} onClose={() => setAsk(null)} onSubmit={() => { setAsk(null); void mac?.savePdf(project.id, 'new') }}
          actions={<><button type="button" className="button plain" autoFocus onClick={() => { setAsk(null); setShowNotes(true) }}>{t('Show mistakes')}</button>{ask.good && <button type="button" className="button plain" onClick={() => { setAsk(null); void mac?.savePdf(project.id, 'good') }}>{t('Save the last one without mistakes')}</button>}<button className="button">{t('Save anyway')}</button></>}>
          <p>{t('LaTeX went on after the mistakes. Something can be missing or look wrong in the PDF.')}</p>
          {ask.good && <p>{t('The last PDF without mistakes is older than your text.')}</p>}
        </Dialog>
      )}
      {ask?.kind === 'pictures' && (
        <Dialog title={t('Picture not added')} onClose={() => setAsk(null)} actions={<button className="button" autoFocus>OK</button>}>
          <ul className="names">{ask.files.map((n, i) => <li key={i}>{n}</li>)}</ul>
          <p>{t('This picture can not be read or is larger than 50 MB. PNG, JPEG, PDF, GIF, WebP and SVG work.')}</p>
        </Dialog>
      )}
      {ask?.kind === 'find' && (
        <Finder hint={t('Find a file, command or text')} commands={commands()} onAll={small ? undefined : (q) => { setQuery(q); setSide('search') }} onClose={() => setAsk(null)}
          things={sorted.map((f) => ({ group: t('Files'), label: f.name, run: () => { show(f.name); setJump(null); if (mode === 'preview' || small) setView(small ? 'code' : 'both') } }))}
          text={(q, most) => linesWith(project.files, q, most).map((l) => ({ group: t('Text'), label: l.text, more: `${l.file}, ${l.line}`, run: () => goto(l.file, l.line) }))} />
      )}
      {ask?.kind === 'about' && <About onClose={() => setAsk(null)} />}
      {ask?.kind === 'history' && mac && <Suspense><History project={project} onRestore={bringBack} onClose={() => setAsk(null)} /></Suspense>}
      {reveal.node}
      {ask?.kind === 'move' && <MoveProject project={project} onClose={() => setAsk(null)} />}
      {ask?.kind === 'words' && <Words count={tally} goal={goal} onGoal={setGoal} onGoto={goto} onClose={() => setAsk(null)} />}
      {ask?.kind === 'grammar' && <Dialog title={t('Grammar check')} onClose={() => setAsk(null)} actions={<button className="button">OK</button>}><GrammarPanel g={grammar} tex={tex} onOpen={openFound} /></Dialog>}
      {ask?.kind === 'git' && <Dialog title="Git" onClose={() => setAsk(null)} actions={<button className="button">OK</button>}>{gitBody}</Dialog>}
      {ask?.kind === 'comments' && <Dialog title={t('Comments')} onClose={() => setAsk(null)} actions={<button type="button" className="button" onClick={() => setAsk(null)}>OK</button>}>{commentsBody}</Dialog>}
      {ask?.kind === 'zip' && <ZipDialog list={[project]} onClose={() => setAsk(null)} onTake={(_, f) => bringBack([f])} onOk={(along, list) => void downloadZip(project.title, list, along)} />}
      {ask?.kind === 'source' && <EditSource files={project.files} library={library} name={ask.file} entry={ask.entry} before={ask.before} onClose={() => setAsk(null)} onSave={(was, next) => saveSource(ask.file, was, next)}
        onNew={(source) => { if (project.files.some((f) => f.name === ask.file)) addSource(ask.file, source); else put([{ name: ask.file, content: `${source}\n` }]) }} />}
      {ask?.kind === 'zotero' && mac && <Suspense><FromZotero {...zotero(ask.file)} /></Suspense>}
      {ask?.kind === 'compare' && mac && <Suspense><WithZotero {...zotero(ask.file)} /></Suspense>}
      {ask?.kind === 'shelves' && <ChooseShelves project={project} files={() => latest().files} onFile={(f) => bringBack([f])} onClose={() => setAsk(null)} />}
      {ask?.kind === 'connect' && <Connect project={project} list={beyond} onClose={() => setAsk(null)} />}
      {ask?.kind === 'lookup' && mac && <Lookup targets={targets()} at={uses?.length === 1 ? uses[0].id : undefined} onAdd={addSource} onClose={() => setAsk(null)} />}
      {ask?.kind === 'settings' && (
        <Dialog title={t('Settings')} onClose={() => setAsk(null)} actions={<button className="button">OK</button>}>
          <div className="setting"><span>{t('Theme')}</span><ThemeSwitch name="editor-theme" key={theme} /></div>
          <LookSetting />
          <div className="setting"><span>{t('Auto compile')}</span><input type="checkbox" checked={dims.auto} aria-label={t('Auto compile')} onChange={(e) => setDims({ ...dims, auto: e.target.checked })} /></div>
          <LanguageSetting />
          {mac && <>
            <label className="setting"><span>{t('Indentation of the code')}</span><select value={dims.indent} onChange={(e) => setDims({ ...dims, indent: INDENTS.find((x) => String(x) === e.target.value)! })}>{INDENTS.map((x) => <option key={x} value={x}>{x === 'tab' ? t('Tab') : `${x} ${t('spaces')}`}</option>)}</select></label>
            <label className="setting"><span>{t('Break long lines')}</span><select value={dims.wrap} onChange={(e) => setDims({ ...dims, wrap: WRAPS.find((x) => String(x) === e.target.value)! })}>{WRAPS.map((x) => <option key={x} value={x}>{x ? `${x} ${t('characters')}` : t('Off')}</option>)}</select></label>
            <label className="setting"><span>{t('Format code when saving or creating the PDF')}</span><input type="checkbox" checked={dims.tidy} onChange={(e) => setDims({ ...dims, tidy: e.target.checked })} /></label>
          </>}
          {mac && <DefaultPlace />}
          {mac && <GrammarSettings g={grammar} />}
        </Dialog>
      )}
      {ask?.kind === 'keys' && (
        <Dialog title={t('Keyboard shortcuts')} onClose={() => setAsk(null)} actions={<button className="button" autoFocus>OK</button>}>
          <dl className="keys">
            {[['Recompile', 'S'], ['Bold', 'B'], ['Italic', 'I'], ['Undo', 'Z'], ['Find and replace', 'F'], ['Comment', '⇧ M'], ...(mac ? [['Format code', '⇧ I']] : []), ...(fresh ? [['Find a file, command or text', 'K']] : [])].map(([l, key]) => <div key={key}><dt>{t(l)}</dt><dd><kbd>{/Mac|iP/.test(navigator.platform) ? '⌘' : mac && !fresh ? 'Ctrl' : t('Ctrl')}</kbd> <kbd>{key}</kbd></dd></div>)}
          </dl>
          <p className="hint">{t('Double-click a paragraph in the preview to jump to its place in the code.')}</p>
        </Dialog>
      )}
    </div>
  )
}
