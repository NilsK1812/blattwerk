/** Uses the packed prototype like a person would, with an empty test folder. Needs a build with: npm run tauri -- --features measure */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const program = join(dirname(fileURLToPath(import.meta.url)), 'target/release/bundle/macos/Blattwerk Prototype.app/Contents/MacOS/blattwerk-prototype')
const home = realpathSync(mkdtempSync('/tmp/Blattwerk Prüfung ')), project = join(home, 'Documents/Blattwerk/Balkon'), main = join(project, 'main.tex'), secret = join(home, 'secret.txt'), escaped = join(home, 'escaped.txt')
const tex = (body, head = '') => `\\documentclass{article}\n${head}\\begin{document}\n${body}\n\\end{document}\n`

/** Runs in the page. */
const page = async (report, { first, wrong, evil, last }) => {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms)), until = async (what, look) => { for (let n = 0; n < 600; n++, await wait(50)) { const x = await look(); if (x) return x } throw new Error(`Waited in vain: ${what}`) }
  const view = () => { const c = document.querySelector('.cm-content'); return c?.cmTile?.view ?? c?.cmView?.view }, type = (text) => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: text } })
  const saved = async (text) => { const d = await blattwerk.scan().then(() => window.__TAURI_INTERNALS__.invoke('load')); return d[0].files.find((f) => f.name === 'main.tex').content === text }
  const broken = []; addEventListener('securitypolicyviolation', (e) => broken.push(`${e.violatedDirective} ${e.blockedURI}`)); addEventListener('error', (e) => broken.push(e.message))
  try {
    (await until('the project is listed', () => document.querySelector('main .c-title a'))).click()
    await until('the first PDF', () => document.querySelector('.pdf-sheet canvas'))
    const id = decodeURIComponent(location.hash.split('/')[2]), out = { shown: (await until('its text', () => document.querySelector('.pdf-text')?.textContent)) }
    type(first); await until('the text is saved', () => saved(first)); report({ at: 'saved' })
    const made = await blattwerk.compile(id, 'main.tex'); Object.assign(out, { state: made.state, sync: made.built.sync.files, pdf: String.fromCharCode(...made.built.pdf.slice(0, 5)) })
    type(wrong); await until('the mistake is saved', () => saved(wrong)); out.wrong = (await blattwerk.compile(id, 'main.tex')).notes[0]
    type(evil); await until('the evil text is saved', () => saved(evil)); out.evil = await blattwerk.compile(id, 'main.tex').then((x) => ({ state: x.state, notes: JSON.stringify(x.notes), log: x.built ? x.built.pdf.length : 0 }))
    out.refused = await Promise.all([['write', { id, was: null, now: { name: '../../../escaped.txt', content: 'x' } }], ['compile', { id, main: '../../../secret.txt' }], ['made', { id: '../..', sync: false }], ['plugin:event|emit', { event: 'x' }], ['plugin:webview|create_webview_window', { options: { label: 'x', url: 'https://example.com' } }]].map(([n, a]) => window.__TAURI_INTERNALS__.invoke(n, a).then(() => `${n} worked`, () => 'no')))
    out.broken = broken
    type(last); report({ at: 'end', ...out }); window.dispatchEvent(new Event('blattwerk-flush'))
  } catch (e) { report({ at: 'error', message: String(e), broken, text: document.body.innerText.slice(0, 800) }) }
}

try {
  mkdirSync(project, { recursive: true }); writeFileSync(main, tex('Anfang')); writeFileSync(secret, 'STRENGGEHEIM')
  const texts = { first: tex('Größe und Kräuter'), wrong: tex('Hallo \\gibtesnicht'), last: tex('Zuletzt getippt'),
    evil: tex(`\\openin\\f="${secret}" \\ifeof\\f ZU\\else \\errmessage{OFFEN}\\fi \\immediate\\write18{echo x > "${escaped}"} \\immediate\\openout\\o="${escaped}" \\immediate\\write\\o{x}\\immediate\\closeout\\o x`, '\\newread\\f \\newwrite\\o\n') }
  writeFileSync(join(home, 'page.js'), `;(${page})((x) => window.__TAURI_INTERNALS__.invoke('report', { text: JSON.stringify(x) }), ${JSON.stringify(texts)})`)
  // HOME is the test folder here too, so that nothing real is opened if this ever fails.
  for (const x of ['', home, `${home}/.`, join(home, 'missing')]) assert.equal(await new Promise((ok) => { const p = spawn(program, { env: { ...process.env, HOME: home, BLATTWERK_HOME: x }, stdio: 'ignore' }).on('exit', ok); setTimeout(() => p.kill('SIGKILL'), 5000).unref() }), 1, `It started with "${x}".`)
  const app = spawn(program, { env: { ...process.env, BLATTWERK_HOME: home, BLATTWERK_OFFLINE: '1', BLATTWERK_SCRIPT: join(home, 'page.js') }, stdio: ['ignore', 'pipe', 'inherit'] })
  let said = ''; app.stdout.on('data', (d) => { said += d })
  const late = setTimeout(() => app.kill('SIGKILL'), 50_000), code = await new Promise((ok) => app.on('exit', ok)); clearTimeout(late)
  const got = said.split('\n').filter(Boolean).map((l) => JSON.parse(l)).at(-1)
  console.log(got)
  assert.equal(got?.at, 'end'); assert.equal(code, 0, 'It did not end by itself.')
  assert.match(got.shown, /Anfang/); assert.deepEqual([got.state, got.pdf, got.sync], ['done', '%PDF-', ['main.tex']])
  assert.deepEqual([got.wrong.kind, got.wrong.line, got.wrong.arg], ['undefined', 3, '\\gibtesnicht'])
  assert.ok(!/OFFEN|STRENG/.test(got.evil.notes)); assert.ok(!existsSync(escaped), 'A document wrote outside of its folder.')
  assert.deepEqual(new Set(got.refused), new Set(['no'])); assert.deepEqual(got.broken, [])
  assert.equal(readFileSync(main, 'utf8'), texts.last, 'What was typed last is lost.')
  console.log('the prototype: all fine')
} finally { rmSync(home, { recursive: true, force: true, maxRetries: 5 }) }
