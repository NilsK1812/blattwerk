/** Runs the finished bridge once without anything of Node, as in the page. Should it stop halfway, the page would never ask the app for anything. Part of: npm run bridge */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const none = () => {}, page = { addEventListener: none, document: {}, navigator: {}, location: { hash: '' }, __TAURI_INTERNALS__: { invoke: async () => {} } }
page.window = page
runInNewContext(readFileSync(process.argv[2] ?? 'dist-tauri/bridge.js', 'utf8'), page)
assert.equal(typeof page.blattwerk.load, 'function')
