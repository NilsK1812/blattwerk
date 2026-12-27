// Only for now: why does the German check fail on Windows?
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
if (process.platform !== 'win32' || !process.env.CI) throw new Error('Only for the computers of GitHub.')
const HERE = dirname(fileURLToPath(import.meta.url)), list = JSON.parse(readFileSync(join(HERE, '../grammar/parts.json'), 'utf8')), top = realpathSync.native(mkdtempSync(join(tmpdir(), 'Prüfung ä ')))
const get = async (url, sha) => { const b = Buffer.from(await (await fetch(url)).arrayBuffer()); if (createHash('sha256').update(b).digest('hex') !== sha) throw new Error(url); return b }
const home = join(top, 'home'), diag = join(home, 'diag'); mkdirSync(diag, { recursive: true })
const j = list.java.systems['win32-x64']
await Promise.all([get(j.url, j.sha256).then((b) => { writeFileSync(join(top, 'j.zip'), b); execFileSync(join(process.env.SystemRoot, 'System32/tar.exe'), ['-xf', join(top, 'j.zip'), '-C', top]); renameSync(join(top, readdirSync(top).find((n) => n.startsWith('jdk-'))), join(home, 'java')) }), ...list.parts.map(async (p) => writeFileSync(join(home, basename(p.path)), await get(list.from + p.path, p.sha256)))])
const jars = list.parts.map((p) => basename(p.path))
execFileSync(join(process.env.JAVA_HOME_21_X64, 'bin/javac'), ['--release', '21', '-encoding', 'UTF-8', '-cp', jars.join(';'), '-d', diag, join(HERE, 'Diagnose.java')], { cwd: home, stdio: 'inherit' })
const wall = join(top, 'wall.exe'); execFileSync('gcc', ['-O2', '-o', wall, join(HERE, '../wall/windows.c'), '-municode', '-static', '-luserenv', '-lbcrypt', '-ladvapi32', '-lole32'], { stdio: 'inherit' })
const java = join(home, 'java/bin/java.exe'), tmp = join(home, 'tmp')
const go = (title, more, walled) => {
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp)
  const front = more[0] === 'native' ? more.splice(0, 1) : []
  const args = ['-Xmx512m', '-XX:+UseSerialGC', '-Djava.awt.headless=true', '-Djava.io.tmpdir=tmp', '-Duser.home=tmp', '-Djna.debug_load=true', '-Djna.debug_load.jna=true', ...more, '-cp', [...front, 'diag', ...jars].join(';'), 'Diagnose']
  const r = spawnSync(walled ? wall : java, walled ? ['--read', home, '--write', tmp, '--run', java, '--', java, ...args] : args, { cwd: home, env: { HOME: tmp }, encoding: 'utf8', timeout: 90_000 })
  console.log(`\n===== ${title}\n${r.stdout}${r.stderr}ended with ${r.status ?? r.signal}; left in tmp: ${readdirSync(tmp, { recursive: true }).join(', ')}`)
}
go('wall', [], true)
const tar = join(process.env.SystemRoot, 'System32/tar.exe'), native = join(home, 'native'); mkdirSync(native)
execFileSync(tar, ['-xf', jars.find((n) => n.startsWith('jna-')), '-C', 'native', 'com/sun/jna/win32-x86-64'], { cwd: home, stdio: 'inherit' })
execFileSync(tar, ['-xf', jars.find((n) => n.startsWith('hunspell-')), '-C', 'native', 'win32-x86-64'], { cwd: home, stdio: 'inherit' })
console.log(readdirSync(native, { recursive: true }).join(', '))
go('wall, libraries unpacked before', ['native'], true)
