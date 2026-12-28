/**
 * The app as people get it, without the part for checks: it starts, reads its folder, shows its window and ends, and it is deaf to every switch of the checks.
 * Usage: node src-tauri/normal.check.mjs [the program]. On a Mac everything lies in a test folder, and macOS keeps the app away from the real ones.
 * Elsewhere there is no such lock, so it only runs where CI is set. Linux needs openbox and wmctrl.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const MAC = process.platform === 'darwin', WIN = process.platform === 'win32', HERE = dirname(fileURLToPath(import.meta.url))
const program = process.argv[2] ?? join(HERE, 'target/release/bundle/macos/Blattwerk.app/Contents/MacOS/blattwerk')
// It does not even hold the names. The check of the other build uses them all, so they are the right ones.
const raw = readFileSync(program).toString('latin1'), switches = [...new Set(readFileSync(join(HERE, 'src/main.rs'), 'utf8').concat(readFileSync(join(HERE, 'src/window.rs'), 'utf8')).match(/(?<=switch\(")BLATTWERK_\w+/g))]
assert.equal(switches.length, 6, `${switches}`)
for (const x of [...switches, 'pick.json']) assert.ok(!raw.includes(x), `The normal app knows ${x}.`)
const at = raw.indexOf(homedir()); assert.equal(at, -1, `The program names the home folder of whoever has built it: ${raw.slice(at, at + 200)}`)

assert.ok(MAC || process.env.CI, 'Here it would use the real folders of whoever runs this.')
const top = realpathSync.native(mkdtempSync(join(MAC ? '/tmp' : tmpdir(), 'blattwerk-normal-'))), home = MAC ? join(top, 'home') : homedir(), other = join(top, 'other')
const own = join(home, MAC ? 'Library/Application Support' : WIN ? 'AppData/Roaming' : '.config', 'local.blattwerk.editor'), text = join(home, 'Documents/Blattwerk/Normal/main.tex')
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), run = (c, ...a) => execFileSync(c, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }), shell = (x) => run('powershell', '-NoProfile', '-Command', x)
const until = async (what, look) => { for (const end = Date.now() + 90_000; Date.now() < end; await wait(500)) { const x = await look(); if (x) return x } throw new Error(`Waited in vain: ${what}`) }
const ask = (pid, js) => run('/usr/bin/osascript', '-l', 'JavaScript', '-e', `ObjC.import('AppKit'); ObjC.import('CoreGraphics'); const pid = ${pid}; ${js}`).trim()
/** The app's window, if there is one, and a click on its red button; on a Mac what the Dock does, because there the app outlives its window. */
const row = (pid) => run('wmctrl', '-lp').split('\n').find((l) => l.split(/\s+/)[2] === String(pid) && l.endsWith(' Blattwerk'))
const shown = MAC ? (pid) => ask(pid, `ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).some((w) => w.kCGWindowOwnerPID == pid && w.kCGWindowLayer == 0 && w.kCGWindowBounds.Height > 300)`) === 'true'
  : WIN ? (pid) => shell(`(Get-Process -Id ${pid}).MainWindowTitle`).trim() === 'Blattwerk' : row
const close = MAC ? (pid) => ask(pid, '$.NSRunningApplication.runningApplicationWithProcessIdentifier(pid).terminate') : WIN ? (pid) => shell(`(Get-Process -Id ${pid}).CloseMainWindow()`) : (pid) => run('wmctrl', '-ic', row(pid).split(' ')[0])

let app, manager
try {
  mkdirSync(dirname(text), { recursive: true }); writeFileSync(text, 'Text\n')
  // Everything a check would tell the other build. This one has to stay with its own folder.
  mkdirSync(other); writeFileSync(join(top, 'page.js'), `window.__TAURI_INTERNALS__.invoke('report', { text: 'it listens' })`); writeFileSync(join(home, 'pick.json'), '{}')
  const env = { ...process.env, BLATTWERK_HOME: other, BLATTWERK_SCRIPT: join(top, 'page.js'), BLATTWERK_TRASH: other, BLATTWERK_OFFLINE: '1', BLATTWERK_NO_WALL: '1', BLATTWERK_HISTORY_MS: '1' }
  if (!MAC && !WIN) { manager = spawn('openbox', { stdio: 'inherit' }); await until('the window manager', () => { try { return run('wmctrl', '-m') } catch { return false } }) }
  const REAL = ['Documents/Blattwerk', 'Library/Application Support/Blattwerk', 'Library/Caches/Blattwerk', 'Library/Application Support/local.blattwerk.editor', 'Library/Caches/local.blattwerk.editor', 'Library/WebKit/local.blattwerk.editor']
  const lock = `(version 1)(allow default)(deny file-read* file-write* ${REAL.map((d) => `(subpath ${JSON.stringify(join(homedir(), d))})`).join('')})`
  let said = ''
  app = MAC ? spawn('/usr/bin/sandbox-exec', ['-p', lock, program], { env: { ...env, HOME: home, CFFIXED_USER_HOME: home }, stdio: ['ignore', 'pipe', 'inherit'] }) : spawn(program, { env, stdio: ['ignore', 'pipe', 'inherit'] })
  app.stdout.on('data', (d) => { said += d }); let code; const ended = new Promise((ok) => app.on('exit', (c, s) => ok(code = c ?? s)))
  const alive = (x) => { assert.equal(code, undefined, `It ended by itself: ${code}`); return x }
  // The list is only written when the page has asked for the projects.
  await until('the project is listed', () => alive(existsSync(join(own, 'projects.json')) && readFileSync(join(own, 'projects.json'), 'utf8').includes('"Normal"')))
  await until('the window', () => alive(shown(app.pid))); await wait(1000); alive()
  close(app.pid)
  assert.equal(await Promise.race([ended, wait(30_000).then(() => 'still running')]), 0, 'It did not end properly.')
  assert.ok(existsSync(join(own, 'window.json'))); assert.equal(readFileSync(text, 'utf8'), 'Text\n'); assert.deepEqual([readdirSync(other), said], [[], ''], 'It listens to the switches of the checks.')
  console.log('the normal app: started, seen, ended, and deaf to the checks')
} finally { app?.kill('SIGKILL'); manager?.kill(); rmSync(join(home, 'pick.json'), { force: true }); rmSync(top, { recursive: true, force: true, maxRetries: 5 }) }
