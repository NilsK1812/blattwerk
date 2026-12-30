/** The connection to the app. In a normal browser `mac` is undefined and nothing here does anything. */
import { useEffect, useRef } from 'react'
import type { Data, FileEntry, Prefs } from './store'
import type { Id, Looked } from './latex/lookup'
import type { Said, Wish } from './latex/zotero'
import type { Patch } from './sync'
import type { Style } from './latex/format'
import type { Found, Lang } from './latex/prose'
import type { Built, Compiled, Step } from './tex'

/**
 * denied: no access to the folder. full: no space. trash: could not be put in the Trash. unread: some files could not be read.
 * away: a chosen folder is not there. locked: it can not be written to. cloud: some files are still in iCloud.
 */
export type Problem = 'denied' | 'full' | 'trash' | 'unread' | 'away' | 'locked' | 'cloud' | 'other'
/** Why something could not be done with a folder. */
export type No = Problem | 'system' | 'home' | 'drive' | 'nested' | 'taken' | 'missing' | 'readonly' | 'same' | 'special' | 'changed' | 'stopped'
/** A folder the person has chosen in the window of macOS. The page gets a key for it and its name to show, but can never name a folder itself. */
export interface Spot { into?: string; label: string; no?: No }
/** What the disk holds, as the difference to what this side expected. */
export interface Outcome { patch: Patch; problem?: Problem }
/** `id`: the project it was about. `left`: where the original still is, because it could not be put in the Trash. */
export interface Placed extends Outcome { id?: string; no?: No; left?: string; git?: GitNo }
/** One file of an earlier state. `left`: too large to be kept. */
export interface OldFile { name: string; hash: string; size: number; left?: boolean }
export interface Version { id: string; at: number; why: 'auto' | 'before' | 'format' | 'named'; name?: string; files: OldFile[] }
/** All kept states of a project, newest first, and what it holds now. `trouble`: the last one could not be kept, or one can not be read. */
export interface History { versions: Version[]; now: OldFile[]; size: number; trouble: boolean }
/** The grammar check. `done` and `total` count bytes of the download. `wrong`: something came in that is not what Blattwerk knows. */
export interface GrammarState { state: 'none' | 'loading' | 'ready' | 'unsupported'; done: number; total: number; java: number; version: string; no?: 'offline' | 'wrong' | 'full' | 'other' }
/** Why Git could not do something, see git.rs. `what`: the name of a file or a setting, never an address. */
export interface GitNo { kind: string; what?: string }
export interface GitChange { name: string; state: 'new' | 'gone' | 'changed'; plus?: number; minus?: number }
export interface GitSaved { id: string; at: number; name: string; who: string }
/** A state among all of them. `from`: the states it was made of. `there`: it is known to be on GitHub. `files`: some of what has changed, only when something is searched for. */
export interface GitPast extends GitSaved { from: string[]; there: boolean; files?: GitChange[] }
/** `ends`: what the next page has to ask with. `tips`: the branches and their newest states. `all`: how many states there are, of those searched for. */
export interface GitPage { ends: string[]; head: string | null; tips: { name: string; id: string; there: boolean }[]; remote: boolean; all: number; states: GitPast[] }
/** `found`: whether the project has Git of its own, lies in a larger folder that has it, or neither. `left`: files that are not saved, and why. `no`: why nothing can be changed right now. */
export interface GitState {
  found: 'none' | 'own' | 'above'; on: boolean; no: GitNo | null; changes: GitChange[]; left: { name: string; why: 'big' | 'filter' | 'link' }[]
  /** `near`: the newest state that is on GitHub in any branch. `branch`: also known while Git is off. */
  near: string | null; branch: string | null; names: string[] | null
  states: GitSaved[]; remote: string | null; ahead: number; behind: number; there: string | null; who: [string, string] | null; signs: boolean
}
/** A branch. `away`: it is open in another folder. `more`: states that are not in the current one; for that one itself, states that are not on GitHub. */
export interface GitBranch { name: string; id: string; at: number; note: string; who: string; now: boolean; away: boolean; more: number }
/** `far`: those that are only on GitHub, once the person has looked there. */
export interface GitBranches { all: GitBranch[]; far: GitBranch[] | null; remote: boolean }
/** What would go with a branch. `by`: another one that has all of it. `there`: GitHub has just said that it has all of it. `no`: why GitHub could not be asked. */
export interface GitLost { id: string; only: GitSaved[]; count: number; by: string | null; there: boolean; no: GitNo | null }
/** What an upload would send. `old`: files that only earlier states hold. `fresh`: the branch is new there. `news`: files of the app that never were there. */
export interface GitUpload { to: string; head: string; first: boolean; branch: string; fresh: boolean; news: string[]; count: number; files: string[]; old: string[]; who: string[]; signs: boolean }
/** A file both sides have changed. `null` stands for a side on which it is gone. */
export interface GitAsk { name: string; base: FileEntry | null; mine: FileEntry | null; theirs: FileEntry | null }
export interface GitNews { token: string; count: number; files: GitChange[]; asks: GitAsk[] }
export interface GitAnswer { name: string; pick: 'mine' | 'theirs' | 'both' | 'text'; text?: string }
/** Git of a project. Everything that does not work comes as a `GitNo`. */
export interface GitBridge {
  show(id: string): Promise<GitState>
  /** How many files have changed, for each project that uses Git. */
  counts(): Promise<Record<string, number>>
  on(id: string, on: boolean): Promise<void>
  name(id: string, name: string, mail: string): Promise<void>
  save(id: string, note: string): Promise<void>
  rows(id: string, state: string, now: boolean): Promise<GitChange[]>
  /** All states of all branches this computer knows, 200 at a time. */
  past(id: string, ends: string[], skip: number, find: string): Promise<GitPage>
  /** `before`: as it was one state earlier. */
  file(id: string, state: string, before: boolean, name: string): Promise<FileEntry>
  connect(id: string, url: string): Promise<void>
  plan(id: string): Promise<GitUpload>
  upload(id: string, head: string): Promise<void>
  /** Loads what is new and changes nothing yet. */
  fetch(id: string): Promise<GitNews>
  /** `other`: another branch here, or none for what was fetched. */
  take(id: string, token: string, answers: GitAnswer[], note: string, other?: string): Promise<Placed>
  /** `look`: asks GitHub first. */
  branches(id: string, look: boolean): Promise<GitBranches>
  begin(id: string, name: string): Promise<void>
  /** `far`: to one that is only on GitHub so far. */
  switch(id: string, name: string, far: boolean): Promise<Placed>
  rename(id: string, from: string, to: string): Promise<void>
  lost(id: string, name: string): Promise<GitLost>
  drop(id: string, name: string, state: string): Promise<void>
  /** What another branch would bring into this one. Changes nothing yet. */
  compare(id: string, other: string): Promise<GitNews>
  stop(): Promise<void>
}
export interface Bridge {
  git: GitBridge
  load(): Promise<{ data: Data; prefs: Partial<Prefs>; problem?: Problem }>
  /** Looks for changes other programs made in the projects folder. */
  scan(): Promise<Outcome>
  save(patch: Patch): Promise<Outcome>
  prefs(prefs: Prefs): Promise<void>
  /** What only the app itself can do. It knows no other names. */
  menu(name: 'zoomIn' | 'zoomOut' | 'zoomReset' | 'fullscreen' | 'minimize' | 'licenses' | 'quit' | 'cut' | 'copy' | 'paste'): Promise<void>
  /** Typesets a project with real LaTeX. Only the project and the name of its main file can be given. */
  compile(id: string, main: string): Promise<Compiled>
  cancel(): Promise<void>
  /** Hands a text to tex-fmt and gives back its answer as it is. What of it is used is decided in latex/format.ts. */
  format(text: string, style: Style): Promise<string>
  grammarState(): Promise<GrammarState>
  /** Downloads LanguageTool and Java. How it goes comes through `onGrammar`. */
  setupGrammar(): Promise<void>
  stopSetup(): Promise<void>
  removeGrammar(): Promise<void>
  /** Ends the program and frees its memory. The next text starts it again. */
  restGrammar(): Promise<void>
  /** Has LanguageTool read one text on this Mac. `keep`: the languages that shall stay in its memory. */
  checkText(lang: Lang, text: string, keep: Lang[]): Promise<Found[]>
  onGrammar(run: (s: GrammarState) => void): () => void
  /** Tells the menu bar whether the open file can be formatted. */
  formattable(on: boolean): Promise<void>
  /** Only its pages, for the overview. Nothing if there is none. */
  pages(id: string): Promise<Uint8Array | null>
  /** The last PDF of a project that worked. */
  lastPdf(id: string, main: string): Promise<Built | null>
  /** Asks where to save that PDF. `old` says that it no longer fits the text; then the person is asked first. `good` is the last one without mistakes. */
  savePdf(id: string, which: 'new' | 'old' | 'good'): Promise<void>
  versions(id: string): Promise<History>
  versionFiles(id: string, version: string, names?: string[]): Promise<FileEntry[]>
  /** Keeps the current state: under a name, or without one as the state before something is restored or formatted. */
  addVersion(id: string, name: string | null, why?: 'format'): Promise<string>
  nameVersion(id: string, version: string, name: string): Promise<void>
  dropVersion(id: string, version: string): Promise<void>
  /** Asks public catalogues about one DOI or ISBN. Nothing but the number leaves this Mac. */
  lookup(id: Id): Promise<Looked>
  /** Reads from the Zotero on this computer. What went wrong comes as one word, see src/Zotero.tsx. */
  zotero(wish: Wish): Promise<Said>
  /** Asks for a folder. `null`: the person has changed their mind. */
  pick(what: 'project' | 'place', id?: string): Promise<Spot | null>
  /** Where new projects go. `own`: chosen by the person. `away`: that one is not there, so the usual one is taken. */
  where(): Promise<{ label: string; own: boolean; away: boolean }>
  /** Sets where new projects go; `null` stands for the usual folder. */
  setBase(into: string | null): Promise<Placed>
  /** Takes a folder into the list as it is. */
  openFolder(into: string): Promise<Placed>
  move(id: string, into: string): Promise<Placed>
  stopMove(): Promise<void>
  locate(id: string, into: string): Promise<Placed>
  /** Takes projects out of the list. Their files stay. */
  leave(ids: string[]): Promise<Placed>
  /** Shows a project in the Finder. The answer says whether it was there. */
  reveal(id: string): Promise<boolean>
  onMove(run: (done: number) => void): () => void
  onStep(run: (id: string, step: Step) => void): () => void
  onChange(run: () => void): void
  /** Runs before the window closes; the answer says whether everything is stored. */
  onFlush(run: () => Promise<boolean>): void
}
export const mac: Bridge | undefined = (globalThis as { blattwerk?: Bridge }).blattwerk

/** Outside of the Mac the new interface has all menus in the page. */
export const barless = !!mac && !/^mac/i.test(navigator.platform)

/** The keys of the menus, by the names of their commands. A check in window.rs compares them with the real ones; bold and italic belong to the text itself, cut, copy and paste to the system. */
const KEYS = { settings: ',', new: 'N', newFile: 'Shift+N', upload: 'O', openFolder: 'Shift+O', pdf: 'P', finder: 'Shift+R', undo: 'Z', redo: 'Shift+Z', find: 'F', searchAll: 'Shift+F', palette: 'K', format: 'Shift+I', comment: 'Shift+M', compile: 'S', zoomReset: '0', zoomIn: '=', zoomOut: '-', bold: 'B', italic: 'I', cut: 'X', copy: 'C', paste: 'V' }
/** The same as it is written on the keyboard. */
export const keyName = (t: (s: string) => string, name: keyof typeof KEYS) => {
  const k = KEYS[name].replace('=', '+')
  return /Mac|iP/.test(navigator.platform) ? `⌘${k}` : `${t('Ctrl')}+${k.replace('Shift', t('Shift'))}`
}

// ---- Commands from the menu bar
/** Does the same as the menu bar. */
export const command = (name: string) => dispatchEvent(new CustomEvent('menu-command', { detail: name }))
const handlers = new Map<string, () => void>()
/** These live on the overview; from inside a project the app goes there first. */
const HOME = ['new', 'openFolder', 'export', 'restore']
let waiting = ''
if (mac) addEventListener('menu-command', (e) => {
  const name = (e as CustomEvent<string>).detail
  const el = document.activeElement
  if ((name === 'undo' || name === 'redo') && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) { document.execCommand(name); return }
  if (document.querySelector('dialog[open]')) return
  const run = handlers.get(name)
  if (name === 'help') location.hash = '#/help'
  else if (run) run()
  else if (HOME.includes(name)) { waiting = name; location.hash = '#/' }
})
export function useCommand(name: string, run: () => void) {
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    if (!mac) return
    const f = () => latest.current()
    handlers.set(name, f)
    if (waiting === name) { waiting = ''; f() }
    return () => { if (handlers.get(name) === f) handlers.delete(name) }
  }, [name])
}
