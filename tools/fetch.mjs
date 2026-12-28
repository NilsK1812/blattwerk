/**
 * Gets Tectonic, biber and the LaTeX packages that come with the app into vendor. Runs as part of `npm run tools`.
 * On Linux and Windows it also builds the small program for the wall, see src-tauri/wall.
 * Every download has a fixed version and is compared with its SHA-256. `--update` writes a new list of package files.
 */
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { delimiter, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { samples } from './samples.mjs'

const WIN = process.platform === 'win32', HERE = dirname(fileURLToPath(import.meta.url)), VENDOR = join(HERE, '../vendor'), SYSTEM = `${process.platform}-${process.arch}`
const { systems, bundle } = JSON.parse(readFileSync(join(HERE, 'tools.json'), 'utf8')), tools = systems[SYSTEM]
const LIST = join(HERE, 'packages.sha256'), UPDATE = process.argv.includes('--update')
const stop = (text) => { console.error(`\n${text}\n`); process.exit(1) }
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
if (!tools) stop(`No programs are listed for ${SYSTEM} in tools/tools.json.`)

const loads = join(VENDOR, 'downloads'), bin = join(VENDOR, SYSTEM), exe = WIN ? '.exe' : ''
/** Its own tar also reads .zip; another one that comes first in the path may not. */
const tar = WIN ? join(process.env.SystemRoot, 'System32/tar.exe') : 'tar'
mkdirSync(loads, { recursive: true }); mkdirSync(bin, { recursive: true })

/** Takes one processor's program out of a Mac file that holds several. */
function slice(raw, arch) {
  if (raw.readUInt32BE(0) !== 0xcafebabe) return raw
  const wanted = { arm64: 0x0100000c, x64: 0x01000007 }[arch]
  for (let i = 0; i < raw.readUInt32BE(4); i++) if (raw.readUInt32BE(8 + i * 20) === wanted) { const at = raw.readUInt32BE(16 + i * 20); return raw.subarray(at, at + raw.readUInt32BE(20 + i * 20)) }
  return stop(`No ${arch} part found.`)
}
/**
 * Tectonic opens the device NUL as the input of biber, and Windows closes that one to every program in a container. So it gets the
 * empty file of this name in its current folder instead, see tex.rs. It is as long as the old name, nothing else in the program moves.
 */
const NOTHING = 'empty.0'
function without(raw) {
  const old = Buffer.from('\\\\.\\NUL'), at = raw.indexOf(old)
  if (at < 0 || raw.indexOf(old, at + 1) >= 0 || old.length !== NOTHING.length) stop('tectonic: the place where it opens NUL is not where it was.')
  const now = Buffer.from(raw); now.write(NOTHING, at, 'latin1'); return now
}
for (const [name, t] of Object.entries(tools)) {
  const archive = join(loads, `${name}-${t.version}-${SYSTEM}${t.url.endsWith('.zip') ? '.zip' : '.tar.gz'}`), mark = join(bin, `${name}.from`), to = join(bin, t.file ? name : name + exe)
  if (existsSync(to) && existsSync(mark) && readFileSync(mark, 'utf8') === `${t.sha256} ${sha(to)}`) { console.log(`${name} ${t.version}: ready`); continue }
  if (!existsSync(archive) || sha(archive) !== t.sha256) {
    console.log(`${name} ${t.version}: downloading`)
    const by = `curl -L --fail -o "${archive}" "${t.url}"`
    try { execFileSync('curl', ['-L', '--fail', '--retry', '3', '--silent', '--show-error', '-o', archive, t.url], { stdio: 'inherit' }) } catch { stop(`The download of ${name} did not work. Try it by hand, then run the build again:\n  ${by}`) }
    if (sha(archive) !== t.sha256) stop(`${name}: the downloaded file is not the expected one (SHA-256 ${sha(archive)} instead of ${t.sha256}). Nothing was used.`)
  }
  const tmp = mkdtempSync(join(tmpdir(), 'blattwerk-'))
  execFileSync(tar, ['-xf', archive, '-C', tmp])
  const raw = readFileSync(join(tmp, t.file ?? name + exe))
  writeFileSync(to, t.slice ? slice(raw, t.slice) : WIN && name === 'tectonic' ? without(raw) : raw)
  chmodSync(to, 0o755)
  rmSync(tmp, { recursive: true, maxRetries: 5 })
  writeFileSync(mark, `${t.sha256} ${sha(to)}`)
  console.log(`${name} ${t.version}: checked and unpacked`)
}
// ---- The wall. macOS brings one.
if (process.platform !== 'darwin') {
  const source = join(HERE, '../src-tauri/wall', WIN ? 'windows.c' : 'linux.c'), mark = join(bin, 'wall.from'), to = join(bin, `wall${exe}`), perl = join(HERE, '../src-tauri/wall/biber.c'), now = () => `${sha(source)} ${sha(to)}${WIN ? ` ${sha(perl)}` : ''}`
  if (existsSync(to) && existsSync(mark) && readFileSync(mark, 'utf8') === now()) console.log('wall: ready')
  else {
    try { execFileSync('gcc', ['-O2', '-Wall', '-Wextra', '-Werror', '-s', '-o', to, source, ...(WIN ? ['-municode', '-static', '-luserenv', '-lbcrypt', '-ladvapi32', '-lole32'] : [])], { stdio: 'inherit' }) } catch { stop(`The program for the wall could not be built. It needs gcc${WIN ? ' of MinGW-w64' : ''}.`) }
    // Under this name it stands in for biber, in a folder where LaTeX finds nothing else.
    mkdirSync(join(bin, 'path'), { recursive: true }); cpSync(to, join(bin, 'path', `biber${exe}`))
    // And this one starts the real biber there, see wall/biber.c.
    if (WIN) { mkdirSync(join(bin, 'inner'), { recursive: true }); execFileSync('gcc', ['-O2', '-Wall', '-Wextra', '-Werror', '-s', '-o', join(bin, 'inner/biber.exe'), perl, '-static'], { stdio: 'inherit' }) }
    writeFileSync(mark, now())
    console.log('wall: built')
  }
}
if (process.platform === 'darwin') for (const name of Object.keys(tools)) {
  const foreign = execFileSync('otool', ['-L', join(bin, name)], { encoding: 'utf8' }).split('\n').slice(1).map((l) => l.trim().split(' ')[0]).filter((l) => l && !/^\/(usr\/lib|System\/Library)\//.test(l))
  if (foreign.length) stop(`${name} needs libraries that do not belong to macOS: ${foreign.join(', ')}`)
}

// ---- Packages: typeset the samples and keep what Tectonic fetched for them
const packs = join(VENDOR, 'packages'), files = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile()) : [])
/** The start file of LaTeX is made on this computer, so only downloaded files are compared. */
const listed = () => files(join(packs, 'bundles')).filter((f) => !/\.(lock|prefetch)$/.test(f)).map((f) => f.replaceAll('\\', '/')).sort().map((f) => `${sha(join(packs, 'bundles', f))}  ${f}`).join('\n') + '\n'
const whole = () => existsSync(LIST) && files(join(packs, 'formats')).length > 0 && listed() === readFileSync(LIST, 'utf8')
if (whole() && !UPDATE) console.log('packages: ready')
else {
  const names = Object.keys(samples), tmp = mkdtempSync(join(tmpdir(), 'blattwerk-tex-'))
  const env = { HOME: tmp, PATH: [bin, '/usr/bin', '/bin'].join(delimiter), TECTONIC_CACHE_DIR: packs, PAR_GLOBAL_TEMP: join(tmp, 'biber'), TMPDIR: tmp, ...(WIN ? { SystemRoot: process.env.SystemRoot, TEMP: tmp, TMP: tmp, USERPROFILE: tmp, APPDATA: tmp, LOCALAPPDATA: tmp } : {}) }
  // Always from nothing, so that the list says exactly what the samples need.
  rmSync(packs, { recursive: true, force: true }); mkdirSync(packs, { recursive: true }); mkdirSync(env.PAR_GLOBAL_TEMP)
  // Windows only names the folders of a person that exist, and Tectonic does not start without them.
  if (WIN) for (const d of ['Roaming', 'Local']) mkdirSync(join(tmp, 'AppData', d), { recursive: true })
  console.log(`packages: collecting from ${names.length} samples, this takes some minutes`)
  execFileSync(join(bin, `biber${exe}`), ['--version'], { env })
  const failed = []
  const set = async (name) => {
    const dir = join(tmp, name); cpSync(join(HERE, '../src-tauri/support'), dir, { recursive: true }); writeFileSync(join(dir, 'main.tex'), samples[name]); if (WIN) writeFileSync(join(dir, NOTHING), '')
    for (let n = 1; ; n++) try { await promisify(execFile)(join(bin, `tectonic${exe}`), ['-X', 'compile', '--untrusted', '--keep-logs', 'main.tex'], { cwd: dir, env, maxBuffer: 1e8 }); return } catch (e) {
      // A run that lost the connection can simply be repeated.
      if (n < 3 && /network|download/i.test(e.stderr.slice(-3000))) continue
      failed.push(`${name}: ended with ${e.code ?? e.signal}\n${`${e.stdout}\n${e.stderr}`.trim().slice(-2000)}`); return
    }
  }
  await set(names[0])
  const rest = names.slice(1)
  await Promise.all(Array.from({ length: Math.max(1, Math.min(6, cpus().length - 2)) }, async () => { while (rest.length) await set(rest.shift()) }))
  if (failed.length) stop(`Some samples could not be typeset. Is there an internet connection?\n  ${failed.join('\n  ')}\n  (kept in ${tmp})`)
  rmSync(tmp, { recursive: true, maxRetries: 5 })
  if (!files(join(packs, 'bundles')).some((f) => f.includes(bundle))) stop('Tectonic now uses another package collection. biber has to be checked against it again.')
  if (UPDATE) writeFileSync(LIST, listed())
  else if (!whole()) {
    const now = new Set(listed().split('\n')), old = readFileSync(LIST, 'utf8').split('\n')
    stop(`The package files differ from the checked list:\n  ${old.filter((l) => !now.has(l)).slice(0, 20).join('\n  ')}`)
  }
  console.log(`packages: ${files(packs).length} files, ${Math.round(files(packs).reduce((n, f) => n + statSync(join(packs, f)).size, 0) / 1e6)} MB`)
}
