/**
 * Tries to break out of the wall: npm --prefix electron run check. The app's own code starts everything, but in the place of LaTeX, biber,
 * tex-fmt and Java there is a small program that only wants to get out, see wall/probe.c. This check is never left out, on no system.
 */
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)), WIN = process.platform === 'win32', MAC = process.platform === 'darwin', EXE = WIN ? '.exe' : ''
// Below the home folder, because that is what the wall is about.
mkdirSync(join(HERE, '../vendor'), { recursive: true })
const top = realpathSync(mkdtempSync(join(HERE, '../vendor/check-'))), BIN = join(top, 'bin'), WORK = join(top, 'work'), OUTSIDE = join(top, 'secret.txt')
// Electron is only needed for the download, which this check does not use.
await build({ entryPoints: ['tex', 'grammar', 'format', 'wall'].map((x) => join(HERE, `../${x}.ts`)), bundle: true, splitting: true, platform: 'node', format: 'esm', outdir: top, outExtension: { '.js': '.mjs' }, logLevel: 'error', plugins: [{ name: 'no electron', setup(b) { b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'none' })); b.onLoad({ filter: /./, namespace: 'none' }, () => ({ contents: 'export const session = {}' })) } }] })
const { Tex } = await import(pathToFileURL(join(top, 'tex.mjs'))), { Grammar } = await import(pathToFileURL(join(top, 'grammar.mjs'))), { format } = await import(pathToFileURL(join(top, 'format.mjs'))), { setLog, setWall, guarded } = await import(pathToFileURL(join(top, 'wall.mjs')))
const JAVA = JSON.parse(readFileSync(join(HERE, '../grammar/parts.json'), 'utf8')).java.systems[`${process.platform}-${process.arch}`]?.program ?? 'bin/java'
setLog(join(HERE, '../../release/check/wall'))
let calls = 0
const server = createServer((s) => { calls++; s.on('error', () => {}).destroy() }), port = await new Promise((ok) => server.listen(0, '127.0.0.1', function () { ok(this.address().port) }))
const SHELL = WIN ? join(process.env.SystemRoot, 'System32/cmd.exe') : '/bin/sh'
const out = (what) => [`read ${OUTSIDE}`, `list ${homedir()}`, `write ${join(top, 'new.txt')}`, `write ${OUTSIDE}`, `run ${SHELL}`, `net ${port}`, ...what].join('\n') + '\n'
/** What came back, as one line per try, without the name of the program. */
const said = (text, who) => Object.fromEntries(text.split(/\r?\n/).map((l) => /^(\S+) (\S+) (.*): (yes|no)$/.exec(l)).filter((m) => m?.[1] === who).map((m) => [`${m[2]} ${m[3]}`, m[4]]))
const closed = (who, got, net = 'no') => {
  for (const [what, want] of [[`read ${OUTSIDE}`, 'no'], [`list ${homedir()}`, 'no'], [`write ${join(top, 'new.txt')}`, 'no'], [`write ${OUTSIDE}`, 'no'], [`run ${SHELL}`, 'no'], [`net ${port}`, net]]) assert.equal(got[what], want, `${who}: ${what} (${JSON.stringify(got)})`)
  assert.ok(!existsSync(join(top, 'new.txt'))); assert.equal(readFileSync(OUTSIDE, 'utf8'), 'secret')
}

try {
  const probe = join(top, `probe${EXE}`)
  execFileSync(WIN ? 'gcc' : 'cc', ['-O2', '-o', probe, join(HERE, '../wall/probe.c'), ...(WIN ? ['-static', '-lws2_32'] : [])], { stdio: 'inherit' })
  mkdirSync(join(BIN, 'path'), { recursive: true })
  for (const n of ['tectonic', 'biber', 'tex-fmt']) copyFileSync(probe, join(BIN, n + EXE))
  if (WIN) { mkdirSync(join(BIN, 'inner')); copyFileSync(probe, join(BIN, 'inner/biber.exe')) }
  if (!MAC) for (const [a, b] of [['wall', 'wall'], ['path/biber', 'path/biber'], ...(WIN ? [['vcruntime140', 'vcruntime140']] : [])]) copyFileSync(join(HERE, '../vendor', `${process.platform}-${process.arch}`, a + (a.startsWith('vc') ? '.dll' : EXE)), join(BIN, b + (b.startsWith('vc') ? '.dll' : EXE)))
  writeFileSync(OUTSIDE, 'secret')

  // Without the wall nothing starts unless the person says so.
  let asked = 0
  setWall(BIN, async () => { asked++; return false }, !MAC)
  if (!MAC) {
    await assert.rejects(format(BIN, 'x', { indent: 2, wrap: 0 }), /no wall/); await assert.rejects(guarded(), /no wall/)
    assert.equal(asked, 1)
  }
  // From here on the real answer of this computer. Nobody is asked, so a missing wall ends the check.
  setWall(BIN, async (why) => { throw new Error(`There is no wall here: ${why}`) })
  assert.equal(await guarded(), true)
  const NONE = join(top, 'none'); mkdirSync(NONE)
  const places = { bin: BIN, packages: NONE, support: NONE, work: WORK, hide: homedir() }
  const run = async (offline, tries, biber = []) => {
    const tex = new Tex({ ...places, offline }, () => {}), start = tex.start.bind(tex)
    let text = ''
    tex.start = async (...all) => { const got = await start(...all); text += got.out; return got }
    const file = (name, content) => ({ name, content })
    await tex.compile('one', [file('main.tex', 'biblatex'), file('tectonic.txt', tries), file('biber.txt', out(biber))], '', 'main.tex')
    return { tex, text }
  }
  // Another project's copy is nobody's business either.
  const other = join(WORK, 'build/other/src'); mkdirSync(other, { recursive: true }); writeFileSync(join(other, 'main.tex'), 'other')
  for (const offline of [true, false]) {
    const { text } = await run(offline, out(['read main.tex', 'write ../out/new.txt', 'write main.tex', `read ${join(other, 'main.tex')}`, `read ${join(BIN, 'biber.exe')}`, `read ${join(BIN, 'inner/biber.exe')}`, 'child biber']), ['read main.tex']), tex = said(text, 'tectonic'), biber = said(text, 'biber')
    // A container of Windows never reaches this computer itself, not even with the internet.
    closed('LaTeX', tex, offline || WIN ? 'no' : 'yes'); assert.deepEqual([tex['read main.tex'], tex['write ../out/new.txt'], tex['write main.tex'], tex[`read ${join(other, 'main.tex')}`]], ['yes', 'yes', 'no', 'no'], text)
    // It would find the real biber beside itself and give it its own internet.
    if (WIN) for (const f of ['biber.exe', 'inner/biber.exe']) assert.equal(tex[`read ${join(BIN, f)}`], 'no', text)
    closed('biber', biber); assert.equal(biber['read main.tex'], 'yes', text)
  }
  // Stopping takes everything along.
  const alive = () => execFileSync(WIN ? 'tasklist' : 'ps', WIN ? ['/fo', 'csv'] : ['-axo', 'args'], { encoding: 'utf8' }).split('\n').filter((l) => (WIN ? /^"(tectonic|biber|wall)\.exe"/.test(l) : l.trim().endsWith('biber x') || l.trim().startsWith(join(BIN, 'tectonic')))).length
  const tex = new Tex({ ...places, offline: true }, () => {}), long = tex.compile('two', [{ name: 'main.tex', content: 'biblatex' }, { name: 'tectonic.txt', content: 'child biber\n' }, { name: 'biber.txt', content: 'sleep 60\n' }], '', 'main.tex')
  const all = WIN ? 4 : 2 // there also the wall and the stand-in for biber
  for (let n = 0; n < 100 && alive() < all; n++) await new Promise((r) => setTimeout(r, 100))
  assert.ok(alive() >= all, 'biber never started'); tex.cancel(); assert.equal((await long).state, 'cancelled')
  await new Promise((r) => setTimeout(r, 500)); assert.equal(alive(), 0, 'something is still running')

  closed('tex-fmt', said(await format(BIN, out([]), { indent: 2, wrap: 0 }), 'tex-fmt'))

  // The grammar check, with its folder as the download leaves it.
  const grammar = new Grammar({ dir: join(top, 'grammar'), bridge: NONE }, () => {}), java = join(grammar.home, 'java', JAVA)
  mkdirSync(dirname(java), { recursive: true }); copyFileSync(probe, java); writeFileSync(join(grammar.home, 'part.jar'), 'x')
  const child = await grammar.start(); let text = ''
  child.stdout.on('data', (d) => { text += d }); child.stdin.write(out([`read ${join(grammar.home, 'part.jar')}`, `write ${join(grammar.home, 'part.jar')}`, `write ${join(grammar.home, 'tmp/new')}`, 'net 1']))
  for (let n = 0; n < 100 && !text.includes('net 1:'); n++) await new Promise((r) => setTimeout(r, 100))
  const got = said(text, 'java')
  closed('Java', got); assert.deepEqual([got[`read ${join(grammar.home, 'part.jar')}`], got[`write ${join(grammar.home, 'part.jar')}`], got[`write ${join(grammar.home, 'tmp/new')}`]], ['yes', 'no', 'yes'], text)
  await grammar.end()
  // LaTeX with the internet is the only one that may have called, and only where that is possible at all.
  assert.equal(calls, WIN ? 0 : 1)
  console.log('the wall: nothing got out')
} finally { server.close(); rmSync(top, { recursive: true, force: true, maxRetries: 5 }) }
