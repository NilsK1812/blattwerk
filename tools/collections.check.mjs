/** Checks the collections of the library: they follow their sources, nobody inherits from an old key, and nothing of them gets into a project. Part of: npm run check */
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles: [{ text }] } = await build({ stdin: { contents: "export * from './src/collections.ts'; export * from './src/archive.ts'; export { getData, update, addProject, setPrefs } from './src/store.ts'; export { apply, diff, isEmpty, share, follow } from './src/sync.ts'; export { accept, bibCall, handOver, needed, paste, takeOver } from './src/latex/shelf.ts'; export { completion } from './src/complete.ts'; export { readBib, join, remove } from './src/latex/sources.ts'; export { default as React } from 'react'; export { renderToStaticMarkup as html } from 'react-dom/server.browser'; export { Outside } from './src/Shelves.tsx'", resolveDir: process.cwd() }, loader: { '.svg': 'text' }, bundle: true, format: 'esm', write: false, logLevel: 'error' })
// Open channels would keep Node running.
delete globalThis.BroadcastChannel; globalThis.MessageChannel = class { port1 = {}; port2 = { postMessage() {} } }; globalThis.window = globalThis; globalThis.addEventListener ??= () => {}; globalThis.document ??= { addEventListener() {}, documentElement: { dataset: {}, style: {} } }; globalThis.location ??= { hash: '' }
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 }
const C = await import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`), eq = assert.deepEqual
const book = (key, title, more = '', who = 'Muster, Mia') => `@book{${key},\n  title = {${title}},\n  author = {${who}},\n  year = {2024}${more && `,\n  ${more}`}\n}`
const lib = (...x) => x.join('\n\n') + '\n', coll = (id, ...keys) => ({ id, name: `Sammlung ${id}`, keys }), data = (library, collections, projects = []) => ({ library, collections, projects, tags: [] })
const keys = (d) => Object.fromEntries(d.collections.map((c) => [c.id, [...c.keys].sort()])), after = (was, now, how, c = [coll('x', 'a'), coll('y', 'a', 'b')]) => { const r = C.withLibrary(data(was, c), now, how); return [keys(r.data), r.loose.map((e) => e.key)] }
const A = book('a', 'Kräuter auf dem Balkon'), B = book('b', 'Bienen'), TWO = lib(A, B), OLD = { x: ['a'], y: ['a', 'b'] }

// ---- A source keeps its collections
eq(after(TWO, lib(book('neu', 'Kräuter auf dem Balkon'), B)), [{ x: ['neu'], y: ['b', 'neu'] }, []])
eq(after(TWO, lib(B, book('neu', 'Ganz anders'), 'x'), { moved: new Map([['a', 'neu']]) }), [{ x: ['neu'], y: ['b', 'neu'] }, []])
for (const now of [lib(B, A), lib(book('a', 'Kräuter auf dem Balcon'), B), lib(book('a', 'Kräuter auf dem Balkon', 'edition = {2}'), B), lib(A, B, book('c', 'Mehr')).replace('{2024}', '{1999}')]) eq(after(TWO, now)[0], OLD)
// Two keys change places.
eq(after(TWO, lib(book('b', 'Kräuter auf dem Balkon'), book('a', 'Bienen')))[0], { x: ['b'], y: ['a', 'b'] })
// An unreadable place and its repair, also when it is new under the key
const BROKEN = lib(A.replace('Balkon}', 'Balkon'), B)
eq(C.readBib(BROKEN).entries.map((e) => e.key), ['b']); eq(after(TWO, BROKEN)[0], OLD); eq(after(BROKEN, TWO)[0], OLD); eq(after(BROKEN, lib(book('a', 'Etwas anderes'), B))[0], { x: [], y: ['b'] })

// ---- Nobody inherits from a key, on none of the ways
const other = book('a', 'Vulkane der Eifel', '', 'Adler, Tom'), gone = C.withLibrary(data(TWO, [coll('x', 'a'), coll('y', 'a', 'b')]), lib(B)).data
eq(keys(gone), { x: [], y: ['b'] }, 'cleaned up at once')
eq(keys(C.withLibrary(gone, C.join(gone.library, other), { into: { id: 'y', keys: ['a'] } }).data), { x: [], y: ['a', 'b'] }, 'added')
eq(keys(C.withLibrary(gone, lib(book('a', 'Bienen')), { moved: new Map([['b', 'a']]) }).data), { x: [], y: ['a'] }, 'the key was changed')
eq(after(TWO, lib(other, B)), [{ x: [], y: ['b'] }, ['a']], 'as text')
eq(after(TWO, lib(book('a', 'Vulkane der Eifel'), B)), [{ x: [], y: ['b'] }, ['a']], 'as text, same people and year')
eq(after(TWO, lib(book('a', 'Kräuter auf dem Dach', '', 'Adler, Tom'), B)), [{ x: [], y: ['b'] }, ['a']], 'as text, nearly the same title by somebody else')
eq(after(TWO, lib(other, B), { into: { id: 'y', keys: ['a'] } })[0], { x: [], y: ['a', 'b'] }, 'exchanged while pasting')
eq(after(TWO, lib(B, book('neu', 'Kräuter auf dem Balkon'), other)), [{ x: ['neu'], y: ['b', 'neu'] }, ['a']], 'a new key, and another source takes the old one')
eq(after(lib(A, other, B), lib(other, B))[0], { x: [], y: ['b'] }, 'the second one with this key is left')
eq(after(lib(A, B, book('c', 'Kräuter auf dem Balkon')), lib(B, book('d', 'Kräuter auf dem Balkon')), undefined, [coll('x', 'a'), coll('y', 'c')]), [{ x: [], y: [] }, ['d']], 'not certain which one it is')
{ // Left over by an older version, which knows nothing of collections
  const d = data(lib(B), [coll('x', 'a', 'b')], [{ id: 'p', files: [], tags: [], quiet: ['a'] }]), t = C.tidied(d); eq([keys(t), t.projects[0].quiet], [{ x: ['b'] }, undefined]); assert.equal(C.tidied(t), t) }
// Changing the text a thousand times does not let anything grow.
{ let d = data(TWO, [coll('x', 'a')]); for (let i = 0; i < 300; i++) d = C.withLibrary(d, lib(book(`k${i}`, 'Kräuter auf dem Balkon'), B)).data; eq(keys(d), { x: ['k299'] }) }

// ---- One step takes source, collection and project back together
{
  const p = { id: 'p', title: 'P', created: 1, modified: 1, tags: [], files: [], shelves: ['x'], quiet: ['b'] }, was = data(TWO, [coll('x', 'a'), coll('y', 'a', 'b')], [p])
  const back = (now) => { const d = C.apply(now, C.diff(now, was)); eq([d.library, keys(d), d.projects[0].shelves, d.projects[0].quiet], [was.library, OLD, ['x'], ['b']]); const again = C.apply(d, C.diff(was, now)); eq([again.library, keys(again), again.projects[0].shelves], [now.library, keys(now), now.projects[0].shelves]) }
  back(C.withLibrary(was, lib(B)).data); back(C.withLibrary(was, lib(book('neu', 'X'), B), { moved: new Map([['a', 'neu']]) }).data); back(C.withoutCollection(was, 'x')); back(C.withLibrary(was, lib(A)).data)
  const fresh = C.begun(was, { name: ' Neue   Sammlung ' }); eq(fresh.data.collections.at(-1).name, 'Neue Sammlung'); back(C.withLibrary(fresh.data, C.join(TWO, other.replace('{a,', '{z,')), { into: { id: fresh.id, keys: ['z'] } }).data)
  eq(C.withoutCollection(was, 'x').projects[0].shelves, undefined); eq(C.withoutCollection({ ...was, projects: [{ ...p, shelves: ['x', 'y'] }] }, 'x').projects[0].shelves, ['y'])
  eq(C.begun(was, { name: 'SAMMLUNG X' }).id, 'x'); eq(C.begun(was, { id: 'y' }).id, 'y')
  eq(keys(C.sortedInto(was, ['a', 'b'], new Set(['x']), new Set(['y']))), { x: ['a', 'b'], y: [] })
}

// ---- Two windows, and what version 1.0 left behind
{
  const base = data(TWO, [coll('x', 'a')], [{ id: 'p', title: 'P', created: 1, modified: 1, tags: [], files: [] }]), one = C.sortedInto(base, ['b'], new Set(['x']), new Set()), two = { ...base, collections: [{ ...coll('x'), name: 'Anders' }] }
  eq(C.apply(one, C.diff(base, two)).collections, [{ id: 'x', name: 'Anders', keys: ['b'] }]); assert(C.isEmpty(C.diff(base, structuredClone(base)))); assert.equal(C.share(base, structuredClone(base)), base)
  const none = { ...base, projects: [{ ...base.projects[0], shelves: [] }] }; for (const [a, b] of [[base, none], [none, base]]) { const patch = JSON.parse(JSON.stringify(C.diff(a, b))); assert(!C.isEmpty(patch)); eq(C.apply(a, patch).projects[0].shelves, b.projects[0].shelves); eq(C.follow(a, a, patch).data.projects[0].shelves, b.projects[0].shelves) }
  eq(C.apply(base, { added: [], gone: [], changed: [], tags: [], library: null }).collections, base.collections)
}

// ---- What a project uses: the choice only changes what is suggested, never what reaches the PDF
const L = lib(book('eins', 'Eins', 'crossref = {band}'), book('zwei', 'Zwei', 'xdata = {daten}'), book('band', 'Band'), '@xdata{daten,\n  publisher = {V}\n}', book('drei', 'Drei')), S = [coll('x', 'eins'), coll('y', 'zwei')]
const files = [{ name: 'main.tex', content: '\\addbibresource{q.bib}\\cite{eins}\\cite{zwei,drei}' }, { name: 'q.bib', content: '' }]
const all = C.needed(files, L).map((n) => n.e.key), whole = C.handOver(files, L).content
for (const [shelves, keys, out] of [[undefined, null, []], [['weg'], null, []], [[], [], ['eins', 'zwei', 'drei']], [['x'], ['eins'], ['zwei', 'drei']], [['x', 'y', 'weg'], ['eins', 'zwei'], ['drei']]]) {
  const p = { shelves }, got = C.offered(p, S); eq(got && [...got], keys); eq(C.outside(p, files, L, S).map((e) => e.key).sort(), out.sort())
  const labels = C.completion(() => ({ files, library: L, only: got, name: 'main.tex', t: (x) => x }))({ explicit: true, pos: 6, state: { sliceDoc: () => '\\cite{', doc: { lineAt: () => ({ from: 0, text: '\\cite{' }) } } })?.options.map((o) => o.label).sort() ?? []
  eq(labels, keys ?? ['band', 'daten', 'drei', 'eins', 'zwei'])
  eq([C.needed(files, L).map((n) => n.e.key), C.handOver(files, L).content], [all, whole])
}
eq(all.toSorted(), ['band', 'daten', 'drei', 'eins', 'zwei']); assert(!/Sammlung/.test(whole))

// ---- The hint: once for all of them, and quiet for good until something new is cited
{
  const pick = { id: 'p', title: 'P', created: 1, modified: 1, tags: [], files, shelves: ['x'] }, out = C.outside(pick, files, L, S), p = C.hushed(pick, out), more = [{ ...files[0], content: `${files[0].content}\\cite{neu}` }, files[1]], M = C.join(L, book('neu', 'Neu'))
  eq(out.map((e) => e.key).sort(), ['drei', 'zwei'], 'band and daten only come along'); eq(p.quiet.toSorted(), ['drei', 'zwei']); eq(p.files, pick.files)
  eq(C.outside(p, more, M, S).filter((e) => !p.quiet.includes(e.key)).map((e) => e.key), ['neu']); eq(C.hushed(p, []).quiet, undefined)
  // Kept for good means: through what is written down, too, and under a new key as well. Another source with the old key is told again.
  eq(C.apply(data(L, S, [pick]), JSON.parse(JSON.stringify(C.diff(data(L, S, [pick]), data(L, S, [p]))))).projects[0].quiet, p.quiet)
  eq(C.withLibrary(data(L, S, [p]), L.replace('{drei,', '{vier,')).data.projects[0].quiet.toSorted(), ['vier', 'zwei']); eq(C.withLibrary(data(L, S, [p]), L.replace(book('drei', 'Drei'), book('drei', 'Vulkane', '', 'Adler, Tom'))).data.projects[0].quiet, ['zwei'])
}
// It only says that a source is in the PDF when the text names a .bib file. Otherwise it says what is missing.
{
  C.React.useSyncExternalStore = (_, get) => get()
  const bib = files[1], start = (head) => [{ name: 'main.tex', content: `${head}\\cite{zwei,drei}` }, bib], lib = data(L, S), list = (n) => C.readBib(L).entries.filter((e) => ['zwei', 'drei'].slice(0, n).includes(e.key))
  const say = (files, n, shelves = ['x']) => C.html(C.React.createElement(C.Outside, { project: { id: 'p', title: 'P', created: 1, modified: 1, tags: [], files, shelves }, list: list(n), onChoose() {} })).replace(/<[^>]+>/g, '')
  C.update(() => lib)
  for (const [lang, there, gone, how] of [['de', /Im PDF steh(t die Quelle|en sie) trotzdem\./, /Ins PDF komm(t die Quelle|en sie) noch nicht\. Dafür muss der Text eine \.bib-Datei nennen/, 'zum Beispiel mit '], ['en', /in the PDF all the same\./, /not get into the PDF yet\. For that, the text has to name a \.bib file/, 'for example with ']]) {
    C.setPrefs({ lang })
    for (const [head, own, call] of [['\\addbibresource{q.bib}', true, null], ['\\bibliography{q}', true, null], ['', false, '\\addbibresource{q.bib}'], ['% \\addbibresource{q.bib}\n', false, '\\addbibresource{q.bib}']]) {
      eq(C.bibCall(start(head)), call)
      for (const n of [1, 2]) { const text = say(start(head), n); assert.equal(there.test(text), own, text); assert.equal(gone.test(text), !own, text); if (!own) assert(text.includes(how + call), text) }
    }
    assert.match(say([{ name: 'main.tex', content: '\\cite{drei}' }], 1), /addbibresource\{quellen\.bib\}/)
  }
}
// ---- Nothing ticked is the whole library; none only when it was chosen
eq([C.choiceOf('some', []), C.choiceOf('all', ['x']), C.choiceOf('none', ['x']), C.choiceOf('some', new Set(['x']))], [undefined, undefined, [], ['x']])

// ---- Adding: a source that is there only comes into the collection, and an answer decides who comes
{
  const d = data(TWO, [coll('x', 'a')]); eq(keys(C.added(d, { id: 'x' }, TWO, ['b'])), { x: ['a', 'b'] }); assert.equal(C.added(d, { id: 'x' }, TWO, ['b']).library, TWO)
  const p = C.paste(TWO, `${other}\n${B}`); eq(p.list.map((x) => x.state), ['clash', 'same']); const swapped = C.accept(TWO, p, () => 'swap'); eq(keys(C.withLibrary(data(TWO, [coll('x', 'a'), coll('y', 'a')]), swapped, { into: { id: 'y', keys: ['a'] } }).data), { x: [], y: ['a'] })
  // Ended collections do not come back: one of the same name is a new one.
  const again = C.begun(C.withoutCollection(d, 'x'), { name: 'Sammlung x' }); eq(again.data.collections.map((c) => [c.name, c.keys]), [['Sammlung x', []]]); assert.notEqual(again.id, 'x')
}

// ---- Into the .bib file of the project, once and without a name
{
  const at = [{ name: 'main.tex', content: '\\addbibresource{q.bib}' }, { name: 'q.bib', content: `% meine\n${book('Drei', 'Etwas anderes')}\n` }], r = C.takeOver(at, L, new Set(['eins', 'zwei', 'drei', 'weg']))
  eq([r.name, r.fresh.map((e) => e.key), r.there, r.clash.map((e) => e.key)], ['q.bib', ['eins', 'band', 'zwei', 'daten'], 0, ['drei']]); assert(r.file.content.startsWith(at[1].content)); assert(!r.file.content.includes('Sammlung'))
  const next = C.takeOver([at[0], r.file], L, new Set(['eins', 'zwei'])); eq([next.fresh.length, next.there, next.clash.length, next.file?.content ?? r.file.content], [0, 4, 0, r.file.content])
  eq(C.takeOver([{ name: 'main.tex', content: 'x' }], L, new Set()).fresh, [])
}

// ---- Backup, old and new
{
  const set = (d) => C.update(() => ({ tags: [], projects: [], collections: [], ...d })), P = (o) => ({ id: 'p', title: 'P', created: 1, modified: 1, tags: [], files: [{ name: 'main.tex', content: 'x' }], ...o })
  let saved; globalThis.URL.createObjectURL = (b) => { saved = b; return 'x' }; globalThis.URL.revokeObjectURL = () => {}; globalThis.document.createElement = () => ({ click() {}, remove() {}, style: {} }); globalThis.document.body = { append() {} }
  const full = data(TWO, [{ ...coll('x', 'a'), name: 'Geheimname' }, coll('y', 'a', 'b')], [P({ shelves: ['x'], quiet: ['b'] })])
  set(full); await C.exportBackup(); const file = saved, back = await C.readBackup(file)
  set({ library: '' }); C.restore(back, 'Sicherung'); eq([keys(C.getData()), C.getData().projects[0].shelves, C.getData().projects[0].quiet], [OLD, ['x'], ['b']])
  // Everything a person reads in the backup besides its own list stays clean.
  const zip = await (await import('jszip')).default.loadAsync(await file.arrayBuffer()); for (const [n, f] of Object.entries(zip.files)) if (n !== 'backup.json' && !f.dir) assert(!(await f.async('string')).includes('Geheimname'), n)
  // By name when the id is another one; another source with the same key does not get anything.
  set({ library: lib(other), collections: [{ id: 'z', name: 'geheimname', keys: [] }], projects: [P({ id: 'q' })] }); const r = C.restore(back, 'Sicherung'); eq([keys(C.getData()), r.kept, r.collections, C.getData().projects.map((p) => p.shelves)], [{ z: [], y: ['b'] }, 1, 1, [undefined, ['z']]])
  // A backup of 1.0 changes nothing about them.
  zip.file('backup.json', JSON.stringify({ ...JSON.parse(await zip.file('backup.json').async('string')), collections: undefined, projects: [] })); const old = await C.readBackup(await zip.generateAsync({ type: 'blob' })); eq(old.collections, [])
  set({ library: lib(A), collections: [coll('x', 'a')] }); C.restore(old, 'Sicherung'); eq(keys(C.getData()), { x: ['a'] })
  for (const bad of [[{ id: '../x', name: 'n', keys: [] }], [{ id: 'x', name: 'n', keys: [1] }], {}]) { zip.file('backup.json', JSON.stringify({ ...JSON.parse(await zip.file('backup.json').async('string')), collections: bad })); await assert.rejects(C.readBackup(await zip.generateAsync({ type: 'blob' }))) }
  // A copy takes the choice along.
  set(full); const id = C.addProject('Kopie', [], undefined, C.getData().projects[0]); eq(C.getData().projects.find((p) => p.id === id).shelves, ['x'])
}

// ---- 5,000 sources in 100 collections
{
  const N = 5000, L = lib(...Array.from({ length: N }, (_, i) => book(`k${i}`, `Titel ${i} über Kräuter`, `publisher = {Verlag ${i % 40}}`))), many = Array.from({ length: 100 }, (_, i) => coll(`c${i}`, ...Array.from({ length: 150 }, (_, j) => `k${(i * 47 + j * 31) % N}`))), d = data(L, many)
  const time = (f) => { const t = []; for (let i = 0; i < 5; i++) { const a = performance.now(); f(i); t.push(performance.now() - a) } return t.sort((a, b) => a - b)[2] }
  const p = { shelves: many.slice(0, 5).map((c) => c.id) }, offer = time(() => C.offered(p, many)), sort = time(() => C.sortedInto(d, many[0].keys, new Set(['c5']), new Set(['c6']))), edit = time((i) => C.withLibrary(d, L.replace('Titel 77 ', `Titel 77 ${i} `), { moved: new Map([['k77', 'k77']]) }))
  const ask = (only) => { const f = C.completion(() => ({ files, library: L, only, name: 'main.tex', t: (x) => x })), c = { explicit: true, pos: 6, state: { sliceDoc: () => '\\cite{', doc: { lineAt: () => ({ from: 0, text: '\\cite{' }) } } }; f(c); return time(() => f(c)) }
  const free = ask(null), some = ask(C.offered(p, many))
  console.log(`5000 sources, 100 collections: suggestions ${free.toFixed(1)} ms, with a choice ${some.toFixed(1)} ms; choice ${offer.toFixed(2)} ms, sorting in ${sort.toFixed(2)} ms, one edit ${edit.toFixed(0)} ms`)
  // Far above what it takes, so that a busy computer does not fail here.
  assert(offer < 20 && sort < 20 && edit < 400 && some < free * 1.1 + 5)
}
console.log('collections: all fine')
