// Only for now: which folders does Windows name inside the wall, and what does Tectonic need?
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
if (process.platform !== 'win32' || !process.env.CI) throw new Error('Only for the computers of GitHub: it changes who may see the folders of a person.')
const HERE = dirname(fileURLToPath(import.meta.url)), BIN = join(HERE, '../vendor/win32-x64'), top = realpathSync.native(mkdtempSync(join(tmpdir(), 'diagnose-')))
const bin = join(top, 'bin'), src = join(top, 'src'), t = join(top, 'tmp'), cache = join(top, 'cache')
for (const d of [bin, src, cache, join(t, 'AppData/Roaming'), join(t, 'AppData/Local')]) mkdirSync(d, { recursive: true })
for (const f of ['wall.exe', 'tectonic.exe']) copyFileSync(join(BIN, f), join(bin, f))
execFileSync('gcc', ['-O2', '-o', join(bin, 'probe.exe'), join(HERE, 'diagnose.c'), '-static', '-lole32', '-luuid', '-lshell32', '-ladvapi32'], { stdio: 'inherit' })
writeFileSync(join(src, 'x.tex'), '\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n')
const { USERPROFILE, APPDATA, LOCALAPPDATA } = process.env
const go = (title, env, wall = true) => {
  console.log(`\n== ${title}`)
  for (const [n, args] of [['probe', []], ['tectonic', ['-X', 'compile', join(src, 'x.tex'), '--outdir', t, '--untrusted', '--only-cached']]]) {
    const program = join(bin, `${n}.exe`), line = wall ? [join(bin, 'wall.exe'), ['--read', src, '--write', t, '--write', cache, '--run', program, '--', program, ...args]] : [program, args]
    const r = spawnSync(line[0], line[1], { cwd: src, env: { TECTONIC_CACHE_DIR: cache, ...env }, encoding: 'utf8', timeout: 60_000 })
    console.log(`${r.stdout}${r.stderr}  ${n} ended with ${r.status ?? r.signal ?? r.error}`)
  }
}
const own = { USERPROFILE: t }, both = { ...own, APPDATA: join(t, 'AppData/Roaming').replaceAll('/', '\\'), LOCALAPPDATA: join(t, 'AppData/Local').replaceAll('/', '\\') }
go('no wall, own profile', own, false)
go('wall, own profile', own)
go('wall, own profile, all variables', both)
go('wall, real profile', { USERPROFILE })
go('wall, real profile, all variables', { USERPROFILE, APPDATA, LOCALAPPDATA })
// Only whether the folder is there, nothing inside it.
const seen = (d) => execFileSync('icacls', [d, '/grant', '*S-1-15-2-1:(RA,S)'], { stdio: 'inherit' })
try {
  seen(APPDATA); go('wall, real profile, Roaming may be seen', { USERPROFILE })
  seen(LOCALAPPDATA); seen(USERPROFILE); go('wall, real profile, all may be seen', { USERPROFILE })
  go('wall, own profile, all may be seen', own)
} finally {
  // The tests after this one need the folders as they were.
  for (const d of [APPDATA, LOCALAPPDATA, USERPROFILE]) execFileSync('icacls', [d, '/remove:g', '*S-1-15-2-1'], { stdio: 'inherit' })
}
