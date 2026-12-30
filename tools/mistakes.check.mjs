/** Checks that a mistake LaTeX went on after is found at its exact place, with what Tectonic really says. Part of: npm run check */
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'

const code = buildSync({ entryPoints: ['src-tauri/texlog.ts'], bundle: true, write: false, format: 'esm' }).outputFiles[0].text
const { mistakes } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
const AMP = 'Misplaced alignment tab character &'
/** `list`: file, line, message, and how LaTeX quotes the text. */
const found = (files, list, bbl = '') => mistakes(`note: Running TeX ...\nerror: main.tex:1: Undefined control sequence\nnote: Rerunning TeX because "main.aux" changed ...\n${list.map(([f, n, said]) => `error: ${f}:${n}: ${said}\n`).join('')}`,
  `(main.tex\n${list.map(([, , said, quoted]) => `! ${said}.\n${quoted}\nHelp.\n\n`).join('')}`, bbl, new Map(Object.entries(files)), 'main.tex').map((n) => [n.file, n.line, n.kind, n.spot?.at, n.spot?.text])
const line = 'Hallo \\nichtda Welt, ein_strich und R & D'
assert.deepEqual(found({ 'main.tex': `a\nb\n${line}\n` }, [
  ['main.tex', 3, 'Undefined control sequence', 'l.3 Hallo \\nichtda\n                   Welt, ein_strich und R & D'],
  ['main.tex', 3, 'Missing $ inserted', '<inserted text> \n                $\nl.3 Hallo \\nichtda Welt, ein_\n                             strich und R & D'],
  ['main.tex', 3, AMP, 'l.3 Hallo \\nichtda Welt, ein_strich und R &\n                                            D'],
]), [['main.tex', 3, 'undefined', 6, '\\nichtda'], ['main.tex', 3, 'math', 24, '_'], ['main.tex', 3, 'alignment', 38, '&']])
// An argument over two lines, with a tab; and what the table of contents repeats counts once.
assert.deepEqual(found({ 'main.tex': '\\section{Lachs & Forelle}\n\t\\textbf{fett \\kaputt\n\tund} Text' }, [
  ['main.toc', 1, AMP, '<argument> \\numberline {1}Lachs &\n                                  Forelle\nl.1 ...ction}{\\numberline {1}Lachs & Forelle}{1}{}\n                                                  %'],
  ['main.tex', 1, AMP, '<argument> Lachs &\n                   Forelle\nl.1 \\section{Lachs & Forelle}\n                             '],
  ['main.tex', 3, 'Undefined control sequence', '<argument> fett \\kaputt \n                        und\nl.3 ^^Iund}\n           Text'],
]), [['main.tex', 1, 'alignment', 15, '&'], ['main.tex', 2, 'undefined', 14, '\\kaputt']])
// The bibliography: BibTeX says in which source, biblatex only what it was printing. An & in an address is fine.
const bib = '@article{a, url={x?a=1&b=2},\n  title={The Success of R&D Projects}}\n@article{b,\n  journal={Fish & Chips}}\n', tex = '\\cite{a}\n\\end{document}'
assert.deepEqual(found({ 'main.tex': tex, 'q.bib': bib }, [['main.bbl', 3, AMP, 'l.3 ``The success of r&\n                       d projects']], '\\begin{thebibliography}{1}\n\\bibitem{a}\n``The success of r&d projects'), [['q.bib', 2, 'alignment', 25, '&']])
assert.deepEqual(found({ 'main.tex': tex, 'q.bib': bib }, [['main.tex', 2, AMP, '<argument> Fish &\n                  Chips\nl.2 \\end\n        {document}']]), [['q.bib', 4, 'alignment', 16, '&']])
console.log('places of mistakes: all fine')
