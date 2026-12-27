/**
 * Installs a package the way a person would, uses the installed app (app.check.mjs) and removes it again. What the person has written must still be there.
 * Usage: node tools/install.check.mjs release/<.deb, .AppImage or .exe>. It changes the computer, so it only runs where CI is set, on a computer that is thrown away.
 */
import { strict as assert } from 'node:assert'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

assert.ok(process.env.CI, 'This check installs and removes programs. It is only for the computers of GitHub.')
const HERE = dirname(fileURLToPath(import.meta.url)), file = resolve(HERE, '../..', process.argv[2] ?? ''), kind = /\.[^.]+$/.exec(file)?.[0]
const { LOCALAPPDATA = '', APPDATA = '' } = process.env, home = homedir()
const run = (program, ...args) => execFileSync(program, args, { stdio: 'inherit' }), wait = (ms) => new Promise((done) => setTimeout(done, ms))
/** Since 24.04 Ubuntu only lets programs build a sandbox that are registered with it. The check always has this rule on, whatever this computer had. */
const RULE = 'kernel.apparmor_restrict_unprivileged_userns', strict = process.platform === 'linux' && /^ID=ubuntu$/m.test(readFileSync('/etc/os-release', 'utf8')) && Number(/^VERSION_ID="?([\d.]+)/m.exec(readFileSync('/etc/os-release', 'utf8'))[1]) >= 24
const rule = (on) => { if (strict) run('sudo', 'sysctl', '-w', `${RULE}=${on}`) }
const use = (program) => run(process.execPath, join(HERE, 'app.check.mjs'), program, kind.slice(1))

// What a person has when the app is removed: a project, settings, versions.
const own = kind === '.exe' ? join(APPDATA, 'Blattwerk') : join(home, '.config/Blattwerk')
const kept = [join(home, 'Documents/Blattwerk/Bleibt/main.tex'), join(own, 'settings.json'), join(own, 'History/bleibt.txt')]
for (const f of kept) { assert.ok(!existsSync(f), `${f} is already there`); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, '{}') }
const stays = () => { for (const f of kept) assert.equal(readFileSync(f, 'utf8'), '{}', `${f} is gone`) }

if (kind === '.deb') {
  const parts = ['/opt/Blattwerk', '/usr/bin/blattwerk', '/usr/share/applications/blattwerk.desktop'], profile = '/etc/apparmor.d/blattwerk'
  rule(1); run('sudo', 'apt-get', 'install', '-y', file)
  for (const p of parts) assert.ok(existsSync(p), `${p} is missing`)
  if (strict) assert.ok(existsSync(profile), 'Without its AppArmor profile the app can not start here.')
  use('/opt/Blattwerk/blattwerk')
  run('sudo', 'apt-get', 'purge', '-y', 'blattwerk')
  for (const p of [...parts, profile]) assert.ok(!existsSync(p), `${p} was left behind`)
} else if (kind === '.AppImage') {
  chmodSync(file, 0o755)
  // What a desktop has anyway: with it the file opens itself.
  run('sudo', 'apt-get', 'install', '-y', 'fuse3')
  if (strict) {
    // An AppImage can not be registered. The app must then say so and end, and never start without its sandbox.
    rule(1)
    const no = spawnSync(file, [], { env: { ...process.env, BLATTWERK_HOME: join(home, 'no-sandbox') }, encoding: 'utf8', timeout: 60_000 })
    assert.equal(no.status, 1, `It should have ended by itself: ${no.signal} ${no.stderr}`); assert.match(no.stderr, /sandbox/i)
    assert.ok(!existsSync(join(home, 'no-sandbox/Documents')), 'It started without the sandbox.')
    rule(0)
  }
  use(file)
} else if (kind === '.exe') {
  const programs = join(LOCALAPPDATA, 'Programs'), find = () => (existsSync(programs) ? readdirSync(programs).map((d) => join(programs, d, 'Blattwerk.exe')).find((p) => existsSync(p)) : undefined)
  const link = join(APPDATA, 'Microsoft/Windows/Start Menu/Programs/Blattwerk.lnk'), packs = join(LOCALAPPDATA, 'Packages'), boxes = () => (existsSync(packs) ? readdirSync(packs) : []).filter((d) => /^blattwerk\./i.test(d))
  run(file, '/S')
  const program = find(); assert.ok(program, `Nothing was installed in ${programs}`); assert.ok(existsSync(link), 'It is missing in the start menu.')
  use(program)
  assert.ok(boxes().length > 0, 'LaTeX did not run in a container.')
  run(join(dirname(program), 'Uninstall Blattwerk.exe'), '/S')
  // It goes on in the background from a copy of itself.
  for (let n = 0; n < 120 && (existsSync(dirname(program)) || existsSync(link)); n++) await wait(1000)
  assert.ok(!existsSync(program) && !existsSync(link), `The app is still there: ${existsSync(dirname(program)) ? readdirSync(dirname(program), { recursive: true }).slice(0, 50).join(', ') : link}`); assert.deepEqual(boxes(), [], 'Containers were left behind.')
} else throw new Error(`What is ${file}?`)
stays()
// Only these files, so that the next package can be tried on the same computer.
for (const f of kept) unlinkSync(f)
console.log(`${kind}: installed, used, removed, and the project is still there`)
