/** Checks that comments stay at their places, that none gets lost and that none is set to a wrong place, see src/remarks.ts. */
import { strict as assert } from 'node:assert'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const { outputFiles: [{ text }] } = await build({ stdin: { contents: "export * from './remarks'; export { diff, apply, follow } from './sync'", resolveDir: fileURLToPath(new URL('../src', import.meta.url)) }, bundle: true, format: 'esm', write: false, logLevel: 'error' })
const { draftsOf, forgetDrafts, keepDrafts, renaming, standOn, waiting, COMMENTS, addMissing, anchor, apply, carry, commentsIn, diff, drafts, find, follow, forgetPlace, fresher, merge, mergeFiles, papers, place, read, readable, samePapers, tell, write } = await import(`data:text/javascript,${encodeURIComponent(text)}`)

const base = '\\section{Einleitung}\nKräuter wachsen auch auf wenig Platz. Dieser Text vergleicht drei Sorten.\n\n\\section{Gießen}\nDie Wassermenge hängt von der Topfgröße ab.\nGieße sie jeden Morgen.\n'
let n = 0
const on = (text, quote, more = {}) => { const i = text.indexOf(quote); assert(i >= 0, quote); return { id: `c${++n}`, file: 'main.tex', text: `zu ${quote}`, made: n, changed: n, ...anchor(text, [i, i + quote.length]), ...more } }
const tex = (content, name = 'main.tex') => ({ name, content }), set = (files, list) => write(files, list), only = (files, id) => commentsIn(files).list.find((c) => c.id === id)
const words = (files, id) => { const c = only(files, id), at = place(files, c); return Array.isArray(at) ? files.find((f) => f.name === c.file).content.replace(/\r\n/g, '\n').slice(...at) : at }
const to = (files, content, loose, name = 'main.tex') => carry('p', files, files.map((f) => (f.name === name ? { ...f, content } : f)), loose)

// ---- Writing
const c = on(base, 'auf wenig Platz'), start = set([tex(base)], [c])
let f = to(start, 'Neu davor. ' + base); assert.equal(words(f, c.id), 'auf wenig Platz')
assert.equal(only(f, c.id), only(start, c.id), 'the file of the comments only changes when it has to')
f = to(f, f[0].content.replace('wenig', 'sehr wenig')); assert.equal(words(f, c.id), 'auf sehr wenig Platz')
f = to(f, f[0].content.replace('auch auf', 'auch hier auf').replace('Platz.', 'Platz!')); assert.equal(words(f, c.id), 'auf sehr wenig Platz')
// Letter by letter away, then back in one step
let g = start
for (let k = 1; k <= 15; k++) g = to(g, base.replace('auf wenig Platz', 'auf wenig Platz'.slice(0, 15 - k)))
assert.equal(words(g, c.id), 'gone'); assert.equal(only(g, c.id).quote, 'auf wenig Platz')
assert.equal(words(to(g, base), c.id), 'auf wenig Platz')
// Undoing leads back to the right one of two that look the same
const rows = 'Kopf\n' + 'Basilikum & 6 & 220 \\\\\n'.repeat(9) + 'Ende\n', at = rows.indexOf('220', 90), r = { ...on(rows, 'Kopf'), ...anchor(rows, [at, at + 3]) }
let two = set([tex(rows)], [r]); assert.deepEqual(place(two, r), [at, at + 3])
const less = rows.slice(0, at - 16) + rows.slice(at + 7); tell(rows, less, [{ from: at - 16, to: at + 7, insert: '' }])
let cut = to(two, less); assert(!Array.isArray(place(cut, only(cut, r.id))), 'never at the row next to it')
cut = to(cut, rows); assert.deepEqual(place(cut, only(cut, r.id)), [at, at + 3])
// Set anew by hand: what was before does not come back
forgetPlace(r.id)
// Spaces and line ends, as after formatting
f = to(start, base.replace('auch auf wenig', 'auch\n  auf\n  wenig').replaceAll('. ', '.\n')); assert.equal(words(f, c.id).replace(/\s+/g, ' '), 'auf wenig Platz')
// Line ends of Windows
const win = set([tex(base.replaceAll('\n', '\r\n'))], [c]); assert.equal(words(win, c.id), 'auf wenig Platz'); assert.equal(words(to(win, base + 'x'), c.id), 'auf wenig Platz')

// ---- Files
f = carry('p', start, start.map((x) => (x.name === 'main.tex' ? { ...x, name: 'teil/eins.tex' } : x))); assert.equal(only(f, c.id).file, 'teil/eins.tex'); assert.equal(words(f, c.id), 'auf wenig Platz')
const gone = carry('p', [...start, tex('x', 'b.tex')], [...start.slice(1), tex('x', 'b.tex')]); assert.equal(words(gone, c.id), 'nofile'); assert.equal(words(carry('p', gone, [...gone, tex(base)]), c.id), 'auf wenig Platz')

// ---- Another program or an earlier state
f = to(start, base.replace('Kräuter', 'Viele Kräuter').replace('drei', 'vier'), true); assert.equal(words(f, c.id), 'auf wenig Platz')
f = to(start, base.replace('auf wenig Platz', 'auf kleinem Raum'), true); assert.equal(words(f, c.id), 'gone'); assert.equal(only(f, c.id).quote, 'auf wenig Platz')
f = to(start, base + base, true); assert.equal(words(f, c.id), 'many')
// The words went, and the same short word comes somewhere else
const v = on(base, 'drei'); f = to(set([tex(base)], [v]), base.replace('drei ', '') + 'Ganz neu: drei Bäume.\n', true); assert.equal(words(f, v.id), 'gone')

// ---- A crash between the text and the comments: both orders, after any edit
const list = ['auf wenig Platz', 'drei', 'Wassermenge', 'jeden Morgen'].map((q) => on(base, q, { id: `k${q.length}` })), whole = set([tex(base)], list)
const right = { 'auf wenig Platz': /Kräuter wachsen auch \S*$/, drei: /vergleicht $/, Wassermenge: /Die $/, 'jeden Morgen': /Gieße sie $/ }
for (const edit of [(s) => 'Neu.\n' + s, (s) => s.replace('drei', 'fünf'), (s) => s.replace('Gieße sie jeden Morgen.\n', ''), (s) => s.replace('wenig ', 'ganz wenig '), (s) => s + 'Und noch drei Töpfe, jeden Morgen.\n', (s) => s.replace('Dieser Text vergleicht drei Sorten.', '') + 'Dieser Text vergleicht drei Sorten.\n']) {
  const after = to(whole, edit(base)), [t0, c0, t1, c1] = [whole[0], whole[1], after.find((x) => x.name === 'main.tex'), after.find((x) => x.name === COMMENTS)]
  for (const mix of [[t1, c0], [t0, c1]]) for (const x of list) {
    const now = only(mix, x.id), p = place(mix, now); assert(now, 'none is lost')
    if (Array.isArray(p)) assert(right[x.quote].test(mix[0].content.slice(0, p[0])), `${x.quote} stands at a wrong place`)
  }
  for (const x of list) assert(only(after, x.id))
}

// ---- Reading and writing
assert.deepEqual(read(start[1]).list, [c]); assert.equal(set(start, []).length, 1)
const newer = tex(start[1].content.replace('"text"', '"who":{"name":"Mia"},"replies":[1],"text"') + '{"type":"later","x":1}\n', COMMENTS), kept = to([start[0], newer], base.replace('wenig', 'viel'))
assert.deepEqual([only(kept, c.id).who, only(kept, c.id).replies], [{ name: 'Mia' }, [1]]); assert(kept.at(-1).content.includes('{"type":"later","x":1}'))
// A damaged file is laid aside as it is
const torn = tex(start[1].content + '{"id":"x","file":', COMMENTS), saved = write([start[0], torn], [...read(torn).list, v]); assert.equal(read(torn).broken, 1)
assert.equal(saved.find((x) => x.name === 'blattwerk-comments-damaged.txt').content, torn.content); assert.equal(commentsIn(saved).list.length, 2)
assert.equal(write([...saved.filter((x) => x.name !== COMMENTS), torn], [v]).filter((x) => /damaged/.test(x.name)).length, 2)
const bin = { name: COMMENTS, content: '', data: 'data:application/octet-stream;base64,AAAA' }; assert.equal(read(bin).broken, -1); assert.equal(write([bin], [v]).find((x) => /damaged/.test(x.name)).data, bin.data)
for (const bad of ['null', '[]', '{"id":"../x"}', '{"id":1}', '"a"', '{}', '<script>']) assert.equal(read(tex(bad, COMMENTS)).broken, 1, bad)
assert.equal(read(tex('', COMMENTS)).broken, 0)

// ---- Both sides
const R = (...list) => ({ list, other: [], broken: 0 }), a = { ...c, text: 'A', changed: 50 }, b = { ...c, text: 'B', changed: 60 }
const both = merge(R(c), R(a), R(b)); assert.deepEqual(both.map((x) => x.text).sort(), ['A', 'B']); assert.equal(both.find((x) => x.id === c.id).text, 'B'); assert.deepEqual(merge(R(c), R(b), R(a)), both)
assert.deepEqual(merge(R(c), R(), R(c)), []); assert.deepEqual(merge(R(c), R(), R(b)), [b]); assert.deepEqual(merge(R(c), R({ ...c, before: 'x' }), R()), [])
assert.equal(merge(R(), R(c), R(v)).length, 2)
const mix = merge(R(c), R(a), R({ ...c, done: true, changed: 70 })); assert.equal(mix.length, 1); assert.deepEqual([mix[0].text, mix[0].done], ['A', true])
// Both sides below each other, with the signs of another Git program
const signs = tex(['{"format":"blattwerk-comments","version":1}', '<<<<<<< HEAD', JSON.stringify(a), '=======', JSON.stringify(b), '>>>>>>> x', ''].join('\n'), COMMENTS)
assert.deepEqual([read(signs).list.length, read(signs).broken], [2, 3])
const met = mergeFiles([tex(base), signs], null, torn); assert.equal(met.filter((x) => /damaged/.test(x.name)).length, 2)
// Through the store: another program and the person at the same time. There is no question about it.
const data = (files) => ({ projects: [{ id: 'p', title: 'P', created: 1, modified: 1, tags: [], files }], tags: [], library: '', collections: [] }), ref = data(start), d = on(base, 'Wassermenge')
const got = follow(data(set(start, [c, d])), ref, diff(ref, data(set(start, [{ ...c, done: true, changed: 99 }, v])))); assert.equal(got.held.length, 0); assert.equal(commentsIn(got.data.projects[0].files).list.length, 3)
assert.equal(commentsIn(apply(data(set(start, [c, d])), diff(ref, data(set(start, [c, v])))).projects[0].files).list.length, 3)

// ---- The rest
assert.deepEqual(commentsIn(addMissing(set(start, [d]), start[1])).list.map((x) => x.id).sort(), [c.id, d.id].sort()); assert.equal(only(addMissing(set(start, [a]), start[1]), c.id).text, 'A')
assert.equal(fresher(R(a, d), R(c)), 2); assert.equal(fresher(R({ ...c, before: 'x' }), R(c)), 0)
assert.equal(papers(start).length, 1); assert(samePapers(start, set(start, [d]))); assert(!samePapers(start, to(start, 'x')))
assert(readable(start[1]).content.includes('auf wenig Platz'))
drafts.set('p', [{ c: { ...d, text: 'halb' }, fresh: true }]); to([tex(base)], 'x' + base.replace('Wassermenge', 'Wassermengen')); assert.equal(drafts.get('p')[0].c.text, 'halb'); assert(Array.isArray(find('x' + base.replace('Wassermenge', 'Wassermengen'), drafts.get('p')[0].c)))
// Fast enough to type: 200 comments in 300 pages

// ---- One that is not saved yet lasts beyond the end of the app, on this computer only
{
  const kept = new Map(), storage = { get length() { return kept.size }, key: (i) => [...kept.keys()][i], getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('full'); kept.set(k, String(v)) }, removeItem: (k) => kept.delete(k) }
  let full = false; Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true }); drafts.clear()
  const x = { c: { ...on(base, 'von der Topfgröße'), text: 'halb' }, fresh: true }, y = { c: { ...x.c, id: 'leer', text: ' ' }, fresh: true }
  assert(keepDrafts('p', [x, y])); drafts.clear(); assert.deepEqual(draftsOf('p'), [x], 'the draft is back after a start'); assert.deepEqual(draftsOf('q'), [])
  // It moves along with the text, also before anybody has opened the project
  drafts.clear(); const files = to([tex(base)], base.replace('von der Topf', 'von der ganzen Topf')); drafts.clear(); assert.equal(draftsOf('p')[0].c.quote, 'von der ganzen Topfgröße'); assert(Array.isArray(place(files, draftsOf('p')[0].c))); assert(!files.some((f) => f.name === COMMENTS), 'nothing of it lies in the project')
  // What is damaged is left out, and does no harm
  kept.set('blattwerk-draft p/kaputt', '{'); kept.set('blattwerk-draft p/fremd', '{"c":{"id":"../x"}}'); drafts.clear(); assert.equal(draftsOf('p').length, 1)
  full = true; assert(!keepDrafts('p', [{ ...x, c: { ...x.c, text: 'mehr' } }]), 'it says so when nothing can be kept'); full = false
  keepDrafts('p', []); drafts.clear(); assert.deepEqual(draftsOf('p'), []); keepDrafts('p', [x]); forgetDrafts(['p']); drafts.clear(); assert.deepEqual(draftsOf('p'), [])
  // Each branch has its own. They wait there, also over a start, and never show up in another one.
  const z = { c: { ...x.c, id: 'zwei', text: 'winter' }, fresh: true }, ids = () => draftsOf('p').map((d) => d.c.id).sort(), all = ['main', 'winter/ä'], again = () => { drafts.clear(); standOn('p', null, null) }
  keepDrafts('p', [x]); assert(!standOn('p', 'main', all), 'the first look is no change'); assert.deepEqual(ids(), [x.c.id], 'from before Git, or from version 1.0.0')
  assert(standOn('p', 'winter/ä', null)); assert.deepEqual(ids(), []); keepDrafts('p', [z]); to([tex(base)], 'x' + base); assert.equal(waiting('p', 'main'), 1)
  again(); assert.deepEqual(ids(), [], 'as long as the branch is not known, none is shown'); standOn('p', 'main', all); assert.deepEqual(ids(), [x.c.id]); assert.equal(waiting('p', 'winter/ä'), 1)
  // Renamed, also when the app ended just afterwards; another one of that name has nothing of it
  renaming('p', 'winter/ä', 'kalt'); drafts.clear(); standOn('p', 'main', ['main', 'winter/ä']); assert.equal(waiting('p', 'winter/ä'), 1, 'not renamed yet'); standOn('p', 'main', ['main', 'kalt']); assert.deepEqual([waiting('p', 'kalt'), waiting('p', 'winter/ä'), ids().length], [1, 0, 1])
  renaming('p', 'main', 'haupt'); assert(!standOn('p', 'haupt', ['haupt', 'kalt']), 'the same branch under a new name'); assert.deepEqual(ids(), [x.c.id])
  // Begun here: they come along like everything that is not saved
  assert(!standOn('p', 'neu', null, true)); assert.deepEqual([ids(), waiting('p', 'haupt')], [[x.c.id], 0])
  // Deleted, by whomever: they come to where the person is. And nothing is lost when Git goes
  standOn('p', 'neu', ['neu', 'haupt']); assert.deepEqual(ids(), [x.c.id, 'zwei'].sort()); again(); standOn('p', null, []); assert.deepEqual(ids(), [x.c.id, 'zwei'].sort())
  // Where nothing can be written, they stay at least until the end
  standOn('p', 'neu', ['neu']); full = true; keepDrafts('p', [z]); standOn('p', 'haupt', null); assert.deepEqual(ids(), []); standOn('p', 'neu', null); assert.deepEqual(ids(), ['zwei']); full = false
  forgetDrafts(['p']); drafts.clear(); assert.deepEqual(ids(), []); assert.equal([...kept.keys()].filter((k) => k.startsWith('blattwerk-draft')).length, 0); delete globalThis.localStorage
}
drafts.clear(); const big = Array.from({ length: 12000 }, (_, i) => `Zeile ${i} mit etwas Text über Kräuter auf dem Balkon.\n`).join(''), many = Array.from({ length: 200 }, (_, i) => on(big, `Zeile ${i * 60 + 7} mit`)); let h = set([tex(big)], many)
const t = performance.now(); for (let i = 0; i < 20; i++) h = to(h, 'x' + h[0].content); const took = (performance.now() - t) / 20
assert.equal(words(h, many[199].id), many[199].quote)
console.log(`comments: all fine (${took.toFixed(1)} ms for a letter in a very long text)`)
