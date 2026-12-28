/** Checks which names the page gives to files, see src/names.ts. The app itself refuses all others, see src-tauri/src/place.rs. */
import { strict as assert } from 'node:assert'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const WIN = process.platform === 'win32'
const { outputFiles: [{ text }] } = await build({ entryPoints: [fileURLToPath(new URL('../src/names.ts', import.meta.url))], format: 'esm', write: false, logLevel: 'error' })
const { forWindows, goodName } = await import(`data:text/javascript,${encodeURIComponent(text)}`)
for (const [name, want] of [['main.tex', 'main.tex'], ['Größe 1.tex', 'Größe 1.tex'], ['a:b?.tex', 'a_b_.tex'], ['a\\b', 'a_b'], ['nul.tex', 'nul_.tex'], ['COM1', 'COM1_'], ['console.tex', 'console.tex'], ['Ende. ', 'Ende__'], ['CON .txt', 'CON_ .txt']]) assert.equal(forWindows(name), want, name)
assert.equal(goodName('teil/aux.tex'), WIN ? 'teil/aux_.tex' : 'teil/aux.tex')
for (const [name, want] of [['../../x.tex', 'x.tex'], ['/.git/config', '_git/config'], ['', 'file']]) assert.equal(goodName(name), want)
console.log('names of files: all fine')
