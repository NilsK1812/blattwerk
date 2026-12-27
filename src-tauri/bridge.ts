/** The same door as electron/preload.ts, for the prototype with Tauri. What needs no rights stays here in TypeScript; Rust only touches files and starts LaTeX. */
import { failure, positions, warnings } from '../electron/texlog'
import type { Bridge, Outcome, Problem } from '../src/mac'
import type { Data, Project } from '../src/store'
import { apply, diff, type Patch } from '../src/sync'
import type { Built, Compiled, Kind, Step } from '../src/tex'

interface Made { state: Compiled['state']; kind?: Kind; said: string; log: string; sources: string; src: string }
const call = <T,>(name: string, args = {}): Promise<T> => (window as unknown as { __TAURI_INTERNALS__: { invoke(n: string, a: object): Promise<T> } }).__TAURI_INTERNALS__.invoke(name, args)

let data: Data = { projects: [], tags: [], library: '' }
// shortcut: reads every file again each time, use a watcher and stamps like electron/disk.ts before anyone works with large projects.
const read = async () => { data = { ...data, projects: (await call<Project[]>('load')).map((p) => ({ ...p, tags: [] })) } }

async function save(patch: Patch): Promise<Outcome> {
  const expected = apply(data, patch), changed: Patch['changed'] = []
  let problem: Problem | undefined, stale = false
  // Not part of the prototype: these go back to what the disk holds, and the window says that they were not saved.
  if (patch.added.length || patch.gone.length || patch.tags.length || patch.library) problem = 'other'
  for (const c of patch.changed) {
    const { modified, ...rest } = c.meta, files: typeof c.files = []
    if (Object.keys(rest).length || c.tagsOn.length || c.tagsOff.length) problem = 'other'
    for (const f of c.files) {
      if (!f.now) { problem = 'other'; continue }
      try { if (await call<boolean>('write', { id: c.id, was: f.was, now: f.now })) files.push(f); else stale = true } catch (e) { problem = e === 'full' || e === 'denied' ? e : 'other' }
    }
    changed.push({ id: c.id, meta: modified ? { modified } : {}, tagsOn: [], tagsOff: [], files })
  }
  data = apply(data, { added: [], gone: [], changed, tags: [], library: null })
  if (stale) await read()
  return { patch: diff(expected, data), problem }
}

async function built(id: string, main: string, src: string, fresh: boolean): Promise<Built> {
  const [pdf, zipped] = await Promise.all([call<ArrayBuffer>('made', { id, sync: false }), call<ArrayBuffer>('made', { id, sync: true }).catch(() => null)])
  const sync = zipped && await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'))).text().then((x) => positions(x, src), () => null)
  return { pdf: new Uint8Array(pdf), sync: sync ?? { files: [], pages: [] }, main, fresh }
}
async function compile(id: string, main: string): Promise<Compiled> {
  const texts = new Map(data.projects.find((p) => p.id === id)?.files.filter((f) => f.data === undefined).map((f) => [f.name, f.content]))
  const got = await call<Made>('compile', { id, main })
  if (got.state === 'cancelled') return { state: 'cancelled', notes: [] }
  if (got.state === 'failed') return { state: 'failed', notes: [got.kind ? { file: main, line: 0, kind: got.kind, raw: got.said, error: true } : failure(got.said, texts, main)] }
  return { state: 'done', notes: warnings(got.said, got.log, got.sources, texts, main), built: await built(id, main, got.src, true) }
}

const none = () => Promise.resolve(), missing = () => Promise.reject(new Error('not part of the prototype'))
const bridge: Bridge = {
  load: async () => { await read(); return { data, prefs: { lang: navigator.language.startsWith('de') ? 'de' : 'en' } } },
  scan: async () => { const before = data; await read(); return { patch: diff(before, data) } },
  save, compile,
  cancel: () => call('cancel'),
  lastPdf: async (id, main) => { const l = await call<{ main: string; src: string; fresh: boolean } | null>('last', { id, main }); return l && built(id, l.main, l.src, l.fresh) },
  onStep: (run) => { const f = (e: Event) => run(...(e as CustomEvent<[string, Step]>).detail); addEventListener('blattwerk-step', f); return () => removeEventListener('blattwerk-step', f) },
  onChange: (run) => addEventListener('focus', run),
  onFlush: (run) => addEventListener('blattwerk-flush', () => { void run().catch(() => false).then((ok) => call('flushed', { ok })) }),
  where: () => Promise.resolve({ label: 'Blattwerk', own: false, away: false }),
  grammarState: () => Promise.resolve({ state: 'unsupported', done: 0, total: 0, java: 0, version: '' }),
  versions: () => Promise.resolve({ versions: [], now: [], size: 0, trouble: false }),
  reveal: () => Promise.resolve(false),
  prefs: none, formattable: none, stopSetup: none, removeGrammar: none, restGrammar: none, stopMove: none, onGrammar: () => () => {}, onMove: () => () => {},
  format: missing, setupGrammar: missing, checkText: missing, savePdf: missing, versionFiles: missing, addVersion: missing, nameVersion: missing, dropVersion: missing,
  lookup: missing, pick: missing, setBase: missing, openFolder: missing, move: missing, locate: missing, leave: missing,
}
Object.defineProperty(window, 'blattwerk', { value: bridge })
