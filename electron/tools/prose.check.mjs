/** Checks which text the grammar check gets to see, and that every letter knows its place in the code. Needs neither LanguageTool nor Java. */
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const tmp = mkdtempSync(join(tmpdir(), 'blattwerk-prose-')), outfile = join(tmp, 'prose.mjs')
await build({ entryPoints: [join(dirname(fileURLToPath(import.meta.url)), '../../src/latex/prose.ts')], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' })
const P = await import(pathToFileURL(outfile).href)
rmSync(tmp, { recursive: true, maxRetries: 5 })

const babel = { name: 'main.tex', content: '\\usepackage[ngerman]{babel}' }
const read = (s, lang = 'de-DE', files = [babel]) => {
  const all = P.prose(s, files, lang)
  for (const p of all) {
    assert(p.from.length === p.text.length && p.to.length === p.text.length)
    for (let i = 0; i < p.text.length; i++) {
      const code = s.slice(p.from[i], p.to[i])
      assert(p.to[i] > p.from[i] && (!i || p.from[i] >= p.from[i - 1]), `order: ${s}`)
      if (code.length === 1 && !/[~`"}]/.test(code) && !p.holes.some((h) => h[0] <= i && h[1] > i)) assert(code === p.text[i] || (/\s/.test(code) && /\s/.test(p.text[i])), `${JSON.stringify(code)} is not ${JSON.stringify(p.text[i])}`)
    }
  }
  return all
}
const is = (s, want, ...more) => assert.deepEqual(read(s, ...more).map((p) => p.text), want, s)

is('Ein \\textbf{fetter} Text % nicht das\n  geht weiter.\n\nNeu.', ['Ein fetter Text geht weiter.', 'Neu.'])
is('Wort% weg\n  teil', ['Wortteil'])
is('Sei $x$ groß, dann gilt \\[ a = b. \\] Und \\(y\\).', ['Sei X groß, dann gilt X. Und X.'])
is('Es gilt\n\\begin{align*}\n a &= b \\\\\n c &= d,\n\\end{align*}\nwobei hier.', ['Es gilt X, wobei hier.'])
is('Das steht bei Meier \\cite[S.~5]{a}\\footnote{Eine Note.}. Und \\cite{b} sagt \\label{x} das~\\cite{c}', ['Eine Note.', 'Das steht bei Meier. Und X sagt das'])
is('Siehe Abschnitt~\\ref{sec:a}, \\textcite{b} und (\\cite{c}).', ['Siehe Abschnitt\u00a01, X und (X).'])
is('\\section[Kurz]{Lang \\label{a}}\\label{b}\nText.\\caption{Ein Bild}', ['Kurz', 'Lang', 'Ein Bild', 'Text.'])
is('\\verb|a b| und \\texttt{x_y} und \\url{http://a.b/%c} da.\n\\begin{verbatim}\nNein $\n\\end{verbatim}\n\\begin{comment}Nein\\end{comment}Ja.', ['X und X und X da.', 'Ja.'])
is('M\\"adchen, M\\"{a}dchen, M{\\"a}dchen, M"adchen, Stra\\ss e, caf\\\'e, a\u0308', ['Mädchen, Mädchen, Mädchen, Mädchen, Straße, café, ä'])
is('"`Ja"\', ,,nein``, \\enquote{doch} \\glqq so\\grqq{}', ['„Ja“, „nein“, „doch“ „so“'])
is('``Yes\'\' --- 1--2 \\& 5\\,\\% \\dots', ['“Yes” — 1–2 & 5\u00a0% …'], 'en-US', [])
is('Druck"-erei"=Tür\\-en', ['Druckerei-Türen'])
is('\\begin{tabular}{lr}\\toprule Kopf & Zahl \\\\ \\multicolumn{2}{c}{Beides} \\\\\\end{tabular}', ['Kopf', 'Zahl', 'Beides'])
is('\\begin{itemize}\\item[Punkt] eins\\item zwei\\end{itemize}', ['Punkt', 'eins', 'zwei'])
is('\\documentclass{article}\\title{Der Titel}\\author{Xyz}% \\title{nein}\n\\newcommand{\\zB}{z.B.}\\begin{document}Also \\zB{} so. \\meins{a}{b} da.\\end{document} nicht', ['Der Titel', 'Also X so. X da.'], 'de-DE', [{ name: 'a.tex', content: '\\newcommand{\\zB}{z.B.}' }])
is('{\\bfseries Fett} und \\"', ['Fett und'])
for (const s of ['$', '\\', '\\begin{', '\\begin{align} a', '\\section{', '\\footnote{a', '{', '}}', '\\verb', '\\enquote{a', '%', '\\cite', '"', '\\begin{tabular}', '\\foreignlanguage{english}', '\\item[', '\\end{document}']) read(`Hallo ${s}`)
const two = read('Er sagt \\foreignlanguage{english}{hello there} laut.\\selectlanguage{french}Non.\\selectlanguage{ngerman}Ja.\\begin{otherlanguage}{british}Colour.\\end{otherlanguage}Gut.', 'de-AT')
assert.deepEqual(two.map((p) => [p.text, p.lang]), [['hello there', 'en-US'], ['Er sagt X laut.', 'de-AT'], ['Ja.', 'de-AT'], ['Colour.', 'en-GB'], ['Gut.', 'de-AT']])
const long = read('Das ist ein ganzer Satz. '.repeat(900))
assert(long.length > 3 && long.every((p) => p.text.length <= 6000 && /^Das.*Satz\. ?$/.test(p.text)))

// One language after the other, the rare one first, and in each the closest to the cursor first
const mix = read(`Eins hier.\n\n\\foreignlanguage{english}{one}\n\nZwei ${'da '.repeat(40)}.\n\n\\foreignlanguage{english}{two}\n\nDrei.`), kept = P.mainly(mix)
assert.deepEqual(kept, ['de-DE'])
assert.deepEqual(P.ordered(mix.filter((p) => !/X/.test(p.text)), kept, 9999).map((p) => p.text.split(' ')[0]), ['two', 'one', 'Drei.', 'Zwei', 'Eins'])
assert.deepEqual(P.mainly(read('Ein Satz.\\begin{otherlanguage}{english}One sentence.\\end{otherlanguage}')), ['de-DE', 'en-US'])

const lang = (s) => P.languageOf([{ name: 'main.tex', content: s }], { name: 'main.tex', content: s })
for (const [s, want] of [['\\usepackage[english,ngerman]{babel}', 'de-DE'], ['\\usepackage[main=naustrian,english]{babel}', 'de-AT'], ['\\documentclass[ngerman]{a}\\usepackage{babel}', 'de-DE'], ['\\setmainlanguage[variant=british]{english}', 'en-GB'], ['\\setmainlanguage[variant=swiss]{german}', 'de-CH'], ['\\usepackage[french]{babel}', null], ['% \\usepackage[french]{babel}', undefined]]) assert.equal(lang(s), want, s)

/** Finds `word`, takes the suggestion and gives back the new code. */
const swap = (s, word, want, more = {}) => {
  for (const p of read(s)) {
    const at = p.text.indexOf(word)
    if (at < 0) continue
    const [h] = P.hits(p, [{ from: at, to: at + word.length, pattern: [at, at + word.length], rule: 'R', kind: 'word', short: '', message: '', suggestions: [want], ...more }])
    if (!h) return null
    const x = h.fixes[0]
    return x ? s.slice(0, h.from + x.from) + x.insert + s.slice(h.from + x.to) : 'by hand'
  }
}
assert.equal(swap('Das \\emph{M\\"adhcen} da', 'Mädhcen', 'Mädchen'), 'Das \\emph{M\\"adchen} da')
assert.equal(swap('Ein \\textbf{Hau}s da', 'Haus', 'Maus'), 'Ein \\textbf{Mau}s da')
assert.equal(swap('Ein \\textbf{Hau}s da', 'Haus', 'Hat'), 'by hand')
assert.equal(swap('Er weiß\\footnote{x} dass', 'weiß dass', 'weiß, dass'), 'Er weiß,\\footnote{x} dass')
assert.equal(swap('Mehr als 5 Prozent', '5 Prozent', '5 %'), 'Mehr als 5 \\%')
assert.equal(swap('ein $x$ da', 'ein X', 'eine X', { kind: 'grammar' }), null)
assert.equal(swap('Feler $x$ da', 'Feler', 'Fehler'), 'Fehler $x$ da')
console.log('text for the grammar check: all fine')
