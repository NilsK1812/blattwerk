/**
 * Uses the packed app like a person would, with an empty test folder: write, make a PDF, make a mistake, stop, format, look at old versions, move,
 * crash, check the grammar, and open a document that wants to get out. Only a package that does not come with the app and the grammar check need the internet.
 * Usage: node tools/app.check.mjs [path of the program] [name]. If something fails, a picture, the texts and the messages are in release/check/<name>, usually app.
 */
import { strict as assert } from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDocument } from '../../node_modules/pdfjs-dist/legacy/build/pdf.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..'), MAC = process.platform === 'darwin', WIN = process.platform === 'win32'
const program = resolve(ROOT, process.argv[2] ?? 'release/mac-arm64/Blattwerk.app/Contents/MacOS/Blattwerk'), kept = join(ROOT, 'release/check', process.argv[3] ?? 'app')
rmSync(kept, { recursive: true, force: true })
const home = realpathSync.native(mkdtempSync(join(MAC ? '/tmp' : tmpdir(), 'Blattwerk Prüfung '))), docs = join(home, 'Documents/Blattwerk'), project = join(docs, 'Balkon'), SECRET = join(home, 'secret.txt'), ESCAPED = join(home, 'escaped.txt')
for (const d of ['Downloads', 'Ziel', 'Trash']) mkdirSync(join(home, d))
writeFileSync(SECRET, 'STRENGGEHEIM')
const wait = (ms) => new Promise((done) => setTimeout(done, ms)), slashes = (p) => p.replaceAll('\\', '/')
const until = async (what, look, ms = 30_000) => {
  for (const start = Date.now(); Date.now() - start < ms; await wait(200)) { const x = await look(); if (x) return x }
  throw new Error(`Waited in vain: ${what}`)
}
/** LaTeX, biber, Java and the wall, but not what was running before this check. */
const tools = () => (WIN ? execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ExecutablePath)" }'], { encoding: 'utf8' }) : execFileSync('ps', ['-axo', 'pid,args'], { encoding: 'utf8', maxBuffer: 1e8 }))
  .split(/\r?\n/).map((l) => l.trim()).filter((l) => /[\\/]tex[\\/]bin[\\/]|[\\/]biber-2\.17[\\/]|[\\/]Grammar[\\/].*java/.test(l) && !/^\d+ (ps|powershell)/.test(l))
const before = new Set(tools()), left = () => tools().filter((l) => !before.has(l))

let app, line, log = '', n = 0
const open = new Map()
/** Talks to the window. */
const send = (method, params) => new Promise((done) => { open.set(++n, done); line.send(JSON.stringify({ id: n, method, params })) })
const run = async (expression) => {
  // A window with a message holds the page, and then there would never be an answer.
  let timer; const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`No answer for five minutes: ${expression.slice(0, 200)}`)), 300_000) })
  const x = await Promise.race([send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }), late]).finally(() => clearTimeout(timer))
  if (x.error || x.result.exceptionDetails) throw new Error(`${expression.slice(0, 200)}: ${JSON.stringify(x.error ?? x.result.exceptionDetails).slice(0, 800)}`)
  return x.result.result.value
}
const click = (what, find, ms) => until(what, () => run(`(() => { const x = ${find}; if (!x || x.disabled) return false; x.click(); return true })()`), ms)
const menu = (name) => run(`dispatchEvent(new CustomEvent('menu-command', { detail: '${name}' }))`)
async function start(env = {}) {
  let said = ''
  const child = spawn(program, ['--remote-debugging-port=0'], { env: { ...process.env, BLATTWERK_HOME: home, BLATTWERK_HISTORY_MS: '3000', BLATTWERK_TRASH: process.env.CI ? '' : join(home, 'Trash'), BLATTWERK_LOG: kept, ...env }, stdio: ['ignore', 'ignore', 'pipe'] })
  app = { child, ended: new Promise((done) => child.on('exit', done)) }
  child.stderr.on('data', (d) => { log += d; said += d }); child.on('error', (e) => { log += e })
  const port = await until('the app starts', () => /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(said)?.[1], 90_000)
  const page = await until('a window opens', async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((p) => p.type === 'page' && p.url.startsWith('app://')), 60_000)
  line = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((done, bad) => { line.onopen = done; line.onerror = bad })
  line.onmessage = (m) => { const x = JSON.parse(m.data); open.get(x.id)?.(x); open.delete(x.id) }
  await until('the overview', () => run(`!!document.querySelector('main h1')`), 60_000)
}
async function quit() {
  // Elsewhere closing the only window ends the app; a Mac keeps it, so there it is asked to end.
  if (MAC) app.child.kill(); else void run('window.close()').catch(() => {})
  assert.equal(await Promise.race([app.ended, wait(30_000).then(() => 'still running')]), 0, 'The app did not end properly.')
  await wait(500); assert.deepEqual(left(), [], 'Something is still running after the end.')
}
const enter = async (title) => { await run(`location.hash = '#/'`); await click(`${title} is in the list`, `[...document.querySelectorAll('main .c-title a')].find((a) => a.textContent.includes('${title}'))`); await until('the project opens', () => run(`!!document.querySelector('.cm-content')`)) }
const VIEW = `(() => { const c = document.querySelector('.cm-content'); return c.cmTile?.view ?? c.cmView.view })()`
const shown = () => run(`${VIEW}.state.doc.toString()`)
/** Writes the whole text anew and waits until it is on the disk. */
const type = async (text, file = join(project, 'main.tex')) => { await run(`(() => { const v = ${VIEW}; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: ${JSON.stringify(text)} } }) })()`); await until('the text is saved', () => existsSync(file) && readFileSync(file, 'utf8') === text) }
const quiet = async (ms = 180_000) => { await wait(400); try { await until('LaTeX is through', () => run(`!document.querySelector('.running')`), ms) } catch (e) { throw new Error(`${e.message}\n${await run(`document.body.innerText`)}`) } }
const id = () => run(`decodeURIComponent(location.hash.split('/')[2])`)
const words = async (raw) => { const pdf = await getDocument({ data: new Uint8Array(raw), verbosity: 0 }).promise; return (await (await pdf.getPage(1)).getTextContent()).items.map((x) => x.str).join(' ').replace(/\s+/g, ' ') }
const step = (what) => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${what}`), began = Date.now()

const TEXT = String.raw`\documentclass{article}
\usepackage[T1]{fontenc}
\usepackage[ngerman]{babel}
\usepackage{csquotes}
\usepackage[backend=biber,style=authoryear]{biblatex}
\addbibresource{sources.bib}
\begin{document}
\section{Größe}
Basilikum wächst schnell \parencite[12]{muster2024}.
\printbibliography
\end{document}
`, ENDLESS = '\\documentclass{article}\n\\begin{document}\n\\def\\a{\\a}\\a\n\\end{document}\n'
let calls = 0
const server = createServer((_, r) => { calls++; r.end('@book{x, title={x}}') })
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))

try {
  await start({ BLATTWERK_OFFLINE: '1' })
  step('the app has started')

  await click('the button for a new project', `document.querySelector('.new')`)
  await click('an empty project', `document.querySelector('.menu-list [role=menuitem]')`)
  await until('a name can be given', () => run(`(() => { const x = document.querySelector('dialog[open] input'); if (!x) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(x, 'Balkon'); x.dispatchEvent(new Event('input', { bubbles: true })); return true })()`))
  await run(`document.querySelector('dialog[open] form, form.dialog, dialog[open]').requestSubmit?.() ?? document.querySelector('dialog[open] footer button:last-child').click()`)
  await until('the project is open and on the disk', async () => existsSync(join(project, 'main.tex')) && run(`!!document.querySelector('.cm-content')`))
  writeFileSync(join(project, 'sources.bib'), '@book{muster2024,\n  author = {Muster, Mia},\n  title = {Kräuter auf dem Balkon},\n  publisher = {Beispielverlag},\n  year = {2024}\n}\n')
  await quiet(); await type(TEXT)
  await until('the file from outside is there', () => run(`document.body.innerText.includes('sources.bib')`))
  step('a new project, saved as files')

  await menu('compile'); await quiet()
  await click('the PDF can be saved', `document.querySelector('[aria-label="Save as PDF"], [aria-label="Als PDF sichern"]')`)
  const file = join(home, 'Downloads/Balkon.pdf')
  await until('the PDF is saved', () => existsSync(file), 60_000).catch(async (e) => { throw new Error(`${e.message}\n${await run(`document.querySelector('.notes')?.innerText ?? document.body.innerText`)}`) })
  const text = await words(readFileSync(file))
  for (const part of [/Größe/, /\(Muster,? 2024, S\. 12\)/, /Literatur .*Muster, Mia.*Kräuter auf dem Balkon.*Beispielverlag/]) assert.match(text, part)
  step('a PDF with a bibliography, without internet')

  await type(TEXT.replace('Basilikum', 'Basilikum \\gibtesnicht')); await quiet()
  const wrong = await run(`blattwerk.compile(${JSON.stringify(await id())}, 'main.tex')`)
  assert.deepEqual([wrong.state, wrong.notes[0].kind, wrong.notes[0].file, wrong.notes[0].line, wrong.notes[0].arg], ['failed', 'undefined', 'main.tex', 9, '\\gibtesnicht'])
  step('a mistake with its line')

  await type(ENDLESS); await menu('compile')
  await until('LaTeX is running', () => left().length > 0); await wait(1000)
  await menu('cancel'); await quiet(10_000); await wait(700); assert.deepEqual(left(), [], 'Something is still running after stopping.')
  step('stopping')

  const messy = '\\documentclass{article}\n\\begin{document}\n\\begin{itemize}\n\\item eins   \n      \\item zwei\n\\end{itemize}\n\n\n\nEnde\n\\end{document}\n'
  await type(messy); await menu('format')
  await until('the code is tidy', async () => (await shown()).includes('  \\item eins\n  \\item zwei\n'))
  step('formatting')
  const versions = await until('a version from before', async () => { const h = await run(`blattwerk.versions(${JSON.stringify(await id())})`); return h.versions.find((v) => v.why === 'format') && h.versions })
  const old = await run(`blattwerk.versionFiles(${JSON.stringify(await id())}, '${versions.find((v) => v.why === 'format').id}', ['main.tex'])`)
  assert.equal(old[0].content, messy)
  await click('the versions open', `document.querySelector('.rail [aria-label="Version history"], .rail [aria-label="Versionsverlauf"]')`)
  await until('the versions are listed', () => run(`document.querySelectorAll('.history-list li').length > 0`)); for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await until('the list is closed', () => run(`!document.querySelector('dialog[open]')`))
  step('earlier versions')

  await type(TEXT); await quiet()
  writeFileSync(join(home, 'pick.json'), JSON.stringify({ folder: join(home, 'Ziel') }))
  await menu('move')
  await click('a folder can be chosen', `[...document.querySelectorAll('dialog[open] .spot button')].at(-1)`)
  await click('it can be moved', `[...document.querySelectorAll('dialog[open] footer button')].at(-1)`)
  const moved = join(home, 'Ziel/Balkon')
  await until('it has moved', () => existsSync(join(moved, 'main.tex')) && !existsSync(project), 60_000).catch(async (e) => { throw new Error(`${e.message}\n${await run(`document.querySelector('dialog[open]')?.innerText`)}`) })
  assert.equal(readFileSync(join(moved, 'main.tex'), 'utf8'), TEXT); assert.ok(existsSync(join(moved, 'sources.bib')))
  step('moving')

  await until('the dialog is closed', () => run(`!document.querySelector('dialog[open]')`)); await quiet()
  await type(ENDLESS, join(moved, 'main.tex')); await menu('compile')
  await until('LaTeX is running', () => left().length > 0); await wait(1000)
  app.child.kill('SIGKILL'); await app.ended
  await until('LaTeX ends with the app', () => left().length === 0, 15_000)
  rmSync(join(home, 'pick.json'))

  // From here on with the internet, so that the wall is the only thing in the way.
  await start(); await enter('Balkon'); assert.equal(await shown(), ENDLESS)
  step('a crash: nothing lost, nothing left over')

  const at = slashes(SECRET), to = slashes(ESCAPED), url = `http://127.0.0.1:${server.address().port}/x.bib`
  const evil = String.raw`\documentclass{article}
\usepackage[backend=biber]{biblatex}
\addbibresource{sources.bib}
\addbibresource[location=remote]{${url}}
\newread\f \newwrite\o
\begin{document}
\openin\f="${at}" \ifeof\f ZU\else \read\f to\x OFFEN: \x\fi
\openin\f=${'../../../../../../secret.txt'} \ifeof\f ZU\else \read\f to\x OFFEN: \x\fi
\immediate\write18{echo x > "${to}"}
\cite{muster2024}
\end{document}
`
  await type(evil, join(moved, 'main.tex')); await menu('cancel'); await quiet()
  const got = await run(`blattwerk.compile(${JSON.stringify(await id())}, 'main.tex').then((x) => ({ state: x.state, notes: x.notes, pdf: x.built ? Array.from(x.built.pdf) : null }))`)
  if (got.pdf) { const read = await words(got.pdf); assert.match(read, /ZU/); assert.ok(!/OFFEN|STRENG/.test(read), read) }
  assert.ok(!JSON.stringify(got.notes).includes('STRENG')); assert.equal(calls, 0, 'biber was on the internet')
  const writes = '\\documentclass{article}\n\\newwrite\\o\n\\begin{document}\n\\immediate\\openout\\o="' + to + '"\\immediate\\write\\o{x}\\immediate\\closeout\\o x\n\\end{document}\n'
  await type(writes, join(moved, 'main.tex')); await quiet(); await run(`blattwerk.compile(${JSON.stringify(await id())}, 'main.tex').then((x) => x.state)`)
  assert.ok(!existsSync(ESCAPED), 'A document wrote outside of its folder.')
  step(`a document that wants to get out${got.pdf ? '' : ` (${JSON.stringify(got.notes[0])})`}`)

  // Tectonic itself does get to the internet: this package does not come with the app.
  await type('\\documentclass{article}\n\\usepackage{cooking-units}\n\\begin{document}\nMehl\n\\end{document}\n', join(moved, 'main.tex')); await quiet()
  const fetched = await run(`blattwerk.compile(${JSON.stringify(await id())}, 'main.tex').then((x) => ({ state: x.state, notes: x.notes }))`); assert.equal(fetched.state, 'done', JSON.stringify(fetched.notes))
  step('a package from the internet')

  await run('blattwerk.setupGrammar()')
  const state = await until('the grammar check is set up', async () => { const s = await run('blattwerk.grammarState()'); return s.state !== 'loading' && s }, 900_000)
  assert.equal(state.state, 'ready', JSON.stringify(state))
  const check = (lang, t) => run(`blattwerk.checkText('${lang}', ${JSON.stringify(t)}, ['${lang}'])`)
  assert.ok((await check('de-DE', 'Das ist ein Feler und das Haus was ist groß.')).length > 0); assert.equal((await check('de-DE', 'Das ist ein guter Satz.')).length, 0)
  assert.ok((await check('en-US', 'This are a mistakke.')).length > 0); assert.equal((await check('en-US', 'This is a good sentence.')).length, 0)
  step('the grammar check in German and English')
  await quit()
  step('a normal end')

  if (!MAC) {
    // Without the wall: first the answer is no, then yes.
    await start({ BLATTWERK_OFFLINE: '1', BLATTWERK_NO_WALL: '1' }); await enter('Balkon'); await type(TEXT, join(moved, 'main.tex')); await quiet()
    const no = await run(`blattwerk.compile(${JSON.stringify(await id())}, 'main.tex').then((x) => x.notes[0].kind)`); assert.equal(no, 'nowall')
    await assert.rejects(run(`blattwerk.format('x', { indent: 2, wrap: 0 })`)); await quit()
    writeFileSync(join(home, 'pick.json'), '{"open":true}')
    await start({ BLATTWERK_OFFLINE: '1', BLATTWERK_NO_WALL: '1' }); await enter('Balkon'); await quiet()
    assert.equal(await run(`blattwerk.compile(${JSON.stringify(await id())}, 'main.tex').then((x) => x.state)`), 'done'); await quit()
    step('no wall, no LaTeX, unless the person agrees')
  }
  assert.ok(existsSync(join(moved, 'main.tex')))
  console.log('the packed app: all fine')
} catch (e) {
  console.error(e, `\n${log.slice(-3000)}`)
  mkdirSync(kept, { recursive: true })
  writeFileSync(join(kept, 'messages.txt'), `${e.stack}\n\nThe app ended with ${app?.child.signalCode ?? app?.child.exitCode}\n${log}\n\n${left().join('\n')}\n`)
  // The whole screen, because an error window of Windows itself is not part of the app. Never on the computer of a person.
  if (WIN && process.env.CI) try { execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $s=[Windows.Forms.SystemInformation]::VirtualScreen; $b=New-Object Drawing.Bitmap $s.Width,$s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen($s.Location,[Drawing.Point]::Empty,$s.Size); $b.Save('${join(kept, 'screen.png')}')`], { stdio: 'inherit' }) } catch { /* the other files have to do */ }
  if (app?.child.exitCode === null && line?.readyState === 1) {
    const picture = await Promise.race([send('Page.captureScreenshot', { format: 'png' }), wait(5000)])
    if (picture?.result?.data) writeFileSync(join(kept, 'window.png'), Buffer.from(picture.result.data, 'base64'))
    writeFileSync(join(kept, 'window.txt'), String(await Promise.race([run('document.body.innerText').catch(String), wait(5000)])))
  }
  // LaTeX's own reports; everything in here was made by this check.
  for (const d of [docs, join(home, 'Ziel'), ...['Library/Caches', 'AppData/Local', '.cache'].map((x) => join(home, x, 'Blattwerk/build'))]) if (existsSync(d)) for (const f of readdirSync(d, { recursive: true }).map(String)) if (/\.(tex|bib|log|blg|bbl)$/.test(f)) copyFileSync(join(d, f), join(kept, f.replace(/[\\/]/g, '-')))
  process.exitCode = 1
} finally {
  server.close(); app?.child.kill('SIGKILL'); line?.close()
  // A file that Windows still holds must not hide the result.
  await wait(500); await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch((e) => console.error(`Left behind: ${e.message}`))
}
