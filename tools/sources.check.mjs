// Checks the table of sources: that a change touches nothing else, and what counts as missing, there twice and cited.
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles: [{ text }] } = await build({ stdin: { contents: "export * from './src/latex/sources.ts'; export * from './src/latex/lookup.ts'; export { people, shortAuthor } from './src/latex/bib.ts'", resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm' })
const S = await import(`data:text/javascript;base64,${Buffer.from(text).toString('base64')}`)
const one = (s) => S.readBib(s).entries[0], typed = (old = {}, fresh = {}, key) => ({ key, old: new Map(Object.entries(old).map(([k, v]) => [+k, v])), fresh: new Map(Object.entries(fresh)) })
const eq = assert.deepEqual

// ---- Reading
const odd = `Text davor, a@b.de
% @book{weg, title = {x}}
@string{verl = "Verlag " # {Nord}}
@comment{jabref-meta: {a}}
@preamble{"\\newcommand{\\x}{y}"}
@Book { eins ,
  Title   = {Die {DNA} \\{x\\}}, % Notiz
  publisher=verl,
  year = 2020, month = jan # "~3",
  meine-notiz = "sagt {"}ja{"}",
}
@article(zwei, title = {Runde (Klammer)})
`
const read = S.readBib(odd)
eq(read.broken, [])
eq(read.entries.map((e) => [e.key, e.type, e.fields.map((f) => [f.name, f.kind, f.value])]), [
  ['eins', 'book', [['title', 'braces', 'Die {DNA} \\{x\\}'], ['publisher', 'fixed', 'Verlag Nord'], ['year', 'number', '2020'], ['month', 'fixed', '1~3'], ['meine-notiz', 'quotes', 'sagt {"}ja{"}']]],
  ['zwei', 'article', [['title', 'braces', 'Runde (Klammer)']]]])
// What is broken stays alone, and what follows is still read.
for (const bad of ['@book{a, title = {x', '@book{a, title = {x}\n  year = 2020}', '@book{, title = {x}}', '@book{a, title = {x}, year = }', '@book{a, title = "x}y"}', '@book{a, title = {x \\} y}}', '@book\n', '<<<<<<< x\n@book{a,\n=======\n', '@string{a = }'])
  eq([S.readBib(`${bad}\n@misc{gut, title = {b}}\n`).broken.length, S.readBib(`${bad}\n@misc{gut, title = {b}}\n`).entries.map((e) => e.key)], [1, ['gut']], bad)

// ---- Writing
eq(S.change(odd, read.entries[0], typed({ 0: 'Die {RNA}' }, { doi: '10.1/x' })), odd.replace('{Die {DNA} \\{x\\}}', '{Die {RNA}}').replace('"sagt {"}ja{"}",', '"sagt {"}ja{"}",\n  doi = {10.1/x},'))
eq(S.change(odd, read.entries[0], typed({ 2: 'um 1900', 4: 'ein " mehr' }, {}, 'neu')), odd.replace('{ eins ,', '{ neu ,').replace('year = 2020', 'year = {um 1900}').replace('"sagt {"}ja{"}"', '{ein " mehr}'))
eq(S.change('@a{b}', one('@a{b}'), typed({}, { title: 'x' })), '@a{b,\n  title = {x}}')
eq(S.change('@a{b,\r\n\ty={1}\r\n}', one('@a{b,\r\n\ty={1}\r\n}'), typed({ 0: 'a\nb' }, { z: '2' })), '@a{b,\r\n\ty={a\r\nb},\r\n\tz={2}\r\n}')
for (const v of ['{', '}', '}{', 'a\\', '\\{', '\\}', 'a\n@book{b,']) { assert(!S.goodValue(v), v); eq(S.change(odd, read.entries[0], typed({ 0: v })), null) }
eq(S.change(odd, read.entries[0], typed({ 1: 'x' })), null)
for (const key of ['', 'a b', 'a,b', 'a}']) eq(S.change(odd, read.entries[0], typed({}, {}, key)), null)
eq(S.remove('a\n\n@a{b}\n\n@a{c}\n', one('a\n\n@a{b}\n')), 'a\n\n@a{c}\n')
eq(S.remove('% zu b\n@a{b} % x\n@a{c}', one('% zu b\n@a{b}')), '% zu b\n % x\n@a{c}')

// Files and changes by chance: outside the exchanged place every letter stays.
let seed = 7
const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n, pick = (a) => a[rnd(a.length)]
const words = ['Kraut', '{DNA}', 'Über', '50\\%', '\\"{o}', '$a^2$', '%', '#', '@x', '"', 'a, b', '= 3', '  ', '{{x} y}', '\\{z\\}'], value = () => Array.from({ length: rnd(5) }, () => pick(words)).join(' ')
let changed = 0
for (let round = 0; round < 3000; round++) {
  const nl = pick(['\n', '\n', '\r\n']), junk = () => pick(['', nl, `${nl}% Kommentar @book{x${nl}`, `${nl}@comment{alt {x}}${nl}`, `${nl}@string{s${rnd(9)} = "w"}${nl}`, `${nl}@book{kaputt, title = {${nl}`])
  const part = (i) => { const quote = () => { const v = value(); return rnd(3) || /"/.test(v) ? `{${v}}` : `"${v}"` }; return `@${pick(['book', 'ARTICLE', 'misc'])}{k${i},${Array.from({ length: rnd(5) }, (_, k) => `${pick([nl, `${nl}\t`, ' ', ` % n${nl} `])}${pick(['title', 'Year', 'x-y', 'note'])}${k}${pick([' = ', '=', `   =${nl}  `])}${pick([quote, quote, () => '2020', () => 'jan', () => 'jan # {x}'])()}`).join(',')}${pick(['', ',', nl, `,${nl}`])}}` }
  const src = Array.from({ length: 1 + rnd(5) }, (_, i) => junk() + part(i) + nl).join('') + junk(), bib = S.readBib(src)
  if (!bib.entries.length) continue
  const e = pick(bib.entries), free = e.fields.map((f, i) => [f, i]).filter(([f]) => f.kind !== 'fixed'), v = value(), hit = free.length && pick(free)
  const add = rnd(3) === 0 || !hit, out = S.change(src, e, add ? typed({}, { neu: v }) : typed({ [hit[1]]: v }))
  assert(out !== null, src)
  if (add) { if (v.trim()) { const now = S.readBib(out).entries.find((x) => x.at === e.at); eq(now.fields.at(-1).value, v); const f = now.fields.at(-1), cut = out.slice(0, f.end); assert(cut.length > 0 && out.length > src.length); let p = 0; while (src[p] === out[p] && p < src.length) p++; eq(out.slice(p + out.length - src.length), src.slice(p)) } else eq(out, src) }
  else { const f = hit[0], a = f.kind === 'quotes' ? 1 : 0; assert(out.startsWith(src.slice(0, f.from - a)), src); assert(out.endsWith(src.slice(f.to + a)), src); eq(S.readBib(out).entries.find((x) => x.at === e.at).fields[hit[1]].value, v) }
  const gone = S.remove(src, e), rest = S.readBib(gone)
  eq(rest.entries.map((x) => x.raw), bib.entries.filter((x) => x !== e).map((x) => x.raw), src); eq(rest.broken.length, bib.broken.length)
  changed++
}
assert(changed > 2500)

// ---- The same source after a change from outside
const old = S.readBib('@a{b, x={1}}\n@a{c, x={1}}').entries
eq(S.again(old[0], old, S.readBib('@a{n}\n@a{b, x={1}}').entries).at, 6)
eq(S.again(old[0], old, S.readBib('@a{b, x={2}}').entries).fields[0].value, '2')
eq(S.again(old[0], old, S.readBib('@a{c}').entries), null)

// ---- Missing
const lack = (s) => { const { entries } = S.readBib(s), by = new Map(entries.map((e) => [e.key, e])); return entries.map((e) => S.missing(e, (k) => by.get(k)).join()) }
eq(lack('@article{a, title={x}, author={y}, date={2020-01}, journaltitle={z}} @article{b, title={x}, author={y}} @book{c, title={x}, editor={y}, publisher={v}, year=2020} @article{d, title={x}, editor={y}, journal={z}, year=2020}'), ['', 'journal,year', '', 'author'])
eq(lack('@online{a, title={x}, url={y}, urldate={2020-01-01}} @www{b, title={x}, year=2020} @unbekannt{c} @misc{d, howpublished={x}}'), ['', 'url', '', ''])
eq(lack('@incollection{a, author={x}, title={y}, crossref={b}} @collection{b, title={x}, editor={y}, year=2020} @incollection{c, author={x}, crossref={b}}'), ['', '', 'title'].map((x, i) => (i === 2 ? '' : x)))
eq(lack('@book{a, title={x}, author={y}, xdata={p, q}} @xdata{p, publisher={v}} @xdata{q, xdata={r}} @xdata{r, year=2020}'), ['', '', '', ''])
eq(lack('@book{a, title={x}, xdata={nichtda}} @book{b, title={x}, crossref={c}} @book{c, crossref={b}, title={x}}'), ['', 'author,publisher,year', 'author,publisher,year'])

// ---- A new source by hand: at the end, and what is there stays letter by letter
const fill = (type, key, fields) => { const e = S.blank(type); return S.change(e.raw, e, typed({}, Object.fromEntries(Object.entries(fields).map(([n, v]) => [n, S.written(n, v)])), key)) }
eq(fill('online', 'seite', { title: 'Müller & Söhne: 5 % \\& mehr ', url: 'https://example.com/a%20b?x=1&y=2#z', author: '' }), '@online{seite,\n  title = {Müller \\& Söhne: 5 \\% \\& mehr},\n  url = {https://example.com/a%20b?x=1&y=2#z}\n}')
eq(fill('book', 'x', { title: 'offen {' }), null)
for (const old of ['', '% nur das', '@book{a, title={x}}  \n\n\n', '@book{a, title={x}}\n', '@book{a,\r\n title={x}}\r\n', '@book{kaputt, title={x\n']) {
  const out = S.join(old, fill('book', 'neu1', { title: 'Neu' })), got = S.readBib(out).entries
  assert(out.startsWith(old), old); eq(got.at(-1).key, 'neu1'); eq(got.length, S.readBib(old).entries.length + 1); assert(!old.includes('\r') || !/[^\r]\n/.test(out))
}
eq([...S.taken('@book{Muster2024, title={x}}\n@book{kaputt, title={', ['Andere'])], ['andere', 'muster2024', 'kaputt'])

// ---- What LaTeX would stop at is masked, and nothing else
for (const [name, v, want] of [
  ['title', 'Müller & Söhne: 5 % von #1 in a_b', 'Müller \\& Söhne: 5 \\% von \\#1 in a\\_b'], ['title', '\\& \\% \\# \\_ \\\\& {\\"u}', '\\& \\% \\# \\_ \\\\\\& {\\"u}'],
  ['title', 'x_y $a_1 & \\$ b_2$ z_1 $$c_3$$ \\(d_4\\) \\[e_5\\] \\ensuremath{f_{6}} g_7', 'x\\_y $a_1 & \\$ b_2$ z\\_1 $$c_3$$ \\(d_4\\) \\[e_5\\] \\ensuremath{f_{6}} g\\_7'], ['title', '5 $ für a_b', '5 $ für a\\_b'],
  ['note', '\\url{https://a.b/c_d#e%20f} \\href{x_y#z}{g_h} \\autocite[S. 3]{k_1} \\texttt{i_j}', '\\url{https://a.b/c_d#e%20f} \\href{x_y#z}{g\\_h} \\autocite[S. 3]{k_1} \\texttt{i\\_j}'], ['author', 'xdata=leute_a-author-1 and A & B', 'xdata=leute_a-author-1 and A \\& B'],
  ...['url', 'doi', 'file', 'eprint', 'crossref', 'xref', 'xdata', 'ids', 'related', 'entryset', 'keywords', 'options', 'bdsk-url-1'].map((n) => [n, 'a_b&c%d#e', 'a_b&c%d#e']),
]) { eq(S.written(name, v), want, name); eq(S.written(name, want), want, `${name} twice`) }

// ---- Names: what stands in braces is one
const who = (s) => S.names(one(`@a{b, author={${s}}}`)).map((p) => [p.last, p.first].filter(Boolean).join('|')), key = (author, more = {}) => S.makeKey({ type: 'book', fields: { author, year: '2024', ...more } }, new Set())
eq(who('{World Health Organization}'), ['World Health Organization']); eq(who('{Müller and Söhne GmbH} and Muster, Mia'), ['Müller and Söhne GmbH', 'Muster|Mia']); eq(who('{Müller, Söhne und Co}'), ['Müller, Söhne und Co'])
eq(who('{\\"O}zer, Ay{\\c s}e and Jan Nov\\v ak and Ludwig {van der Berg} and Mia~Muster AND\n {{BMBF}}'), ['Özer|Ayşe', 'Novǎk|Jan', 'van der Berg|Ludwig', 'Muster|Mia', 'BMBF']); eq(who('{offen'.concat('} and {A} B')), ['offen', 'B|A'])
eq(key('{World Health Organization}'), 'worldhealthorganization2024'); eq(key('{Müller and Söhne GmbH} and Muster, Mia'), 'muellerandsoehnegmbh2024'); eq(key('M{\\"u}ller, Mia'), 'mueller2024'); eq(key('Mia Muster'), 'muster2024'); eq(key('', { editor: 'Probe, Paula' }), 'probe2024')
eq(S.shortAuthor({ fields: { author: '{A and B} and Muster, Mia' } }), '{A and B} \\& Muster')
{ // The same from a catalogue
  const got = S.fromCrossref({ message: { type: 'book', title: ['T'], publisher: 'V', issued: { 'date-parts': [[2024]] }, author: [{ name: 'Müller and Söhne GmbH' }, { family: 'Muster', given: 'Mia' }] } }), bib = S.toBib(got, S.makeKey(got, new Set()))
  assert.match(bib, /^@book\{muellerandsoehnegmbh2024,\n  author = \{\{Müller and Söhne GmbH\} and Muster, Mia\}/); eq(S.show(got.fields.author), 'Müller and Söhne GmbH and Muster, Mia')
}

// ---- Twice
const same = (s) => S.twice(S.readBib(s).entries).map((g) => `${g.why}:${g.entries.map((e) => e.key)}`)
eq(same('@a{a, doi={https://doi.org/10.1/X}} @a{b, doi={10.1/x}} @a{c, title={Die {DNA}}, year=2020, author={Muster, J.}} @a{d, title={Die DNA.}, date={2020-03}, author={Jonas Muster}} @a{e, title={Die DNA}, year=2020, author={Wer, Anders}} @a{f, title={Die DNA}}'), ['doi:a,b', 'title:c,d'])
eq(same('@a{a, x={1}} @b{a} @incollection{c, isbn={978-3-16-148410-0}} @book{d, isbn={9783161484100}} @book{e, isbn={3-16-148410-X}}'), ['key:a,a', 'isbn:d,e'])

eq(same('@a{a, title={T}, year=2020, author={{Müller and Söhne GmbH}}} @a{b, title={T}, year=2020, author={{Meier and Söhne GmbH}}} @a{c, title={U}, year=2020, author={{World Health Organization}}} @a{d, title={U}, year=2020, author={World Health Organization}} @a{e, title={U}, year=2020, author={{Andere Organization}}}'), ['title:c,d'])

// ---- Cited
const uses = (...t) => { const u = S.usesIn(t.map((content, i) => (typeof content === 'string' ? { name: i ? `t${i}.tex` : 'main.tex', content } : content))); return [u.doubt, u.all, [...u.cited].map(([k, n]) => (n > 1 ? `${k}*${n}` : k)).join()] }
eq(uses('\\cite{a, b}\\parencite[vgl.][S.~{3}]{c}\\Textcite*{d}\\cites(x)(y)[1]{e}[2][3]{f}\\volcite{2}[7]{g}\\citep[see][]{a}\\nocite{h}\\bibentry{i}\\citefield{j}{title}', '\\footcite{k,\n l}'), ['', false, 'a*2,b,c,d,e,f,2,g,h,i,j,k,l'])
eq(uses('\\nocite{*} % \\cite{a}\n50\\% \\cite{b} \\url{x%20y} \\cite{c}\\verb|%| \\cite{d}\\setcitestyle{e}\\DeclareCiteCommand{f}'), ['', true, 'b,c,d'])
eq(uses('\\newcommand{\\siehe}[1]{(\\cite{#1})}\\siehe{a}'), ['', false, 'a'])
eq(uses('\\newcommand{\\siehe}[1]{(\\cite{#1})}\\siehe{a\\x}')[0], 'made')
eq(uses('\\foreach\\k in {1,2}{\\cite{b\\k}}')[0], 'made')
eq(uses('\\input{../anders}')[0], 'file'); eq(uses('\\input{t1}\\input glyphtounicode', 'x')[0], ''); eq(uses({ name: 'a.bib', content: '' })[0], 'none')
const use = (text, bib) => { const { entries } = S.readBib(bib), u = S.useOf(entries[0], S.usesIn([{ name: 'main.tex', content: text }]), S.usedBy([entries])); return [u.times, u.by.map((x) => `${x.field}:${x.key}`).join(), u.sure] }
eq(use('\\cite{alt}', '@a{a, ids={alt}}'), [1, '', true]); eq(use('x', '@a{a} @b{b, crossref={a}} @b{c, xdata={x, a}} @b{d, author={xdata=a-author-1}}'), [0, 'crossref:b,xdata:c', true]); eq(use('\\unbekannt{a}', '@a{a}'), [0, '', false])

const many = Array.from({ length: 5000 }, (_, i) => `@article{k${i},\n  author = {Muster, J${i}},\n  title = {Titel ${i}},\n  journal = {Z},\n  year = {2020}\n}\n`).join('\n'), t0 = performance.now(), big = S.readBib(many)
S.twice(big.entries); assert(S.change(many, big.entries[2500], typed({ 1: 'Neu' }))); const took = performance.now() - t0
assert(took < 3000, `too slow: ${took}`)
console.log(`sources: all fine (${Math.round(took)} ms for 5000)`)
