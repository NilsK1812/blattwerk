import { useSyncExternalStore } from 'react'
import { createStore } from 'idb-keyval'
import { seed } from './seed'
import { apply, diff, follow, freeName, isEmpty, share, type Patch } from './sync'
import { tidied } from './collections'
import { mac, type Outcome, type Placed, type Problem } from './mac'
import { tidy } from './names'
import { followUndo, forgetSteps } from './links'
import { carry, forgetDrafts } from './remarks'

export interface FileEntry {
  name: string
  content: string
  /** data: URL for pictures and other binary files */
  data?: string
}
export interface Project {
  id: string
  title: string
  created: number
  modified: number
  archived?: boolean
  trashed?: boolean
  tags: string[]
  /** The collections of the library it uses. Not there: nothing was chosen yet. Empty: none, on purpose. */
  shelves?: string[]
  /** Cited sources from other collections that nobody has to be told about any more. */
  quiet?: string[]
  files: FileEntry[]
  /** Only in the app, and only told by it. `place`: where the folder is, if not where new ones go. `away`: it can not be reached. */
  place?: string
  away?: boolean
  /** For a new project: the key of a folder the person has chosen. */
  into?: string
}
export interface Tag { id: string; name: string; color: string }
/** `keys`: those of its sources in the library. */
export interface Collection { id: string; name: string; keys: string[] }
export interface Data { projects: Project[]; tags: Tag[]; library: string; collections: Collection[] }
export type Theme = 'light' | 'system' | 'dark'
export interface Prefs {
  lang: 'en' | 'de'
  theme: Theme
  look: 'classic' | 'new'
  name: string
  mail: string
}

const KEY = 'blattwerk-data'
const STATE = 'blattwerk-state'
const PREFS = 'blattwerk-prefs'
/** Changes a closing tab could not store in time, one entry per tab. */
const JOURNAL = 'blattwerk-unsaved-'
export const uid = () => crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)

let data: Data = { projects: [], tags: [], library: '', collections: [] }
/** What the browser's storage held when this tab last looked. The difference to `data` still has to be saved. */
let base = data
let rev = ''
/** The language is that of the system, until the person chooses one. */
let prefs: Prefs = { lang: /^de\b/i.test(globalThis.navigator?.language ?? '') ? 'de' : 'en', theme: 'dark', look: 'classic', name: 'Your name', mail: 'name@example.com' }
let failed: '' | 'browser' | Problem = ''
let pending = false
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const subscribe = (f: () => void) => {
  subs.add(f)
  return () => { subs.delete(f) }
}

/** Whatever changes the files, the comments stay at their places. `loose`: the text was not written here. `turned`: this project went to another branch, and there everything counts as it is saved. */
const keep = (from: Data, to: Data, loose = false, turned?: string): Data => {
  const old = new Map(from.projects.map((p) => [p.id, p]))
  let same = true
  const projects = to.projects.map((p) => { const o = old.get(p.id), files = o && o !== p && p.id !== turned ? carry(p.id, o.files, followUndo(p.id, o.files, p.files), loose) : p.files; if (files === p.files) return p; same = false; return { ...p, files } })
  return same ? to : { ...to, projects }
}

/** `seen` lists the latest saves, so that no change is ever applied twice. */
interface State { rev: string; seen: string[] }
interface Step { id: string; patch: Patch }
const db = createStore('keyval-store', 'keyval')
const channel = mac || typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('blattwerk')

/** Version 1.0 did not know collections. */
const whole = (d?: Data): Data | undefined => d && (d.collections ? d : { ...d, collections: [] })
/** Reads and writes in one go: while this runs, no other tab gets in between. */
const change = (work: (stored: () => Promise<Data | undefined>, state: State) => Promise<{ data: Data; id: string; seen?: string[] } | null>, quick?: (state: State) => { data: Data; id: string } | null) =>
  db('readwrite', (s) => new Promise<{ data: Data; rev: string } | null>((ok, no) => {
    const tx = s.transaction
    let out: { data: Data; rev: string } | null = null
    tx.oncomplete = () => ok(out)
    tx.onerror = tx.onabort = () => no(tx.error)
    const stored = () => new Promise<Data | undefined>((r) => { const q = s.get(KEY); q.onsuccess = () => r(whole(q.result)) })
    const q = s.get(STATE)
    q.onsuccess = async () => {
      const state: State = q.result ?? { rev: '', seen: [] }
      try {
        const next = quick?.(state) ?? (await work(stored, state))
        if (!next) return
        out = { data: next.data, rev: next.id }
        s.put(next.data, KEY)
        s.put({ rev: next.id, seen: [...state.seen, ...((next as { seen?: string[] }).seen ?? [next.id])].slice(-200) } satisfies State, STATE)
      } catch { tx.abort() }
    }
  }))

function journals() {
  const found: { key: string; steps: Step[] }[] = []
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(JOURNAL)) {
      try { found.push({ key, steps: JSON.parse(localStorage.getItem(key)!) }) } catch { localStorage.removeItem(key) }
    }
  } catch { /* storage is off */ }
  return found
}
/** Brings in what closed tabs left behind, and fills an empty storage with the first projects. */
async function recover() {
  const left = journals()
  const got = await change(async (stored, state) => {
    const old = await stored(), steps = left.flatMap((j) => j.steps).filter((x) => !state.seen.includes(x.id))
    return old && !steps.length ? null : { data: steps.reduce((d, x) => apply(d, x.patch), old ?? seed()), id: uid(), seen: steps.map((x) => x.id) }
  })
  left.forEach((j) => localStorage.removeItem(j.key))
  if (got) channel?.postMessage(got.rev)
}
const look = () => db('readonly', (s) => new Promise<{ data?: Data; rev: string }>((ok, no) => {
  const a = s.get(STATE), b = s.get(KEY)
  s.transaction.oncomplete = () => ok({ data: whole(b.result), rev: (a.result as State | undefined)?.rev ?? '' })
  s.transaction.onerror = s.transaction.onabort = () => no(s.transaction.error)
}))

function readPrefs() {
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(PREFS) ?? '{}') } } catch { /* storage is off */ }
}
export async function load() {
  if (mac) return loadMac(mac)
  readPrefs()
  try {
    await recover()
    const got = await look()
    data = got.data ?? seed()
    rev = got.rev
  } catch { data = seed(); failed = 'browser' }
  base = data
  update(tidied)
}

// Saving, fetching and recovering run one after the other.
let turn: Promise<unknown> = Promise.resolve()
const queue = (job: () => Promise<unknown>) => { turn = turn.then(job).catch(() => {}) }

let timer = 0
let nextId = uid()
let running: { from: Data; to: Data; id: string } | null = null
async function save() {
  if (mac) return saveMac(mac)
  clearTimeout(timer)
  timer = 0
  if (data === base) { if (pending) { pending = false; emit() } return }
  const from = base, to = data, id = nextId
  nextId = uid()
  running = { from, to, id }
  try {
    const got = await change(
      async (stored, state) => {
        const theirs = await stored()
        return theirs && state.seen.includes(id) ? null : { data: theirs ? apply(theirs, diff(from, to)) : to, id }
      },
      (state) => (state.rev === rev ? { data: to, id } : null),
    )
    running = null
    failed = ''
    if (!got) { await fetchNew(); return }
    rev = got.rev
    if (got.data === to) base = to
    else {
      // Another tab had saved in the meantime: its changes come in, and what was typed since stays on top.
      const mine = data === to ? null : diff(to, data)
      base = share(data, got.data)
      data = keep(data, mine ? share(data, apply(base, mine)) : base, true)
    }
    pending = data !== base
    if (pending && !timer) timer = window.setTimeout(() => queue(save), 250)
    channel?.postMessage(rev)
  } catch {
    running = null
    failed = 'browser'
  }
  emit()
}
/** Takes over what another tab has saved. */
async function fetchNew() {
  const got = await look()
  if (!got.data || got.rev === rev) return
  const mine = data === base ? null : diff(base, data)
  base = share(data, got.data)
  rev = got.rev
  data = keep(data, mine ? share(data, apply(base, mine)) : base, true)
  if (data !== base && !mine) update((d) => ({ ...d }))
  emit()
}
channel?.addEventListener('message', () => queue(fetchNew))

// ---- The app: real files instead of the browser's storage
export interface Held { id: string; name: string; theirs: FileEntry | null }
/** Files that were changed here and by another program. They are not written until the person has decided. */
let held: Held[] = []
const fileIn = (d: Data, id: string, name: string) => d.projects.find((p) => p.id === id)?.files.find((f) => f.name === name)
async function loadMac(m: NonNullable<typeof mac>) {
  const got = await m.load()
  prefs = { ...prefs, ...got.prefs }
  data = base = got.data
  failed = got.problem ?? ''
  update(tidied)
  m.onChange(() => queue(async () => { const from = base; settle(await m.scan(), from, from) }))
  m.onFlush(async () => {
    queue(save)
    await turn
    return !held.length && (data === base || isEmpty(diff(base, data)))
  })
}
async function saveMac(m: NonNullable<typeof mac>) {
  clearTimeout(timer)
  timer = 0
  const known = new Map(base.projects.map((p) => [p.id, p])), neat = data.projects.map((p) => { const files = p === known.get(p.id) ? p.files : tidy(p.files); return files === p.files ? p : { ...p, files } })
  if (neat.some((p, i) => p !== data.projects[i])) data = keep(data, { ...data, projects: neat })
  const from = base, to: Data = !held.length ? data : {
    ...data, projects: data.projects.map((p) => {
      const mine = held.filter((h) => h.id === p.id)
      return mine.length ? { ...p, files: p.files.flatMap((f) => { const h = mine.find((x) => x.name === f.name); return !h ? [f] : h.theirs ? [h.theirs] : [] }) } : p
    }),
  }
  const patch = diff(from, to)
  if (isEmpty(patch) && !failed) { if (pending !== held.length > 0) { pending = held.length > 0; emit() } return }
  try { settle(await m.save(patch), from, to) } catch { settle({ patch: diff(to, from), problem: 'other' }, from, to) }
}
/** `expected` is what the disk should hold now; the answer says where it holds something else. */
function settle({ patch, problem }: Outcome, from: Data, expected: Data, turned?: string) {
  const next = follow(data, from, patch)
  base = isEmpty(patch) ? expected : apply(expected, patch)
  data = isEmpty(patch) ? data : keep(data, share(data, next.data), true, turned)
  if (data !== base && isEmpty(diff(base, data))) base = data
  const all = [...held.filter((h) => !next.held.some((x) => x.id === h.id && x.name === h.name)), ...next.held].map((h) => ({ id: h.id, name: h.name, theirs: fileIn(base, h.id, h.name) ?? null }))
  const still = all.filter((h) => { const mine = fileIn(data, h.id, h.name); return mine && !(h.theirs && h.theirs.content === mine.content && h.theirs.data === mine.data) })
  if (still.length || held.length) held = still
  failed = problem ?? ''
  pending = data !== base
  // Try again on its own, for example once there is space on the disk.
  if (pending && problem && !timer) timer = window.setTimeout(() => queue(save), 5000)
  else if (pending && !timer && !isEmpty(patch)) timer = window.setTimeout(() => queue(save), 250)
  emit()
}
export function decide(h: Held, choice: 'mine' | 'theirs' | 'both') {
  const mine = fileIn(data, h.id, h.name)
  held = held.filter((x) => x !== h)
  if (choice !== 'mine') patchProjects([h.id], (p) => {
    const files = p.files.flatMap((f) => (f.name !== h.name ? [f] : h.theirs ? [h.theirs] : []))
    return { files: choice === 'both' && mine ? [...files, { ...mine, name: freeName(h.name, new Set(p.files.map((f) => f.name))) }] : files }
  })
  else update((d) => ({ ...d }))
}
/** Has the app do something with folders and takes over what came of it. Everything typed so far is stored first. `turned`: see `keep`. */
export const onDisk = (run: () => Promise<Placed>, turned?: string) => new Promise<Placed>((ok) => {
  queue(save)
  queue(async () => {
    const from = base, got = await run().catch((): Placed => ({ patch: diff(from, from), no: 'other' }))
    settle(got, from, from, turned)
    ok(got)
  })
})
/** Waits until everything typed so far is on the disk. */
export const settled = async () => { queue(save); await turn }
/** Is anything typed that the disk does not have, for example because of a question that is still open? */
export const isPending = () => pending
export const useHeld = () => useSyncExternalStore(subscribe, () => held)

/** Counts how often a project went to another branch. What belonged to the one before, such as steps to undo and the PDF, no longer counts then. */
const turns = new Map<string, number>()
export const turnOf = (id: string) => turns.get(id) ?? 0
export const useTurn = (id: string) => useSyncExternalStore(subscribe, () => turnOf(id))
export const turnOver = (id: string) => { turns.set(id, turnOf(id) + 1); forgetSteps(id); emit() }

/** Unsaved changes as text. This is the only kind of storage that is sure to finish while a page closes. */
function unsaved(): Step[] {
  const steps: Step[] = [], last = running?.to ?? base
  if (running) steps.push({ id: running.id, patch: diff(running.from, running.to) })
  if (data !== last) steps.push({ id: nextId, patch: diff(last, data) })
  return steps
}
const tab = JOURNAL + uid()
if (!mac) {
  addEventListener('beforeunload', (e) => {
    const steps = unsaved()
    if (!steps.length) return
    // Only a trial: large pictures may not fit, and then the browser has to ask before it closes the page.
    try { localStorage.setItem(tab, JSON.stringify(steps)); localStorage.removeItem(tab) } catch { e.preventDefault() }
  })
  addEventListener('pagehide', () => {
    const steps = unsaved()
    if (!steps.length) return
    try { localStorage.setItem(tab, JSON.stringify(steps)) } catch { /* the save below is then the only chance */ }
    queue(save)
  })
  // A page the browser had put aside starts again from what is stored.
  addEventListener('pageshow', (e) => { if (e.persisted) location.reload() })
  document.addEventListener('visibilitychange', () => queue(document.visibilityState === 'hidden' ? save : fetchNew))
  addEventListener('storage', (e) => {
    if (e.key === PREFS) { readPrefs(); emit() }
    if (e.key?.startsWith(JOURNAL) && e.newValue) setTimeout(() => queue(async () => { await recover(); await fetchNew() }), 300)
  })
}

export function update(change: (d: Data) => Data, loose = false) {
  const next = keep(data, change(data), loose)
  if (next === data) return
  data = next
  pending = true
  if (!timer) timer = window.setTimeout(() => queue(save), 250)
  emit()
}
export function setPrefs(p: Partial<Prefs>) {
  if (!mac) readPrefs()
  prefs = { ...prefs, ...p }
  if (mac) void mac.prefs(prefs).catch(() => {})
  else try { localStorage.setItem(PREFS, JSON.stringify(prefs)) } catch { /* storage is off */ }
  emit()
}
export const getData = () => data
export const useData = () => useSyncExternalStore(subscribe, () => data)
export const usePrefs = () => useSyncExternalStore(subscribe, () => prefs)
export const useNew = () => usePrefs().look === 'new'
export const useStorageFailed = () => useSyncExternalStore(subscribe, () => failed)
export const usePending = () => useSyncExternalStore(subscribe, () => pending)

export const patchProjects = (ids: string[], p: (x: Project) => Partial<Project>, loose = false) =>
  update((d) => ({ ...d, projects: d.projects.map((x) => (ids.includes(x.id) ? { ...x, ...p(x) } : x)) }), loose)
export const dropProjects = (ids: string[]) => {
  update((d) => ({ ...d, projects: d.projects.filter((x) => !ids.includes(x.id)) }))
  forgetDrafts(ids)
}
/** `like`: a project whose choice of collections comes along. */
export function addProject(title: string, files: FileEntry[], into?: string, like?: Project) {
  const now = Date.now()
  const p: Project = { id: uid(), title, created: now, modified: now, tags: [], files, ...(into ? { into } : {}), ...(like?.shelves ? { shelves: like.shelves } : {}), ...(like?.quiet ? { quiet: like.quiet } : {}) }
  update((d) => ({ ...d, projects: [p, ...d.projects] }))
  return p.id
}
export { mainFile } from './latex/project'
