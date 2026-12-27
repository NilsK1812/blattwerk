/** The same door as electron/preload.ts, with Tauri. What needs no rights stays here in TypeScript; Rust only touches files and starts LaTeX. */
import { failure, positions, warnings } from '../electron/texlog'
import { parseBib } from '../src/latex/bib'
import type { Bridge, No, Outcome, Placed, Problem } from '../src/mac'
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

/** Sources from the app's library can be cited in every project: the ones a text mentions join its .bib file, but only in the copy LaTeX gets. As in electron/tex.ts. */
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
  const sync = zipped && await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'))).text().then((x) => positions(x, src), () => null)
  return { pdf: new Uint8Array(pdf), sync: sync ?? { files: [], pages: [] }, main, fresh }
}
async function compile(id: string, main: string): Promise<Compiled> {
  const texts = new Map(data.projects.find((p) => p.id === id)?.files.filter((f) => f.data === undefined).map((f) => [f.name, f.content]))
  const got = await call<Made>('compile', { id, main, more: more(id) })
  if (got.state === 'cancelled') return { state: 'cancelled', notes: [] }
  if (got.state === 'failed') return { state: 'failed', notes: [got.kind ? { file: main, line: 0, kind: got.kind, raw: got.said, error: true } : failure(got.said, texts, main)] }
  return { state: 'done', notes: warnings(got.said, got.log, got.sources, texts, main), built: await built(id, main, got.src, true) }
}

const on = <T,>(name: string, run: (x: T) => void) => { const f = (e: Event) => run((e as CustomEvent<T>).detail); addEventListener(`blattwerk-${name}`, f); return () => removeEventListener(`blattwerk-${name}`, f) }
const none = () => Promise.resolve(), missing = () => Promise.reject(new Error('not part of the prototype'))
const bridge: Bridge = {
  load: async () => {
    const [outcome, prefs] = await call<[Told, Partial<Prefs>]>('load')
    data = { projects: [], tags: [], library: '' }
    const { problem } = await take(outcome)
    return { data, prefs: { lang: navigator.language.startsWith('de') ? 'de' : 'en', ...prefs }, problem }
  },
  scan: () => placed('scan'),
  prefs: (prefs) => call('prefs', { prefs }),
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
  onStep: (run) => on<[string, Step]>('step', (x) => run(...x)),
  onChange: (run) => { on('change', run); addEventListener('focus', run) },
  onFlush: (run) => addEventListener('blattwerk-flush', () => { void run().catch(() => false).then((ok) => call('flushed', { ok })) }),
  grammarState: () => Promise.resolve({ state: 'unsupported', done: 0, total: 0, java: 0, version: '' }),
  versions: () => Promise.resolve({ versions: [], now: [], size: 0, trouble: false }),
  formattable: none, stopSetup: none, removeGrammar: none, restGrammar: none, onGrammar: () => () => {},
  format: missing, setupGrammar: missing, checkText: missing, savePdf: missing, versionFiles: missing, addVersion: missing, nameVersion: missing, dropVersion: missing,
  lookup: missing,
}
Object.defineProperty(window, 'blattwerk', { value: bridge })
