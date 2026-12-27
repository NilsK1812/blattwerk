/**
 * Starts the packed app with an empty test folder and no internet for LaTeX, opens a project with a bibliography, saves its PDF
 * and reads it again. Usage: node tools/app.check.mjs [path of the program]
 */
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDocument } from '../../node_modules/pdfjs-dist/legacy/build/pdf.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..'), program = resolve(ROOT, process.argv[2] ?? 'release/mac-arm64/Blattwerk.app/Contents/MacOS/Blattwerk')
const home = realpathSync(mkdtempSync(join(tmpdir(), 'blattwerk-app-'))), project = join(home, 'Documents/Blattwerk/Balcony')
mkdirSync(project, { recursive: true }); mkdirSync(join(home, 'Downloads'))
writeFileSync(join(project, 'main.tex'), `\\documentclass{article}
\\usepackage[T1]{fontenc}
\\usepackage[ngerman]{babel}
\\usepackage{csquotes}
\\usepackage[backend=biber,style=authoryear]{biblatex}
\\addbibresource{sources.bib}
\\begin{document}
\\section{Größe}
Basilikum wächst schnell \\parencite[12]{muster2024}.
\\printbibliography
\\end{document}
`)
writeFileSync(join(project, 'sources.bib'), '@book{muster2024,\n  author = {Muster, Mia},\n  title = {Kräuter auf dem Balkon},\n  publisher = {Beispielverlag},\n  year = {2024}\n}\n')

const app = spawn(program, ['--remote-debugging-port=0'], { env: { ...process.env, BLATTWERK_HOME: home, BLATTWERK_OFFLINE: '1' }, stdio: ['ignore', 'ignore', 'pipe'] })
const ended = new Promise((done) => app.on('exit', done)), wait = (ms) => new Promise((done) => setTimeout(done, ms))
let log = ''
app.stderr.on('data', (d) => { log += d }); app.on('error', (e) => { log += e })
const until = async (what, look, ms) => {
  for (const start = Date.now(); Date.now() - start < ms; await wait(200)) { const x = await look(); if (x) return x }
  throw new Error(`Waited in vain: ${what}`)
}

try {
  const port = await until('the app starts', () => /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(log)?.[1], 60_000)
  const page = await until('a window opens', async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((p) => p.type === 'page' && p.url.startsWith('app://')), 60_000)
  const line = new WebSocket(page.webSocketDebuggerUrl), open = new Map()
  let n = 0
  await new Promise((done, bad) => { line.onopen = done; line.onerror = bad })
  line.onmessage = (m) => { const x = JSON.parse(m.data); open.get(x.id)?.(x); open.delete(x.id) }
  /** Runs a line of JavaScript in the window. */
  const run = async (expression) => {
    const x = await new Promise((done) => { open.set(++n, done); line.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, returnByValue: true } })) })
    if (x.error || x.result.exceptionDetails) throw new Error(JSON.stringify(x.error ?? x.result.exceptionDetails))
    return x.result.result.value
  }
  const click = (what, find) => until(what, () => run(`(() => { const x = ${find}; x?.click(); return !!x })()`), 30_000)
  await click('the project is listed', `[...document.querySelectorAll('main .c-title a')].find((a) => a.textContent.includes('Balcony'))`)
  // The PDF is made as soon as the project is open.
  try { await until('LaTeX makes the PDF', () => run(`document.querySelectorAll('.pdf .slot').length > 0 && !document.querySelector('.running')`), 180_000) } catch (e) { throw new Error(`${e.message}\n${await run(`document.querySelector('.notes')?.innerText ?? document.body.innerText`)}`) }
  await click('the PDF can be saved', `document.querySelector('[aria-label="Save as PDF"], [aria-label="Als PDF sichern"]')`)
  const file = join(home, 'Downloads/Balcony.pdf')
  await until('the PDF is saved', () => existsSync(file), 30_000)

  const raw = readFileSync(file)
  assert.equal(raw.subarray(0, 5).toString(), '%PDF-')
  const pdf = await getDocument({ data: new Uint8Array(raw), verbosity: 0 }).promise, text = (await (await pdf.getPage(1)).getTextContent()).items.map((x) => x.str).join(' ').replace(/\s+/g, ' ')
  for (const part of [/Größe/, /\(Muster,? 2024, S\. 12\)/, /Literatur .*Muster, Mia.*Kräuter auf dem Balkon.*Beispielverlag/]) assert.match(text, part)
  line.close()
  app.kill()
  assert.equal(await Promise.race([ended, wait(20_000).then(() => 'still running')]), 0, 'The app did not end properly.')
  console.log(`the packed app: all fine (PDF with bibliography, ${pdf.numPages} page, ${raw.length} bytes)`)
} catch (e) {
  console.error(e, `\n${log.slice(-3000)}`)
  process.exitCode = 1
} finally {
  app.kill('SIGKILL')
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
