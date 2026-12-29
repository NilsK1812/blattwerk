/** The door between the page and the app, see src/mac.ts. What needs no rights stays here in TypeScript; Rust only touches files and starts LaTeX. */
import { failure, MAC, positions, warnings, WIN } from './texlog'
import { parseBib } from '../src/latex/bib'
import { fromCrossref, fromDatacite, fromDnb, fromOpenLibrary, readId, type Looked, type Source } from '../src/latex/lookup'
import { readAnswer } from '../src/latex/prose'
import type { Bridge, GitNo, GrammarState, History, No, Outcome, Placed, Problem } from '../src/mac'
import { goodName } from '../src/names'
import type { Data, FileEntry, Prefs, Project, Tag } from '../src/store'
import { apply, diff, type Patch } from '../src/sync'
import type { Built, Compiled, Kind, Step } from '../src/tex'

interface Made { state: Compiled['state']; kind?: Kind; said: string; log: string; sources: string; src: string }
const call = <T,>(name: string, args = {}): Promise<T> => (window as unknown as { __TAURI_INTERNALS__: { invoke(n: string, a: object): Promise<T> } }).__TAURI_INTERNALS__.invoke(name, args)

type Files = Record<string, FileEntry | null>
/** What Rust tells: the projects without their files, and only those files this side does not know yet. */
interface Told { projects: Omit<Project, 'files'>[]; files: Record<string, Files>; later: [string, string][]; wrote: [string, string][]; tags: Tag[]; library: string; problem?: Problem; id?: string; no?: No; left?: string }

/** The only copy of the projects. The page works with the very same texts, so they lie in the memory once. */
let data: Data = { projects: [], tags: [], library: '' }
function withFiles(files: FileEntry[], news: Files): FileEntry[] {
  const left = new Map(Object.entries(news)), out = files.flatMap((f) => { const x = left.get(f.name); left.delete(f.name); return x === undefined ? [f] : x ? [x] : [] })
  return [...out, ...[...left.values()].filter((f) => f !== null)]
}
/** Takes over what came of something. The answer says where that is not what the page expects. */
async function take(got: Told, expected = data, patch?: Patch): Promise<Placed> {
  for (const [id, name] of got.later) (got.files[id] ??= {})[name] = await call<FileEntry | null>('file', { id, name })
  // Earlier versions need what stood there before, and after a change from outside only this side still knows.
  for (const p of data.projects) if (got.files[p.id] && got.projects.some((x) => x.id === p.id)) {
    const names = new Set([...Object.keys(got.files[p.id]), ...got.wrote.filter(([id]) => id === p.id).map(([, name]) => name)])
    await call('was', { id: p.id, old: [...names].map((name) => [name, p.files.find((f) => f.name === name) ?? null]) }).catch(() => {})
  }
  const old = new Map([...(patch?.added ?? []), ...data.projects].map((p) => [p.id, p]))
  const projects = got.projects.map((p) => {
    const o = old.get(p.id), wrote = got.wrote.filter(([id]) => id === p.id).map(([, name]) => [name, patch?.changed.find((c) => c.id === p.id)?.files.find((f) => f.name === name)?.now ?? null] as const)
    let files = o?.files ?? []
    if (got.files[p.id]) files = withFiles(files, got.files[p.id])
    if (wrote.length) files = withFiles(files, Object.fromEntries(wrote))
    return { ...p, files }
  })
  data = { projects, tags: got.tags, library: got.library }
  return { patch: diff(expected, data), problem: got.problem, id: got.id, no: got.no, left: got.left }
}
async function save(patch: Patch): Promise<Outcome> {
  const expected = apply(data, patch)
  return take(await call<Told>('save', { patch: { ...patch, tags: patch.tags.length ? expected.tags : null, library: patch.library ? expected.library : null } }), expected, patch)
}
const placed = async (name: string, args = {}) => take(await call<Told>(name, args))

/** Sources from the app's library can be cited in every project: the ones a text mentions join its .bib file, but only in the copy LaTeX gets. */
function more(id: string): FileEntry | null {
  const files = data.projects.find((p) => p.id === id)?.files ?? [], texts = files.filter((f) => f.data === undefined && /\.(tex|sty|cls)$/i.test(f.name)).map((f) => f.content).join('\n')
  const named = /\\(?:addbibresource(?:\[[^\]]*\])?|bibliography)\s*\{\s*([^},]+)/.exec(texts)?.[1].trim()
  if (!data.library.trim() || !named) return null
  const name = /\.bib$/i.test(named) ? named : `${named}.bib`, own = files.find((f) => f.name === name)
  if (goodName(name) !== name || own?.data !== undefined) return null
  const have = new Set(files.filter((f) => /\.bib$/i.test(f.name)).flatMap((f) => parseBib(f.content).map((e) => e.key)))
  const found = parseBib(data.library).filter((e) => !have.has(e.key) && texts.includes(e.key)).map((e) => e.raw).join('\n\n')
  // Added below, so that line numbers stay right.
  return found || !own ? { name, content: `${own ? `${own.content}\n\n` : ''}${found}\n` } : null
}

async function built(id: string, main: string, src: string, fresh: boolean): Promise<Built> {
  const [pdf, zipped] = await Promise.all([call<ArrayBuffer>('made', { id, sync: false }), call<ArrayBuffer>('made', { id, sync: true }).catch(() => null)])
  const names = data.projects.find((p) => p.id === id)?.files.map((f) => f.name) ?? []
  const sync = zipped && await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'))).text().then((x) => positions(x, src, names), () => null)
  return { pdf: new Uint8Array(pdf), sync: sync ?? { files: [], pages: [] }, main, fresh }
}
async function compile(id: string, main: string): Promise<Compiled> {
  const texts = new Map(data.projects.find((p) => p.id === id)?.files.filter((f) => f.data === undefined).map((f) => [f.name, f.content]))
  const got = await call<Made>('compile', { id, main, more: more(id) })
  if (got.state === 'cancelled') return { state: 'cancelled', notes: [] }
  if (got.state === 'failed') return { state: 'failed', notes: [got.kind ? { file: main, line: 0, kind: got.kind, raw: got.said, error: true } : failure(got.said, texts, main)] }
  return { state: 'done', notes: warnings(got.said, got.log, got.sources, texts, main), built: await built(id, main, got.src, true) }
}

/** One after the other: the next catalogue is asked only when the one before did not know the number. */
async function lookup(typed: string): Promise<Looked> {
  const id = readId(typed)
  if (!id) throw new Error('bad request')
  const ask = (catalogue: string) => call<string | null>('ask', { catalogue, value: id.value }), json = async (c: string) => JSON.parse((await ask(c)) ?? 'null') as unknown
  const library = async () => fromOpenLibrary(await json('openlibrary'), id.value), dnb = async () => fromDnb((await ask('dnb')) ?? '', id.value)
  // Books from German-speaking countries are best known in Frankfurt.
  const order: (() => Promise<Source | null>)[] = id.kind === 'doi' ? [async () => fromCrossref(await json('crossref')), async () => fromDatacite(await json('datacite'))] : id.value.startsWith('9783') ? [dnb, library] : [library, dnb]
  let problem: Looked['problem'] = 'none'
  for (const next of order) try { const source = await next(); if (source) return { source } } catch (e) { problem = e === 'offline' || e === 'busy' ? e : 'other' }
  return { problem }
}

/** What Git does. Why it did not work comes as an error of its own kind. */
async function git<T>(name: string, args = {}): Promise<T> {
  const got = await call<{ ok: T } | { no: GitNo }>(`git_${name}`, args).catch((e): { no: GitNo } => ({ no: { kind: String(e) } }))
  if ('no' in got) throw got.no
  return got.ok
}
/** What changes files as well. If the current text could not be kept first, nothing has happened. */
const moved = async (name: string, args: object): Promise<Placed> => { const got = await call<[Told, { no?: GitNo }]>(`git_${name}`, { ...args }).catch(() => null); return got ? { ...await take(got[0]), git: got[1].no } : { patch: diff(data, data), git: { kind: 'history' } } }
const on = <T,>(name: string, run: (x: T) => void) => { const f = (e: Event) => run((e as CustomEvent<T>).detail); addEventListener(`blattwerk-${name}`, f); return () => removeEventListener(`blattwerk-${name}`, f) }
/** On Linux the menu bar hears its keys itself, unless the new interface has taken its place. */
let barless = false
const dressed = (prefs: Partial<Prefs>) => { barless = !MAC && prefs.look === 'new' }
const bridge: Bridge = {
  load: async () => {
    const [outcome, prefs] = await call<[Told, Partial<Prefs>]>('load')
    data = { projects: [], tags: [], library: '' }
    const { problem } = await take(outcome)
    dressed(prefs)
    return { data, prefs, problem }
  },
  scan: () => placed('scan'),
  prefs: (prefs) => call<void>('prefs', { prefs }).finally(() => dressed(prefs)),
  menu: (name) => call('menu', { name }),
  pick: (what, id) => call('pick', { what, id }),
  where: () => call('place_for_new'),
  setBase: (into) => placed('set_base', { into }),
  openFolder: (into) => placed('open_folder', { into }),
  locate: (id, into) => placed('locate', { id, into }),
  move: (id, into) => placed('shift', { id, into }),
  stopMove: () => call('stop_move'),
  leave: (ids) => placed('leave', { ids }),
  reveal: (id) => call('reveal', { id }),
  onMove: (run) => on<number>('moving', run),
  save, compile,
  cancel: () => call('cancel'),
  lastPdf: async (id, main) => { const l = await call<{ main: string; src: string; fresh: boolean } | null>('last', { id, main, more: more(id) }); return l && built(id, l.main, l.src, l.fresh) },
  pages: (id) => call<ArrayBuffer>('made', { id, sync: false }).then((x) => new Uint8Array(x), () => null),
  onStep: (run) => on<[string, Step]>('step', (x) => run(...x)),
  onChange: (run) => { on('change', run); addEventListener('focus', run) },
  onFlush: (run) => addEventListener('blattwerk-flush', () => { void run().catch(() => false).then((ok) => call('flushed', { ok })) }),
  format: (text, style) => call('tidy_text', { text, style }),
  grammarState: () => call('grammar_state'),
  setupGrammar: () => call('setup_grammar'),
  stopSetup: () => call('stop_setup'),
  removeGrammar: () => call('remove_grammar'),
  restGrammar: () => call('rest_grammar'),
  checkText: async (lang, text, keep) => readAnswer(await call<string>('check_text', { lang, text, keep })).found,
  onGrammar: (run) => on<GrammarState>('grammar', run),
  versions: (id) => call('versions', { id }),
  versionFiles: async (id, version, names) => {
    const v = (await call<History>('versions', { id })).versions.find((x) => x.id === version), out: FileEntry[] = []
    if (!v) throw new Error('unknown version')
    for (const f of v.files) if (!f.left && (names?.includes(f.name) ?? true)) out.push(await call('version_file', { id, version, name: f.name }))
    return out
  },
  addVersion: (id, name, why) => call('add_version', { id, name, why }),
  nameVersion: (id, version, name) => call('name_version', { id, version, name }),
  dropVersion: (id, version) => call('drop_version', { id, version }),
  lookup: (id) => lookup(id.value),
  zotero: (wish) => call('zotero', { wish }),
  git: {
    show: (id) => call('git_show', { id }),
    counts: () => call('git_counts'),
    on: (id, on) => git('on', { id, on }),
    name: (id, name, mail) => git('name', { id, name, mail }),
    save: (id, note) => git('save', { id, note }),
    rows: (id, state, now) => git('rows', { id, state, now }),
    past: (id, ends, skip, find) => git('past', { id, ends, skip, find }),
    file: (id, state, before, name) => git('file', { id, state, before, name }),
    connect: (id, url) => git('connect', { id, url }),
    plan: (id) => git('plan', { id }),
    upload: (id, head) => git('upload', { id, head }),
    fetch: (id) => git('fetch', { id }),
    take: (id, token, answers, note, other) => moved('take', { id, other: other ?? null, token, answers, note }),
    switch: (id, name, far) => moved('switch', { id, name, far }),
    branches: (id, look) => git('branches', { id, look }),
    begin: (id, name) => git('begin', { id, name }),
    rename: (id, from, to) => git('rename', { id, from, to }),
    lost: (id, name) => git('lost', { id, name }),
    drop: (id, name, state) => git('drop', { id, name, state }),
    compare: (id, other) => git('compare', { id, other }),
    stop: () => call('git_stop'),
  },
  formattable: (on) => call('formattable', { on }),
  savePdf: (id, old) => call('save_pdf', { id, old }),
}
Object.defineProperty(window, 'blattwerk', { value: bridge })

// ---- What browsers usually do by themselves
const here = () => void call('here', { hash: location.hash })
here(); addEventListener('hashchange', here)
// Without anything to copy, WebKit only offers to load the page again.
addEventListener('contextmenu', (e) => { if (!getSelection()?.toString() && !(e.target as Element).closest('input, textarea, [contenteditable=true]')) e.preventDefault() })
// The menu only knows ⌘= or Ctrl+=, which is another key on many keyboards.
addEventListener('keydown', (e) => { if ((MAC ? e.metaKey : e.ctrlKey) && e.key === '+') { e.preventDefault(); void call('zoom', { step: 1 }) } })
// On Windows the menu bar does not hear its keys while the page has them. What the page did not use itself goes there. A text field undoes by itself.
if (!MAC) addEventListener('keydown', (e) => {
  if (!(WIN || barless) || e.defaultPrevented || e.altKey || (/^z$/i.test(e.key) && (e.target as Element).closest('input, textarea'))) return
  if (e.key === 'F11' || (e.ctrlKey && e.key.length === 1)) void call('keys', { typed: e.key === 'F11' ? e.key : `${e.shiftKey ? 'Shift+' : ''}CmdOrCtrl+${e.key.toUpperCase()}` })
})
