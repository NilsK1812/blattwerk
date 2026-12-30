/** Checks which file LaTeX starts with, and the folders in the list of files. Part of: npm run check */
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'

const code = buildSync({ entryPoints: ['src/latex/project.ts'], bundle: true, write: false, format: 'esm' }).outputFiles[0].text
const { mainFile, rootOf, rowsOf, foldersOf } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
const f = (name, content = '') => ({ name, content }), whole = '\\documentclass{article}\n\\begin{document}x\\end{document}'
const main = (...files) => mainFile(files)?.name
assert.equal(main(f('abstract.tex'), f('main.tex', '% \\documentclass{x}\n\\section{Eins}'), f('Thesis.tex', whole)), 'Thesis.tex')
assert.equal(main(f('Brief.tex', whole), f('main.tex', whole)), 'main.tex')
assert.equal(main(f('kopf.tex', '\\documentclass{article}'), f('main.tex', '\\input{kopf}\\begin{document}x\\end{document}')), 'main.tex')
assert.equal(main(f('a.tex'), f('main.tex')), 'main.tex')
assert.equal(rootOf([f('main.tex', 'x'), f('Thesis.tex', whole)], 'main.tex').name, 'Thesis.tex')
const names = ['main.tex', 'images/b10.png', 'images/b2.png', 'images/results/a.png', 'images2/c.png'], rows = (...open) => rowsOf(names, new Set(open)).map((r) => `${r.depth} ${r.path}`)
assert.deepEqual(rows(), ['0 images/', '0 images2/', '0 main.tex'])
assert.deepEqual(rows('images/'), ['0 images/', '1 images/results/', '1 images/b2.png', '1 images/b10.png', '0 images2/', '0 main.tex'])
assert.deepEqual(foldersOf('images/results/a.png'), ['images/', 'images/results/'])
console.log('main file and folders: all fine')
