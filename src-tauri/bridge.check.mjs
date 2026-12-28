/** Runs the finished bridge once without anything of Node, as in the page. Should it stop halfway, the page would never ask the app for anything. Part of: npm run bridge */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const none = () => {}, page = { addEventListener: none, document: {}, navigator: {}, location: { hash: '' }, __TAURI_INTERNALS__: { invoke: async () => {} } }
page.window = page
runInNewContext(readFileSync(process.argv[2] ?? 'dist-tauri/bridge.js', 'utf8'), page)
assert.equal(typeof page.blattwerk.load, 'function')

// ---- Every key counts once: either the menu bar hears it or the page hands it on
const run = async (system, look) => {
  const heard = [], sent = [], here = { addEventListener: (name, f) => { if (name === 'keydown') heard.push(f) }, removeEventListener: none, document: {}, navigator: {}, location: { hash: '' }, CustomEvent: class {}, structuredClone,
    __TAURI_INTERNALS__: { invoke: async (name, x) => { if (name === 'keys' || name === 'zoom') sent.push(x.typed ?? `zoom ${x.step}`); return name === 'load' ? [{ projects: [], files: {}, later: [], wrote: [], tags: [], library: '' }, { look }] : undefined } } }
  here.window = here
  runInNewContext(built(system), here); await here.blattwerk.load()
  const press = (key, more = {}) => { const e = { key, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, target: { closest: () => null }, preventDefault() { this.defaultPrevented = true }, ...more }; for (const f of heard) f(e) }
  press('k'); press('S', { shiftKey: true }); press('F11', { ctrlKey: false }); press('+'); press('b', { defaultPrevented: true }); press('q', { altKey: true }); press('x', { ctrlKey: false }); press('z', { target: { closest: () => ({}) } })
  const all = [...sent]; sent.length = 0
  // Changing the interface changes who listens.
  await here.blattwerk.prefs({ look: look === 'new' ? 'classic' : 'new' }); press('k')
  return [all, [...sent]]
}
const { buildSync } = await import('esbuild'), built = (system) => buildSync({ entryPoints: [fileURLToPath(new URL('bridge.ts', import.meta.url))], bundle: true, write: false, target: 'safari16', define: { 'process.platform': JSON.stringify(system) } }).outputFiles[0].text
const all = ['CmdOrCtrl+K', 'Shift+CmdOrCtrl+S', 'F11', 'zoom 1'], bar = ['zoom 1'], k = ['CmdOrCtrl+K']
assert.deepEqual([await run('win32', 'classic'), await run('win32', 'new')], [[all, k], [all, k]])
assert.deepEqual([await run('linux', 'classic'), await run('linux', 'new')], [[bar, k], [all, []]])
assert.deepEqual([await run('darwin', 'classic'), await run('darwin', 'new')], [[[], []], [[], []]])
