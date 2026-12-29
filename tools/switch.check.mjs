/** Checks that going to another branch leaves the saved comments there as they are, with the real store and a stand-in for the disk. Part of: npm run check */
import { strict as assert } from 'node:assert'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const { outputFiles: [{ text }] } = await build({ stdin: { contents: "export * from './store'; export { COMMENTS, anchor, commentsIn, drafts, draftsOf, keepDrafts, standOn, write } from './remarks'; export { apply, diff } from './sync'", resolveDir: fileURLToPath(new URL('../src', import.meta.url)) }, bundle: true, format: 'esm', write: false, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' } })
const code = Buffer.from(text).toString('base64')
globalThis.window = globalThis; globalThis.addEventListener ??= () => {}
const kept = new Map(); Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { get length() { return kept.size }, key: (i) => [...kept.keys()][i], getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) } })

let seed = 7, starts = 0
const pick = (n) => { seed = (seed * 48271) % 2147483647; return seed % n }, words = ['Kraut', 'Topf', 'Licht', 'gießen', 'Erde', 'und', 'viel', 'Wasser']
const line = () => Array.from({ length: 1 + pick(5) }, () => words[pick(words.length)]).join(' ')
const all = (files) => ({ projects: [{ id: 'p', title: 'p', created: 1, modified: 1, tags: [], files }], tags: [], library: '', collections: [] }), copy = (x) => JSON.parse(JSON.stringify(x))
/** The app after a start: it remembers nothing of the texts before. */
async function start(files) {
  let disk = all(copy(files)), told, saved = 0
  globalThis.blattwerk = {
    load: async () => ({ data: copy(disk), prefs: {} }), onChange: (f) => { told = f }, onFlush() {},
    save: async (patch) => { saved++; disk = app.apply(disk, patch); return { patch: app.diff(disk, disk) } }, scan: async () => { const d = copy(disk); return { patch: app.diff(app.getData(), d) } },
  }
  const app = await import(`data:text/javascript;base64,${code}#${starts++}`)
  await app.load(); app.standOn('p', 'a', ['a', 'b'])
  const files_ = () => app.getData().projects[0].files
  return {
    app, files: files_, edit: async (f) => { app.patchProjects(['p'], (p) => ({ files: f(p.files) })); await app.settled() },
    async go(name, to, outside) {
      const next = all(copy(to))
      if (outside) { disk = next; told(); await app.settled() } else await app.onDisk(async () => { const patch = app.diff(disk, next); disk = next; app.standOn('p', name, null); return { patch } }, 'p')
      await app.settled()
      const file = (x) => x.find((f) => f.name === app.COMMENTS)?.content
      assert.equal(file(files_()), file(to), `the comments of ${name} stay, start ${starts}`); assert.deepEqual([app.isPending(), saved], [false, 0], 'nothing is left to save')
    },
  }
}
const type = (s) => { const x = s.split('\n'), i = pick(x.length); if (pick(3) === 0) x.splice(i, 1 + pick(2)); else if (pick(2)) x.splice(i, 0, x[pick(x.length)] ?? line()); else x[i] = line(); return x.join('\n').trim() || 'leer' }
const twist = (name) => (files) => files.map((f) => (f.name === name ? { ...f, content: type(f.content) } : f))
for (let run = 0; run < 160; run++) {
  // Two branches that began at the same place, written in the app itself
  const main = Array.from({ length: 6 }, line).join('\n'), one = await start([{ name: 'main.tex', content: main }]), { anchor, write, commentsIn } = one.app
  const list = Array.from({ length: 4 }, (_, i) => { const from = pick(main.length - 4), to = from + 2 + pick(12); return { id: `c${i}`, file: 'main.tex', text: 'x', made: i, changed: i, ...anchor(main, [from, Math.min(to, main.length)]) } }).filter((c) => c.quote.trim())
  await one.edit((f) => write(f, list)); const begin = copy(one.files()), sides = []
  for (let s = 0; s < 2; s++) {
    const w = await start(begin); for (let i = pick(4); i >= 0; i--) await w.edit(twist('main.tex'))
    // Sometimes the file has another name there
    if (s && pick(4) === 0) await w.edit((f) => f.map((x) => (x.name === 'main.tex' ? { ...x, name: 'teil.tex' } : x)))
    sides.push(copy(w.files()))
  }
  // Written down as it was before, by hand or by another program
  if (pick(3) === 0) sides[1] = write(sides[1], commentsIn(sides[0]).list)
  const app = await start(sides[0]); for (let i = 0; i < 6; i++) await app.go('ba'[i % 2], sides[(i + 1) % 2])
  // Drafts wait where they were begun, and stand where they stood
  const c = { ...list[0], ...anchor(sides[0][0].content, [0, Math.min(5, sides[0][0].content.length)]), id: 'halb', text: 'halb' }, two = await start(sides[0])
  two.app.keepDrafts('p', [{ c, fresh: true }]); await two.go('b', sides[1]); assert.deepEqual(two.app.draftsOf('p'), []); await two.go('a', sides[0]); assert.deepEqual(two.app.draftsOf('p'), [{ c, fresh: true }]); two.app.keepDrafts('p', [])
}
// Another program goes to the other branch: a place that is found exactly stays as it is written there
for (let run = 0; run < 60; run++) {
  const base = `${line()}\nKräuter wachsen auf wenig Platz.\n${line()}\n`, one = await start([{ name: 'main.tex', content: base }]), { anchor, write } = one.app, at = base.indexOf('wachsen')
  const c = { id: 'c', file: 'main.tex', text: 'x', made: 1, changed: 1, ...anchor(base, [at, at + 7]) }, other = base.replace(' auf', ' gut auf'), wide = { ...c, before: base.slice(0, at), after: '' }
  const a = (x) => write([{ name: 'main.tex', content: base }], [x]), b = (x) => write([{ name: 'main.tex', content: other }], [x]), app = await start(a(c))
  // The second time it is written down differently, but the same in both
  for (const [name, to] of [['b', b(c)], ['a', a(c)], ['b', b(wide)], ['a', a(wide)], ['b', b(c)], ['a', a(c)]]) await app.go(name, to, true)
}
console.log('switch: all fine')
