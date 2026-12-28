/**
 * Installs a package of the prototype the way a person would, uses the installed app (check.mjs) and removes it again. What the person has written must still be there.
 * Usage: node src-tauri/install.check.mjs <.deb or .exe>. It changes the computer, so it only runs where CI is set, on a computer that is thrown away. As electron/tools/install.check.mjs.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

assert.ok(process.env.CI, 'This check installs and removes programs. It is only for the computers of GitHub.')
const file = resolve(process.argv[2] ?? ''), WIN = process.platform === 'win32', home = homedir(), NAME = 'Blattwerk Prototype'
const run = (program, ...args) => execFileSync(program, args, { stdio: 'inherit' }), use = (program) => run(process.execPath, join(dirname(fileURLToPath(import.meta.url)), 'check.mjs'), program)

// What a person has when the app is removed: a project, settings, versions.
const own = WIN ? join(process.env.APPDATA, 'Blattwerk') : join(home, '.config/Blattwerk')
const kept = [join(home, 'Documents/Blattwerk/Bleibt/main.tex'), join(own, 'settings.json'), join(own, 'History/bleibt.txt')]
for (const f of kept) { assert.ok(!existsSync(f), `${f} is already there`); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, '{}') }

/** One step that goes wrong does not hide what the others have to say. */
const wrong = [], step = (job) => { try { job() } catch (e) { console.error(e); wrong.push(e) } }

/** Starts it where something it needs is missing. It has to say so and end, and may not have read or written anything. */
function refuses(program, what, env = {}) {
  const test = mkdtempSync(join(tmpdir(), 'refuses-'))
  writeFileSync(join(test, 'pick.json'), '{}')
  const no = spawnSync(program, [], { env: { ...process.env, BLATTWERK_HOME: test, ...env }, encoding: 'utf8', timeout: 100_000 })
  assert.equal(no.status, 1, `It should have ended by itself: ${no.signal} ${no.stdout} ${no.stderr}`); assert.match(no.stderr, what)
  assert.ok(!existsSync(join(test, 'Documents')) && !no.stdout.includes('shielded'), 'It started all the same.')
  console.log(`refused as it should: ${no.stderr.trim().split('\n')[0]}`)
}

if (WIN) {
  const { LOCALAPPDATA, APPDATA } = process.env, at = join(LOCALAPPDATA, NAME), program = join(at, 'blattwerk-prototype.exe')
  const link = join(APPDATA, `Microsoft/Windows/Start Menu/Programs/${NAME}.lnk`), packs = join(LOCALAPPDATA, 'Packages'), boxes = () => (existsSync(packs) ? readdirSync(packs) : []).filter((d) => /^blattwerk\./i.test(d))
  run(file, '/S')
  assert.ok(existsSync(program), `Nothing was installed in ${at}`); assert.ok(existsSync(link), 'It is missing in the start menu.')
  step(() => refuses(program, /WebView2/, { WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: mkdtempSync(join(tmpdir(), 'empty-')) }))
  step(() => use(program))
  step(() => assert.ok(boxes().length > 0, 'LaTeX did not run in a container.'))
  run(join(at, 'uninstall.exe'), '/S')
  // It goes on in the background from a copy of itself.
  for (let n = 0; n < 120 && (existsSync(at) || existsSync(link)); n++) await new Promise((ok) => setTimeout(ok, 500))
  assert.ok(!existsSync(at) && !existsSync(link), `The app is still there: ${existsSync(at) ? readdirSync(at, { recursive: true }).slice(0, 50).join(', ') : link}`); assert.deepEqual(boxes(), [], 'Containers were left behind.')
} else {
  const system = readFileSync('/etc/os-release', 'utf8'), strict = /^ID=ubuntu$/m.test(system) && Number(/^VERSION_ID="?([\d.]+)/m.exec(system)[1]) >= 24
  const program = '/usr/bin/blattwerk-prototype', profile = '/etc/apparmor.d/blattwerk-prototype'
  // Ubuntu 24.04 only lets programs build a sandbox that are registered with it. The check always has this rule on, whatever this computer had.
  if (strict) run('sudo', 'sysctl', '-w', 'kernel.apparmor_restrict_unprivileged_userns=1')
  run('sudo', 'apt-get', 'install', '-y', file)
  const parts = execFileSync('dpkg', ['-L', 'blattwerk-prototype'], { encoding: 'utf8' }).split('\n').filter((p) => /blattwerk/i.test(p))
  for (const p of [program, `/usr/lib/${NAME}/tex/bin/wall`]) assert.ok(parts.includes(p) && existsSync(p), `${p} is missing`)
  assert.ok(parts.some((p) => p.endsWith('.desktop')) && parts.some((p) => p.endsWith('/Rust packages.txt')), parts.join(' '))
  // The rule is only for this one program, and the system's own stays on.
  if (strict) {
    assert.ok(existsSync(profile), 'Without its AppArmor profile the app can not start here.')
    const copy = join(mkdtempSync(join(tmpdir(), 'copy-')), 'blattwerk-prototype'); copyFileSync(program, copy)
    step(() => refuses(copy, /protection/))
    assert.equal(readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim(), '1')
  }
  run('sudo', 'chmod', '-x', '/usr/bin/bwrap')
  try { step(() => refuses(program, /protection/)) } finally { run('sudo', 'chmod', '+x', '/usr/bin/bwrap') }
  // One that lets everything through: all looks right, and only a look at the running process can tell. Its page never comes up, so that takes a minute.
  const open = join(mkdtempSync(join(tmpdir(), 'open-')), 'bwrap'); writeFileSync(open, '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done\nshift\nexec "$@"\n', { mode: 0o755 })
  run('sudo', 'mv', '/usr/bin/bwrap', '/usr/bin/bwrap.kept'); run('sudo', 'install', '-m', '755', open, '/usr/bin/bwrap')
  try { step(() => refuses(program, /The page is not shielded: .*(mnt|pid) of \d+ is the usual one/)) } finally { run('sudo', 'mv', '/usr/bin/bwrap.kept', '/usr/bin/bwrap') }
  // With this file WebKitGTK takes the computer for a Flatpak and leaves its sandbox out without a word.
  run('sudo', 'touch', '/.flatpak-info')
  try { step(() => refuses(program, /The page is not shielded: (mnt|pid) of \d+ is the usual one/)) } finally { run('sudo', 'rm', '/.flatpak-info') }
  step(() => use(program))
  run('sudo', 'apt-get', 'purge', '-y', 'blattwerk-prototype')
  for (const p of [...parts, profile]) assert.ok(!existsSync(p), `${p} was left behind`)
}
for (const f of kept) assert.equal(readFileSync(f, 'utf8'), '{}', `${f} is gone`)
assert.equal(wrong.length, 0, `${wrong.length} steps went wrong, see above`)
console.log('installed, used, removed, and the project is still there')
