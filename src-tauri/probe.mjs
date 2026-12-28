/** Only for one run on GitHub: says why the first PDF is not drawn on Windows and why a file does not arrive on Linux. Usage: node src-tauri/probe.mjs <program> */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const WIN = process.platform === 'win32', LINUX = process.platform === 'linux'
const page = async (report) => {
  const n = { frames: 0, seen: [], canvas: 0, context: 0, drawn: 0, workers: [], errors: [] }, wait = (ms) => new Promise((ok) => setTimeout(ok, ms))
  const until = async (look) => { for (let i = 0; i < 700; i++, await wait(50)) { const x = look(); if (x) return x } }
  const tick = () => { n.frames++; requestAnimationFrame(tick) }; requestAnimationFrame(tick)
  for (const k of ['error', 'unhandledrejection', 'securitypolicyviolation']) addEventListener(k, (e) => n.errors.push(`${k} ${e.message ?? e.reason ?? e.blockedURI}`))
  const make = document.createElement.bind(document); document.createElement = (t, o) => { if (t === 'canvas') n.canvas++; return make(t, o) }
  const context = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (...a) { n.context++; const c = context.apply(this, a); if (!c) n.errors.push('no context'); return c }
  const fill = CanvasRenderingContext2D.prototype.fill; CanvasRenderingContext2D.prototype.fill = function (...a) { n.drawn++; return fill.apply(this, a) }
  const Old = Worker; window.Worker = class extends Old { constructor(u, o) { super(u, o); const w = { url: String(u), said: 0 }; n.workers.push(w); this.addEventListener('message', () => w.said++); this.addEventListener('error', (e) => { w.error = e.message || 'error' }) } }
  const look = (at) => { const s = document.querySelector('.pdf-sheet'), b = s?.getBoundingClientRect(); report({ at, ...n, sees: document.visibilityState, focus: document.hasFocus(), size: [innerWidth, innerHeight, devicePixelRatio], sheet: b && [b.x, b.y, b.width, b.height], there: document.querySelectorAll('.pdf-sheet canvas').length, running: document.querySelector('.running')?.textContent, none: !!document.querySelector('.no-pdf'), zoom: document.querySelector('.zoom')?.innerText, loaded: performance.getEntriesByType('resource').filter((e) => /pdf|Pdf/.test(e.name)).map((e) => `${e.name.split('/').at(-1)} ${e.responseStatus} ${e.decodedBodySize}`), agent: navigator.userAgent }) }
  const start = performance.now(); (await until(() => document.querySelector('main .c-title a')))?.click()
  await until(() => document.querySelector('.sheet.pdf-sheet')); look('sheet')
  new IntersectionObserver((x) => n.seen.push(Math.round(x[0].intersectionRatio * 100))).observe(document.querySelector('.desk'))
  for (let i = 0; i < 100 && !document.querySelector('.pdf-sheet canvas'); i++) await wait(100)
  look('after'); report({ at: 'time', ms: Math.round(performance.now() - start) })
  const menu = (name) => dispatchEvent(new CustomEvent('menu-command', { detail: name }))
  menu('zip'); await wait(5000); report({ at: 'zip' }); menu('pdf'); await wait(5000); report({ at: 'pdf' })
  const a = make('a'); a.href = URL.createObjectURL(new Blob(['x'])); a.download = 'eigen.txt'; document.body.append(a); a.click(); await wait(4000); report({ at: 'own' })
  report({ at: 'over' })
}
async function once(name, env) {
  const home = realpathSync.native(mkdtempSync(join(WIN ? tmpdir() : '/tmp', 'Blattwerk Probe '))), project = join(home, 'Documents/Blattwerk/Balkon'), downloads = join(home, 'Downloads')
  for (const d of [project, downloads, join(home, 'Trash')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(home, 'pick.json'), '{}'); writeFileSync(join(project, 'main.tex'), '\\documentclass{article}\n\\begin{document}\nAnfang\n\\end{document}\n')
  writeFileSync(join(home, 'page.js'), `;(${page})((x) => window.__TAURI_INTERNALS__.invoke('report', { text: JSON.stringify(x) }))`)
  console.log(`\n==== ${name}`)
  const p = spawn(process.argv[2], { env: { ...process.env, ...env, BLATTWERK_HOME: home, BLATTWERK_OFFLINE: '1', BLATTWERK_TRASH: join(home, 'Trash'), BLATTWERK_SCRIPT: join(home, 'page.js') }, stdio: ['ignore', 'pipe', 'pipe'] })
  await new Promise((ok) => {
    const late = setTimeout(ok, 80_000); p.on('exit', ok)
    p.stdout.on('data', (d) => { for (const l of String(d).split('\n').filter((x) => x && !x.includes('shielded'))) { console.log(l, /"at":"(zip|pdf|own)"/.test(l) ? readdirSync(downloads) : ''); if (l.includes('"over"')) { clearTimeout(late); ok() } } })
    p.stderr.on('data', (d) => { for (const l of String(d).split('\n')) if (/^probe|blob|ownload|could not|rror/.test(l) && !/portal|a11y/i.test(l)) console.log('  !', l.slice(0, 400)) })
  })
  if (WIN && process.env.CI) await new Promise((ok) => spawn('powershell', ['-NoProfile', '-Command', `Add-Type -A System.Windows.Forms,System.Drawing; $s=[Windows.Forms.SystemInformation]::VirtualScreen; $b=New-Object Drawing.Bitmap $s.Width,$s.Height; [Drawing.Graphics]::FromImage($b).CopyFromScreen($s.Location,[Drawing.Point]::Empty,$s.Size); $b.Save('release/check/${name}.png')`], { stdio: 'inherit' }).on('exit', ok))
  p.kill('SIGKILL'); await new Promise((ok) => setTimeout(ok, 1500))
  const work = join(home, WIN ? 'AppData' : '.'); if (existsSync(work)) console.log('left:', readdirSync(home, { recursive: true }).filter((f) => /download-|\.zip$|eigen/.test(f)))
}
await once('usual', {})
if (WIN) for (const [name, args] of [['occlusion', '--disable-features=CalculateNativeWinOcclusion,msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-backgrounding-occluded-windows --disable-renderer-backgrounding'], ['no-gpu', '--disable-gpu'], ['no-composition', '--disable-gpu --disable-gpu-compositing --disable-direct-composition']]) await once(name, { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: args })
if (LINUX) await once('messages', { WEBKIT_DEBUG: 'Network,Loading,Process' })
