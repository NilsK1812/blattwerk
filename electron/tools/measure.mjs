/**
 * Compares the packed app with the prototype in src-tauri: the same steps in the same page, by turns, each time with a new test folder and without internet.
 * Usage: node electron/tools/measure.mjs [rounds]. The first round only warms up the disk and is not counted.
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..'), ROUNDS = Number(process.argv[2] ?? 5)
const APPS = { Electron: 'release/mac-arm64/Blattwerk.app/Contents/MacOS/Blattwerk', Tauri: 'src-tauri/target/release/bundle/macos/Blattwerk Prototype.app/Contents/MacOS/blattwerk-prototype' }
const wait = (ms) => new Promise((done) => setTimeout(done, ms)), run = (c, a) => execFileSync(c, a, { encoding: 'utf8', maxBuffer: 1e8 })
const SMALL = '\\documentclass{article}\n\\begin{document}\n\\section{Eins}\nHallo Welt, $a^2+b^2=c^2$.\n\\end{document}\n'
const LARGE = `\\documentclass{article}\n\\usepackage[T1]{fontenc}\n\\usepackage[ngerman]{babel}\n\\usepackage{csquotes}\n\\usepackage[backend=biber,style=authoryear]{biblatex}\n\\addbibresource{sources.bib}\n\\begin{document}\n${Array.from({ length: 20 }, (_, i) => `\\section{Teil ${i}}\n${'Basilikum wächst auf dem Balkon schnell und braucht viel Wasser \\parencite{muster2024}. '.repeat(25)}\n`).join('\n')}\\printbibliography\n\\end{document}\n`
const BIB = '@book{muster2024,\n  author = {Muster, Mia},\n  title = {Kräuter auf dem Balkon},\n  publisher = {Beispielverlag},\n  year = {2024}\n}\n'

/** Runs in the page of both apps. A PDF counts from the click until its first page is drawn. */
const page = async (report) => {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms)), until = async (look) => { for (;;) { const x = look(); if (x) return x; await wait(5) } }
  const sheet = () => document.querySelector('.pdf-sheet canvas'), rest = () => until(() => !document.querySelector('.running')).then(() => wait(500))
  await until(() => document.querySelector('main .c-title a'))
  const paint = await until(() => performance.getEntriesByName('first-contentful-paint')[0]), out = { painted: performance.timeOrigin + paint.startTime }
  await wait(3000); report({ at: 'overview' }); await wait(4000)
  for (const name of ['Klein', 'Gross']) {
    location.hash = '#/'
    const link = await until(() => !sheet() && [...document.querySelectorAll('main .c-title a')].find((a) => a.textContent.includes(name)))
    let began = performance.now()
    link.click(); await until(sheet); out[`${name} first`] = performance.now() - began; out[name] = []; report({ at: `${name} is open`, ms: out[`${name} first`], visible: document.visibilityState })
    for (let n = name === 'Klein' ? 4 : 1; n--;) {
      await rest()
      const old = sheet(); began = performance.now()
      dispatchEvent(new CustomEvent('menu-command', { detail: 'compile' })); await until(() => sheet() && sheet() !== old); out[name].push(performance.now() - began); report({ at: `${name} again`, ms: out[name].at(-1) })
    }
  }
  await wait(5000); report({ at: 'end', ...out, visible: document.visibilityState })
}

/** All processes macOS counts to this app, also those of WebKit, which are no children of it. The unit is what the Activity Monitor calls memory. */
const memory = (pid) => {
  const all = JSON.parse(run('python3', ['-I', '-c', `import ctypes,json,subprocess,sys
f=ctypes.CDLL(None).responsibility_get_pid_responsible_for_pid
print(json.dumps([p for p in map(int,subprocess.check_output(['ps','-axo','pid=']).split()) if f(p)==int(sys.argv[1])]))`, String(pid)]))
  const size = { B: 1 / 1048576, K: 1 / 1024, M: 1, G: 1024 }, rows = run('top', ['-l', '1', '-stats', 'pid,mem,command']).split('\n').map((l) => /^\s*(\d+)\*?\s+(\d+)([BKMG])\S*\s+(.*)$/.exec(l)).filter((m) => m && all.includes(Number(m[1])))
  return { mb: rows.reduce((a, m) => a + m[2] * size[m[3]], 0), who: rows.map((m) => `${m[4].trim()} ${m[2]}${m[3]}`) }
}

async function once(name) {
  const program = join(ROOT, APPS[name]), bundle = program.replace(/\/Contents\/.*/, ''), home = realpathSync(mkdtempSync('/tmp/blattwerk-measure-')), out = join(home, 'out.txt'), err = join(home, 'err.txt'), script = join(home, 'page.js')
  let pid = 0, line
  try {
    for (const [p, tex] of [['Klein', SMALL], ['Gross', LARGE]]) { const d = join(home, 'Documents/Blattwerk', p); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'main.tex'), tex); if (p === 'Gross') writeFileSync(join(d, 'sources.bib'), BIB) }
    writeFileSync(out, ''); writeFileSync(err, '')
    writeFileSync(script, `;(${page})((x) => window.__TAURI_INTERNALS__.invoke('report', { text: JSON.stringify(x) }))`)
    const heard = [], began = Date.now()
    run('open', ['-n', '-F', '--stdout', out, '--stderr', err, ...Object.entries({ BLATTWERK_HOME: home, BLATTWERK_OFFLINE: '1', BLATTWERK_SCRIPT: script }).flatMap(([k, v]) => ['--env', `${k}=${v}`]), bundle, ...(name === 'Electron' ? ['--args', '--remote-debugging-port=0'] : [])])
    const until = async (what, look, ms) => { for (const t = Date.now(); Date.now() - t < ms; await wait(50)) { const x = await look(); if (x) return x } throw new Error(`${name}: ${what}\n${JSON.stringify(heard)}\n${readFileSync(out, 'utf8')}${readFileSync(err, 'utf8').slice(-1000)}`) }
    pid = await until('no process', () => { try { return Number(run('pgrep', ['-f', `^${program}`]).split('\n')[0]) } catch { return 0 } }, 10_000)
    // With a test folder the packed app stays behind other windows. Both are brought to the front in the same way.
    run('open', [bundle])
    if (name === 'Electron') {
      const port = await until('no port', () => /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(readFileSync(err, 'utf8'))?.[1], 20_000)
      const at = await until('no window', async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((p) => p.type === 'page' && p.url.startsWith('app://')), 20_000)
      line = new WebSocket(at.webSocketDebuggerUrl); await new Promise((ok) => { line.onopen = ok })
      line.onmessage = (m) => { const x = JSON.parse(m.data); if (x.result?.exceptionDetails) heard.push(x.result.exceptionDetails); if (x.method === 'Runtime.bindingCalled') heard.push(JSON.parse(x.params.payload)) }
      // Too early, and the script is lost when the page takes the place of the empty one. What was painted stays on record.
      await wait(1500)
      for (const [method, params] of [['Runtime.enable', {}], ['Runtime.addBinding', { name: 'measured' }], ['Runtime.evaluate', { expression: `(${page})((x) => measured(JSON.stringify(x)));0` }]]) line.send(JSON.stringify({ id: 1, method, params }))
    }
    const got = (at, ms = 15_000) => until(`never got to "${at}"`, () => [...heard, ...readFileSync(out, 'utf8').split('\n').filter((l) => l.startsWith('{')).map(JSON.parse)].find((x) => x.at === at), ms)
    await got('overview'); const idle = memory(pid)
    const end = await got('end', 70_000), used = memory(pid)
    if (end.visible !== 'visible') throw new Error('The window was covered, so the times mean nothing.')
    return { start: end.painted - began, 'memory overview': idle.mb, 'memory with PDF': used.mb, 'small first': end['Klein first'], small: end.Klein, 'large first': end['Gross first'], large: end.Gross, who: used.who }
  } finally { line?.close(); if (pid) { process.kill(pid); await wait(1500); try { process.kill(pid, 'SIGKILL') } catch { /* it ended by itself */ } } rmSync(home, { recursive: true, force: true, maxRetries: 5 }) }
}

// A sleeping display draws nothing. This wakes it and keeps it on until the end.
spawn('caffeinate', ['-diu', '-w', String(process.pid)], { stdio: 'ignore' }).unref(); await wait(2000)
const all = { Electron: [], Tauri: [] }, only = process.argv[3]
for (let n = 0; n <= ROUNDS; n++) for (const name of n % 2 ? ['Tauri', 'Electron'] : ['Electron', 'Tauri']) if (!only || only === name) { const x = await once(name); console.log(n ? `round ${n}` : 'warm-up', name, JSON.stringify(x)); if (n) all[name].push(x) }
const middle = (list) => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
for (const key of ['start', 'memory overview', 'memory with PDF', 'small first', 'small', 'large first', 'large']) console.log(key.padEnd(16), ...Object.entries(all).filter(([, x]) => x.length).map(([name, x]) => { const v = x.flatMap((r) => r[key]); return `${name} ${middle(v).toFixed(0)} (${Math.min(...v).toFixed(0)}–${Math.max(...v).toFixed(0)}, n=${v.length})`.padEnd(38) }))
