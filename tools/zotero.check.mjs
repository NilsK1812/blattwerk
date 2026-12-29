/** Checks what comes from Zotero, against a stand-in with made-up sources. The real Zotero is never asked. Part of: npm run check */
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { book, files, mark, zotero } from './zotero.mjs'

const from = (n) => fileURLToPath(new URL(n, import.meta.url))
const { outputFiles: [{ text }] } = await build({ stdin: { contents: "export * from './latex/zotero'; export * as links from './links'; export { papers } from './remarks'; export { apply, diff } from './sync'; export { readBib } from './latex/sources'", resolveDir: from('../src') }, bundle: true, format: 'esm', platform: 'node', write: false, external: ['jszip'] })
const { apply, below, bone, bring, compare, diff, fetchAll, formOf, found, here, links, look, meet, nameOfFound, noOf, papers, present, readBib, rewrite, safe, settle, shelves, sourcesOf, takenFrom, whole } = await import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`)

/** The ways the app really asks, read from `way` in src-tauri/src/net.rs, so that a mistake there is found here. */
const WAYS = Object.fromEntries([...readFileSync(from('../src-tauri/src/net.rs'), 'utf8').matchAll(/^ +\("(\w+)", (\w+)[^=]*?( if !w\.keys\.is_empty\(\))? => format!\("([^"]+)"/gm)].map(([, what, more, keys, path]) => [what + (keys ? ' keys' : more === 'Some' ? ' collection' : ''), path]))
assert.deepEqual(Object.keys(WAYS), ['groups', 'collections', 'one', 'items keys', 'items', 'items collection'])
const asker = (s) => async ({ what, group, collection, keys, form, start = 0 }) => {
  const whose = group ? `groups/${group}` : 'users/0', path = WAYS[what + (keys ? ' keys' : collection ? ' collection' : '')].replace('{whose}', whose).replace('{from}', `limit=500&start=${start}`).replace('{c}', collection).replace('{form}', form ? `,${form}` : '').replace('{}', keys)
  const r = await fetch(`http://127.0.0.1:${s.port}${path}`).catch(() => { throw 'closed' })
  if (r.status !== 200) throw { 403: 'off', 404: 'missing' }[r.status] ?? 'bad'
  const n = r.headers.get('Total-Results'); return { body: await r.text().catch(() => { throw 'cut' }), total: n === null ? null : Number(n) }
}
const LAX = '\\documentclass{article}\n\\usepackage[style=apa]{biblatex}\n\\addbibresource{q.bib}\n', OLD = '\\documentclass{article}\n\\bibliographystyle{plain}\n\\bibliography{q}\n'
const project = (bib = '', tex = LAX) => [{ name: 'main.tex', content: tex }, { name: 'q.bib', content: bib }]
const bib = (files) => files.find((f) => f.name === 'q.bib').content, marks = (files) => files.find((f) => f.name === links.LINKS)?.content ?? ''
/** Takes some sources, as the window for picking does. */
const take = async (ask, files, pick, more = [], group) => { const all = await sourcesOf(ask, group, null), some = all.filter((f) => pick.includes(f.item)), form = formOf(files); return bring(files, 'q.bib', some, await fetchAll(ask, some, form), form, [], more) }
/** Compares and decides, as the other window does. `here`: these fields stay, everything else comes from Zotero. */
const sync = async (ask, files, { stay = () => false, take = [], loose = [] } = {}) => {
  const r = await look(files, ask), plan = compare(files, 'q.bib', r), some = [...plan.fresh.map((x) => x.found), ...plan.earlier].filter((f) => take.includes(f.item)), form = formOf(files)
  const got = settle(files, 'q.bib', plan, r, { fields: new Map(plan.changed.map((x) => [links.nameOfLine(x.link), new Set(x.diffs.filter((d) => !stay(d)).map((d) => d.name))])), take: new Set(some.map(nameOfFound)), loose }, await fetchAll(ask, some, form), form, [])
  return { r, plan, files: got?.files, got }
}
const quiet = (p) => assert.deepEqual([p.changed.length, p.fresh.length, p.gone.length, p.unread.length, p.away], [0, 0, 0, 0, 0], JSON.stringify(p).slice(0, 600))

// ---- 1 and 9: only fields of literature get in, and the key comes from Zotero
const HOME = '/Users/jemand/Zotero/storage/x.pdf', first = book(1, { title: 'Kräuter & Töpfe_1', citationKey: 'beispiel_eigen', path: HOME, abstractNote: 'GEHEIM Zusammenfassung', tags: [{ tag: 'GEHEIM Schlagwort' }], extra: 'GEHEIM Notiz', date: '2023-05-01' })
const s = await zotero({ user: 4711, items: [first, book(2, { extra: 'Citation Key: ausextra\nGEHEIM', citationKey: 'nichtdieser' }), book(3), { key: mark(4), itemType: 'attachment', title: 'x.pdf' }, book(5, { itemType: 'journalArticle', publicationTitle: 'Gartenblatt', date: '2020-03', volume: '4', pages: '12-19', creators: [{ creatorType: 'author', name: 'Institut für Müller and Söhne' }] }), ...[1, 2, 5].flatMap(files)], collections: [], groups: [] }), ask = asker(s), item = (n) => s.z.items.find((d) => d.key === mark(n))
let a = await take(ask, project(), [1, 2, 3, 4, 5].map((n) => mark(n)))
assert.equal(a.count, 4); assert(!/GEHEIM|Users|file|abstract|keywords|note/i.test(bib(a.files) + marks(a.files)), bib(a.files) + marks(a.files)); assert(!marks(a.files).includes('4711') && !marks(a.files).includes('jemand'))
assert.deepEqual(readBib(bib(a.files)).entries.map((e) => e.key), ['beispiel_eigen', 'ausextra', 'beispiel31953', 'institutfuermuellerandsoehne2020'])
assert.match(bib(a.files), /title = \{Kräuter \\& Töpfe\\_1\}/); assert.match(bib(a.files), /author = \{\{Institut für Müller and Söhne\}\}/)
for (const bad of ['\\input{/etc/passwd}', '\\write18{x}', 'a} b {', HOME, 'file:///x', 'C:\\Users\\x', '^^41', 'x\\', '~/Zotero/x']) assert.equal(safe('title', bad), null, bad)
for (const bad of ['javascript:x', HOME, 'https://a b', 'https://a}{b']) assert.equal(safe('url', bad), null, bad)
assert.equal(safe('title', '100 % \\textit{gut} H$_{\\textrm{2}}$O'), '100 \\% \\textit{gut} H$_{\\textrm{2}}$O'); assert.equal(safe('title', 'a\u202eb\u0000c'), 'a b c')
item(3).raw = { url: HOME, publisher: '\\input{x}' }; a = await take(ask, project(), [mark(3)]); assert.deepEqual([a.count, a.less.length, /url|publisher/.test(bib(a.files))], [1, 1, false]); delete item(3).raw
// An entry that can not be read stays out, and is named
item(3).raw = { title: 'a{b' }; a = await take(ask, project(), [mark(2), mark(3)]); assert.deepEqual([a.count, a.left.map((f) => f.item)], [1, [mark(3)]]); delete item(3).raw

// Entries with a PDF and a note can be taken and compared, with the old and the new Zotero. Only their own data comes along
for (const version of ['7.0.32', '10.0.10']) {
  const z = await zotero({ version, user: 1, items: [book(1), ...files(1), { key: mark(9), itemType: 'note', note: 'GEHEIM' }, book(2), ...files(2)], collections: [{ key: 'CCCCCCC2', name: 'Balkon', items: [mark(1), mark(2), mark(9)] }], groups: [] }), its = asker(z), box = below((await shelves(its))[0].collections, 'CCCCCCC2')
  assert.deepEqual((await sourcesOf(its, undefined, box)).map((x) => x.item), [mark(1), mark(2)]); assert.equal((await sourcesOf(its, undefined, null)).length, 2)
  // Taken before there was a PDF, compared after it
  const all = z.z.items; z.z.items = all.filter((d) => !d.parentItem); const early = await take(its, project(), [mark(1), mark(2)]); z.z.items = all; quiet((await sync(its, early.files)).plan)
  const got = await take(its, project(), [mark(1), mark(2)]); assert.deepEqual([got.count, got.left.length, got.less.length], [2, 0, 0], version); assert(!/GEHEIM|jemand/.test(bib(got.files) + marks(got.files))); quiet((await sync(its, got.files)).plan)
  z.z.items[0].title = 'Neuer Titel'; const now = await sync(its, got.files); assert.deepEqual([now.plan.changed.length, now.plan.same, now.plan.gone.length], [1, 1, 0], version); assert.match(bib(now.files), /Neuer Titel/)
  // Asked without “/top”, as it was once. Zotero 10 sends the files and notes as well, and they are refused
  const old = (path) => fetch(`http://127.0.0.1:${z.port}/api/users/0/items${path}?itemKey=${mark(1)}`).then((r) => r.json()); assert.deepEqual([(await old('')).length, (await old('/top')).length], [version[0] === '7' ? 1 : 4, 1])
  // A collection that was deleted for good in the meantime: Zotero sends the whole library, and that is not taken for the collection
  z.z.collections = []; await assert.rejects(sourcesOf(its, undefined, box), (e) => noOf(e) === 'moving'); await z.end()
}

// ---- 6: the form of the project, one value at a time, and one step to undo
a = await take(ask, project('', OLD), [mark(5)]); assert.match(bib(a.files), /@article\{[^]*journal = \{Gartenblatt\}[^]*year = \{2020\}[^]*month = mar\n\}\n$/); assert(!/journaltitle|date/.test(bib(a.files))); quiet((await sync(ask, a.files)).plan)
a = await take(ask, project(), [mark(5)]); assert.match(bib(a.files), /journaltitle = \{Gartenblatt\}[^]*date = \{2020-03\}/)
assert.deepEqual([formOf(project('@book{a, date = {2020}}', '')), formOf(project('@book{a, year = {2020}}', '')), formOf(project('', '% \\usepackage{biblatex}\n')), formOf(project('', '\\usepackage[\n backend=biber\n]{csquotes,biblatex}'))], ['biblatex', 'bibtex', 'bibtex', 'biblatex'])
const own = '% meine Quellen\r\n@string{v = "Verlag"}\r\n@Book{ alt ,\r\n  Title="Älteres {Buch}" , year=1999,\r\n  publisher = v }\r\n% Ende\r\n'
let p = (await take(ask, project(own), [mark(1), mark(2)])).files; assert(bib(p).startsWith(own)); assert(!/[^\r]\n/.test(bib(p)))
item(1).title = 'Neuer Titel'; let b = await sync(ask, p); assert.equal(bib(b.files), bib(p).replace('Kräuter \\& Töpfe\\_1', 'Neuer Titel'))
// Undo brings back both, and so does redo
links.took('p', 'q.bib', p, b.files); const back = b.files.map((f) => (f.name === 'q.bib' ? { ...f, content: bib(p).replace(/\r\n/g, '\n') } : f)), undone = links.followUndo('p', b.files, back); assert.equal(marks(undone), marks(p)); assert.equal(marks(links.followUndo('p', undone, undone.map((f) => (f.name === 'q.bib' ? { ...f, content: bib(b.files) } : f)))), marks(b.files))
assert.equal((await sync(ask, undone)).plan.changed.length, 1); p = b.files; quiet((await sync(ask, p)).plan)
// Another thing in the file has changed since: then nothing is written
assert.equal(rewrite(`x${bib(p)}`, [{ e: readBib(bib(p)).entries[1], typed: { old: new Map([[0, 'y']]), fresh: new Map() } }], []), null)

// ---- 2: only values count, not versions and not the way something is written
for (const [n, x, y] of [['title', 'Töpfe \\& {Kräuter}', 'Töpfe & Kräuter'], ['title', 'a  b', 'a b'], ['title', 'a \\_ b', 'a _ b'], ['pages', '12--19', '12-19'], ['title', 'M{\\"u}ller', 'Müller'], ['author', 'Beispiel, Erika and {WHO}', 'Erika Beispiel and {{WHO}}'], ['doi', 'https://doi.org/10.1000/X', '10.1000/x'], ['isbn', '978-3-16-148410-0', '9783161484100'], ['month', 'jan', '1'], ['title', '\\textit{a} b', 'a b']]) assert.equal(bone(n, x), bone(n, y), x)
for (const [n, x, y] of [['title', 'Topf', 'topf'], ['title', '$\\alpha$', '$\\beta$'], ['author', '{A and B}', 'A and B'], ['year', '2020', '2021'], ['pages', '1', '11']]) assert.notEqual(bone(n, x), bone(n, y), x)
p = p.map((f) => (f.name === 'q.bib' ? { ...f, content: f.content.replace('{Neuer Titel}', '{Neuer  {Titel}}').replace('Beispiel1, Erika', 'Erika Beispiel1') } : f)); quiet((await sync(ask, p)).plan)

// ---- 4: a decision holds until the value changes in Zotero once more
const typed = (files, x, y) => files.map((f) => (f.name === 'q.bib' ? { ...f, content: f.content.replace(x, y) } : f))
p = typed(p, 'Neuer  {Titel}', 'Mein Titel'); quiet((await sync(ask, p)).plan); item(1).title = 'Zotero-Titel'; item(1).publisher = 'Anderer Verlag'
b = await sync(ask, p, { stay: (d) => d.both }); assert.deepEqual(b.plan.changed[0].diffs.map((d) => [d.name, d.both, d.here, d.there]).sort(), [['publisher', false, 'Beispielverlag', 'Anderer Verlag'], ['title', true, 'Mein Titel', 'Zotero-Titel']])
assert.equal(bib(b.files), bib(p).replace('Beispielverlag', 'Anderer Verlag')); p = b.files; quiet((await sync(ask, p)).plan)
item(1).title = 'Noch ein Titel'; b = await sync(ask, p); assert.equal(b.plan.changed[0].diffs[0].both, true); assert.match(bib(b.files), /Noch ein Titel/); p = b.files
// A field that is gone in Zotero, one that is new, and one made of an abbreviation
delete item(1).publisher; item(1).DOI = '10.1000/a_b'; b = await sync(ask, p); p = b.files; assert.match(bib(p), /publisher = \{\}/); assert.match(bib(p), /doi = \{10\.1000\/a_b\}/); quiet((await sync(ask, p)).plan)
item(1).publisher = 'V2'; let f = typed(p, 'publisher = {}', 'publisher = v'); b = await sync(ask, f); assert.deepEqual([b.plan.changed[0].diffs[0].fixed, bib(b.files)], [true, bib(f)]); delete item(1).publisher
// Deleted in the project: it does not come back by itself, but can be picked again and gets its old key
const gone = p.map((x) => (x.name === 'q.bib' ? { ...x, content: own } : x)); b = await sync(ask, gone); assert.equal(b.plan.fresh.length, 0); assert.deepEqual(b.plan.earlier.map((x) => x.item).sort(), [mark(1), mark(2)]); assert.equal(bib(b.files), own)
b = await sync(ask, gone, { take: [mark(1)] }); assert.match(bib(b.files), /@book\{beispiel_eigen,/)
a = await take(ask, gone, [mark(1)]); assert.equal(a.count, 1)

// ---- 7: a key that was changed in the text
f = typed(p, '{beispiel_eigen,', '{meinschluessel,'); quiet((await sync(ask, f)).plan); a = await take(ask, f, [mark(1)]); assert.equal(a.count, 0); assert.equal(bib(a.files), bib(f))
item(1).title = 'Titel nach dem Schlüssel'; b = await sync(ask, f); assert.match(bib(b.files), /@book\{meinschluessel,[^]*Titel nach dem Schlüssel/); assert.match(marks(b.files), /"key":"meinschluessel"/)
a = await take(ask, typed(b.files, bib(b.files), own), [mark(1)]); assert.match(bib(a.files), /@book\{meinschluessel,/)
// Typed in by hand before: the same work does not come a second time
a = await take(ask, project('@book{hand, title = {Erfundenes Buch 3}, author = {Erika Beispiel3}, year = 1953}'), [mark(3)]); assert.equal(a.count, 0)
a = await take(ask, project('@book{beispiel_eigen, title = {Ganz etwas anderes}}'), [mark(1)]); assert.equal(readBib(bib(a.files)).entries[1].key, 'beispiel12023')

// ---- 5: collections, with those below, and how to end it
s.z.items.push(book(20), book(21), book(22)); s.z.collections = [{ key: 'CCCCCCC2', name: 'Balkon', items: [mark(1), mark(20)] }, { key: 'CCCCCCC3', name: 'Topf', parent: 'CCCCCCC2', items: [mark(21)] }, { key: 'CCCCCCC4', name: 'Anderes', items: [mark(3)] }]
const shelf = (await shelves(ask))[0], inside = await sourcesOf(ask, undefined, below(shelf.collections, 'CCCCCCC2')); assert.deepEqual(inside.map((x) => x.item).sort(), [mark(1), mark(20), mark(21)].sort())
const line = { type: 'collection', lib: inside[0].lib, item: 'CCCCCCC2' }; a = await take(ask, project(), inside.map((x) => x.item), [line]); p = a.files; quiet((await sync(ask, p)).plan)
s.z.collections[1].items.push(mark(22)); b = await sync(ask, p); assert.deepEqual([b.plan.fresh.map((x) => [x.found.item, x.from]), b.r.lists[0].parts], [[[mark(22), 'Balkon']], 1]); assert.equal(bib(b.files), bib(p)); p = b.files
b = await sync(ask, p); quiet(b.plan); assert.deepEqual(b.plan.earlier.map((x) => x.item), [mark(22)]); assert.equal((await sync(ask, p, { take: [mark(22)] })).got.count, 1)
b = await sync(ask, p, { loose: [line] }); assert(!marks(b.files).includes('collection')); assert.equal(bib(b.files), bib(p)); s.z.items.push(book(23)); s.z.collections[0].items.push(mark(23)); quiet((await sync(ask, b.files)).plan)
const kept = s.z.collections; s.z.collections = []; b = await sync(ask, p); assert.deepEqual([b.r.lost.length, b.plan.gone.length], [1, 0]); s.z.collections = kept

// ---- 3: gone, somebody else's, or no real answer
item(20).deleted = true; b = await sync(ask, p); assert.deepEqual(b.plan.gone.map((x) => x.link.item), [mark(20)]); assert.equal(bib(b.files).includes('Erfundenes Buch 20'), true); delete item(20).deleted
const other = await zotero({ user: 99, items: [book(900)], collections: [], groups: [] }), its = asker(other); b = await sync(its, p); assert.deepEqual([b.plan.away, b.plan.gone.length, b.plan.fresh.length, bib(b.files) === bib(p)], [3, 0, 0, true])
other.z.items = []; b = await sync(its, p); assert.deepEqual([b.plan.away, b.plan.gone.length], [3, 0])
// Without an account every library has the number 0
const mine = await zotero({ items: [book(1), book(2)], collections: [], groups: [] }), local = asker(mine); let q = (await take(local, project(), [mark(1), mark(2)])).files; assert.match(marks(q), /"lib":"u0"/)
other.z.user = 0; other.z.items = [book(900)]; b = await sync(its, q); assert.deepEqual([b.plan.away, b.plan.gone.length], [2, 0]); mine.z.items = [book(2)]; b = await sync(local, q); assert.deepEqual([b.plan.away, b.plan.gone.length], [0, 1])
// The same library gets an account
mine.z.user = 5; mine.z.items = [book(1), book(2, { title: 'Neu' })]; b = await sync(local, q); assert.deepEqual([b.plan.away, b.plan.changed.length], [0, 1]); assert(!marks(b.files).includes('"u0"')); quiet((await sync(local, b.files)).plan)
// Groups: known by their number
other.z.groups = [{ id: 77, name: 'AG', items: [book(50)], collections: [] }]; a = await take(its, project(), [mark(50)], [], 77); assert.match(marks(a.files), /"lib":"g77"/); quiet((await sync(its, a.files)).plan); other.z.groups = []; b = await sync(its, a.files); assert.deepEqual([b.plan.away, b.plan.gone.length], [1, 0])
// Every kind of broken answer ends everything, and nothing counts as deleted
const spoil = { bad: [(u, x) => { x.body = '{"nur":"ein Teil"' }, (u, x) => { x.body = '<html>' }, (u, x) => { x.body = '{}' }, (u, x) => { x.body = '[null]' }, (u, x) => { delete x.head['Total-Results'] }, (u, x) => { x.status = 500 }, (u, x) => { x.body = x.body.replace(/"key": "\w+"/, '"key": "../x"') }], cut: [(u, x) => { if (u.searchParams.has('itemKey')) x.body = '[]' }, (u, x, r) => { r.writeHead(200, { ...x.head, 'Content-Length': 9999 }); r.write(x.body.slice(0, 40)); setTimeout(() => r.destroy(), 20); return true }], off: [(u, x) => { x.status = 403 }] }
for (const [why, all] of Object.entries(spoil)) for (const act of all) { s.z.act = act; await assert.rejects(look(p, ask), (e) => { assert.equal(noOf(e), why, String(act)); return true }) }
s.z.act = undefined; s.z.items[0].raw = { title: 'kaputt{' }; b = await sync(ask, p); assert.deepEqual([b.plan.unread.length, b.plan.gone.length], [1, 0]); delete s.z.items[0].raw

// ---- 7: with Git, entry by entry; a damaged file is laid aside; LaTeX does not get it
const file = (...x) => ({ name: links.LINKS, content: ['{"format":"blattwerk-zotero","version":1}', ...x.map((y) => (typeof y === 'string' ? y : JSON.stringify(y)))].join('\n') + '\n' }), src = (n, more = {}) => ({ type: 'source', lib: 'u1', item: mark(n), key: `k${n}`, form: 'biblatex', values: { title: 'A', date: '2020' }, ...more })
const base = file(src(1), src(2), src(3), line), left = file(src(1, { values: { title: 'L', date: '2020' } }), src(3, { values: { title: 'L', date: '2020' } }), src(4), line), right = file(src(1, { values: { title: 'A', date: '2021' } }), src(2), src(3, { values: { title: 'R', date: '2020' } }), src(5), '{"type":"later","x":1}')
const one = links.joined(base, left, right), got = links.read({ name: links.LINKS, content: one }).list; assert.equal(one, links.joined(base, right, left)); assert(one.includes('{"type":"later","x":1}'))
assert.deepEqual(got.map((x) => [x.item, x.values]), [[mark(1), { date: '2021', title: 'L' }], [mark(3), { date: '2020', title: null }], [mark(4), { date: '2020', title: 'A' }], [mark(5), { date: '2020', title: 'A' }]])
assert.equal(links.joined(null, file(src(1)), file({ type: 'source', lib: 'u1', item: mark(1) })), file(got.find(() => false) ?? links.tidy(src(1))).content)
const both = apply({ projects: [{ id: 'p', tags: [], modified: 1, files: [left] }], tags: [], library: '', collections: [] }, diff({ projects: [{ id: 'p', tags: [], modified: 1, files: [base] }], tags: [], library: '', collections: [] }, { projects: [{ id: 'p', tags: [], modified: 2, files: [right] }], tags: [], library: '', collections: [] })); assert.equal(both.projects[0].files[0].content, one)
const torn = { name: links.LINKS, content: marks(p) + '{"type":"source","lib":"u1","it' }, hurt = [...p.filter((x) => x.name !== links.LINKS), torn]; assert.equal(links.linksIn(hurt).broken, 1); b = await sync(ask, hurt, { loose: [line] }); assert.equal(b.files.find((x) => x.name === 'blattwerk-zotero-damaged.txt').content, torn.content); assert.equal(links.linksIn(b.files).broken, 0)
for (const bad of ['null', '[]', '{"type":"source","lib":"../x","item":"ABCDEFGH"}', '{"type":"source","lib":"u1","item":"x"}', '{"type":"source","lib":"u1","item":"ABCDEFGH","key":"a","form":"biblatex","values":{"file":"x"}}', '{"type":"source","lib":"u1","item":"ABCDEFGH","key":"a b","form":"biblatex","values":{}}', '<<<<<<< HEAD']) assert.equal(links.read(file(bad)).broken, 1, bad)
assert(!papers(p).some((x) => x.name === links.LINKS)); assert(links.LINKED.test(links.LINKS) && links.LINKED.test('blattwerk-zotero-damaged-2.txt'))

// ---- 8: five thousand sources, in pages, and stopped halfway
const big = await zotero({ user: 1, items: Array.from({ length: 5000 }, (_, i) => book(i, { citationKey: `b${i}`, title: `Buch & ${i}` })).concat(Array.from({ length: 500 }, (_, i) => files(i * 10)).flat()), collections: [{ key: 'CCCCCCC9', name: 'Alles', items: Array.from({ length: 5000 }, (_, i) => mark(i)) }], groups: [] }), much = asker(big); let t = Date.now()
const every = await sourcesOf(much, undefined, null); assert.equal(every.length, 5000); assert.equal(big.asked.length, 10); assert(big.asked.every((x) => x.startsWith('GET ') && x.includes('limit=500')))
const all5 = bring(project(own), 'q.bib', every, await fetchAll(much, every, 'biblatex'), 'biblatex', [], [{ type: 'collection', lib: every[0].lib, item: 'CCCCCCC9' }]); assert.equal(all5.count, 5000); for (let i = 0; i < 5000; i += 10) big.z.items[i].title = `Neu ${i}`
b = await sync(much, all5.files); assert.deepEqual([b.plan.changed.length, b.plan.same, b.got.count], [500, 4500, 500]); assert.equal(readBib(bib(b.files)).entries.length, 5001); t = Date.now() - t; assert(t < 60_000, `${t} ms`)
let n = 0; await assert.rejects(sourcesOf(async (w) => { if (++n > 4) throw 'stopped'; return much(w) }, undefined, null), (e) => noOf(e) === 'stopped')
// The library changes while it is read: once is tried again, always is an answer of its own
n = 0; big.z.act = (u) => { if (++n === 3) big.z.items.push(book(6000)) }; assert.equal((await whole(much, { what: 'items' })).length, 5001); big.z.act = () => { big.z.items.push(book(7000 + n++)) }; await assert.rejects(whole(much, { what: 'items' }), (e) => noOf(e) === 'moving')
// Into the library: what is there already is compared, and only an answer changes it. What only stands there stays.
{
  const l = await zotero({ user: 1, items: [book(1, { title: 'Eins', citationKey: 'eins', tags: [{ tag: 'GEHEIM' }], path: '/Users/jemand/GEHEIM.pdf', abstractNote: 'GEHEIM' }), book(2, { title: 'Zwei', citationKey: 'eina' }), book(3, { title: 'Gleich', citationKey: 'gleich' })] }), a = asker(l), all = await sourcesOf(a, undefined, null), rows = await fetchAll(a, all, 'bibtex')
  const LIB = '% Notiz\n@string{x = {y}}\n' + `@book{eins,\n  author = {Beispiel1, Erika},\n  title = {Eins},\n  year = {1951},\n  publisher = {Alt},\n  annote = {nur hier}\n}\n`, shelf = (t) => [{ name: 'library.bib', content: t }], into = (t, answers) => bring(shelf(t), 'library.bib', all, rows, 'bibtex', [], [], answers).files.find((f) => f.name === 'library.bib').content
  const one = nameOfFound(all.find((f) => f.title === 'Eins')), m = meet(here(shelf(LIB)), all.find((f) => f.title === 'Eins'), rows.get(all.find((f) => f.title === 'Eins').item), 'bibtex')
  assert(m.diffs.some((d) => d.name === 'publisher' && d.here === 'Alt')); assert(!m.diffs.some((d) => d.name === 'annote' && d.there))
  const keep = into(LIB), swap = into(LIB, new Map([[one, 'swap']])), both = into(LIB, new Map([[one, { key: 'eina' }]])), keys = (t) => readBib(t).entries.map((e) => e.key)
  assert(keep.startsWith(LIB)); assert.deepEqual(keys(keep), ['eins', 'eina', 'gleich'])
  assert(swap.startsWith('% Notiz\n@string{x = {y}}\n')); assert.match(swap, /annote = \{nur hier\}/); assert(!swap.includes('{Alt}')); assert.equal(keys(swap).length, 3)
  // The shown key is the one it gets, also when another picked source would like it.
  assert(both.startsWith(LIB)); assert.equal(keys(both).length, 4); assert.equal(readBib(both).entries.find((e) => e.key === 'eina').fields.find((f) => f.name === 'title').value, 'Eins')
  for (const t of [keep, swap, both]) assert(!t.includes('GEHEIM'))
  assert.equal(into(keep), keep); await l.end()
}
await Promise.all([s, other, mine, big].map((x) => x.end())); await assert.rejects(look(p, ask), (e) => noOf(e) === 'closed')
assert.equal(found({ key: 'ABCDEFGH', library: { type: 'user', id: 1 }, data: { itemType: 'note' } }), null); assert.equal(takenFrom({ biblatex: '@book{a, title={x}}@book{b, title={y}}' }, 'biblatex'), null); assert.equal(present(here(project()), inside[0]), false)
console.log(`Zotero: all fine (5,000 sources taken and compared in ${(t / 1000).toFixed(1)} s)`)
