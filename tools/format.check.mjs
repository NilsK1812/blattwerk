/** Checks what of tex-fmt's answer gets into the text, see src/latex/format.ts, with the tex-fmt in vendor. Run `npm run tools` first. */
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const ROOT = fileURLToPath(new URL('..', import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'blattwerk-format-')), outfile = join(tmp, 'format.mjs')
await build({ entryPoints: [join(ROOT, 'src/latex/format.ts')], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' })
const F = await import(pathToFileURL(outfile).href)
rmSync(tmp, { recursive: true, maxRetries: 5 })
/** With the same arguments as src-tauri/src/format.rs, which is tested on its own. */
const format = (text, { indent, wrap }) => execFileSync(join(ROOT, 'vendor', `${process.platform}-${process.arch}`, `tex-fmt${process.platform === 'win32' ? '.exe' : ''}`), ['--stdin', '--noconfig', '--quiet', ...(wrap ? ['--wraplen', String(wrap)] : ['--nowrap']), ...(indent === 'tab' ? ['--usetabs', '--tabsize', '1'] : ['--tabsize', String(indent)])], { input: text, encoding: 'utf8' })

async function run(text, { name = 'a.tex', style = { indent: 2, wrap: 0 }, files = [], chosen } = {}) {
  const p = F.prepare(name, text, files)
  if ('problem' in p) return p
  const list = F.edits(p, format(p.ask, style), style, chosen), out = F.apply(text, list)
  assert(F.same(p, out), `not the same: ${text}`)
  return out
}
const is = async (text, want, more) => { assert.equal(await run(text, more), want); assert.equal(await run(want, more), want) }

await is('\\begin{itemize}\n\\item a  \n   \\item b\n\\end{itemize}\n\n\n\nc\n', '\\begin{itemize}\n  \\item a\n  \\item b\n\\end{itemize}\n\nc\n')
// A line end where there was no space would print one.
await is('Text\\begin{math}x\\end{math}Text\n', 'Text\\begin{math}x\\end{math}Text\n', { style: { indent: 2, wrap: 80 } })
await is('Text \\begin{math}x\\end{math} \\item da\n', 'Text \\begin{math}x\\end{math} \\item da\n')
await is('{\n\\verb|{ %|  x\n% {  a\tb\n}\n', '{\n  \\verb|{ %|  x\n  % {  a\tb\n}\n')
for (const [name, files] of [['verbatim'], ['lstlisting'], ['minted'], ['mein', [{ name: 'a.sty', content: '\\lstnewenvironment{mein}{}{}' }]]]) await is(`{\n\\begin{${name}}\n } a  \n\n\n\n\tb\n \\end{${name}}\n}\n`, `{\n  \\begin{${name}}\n } a  \n\n\n\n\tb\n \\end{${name}}\n}\n`, { files })
await is(`${'wort '.repeat(14)}\\verb|a b c d e f| x % ${'lang '.repeat(20)}\n`, `${'wort '.repeat(14).trim()}\n\\verb|a b c d e f| x\n% ${'lang '.repeat(20).trim()}\n`, { style: { indent: 'tab', wrap: 80 } })
await is('$]0,1[$\n\n\\newcommand{\\be}{\\begin{equation}}\na\\ \n\u00a0b\n', '$]0,1[$\n\n\\newcommand{\\be}{\\begin{equation}}\na\\ \n\u00a0b\n')
await is('@a{b,\ntitle = {50% {A}},\n}\n', '@a{b,\n    title = {50% {A}},\n}\n', { name: 'a.bib', style: { indent: 4, wrap: 80 } })
await is('{\na  \nb  \n}\n', '{\na  \n  b\n}\n', { chosen: (l) => l === 3 })
assert.deepEqual(await run('a\n\\section{b\n\nc\n'), { problem: 'broken', line: 2 })
assert.deepEqual(await run('{\\obeyspaces a}'), { problem: 'special' })
const p = F.prepare('a.tex', 'a b\n\\verb|c  d|\n', [])
for (const x of ['', 'a\n', 'a c\n\\verb|c  d|\n']) assert.equal(F.edits(p, x, { indent: 2, wrap: 0 }), null)
for (const x of ['ab\n\\verb|c  d|\n', 'a b\n\n\\verb|c  d|\n', 'a b\n\\verb|c d|\n']) assert(!F.same(p, x))
console.log('formatting: all fine')
