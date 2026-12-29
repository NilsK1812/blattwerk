/** Checks the library: nothing in it vanishes or changes without being asked for, and a project gets what it really cites. Part of: npm run check */
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles: [{ text }] } = await build({ stdin: { contents: "export * from './src/latex/shelf.ts'; export { readBib, remove } from './src/latex/sources.ts'; export { parseBib } from './src/latex/bib.ts'; export { restore } from './src/archive.ts'; export { getData, update } from './src/store.ts'", resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', loader: { '.css': 'empty' } })
// An open channel would keep Node running.
delete globalThis.BroadcastChannel; globalThis.window = globalThis; globalThis.addEventListener ??= () => {}; globalThis.document ??= { addEventListener() {}, documentElement: { dataset: {} } }; globalThis.location ??= { hash: '' }
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 }
const S = await import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`), eq = assert.deepEqual
const book = (key, title, more = '') => `@book{${key},\n  title = {${title}}${more && `,\n  ${more}`}\n}`
const said = (src) => S.parseBib(src).map((e) => [e.key, e.type, e.fields]), of = (src, key) => S.parseBib(src).filter((e) => e.key === key).at(-1)?.fields
const put = (lib, text, answer = () => 'keep') => S.accept(lib, S.paste(lib, text), answer)

// ---- Pasting. Everything that stands in the library stays letter by letter.
const FULL = `% Meine Notiz\n@string{bv = {Beispielverlag}}\n@preamble{"\\newcommand{\\x}{y}"}\n@comment{wichtig}\n\n${book('a', 'Erste', 'publisher = bv')}\n\n@book{kaputt,\n  title = {Klammer fehlt\n}\n\n${book('c', 'Danach')}\n`
for (const lib of [FULL, `@book{kaputt, title={x\n\n${FULL}`, `${FULL}\n@book{kaputt, title={x\n`, FULL.replaceAll('\n', '\r\n')]) {
  const out = put(lib, book('neu', 'Neu')); assert(out.startsWith(lib), lib); eq(of(out, 'neu'), { title: 'Neu' }); eq(S.readBib(out).broken.length, S.readBib(lib).broken.length); assert(!lib.includes('\r') || !/[^\r]\n/.test(out))
}
{ // The key is taken: three answers, and none of them is silent
  const lib = `${book('a', 'Alt', 'note = {meine}')}\n\n${book('b', 'Andere')}\n`, p = S.paste(lib, `${book('a', 'Neu')}\n${book('b', 'Andere')}\n${book('d', 'Frei')}`)
  eq(p.list.map((x) => [x.e.key, x.state, !!x.old, x.free]), [['a', 'clash', true, 'aa'], ['b', 'same', false, 'b'], ['d', 'new', false, 'd']])
  eq(S.accept(lib, p, () => 'keep'), `${lib}\n${book('d', 'Frei')}\n`)
  eq(S.accept(lib, p, () => 'swap'), `${lib.replace(book('a', 'Alt', 'note = {meine}'), book('a', 'Neu'))}\n${book('d', 'Frei')}\n`)
  eq(S.accept(lib, p, () => 'both'), `${lib}\n${book('aa', 'Neu')}\n\n${book('d', 'Frei')}\n`)
}
eq(S.paste(book('A', 'x'), book('a', 'y')).list.map((x) => [x.state, x.old]), [['clash', null]]); eq(S.paste(`${book('a', 'x')}\n${book('a', 'y')}`, book('a', 'z')).list[0].old, null)
eq(S.paste('', `${book('a', 'x')}\n${book('a', 'y')}`).list.map((x) => [x.state, x.free]), [['new', 'a'], ['clash', 'aa']])
eq(said(put('', '@book(rund,\n  title = {Rund}\n)')), [['rund', 'book', { title: 'Rund' }]])
// Whoever refers to a source that got a new key goes along; the one in the library keeps its own.
{ const lib = `${book('band', 'Alt')}\n\n@inbook{alt, crossref={band}}\n`, out = put(lib, `@inbook{kap, crossref={band}, author={xdata=band-author-1}}\n@inbook{zwei, xdata={x, band}}\n${book('band', 'Neu')}`, () => 'both'); assert(out.startsWith(lib)); eq([of(out, 'alt').crossref, of(out, 'kap').crossref, of(out, 'zwei').xdata, of(out, 'banda').title], ['band', 'banda', 'x, banda', 'Neu']) }
// What stands beside the sources comes along once.
{ const more = '@string{neu = {Wert}}\n@preamble{"\\def\\y{}"}\n@comment{jabref}\n', once = put('', more + book('a', 'x')); eq(S.readBib(once).rest.map((r) => r.type).sort(), ['comment', 'preamble', 'string']); eq(put(once, more + book('a', 'x')), once) }

// ---- Deleting takes one source, also when its key is there twice
{ const lib = `${book('a', 'Erste')}\n\n${book('a', 'Zweite')}\n\n${FULL}`, out = S.remove(lib, S.readBib(lib).entries[0]); eq(out, lib.slice(lib.indexOf('@book{a,\n  title = {Zweite'))) }

// ---- The same abbreviation with another value: on all three ways nobody changes
const V1 = '@string{v = {Verlag Eins}}\n', V2 = '@string{v = {Verlag Zwei}}\n', here = `${V1}${book('alt', 'Alt', 'publisher = v')}\n`, there = `${V2}${book('neu', 'Neu', 'publisher = v # " Nord",\n  month = jan')}\n`
const tex = (body, bib = 'q') => ({ name: 'main.tex', content: `\\documentclass{article}\n\\addbibresource{${bib}.bib}\n\\begin{document}\n${body}\n\\end{document}` }), q = (content, name = 'q.bib') => ({ name, content })
for (const [way, out] of [['pasting', put(here, there)], ['handing over', S.handOver([tex('\\cite{neu}'), q(here)], there).content]]) {
  assert(out.startsWith(here), way); eq([of(out, 'alt').publisher, of(out, 'neu').publisher, of(out, 'neu').month], ['Verlag Eins', 'Verlag Zwei Nord', '1'], way)
}
{ const out = S.accept(`${here}${book('neu', 'x')}`, S.paste(`${here}${book('neu', 'x')}`, there), () => 'swap'); eq([of(out, 'alt').publisher, of(out, 'neu').publisher], ['Verlag Eins', 'Verlag Zwei Nord']) }
// An abbreviation that stands further down does not count yet where a source is exchanged.
{ const lib = `${book('neu', 'x')}\n\n${V2}`; eq(of(S.accept(lib, S.paste(lib, there), () => 'swap'), 'neu').publisher, 'Verlag Zwei Nord') }
// Unknown there: it comes along. The same there: nothing is needed. Mentioned in a file next to it, used without being explained, or hidden in a broken place: the value is written out.
eq(S.readBib(put('', there)).rest.length, 1); eq(S.readBib(put(V2, there)).rest.length, 1)
for (const files of [[q(''), q(`${V1}${book('z', 'Z', 'publisher = v')}`, 'zwei.bib')], [q(book('z', 'Z', 'publisher = v'))], [q('@string{v = {offen\n')]]) { const out = S.handOver([tex('\\cite{neu}'), ...files], there).content; assert(out.startsWith(files[0].content)); assert(!out.slice(files[0].content.length).includes('@string'), out); eq(of(out, 'neu').publisher, 'Verlag Zwei Nord') }
eq(of(put('@string{jan = "Jänner"}\n', there), 'neu').month, '1')

// ---- What a project needs
const need = (body, lib, ...files) => S.needed([tex(body), ...files], lib).map((n) => n.e.key + (n.sure ? '' : '?')).join()
const LIB = `${book('ab', 'Ab')}\n${book('c', 'C')}\n@incollection{kap, crossref={band}}\n@book{band, xdata={vlg}}\n@xdata{vlg, publisher={V}}\n@book{x, author={xdata=leute-author-1}}\n@xdata{leute, author={A and B}}\n@book{kreis1, related={kreis2}}\n@book{kreis2, related={kreis1}}\n@book{mit, ids={alias, zwei}}\n`
eq(need('Das wurde abgelehnt, ab und zu.', LIB), ''); eq(need('% \\cite{ab}\n50\\% \\cite{c}', LIB), 'c'); eq(need('\\nocite{*}', LIB), ''); eq(need('\\cite{alias}', LIB), 'mit')
eq(need('\\cite{kap}', LIB), 'kap,band,vlg'); eq(need('\\cite{band,kap}', LIB), 'kap,band,vlg'); eq(need('\\cite{x}', LIB), 'x,leute'); eq(need('\\cite{kreis1}', LIB).split(',').sort(), ['kreis1', 'kreis2'])
eq(need('\\cite{ab}', LIB, q(book('ab', 'Eigene'))), ''); eq(need('\\cite{ab}', LIB, q('@book{ab, title={offen\n')), ''); eq(need('\\cite{ab}\\begin{thebibliography}{9}\\bibitem[A]{ab} x\\end{thebibliography}', LIB), '')
eq(need('\\cite{e}', LIB, q('@inbook{e, crossref={band}}')), 'band,vlg'); eq(need('\\nocite{*}', LIB, q('@inbook{e, crossref={band}}')), 'band,vlg'); eq(need('x', LIB, q('@inbook{e, crossref={band}}')), '')
// Commands of one's own. In doubt rather one too many, but only a whole key and never from a comment.
for (const def of ['\\newcommand{\\zit}[1]{\\parencite{#1}}', '\\newcommand{\\zit}[2][]{\\parencite[#1]{#2}}', '\\def\\zit#1{\\parencite{#1}}', '\\NewDocumentCommand{\\zit}{O{} m}{\\parencite[#1]{#2}}']) { eq(need(`${def}\n\\zit{ab}`, LIB), 'ab', def); eq(need(`${def}\n% \\zit{ab}\nabgelehnt \\zit{abc}`, LIB), '', def) }
for (const def of ['\\let\\zit\\parencite', '\\newcommand{\\zit}{\\parencite}', '\\newrobustcmd{\\zit}[1]{\\parencite{#1}}', '\\newcommand{\\zit}[1]{%\n  \\parencite{#1}}', '\\newcommand{\\innen}[1]{\\parencite{#1}}\\newcommand{\\zit}[1]{\\innen{#1}}', '\\usepackage{eigenes}']) { assert(/^ab\??$/.test(need(`${def}\n\\zit{ab}`, LIB)), def); eq(need(`${def}\n% \\zit{ab}\nabgelehnt \\zit{abc}`, LIB), '', def) }
eq(need('\\def\\zit#1;{\\cite{q#1}}\\zit ab; abgelehnt % c', LIB), 'ab?'); eq(need('\\foreach\\k in {1}{\\cite{b\\k}} siehe ab; abgelehnt, c-d % kap', LIB), 'ab?')
eq(need('\\input{../anders} \\zit ab.', LIB), 'ab?')

// ---- Handing over
{
  const lib = `@string{bv = {Verlag}}\n@preamble{"\\newcommand{\\noop}[1]{}"}\n@preamble{"\\newcommand{\\fremd}{}"}\n${book('a', '\\noop{x}A', 'publisher = bv')}\n`, own = q(book('z', 'Z'))
  const got = S.handOver([tex('\\cite{a}'), own], lib); eq(got.name, 'q.bib'); assert(got.content.startsWith(own.content)); eq(S.readBib(got.content).rest.map((r) => r.raw), ['@string{bv = {Verlag}}', '@preamble{"\\newcommand{\\noop}[1]{}"}']); eq(of(got.content, 'a').publisher, 'Verlag')
  eq(S.readBib(S.handOver([{ ...tex('\\cite{a}'), content: `\\newcommand{\\noop}[1]{}${tex('\\cite{a}').content}` }, own], lib).content).rest.length, 1)
  // The file that is named is missing, none is named, or there is one that is not named.
  eq([S.handOver([tex('\\cite{a}')], lib).name, S.targetOf([tex('')])], ['q.bib', { name: 'q.bib', there: false, named: true }])
  const plain = { name: 'main.tex', content: '% \\addbibresource{alt.bib}\n\\cite{a}' }; eq(S.targetOf([plain]), { name: 'quellen.bib', there: false, named: false }); eq(S.targetOf([plain, own]), { name: 'q.bib', there: true, named: false }); eq(S.targetOf([plain, { name: 'Quellen.bib', content: '', data: 'data:' }]).name, 'quellen-2.bib')
  { const small = { name: 'quellen.bib', content: book('z', 'Z') }, got = S.handOver([tex('\\cite{a}', 'Quellen'), small], lib); eq(got.name, 'quellen.bib'); assert(got.content.startsWith(small.content)) }
  eq(S.targetOf([{ name: 'main.tex', content: '\\bibliography{eins, zwei}' }]).name, 'eins.bib'); eq(S.targetOf([tex('', '../fremd')]), null); eq(S.handOver([tex('nichts')], lib), null)
}

// ---- A backup brings the whole library back
{
  const twice = S.restored(FULL, FULL); eq([twice.library, twice.added, twice.kept], [FULL, 0, 0]); eq(S.restored('', FULL).library, FULL)
  const mine = `${V1}${book('m', 'Meine', 'publisher = v')}\n\n${book('a', 'Andere')}\n`, got = S.restored(mine, `${V2}${FULL}${book('n', 'N', 'publisher = v')}\n`)
  assert(got.library.startsWith(mine)); eq([got.added, got.kept], [2, 1]); eq([of(got.library, 'n').publisher, of(got.library, 'm').publisher, of(got.library, 'a').title, of(got.library, 'c').title], ['Verlag Zwei', 'Verlag Eins', 'Andere', 'Danach'])
  for (const x of ['@book{kaputt,\n  title = {Klammer fehlt\n}', '@comment{wichtig}', '\\newcommand{\\x}{y}', 'Beispielverlag']) assert(got.library.includes(x), x)
  eq(S.restored(got.library, `${V2}${FULL}${book('n', 'N', 'publisher = v')}\n`).library, got.library)
  S.update((d) => ({ ...d, library: mine })); const done = S.restore({ projects: [], tags: [], library: FULL, collections: [] }, 'x'); eq([done.sources, done.kept], [1, 1]); assert(S.getData().library.includes('Klammer fehlt'))
}

// ---- By chance: whatever goes where, everybody says afterwards what they said before
let seed = 11, ran = 0
const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n, one = (a) => a[rnd(a.length)]
const any = (keys) => Array.from({ length: 1 + rnd(5) }, () => one([() => `@string{${one(['v', 'w', 'jan'])} = ${one(['{Eins}', '"Zwei"', 'v', '{Drei} # w'])}}`, () => '@book{offen, title = {x', () => '% Notiz', () => '@comment{y}', ...Array(4).fill(() => `@${one(['book', 'xdata'])}{${one(keys)}, title = ${one(['v', 'w # " x"', '{T}', 'jan', '1'])}, crossref = {${one(keys)}}}`)])()).join(one(['\n', '\n\n']))
for (let i = 0; i < 4000; i++) {
  const lib = any(['a', 'b', 'c']), src = any(['a', 'b', 'd', 'e']), p = S.paste(lib, src), answers = new Map(p.list.map((x) => [x, one(['keep', 'swap', 'both'])])), out = S.accept(lib, p, (x) => answers.get(x))
  assert(out !== null, `${lib}\n=====\n${src}`)
  const old = S.readBib(lib).entries, swapped = new Set(p.list.filter((x) => x.state === 'clash' && x.old && answers.get(x) === 'swap').map((x) => x.old.at)), now = S.parseBib(out), was = S.parseBib(lib)
  old.forEach((e, n) => { if (!swapped.has(e.at)) eq([now[n].key, now[n].fields], [was[n].key, was[n].fields], `${lib}\n=====\n${src}`) })
  // An abbreviation nobody explains has no value that could be kept.
  p.list.forEach((x, n) => { if (x.state === 'new' && !p.bib.entries[n].fields.some((f) => f.words?.some((w) => w.value === null))) { eq(now.findLast((e) => e.key === x.e.key).fields.title, S.parseBib(src)[n].fields.title, `${lib}\n=====\n${src}`); ran++ } })
}
assert(ran > 1500, String(ran))
console.log('library: all fine')
