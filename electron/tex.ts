/**
 * Makes real PDFs with Tectonic and biber. Four rules hold everywhere in this file:
 * LaTeX works on a copy in the app's cache folder and never sees the project folder itself;
 * the page only names a project and a main file, never a path or a command;
 * a document can not start programs, and it can neither read the person's files nor write outside its own output folder;
 * the last PDF that worked stays until a new one is completely there.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, promises as fs } from 'node:fs'
import type { Socket } from 'node:net'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { parseBib } from '../src/latex/bib'
import type { FileEntry } from '../src/store'
import type { Built, Compiled, Step, Sync, TexNote } from '../src/tex'
import { encode, place } from './disk'
import { failure, positions, warnings } from './texlog'
import { behind, EXE, guarded, heard, MAC, WIN } from './wall'

interface Places { bin: string; packages: string; support: string; work: string; hide: string; offline?: boolean }
interface Run { id: string; child: ChildProcess | null; stopped: '' | 'person' | 'time' }
interface Last { main: string; mark: string; sync: Sync }

const BIBER = '2.17'
/** Without any sign of life for this long, or in total, a run counts as stuck. */
const QUIET = 3 * 60_000, LONGEST = 20 * 60_000
const exists = (p: string) => fs.lstat(p).catch(() => null)
async function walk(dir: string, before = '', out: string[] = []) {
  for (const d of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) if (d.isDirectory()) await walk(join(dir, d.name), `${before}${d.name}/`, out); else out.push(before + d.name)
  return out
}
async function some<T>(all: T[], job: (x: T) => Promise<unknown>) {
  const left = [...all]
  await Promise.all(Array.from({ length: 16 }, async () => { while (left.length) await job(left.pop()!) }))
}

/** The wall around LaTeX on macOS: later lines win over earlier ones. Only Tectonic may get packages from the internet, biber may not. */
const WALL = `(version 1)
(allow default)
(deny process-exec*)
(allow process-exec* (literal (param "TECTONIC")) (literal (param "BIBER")) (subpath (param "UNPACKED")))
(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath (param "HOME")) (subpath (param "HIDE")))
(allow file-read-data (subpath (param "BIN")) (subpath (param "PACKAGES")) (subpath (param "UNPACKED")) (subpath (param "SRC")) (subpath (param "OUT")) (subpath (param "TMP")) (subpath (param "FONTS")))
(deny file-write*)
(allow file-write* (subpath (param "PACKAGES")) (subpath (param "OUT")) (subpath (param "TMP")) (literal (param "LOCK")) (literal "/dev/null"))
(deny network*)`
const NET = '(allow network* (process-path (param "TECTONIC")))'
/** On Linux: fonts, and what a connection needs. */
const MORE = WIN ? [] : ['/etc/fonts', '/usr/share/fonts', '/usr/local/share/fonts', '/usr/share/fontconfig', '/var/cache/fontconfig', '.fonts', '.local/share/fonts'].map((x) => (isAbsolute(x) ? x : join(homedir(), x)))
const ONLINE = WIN ? [] : ['/etc/resolv.conf', '/etc/hosts', '/etc/nsswitch.conf', '/etc/ssl', '/etc/pki', '/etc/ca-certificates', '/usr/share/ca-certificates']
/** The start line for a program. macOS and Linux also limit the computing time and the size of files. The fourth channel only stays open while the app lives; when it closes, the whole group ends. */
function walled(dirs: Record<string, string>, program: string, args: string[], offline = false): [string, string[]] {
  const line = MAC ? ['/usr/bin/sandbox-exec', ...Object.entries(dirs).flatMap(([k, v]) => ['-D', `${k}=${v}`]), '-p', offline ? WALL : `${WALL}\n${NET}`, program, ...args]
    : behind({ net: !offline, read: [dirs.SRC, ...MORE, ...(offline ? [] : ONLINE)], write: [dirs.PACKAGES, dirs.OUT, dirs.TMP, dirs.LOCK], run: [dirs.TECTONIC, dirs.BIBER, dirs.STAND_IN, dirs.UNPACKED], biber: dirs.BIBER }, program, args).flat()
  return WIN ? [line[0], line.slice(1)] : ['/bin/sh', ['-c', 'ulimit -t 1200; ulimit -f 4194304; { read -r x; kill -9 0; } <&3 >/dev/null 2>&1 & exec "$@" 3<&-', 'sh', ...line]]
}

export class Tex {
  private run: Run | null = null
  private seeded: Promise<void> | null = null
  /** What lies in the copy of each project, so that only changed files are written again. */
  private copies = new Map<string, Map<string, FileEntry>>()

  constructor(private at: Places, private tell: (id: string, step: Step) => void) {}

  private dir(id: string) { return join(this.at.work, 'build', createHash('sha256').update(id).digest('hex').slice(0, 32)) }

  // ---- Getting ready
  /** Saving texts comes first: LaTeX never takes the last space on the disk. */
  private async room() {
    await fs.mkdir(this.at.work, { recursive: true })
    const s = await fs.statfs(this.at.work), ready = (await exists(join(this.at.work, 'packages/formats'))) && (await exists(join(this.at.work, `biber-${BIBER}`)))
    if (s.bavail * s.bsize < (ready ? 100e6 : 600e6)) throw Object.assign(new Error('no room'), { code: 'ENOSPC' })
  }
  /** Copies the packages that came with the app to where Tectonic can add more. On a Mac such copies take no extra space. */
  private seed() {
    return (this.seeded ??= (async () => {
      const to = join(this.at.work, 'packages')
      await fs.mkdir(to, { recursive: true })
      // Unprotected files are left from a run that was cut off.
      await this.settle(null)
      await some(await walk(this.at.packages), async (f) => {
        const a = join(this.at.packages, f), b = join(to, f), [s, d] = await Promise.all([fs.stat(a), exists(b)])
        if (d?.isFile() && (d.size === s.size || this.open(f))) return
        await fs.mkdir(dirname(b), { recursive: true })
        const t = `${b}.part`
        await fs.rm(t, { force: true })
        await fs.copyFile(a, t, constants.COPYFILE_FICLONE)
        await fs.chmod(t, this.open(f) ? 0o644 : 0o444)
        // Windows does not replace a protected file.
        if (d && WIN) { await fs.chmod(b, 0o644); await fs.rm(b, { force: true }) }
        await place(t, b)
      })
    })().catch((e) => { this.seeded = null; throw e }))
  }
  /** Tectonic's own notes stay writable; packages do not, so that no document can change them for the others. */
  private open(f: string) { return /\.(lock|prefetch)$/.test(f) || f.startsWith('bundles/hashes/') }
  /** Protects packages that were just downloaded, and removes what is unfinished or not a package. */
  private async settle(fresh: Set<string> | null) {
    const dir = join(this.at.work, 'packages')
    await some(await walk(dir), async (f) => {
      if (this.open(f)) return
      const path = join(dir, f), s = await exists(path)
      if (!s || !(s.mode & 0o200)) return
      if (s.isFile() && (fresh?.has(basename(f)) || (fresh && f.endsWith('.index')))) await fs.chmod(path, 0o444)
      else await fs.rm(path, { force: true })
    })
  }
  /** biber unpacks itself once. That happens aside, so that a half unpacked one is never used. */
  private async unpack(run: Run) {
    const to = join(this.at.work, `biber-${BIBER}`)
    if (await exists(to)) return to
    const t = join(this.at.work, `biber-${process.pid}-${Date.now()}.part`)
    for (const d of await fs.readdir(this.at.work)) if (/^biber-.*\.part$/.test(d)) await fs.rm(join(this.at.work, d), { recursive: true, force: true })
    await fs.mkdir(t)
    const { code } = await this.start(run, join(this.at.bin, `biber${EXE}`), ['--version'], { env: { PATH: this.at.bin, HOME: t, TMPDIR: t, PAR_GLOBAL_TEMP: t, LANG: 'en_US.UTF-8' }, cwd: t })
    if (code !== 0) { await fs.rm(t, { recursive: true, force: true }); if (run.stopped) return to; throw new Error('biber') }
    // Written at every start, so it has to be there before the wall names it.
    await fs.appendFile(join(t, 'inc.lock'), '')
    await place(t, to)
    return to
  }

  private start(run: Run, program: string, args: string[], { env, cwd, wall, line }: { env: NodeJS.ProcessEnv; cwd: string; wall?: Record<string, string>; line?: (l: string) => void }) {
    return new Promise<{ code: number | null; out: string }>((done, fail) => {
      if (run.stopped) return done({ code: null, out: '' })
      const [command, list] = wall ? walled(wall, program, args, this.at.offline) : [program, args]
      const child = run.child = heard(spawn(command, list, { cwd, env, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe', ...(wall && !WIN ? ['pipe' as const] : [])], windowsHide: true }), [command, ...list])
      child.on('exit', () => (child.stdio[3] as Socket | undefined)?.destroy())
      let out = '', rest = '', quiet = setTimeout(() => this.stop(run, 'time'), QUIET)
      const late = setTimeout(() => this.stop(run, 'time'), LONGEST)
      const take = (d: string) => {
        clearTimeout(quiet); quiet = setTimeout(() => this.stop(run, 'time'), QUIET)
        if (out.length < 2e7) out += d
        const all = (rest + d).split(/\r?\n/)
        rest = all.pop()!.slice(-2000)
        all.forEach((l) => line?.(l))
      }
      for (const s of [child.stdout!, child.stderr!]) s.setEncoding('utf8').on('data', take)
      const over = () => { clearTimeout(quiet); clearTimeout(late); run.child = null }
      child.on('error', (e) => { over(); fail(e) })
      child.on('close', (code) => { over(); done({ code, out }) })
    })
  }
  private stop(run: Run, why: 'person' | 'time') {
    run.stopped ||= why
    const pid = run.child?.pid
    // The whole group, so that biber ends too. On Windows the wall takes everything with it; without a wall the system's own tool does.
    if (pid) try { if (!WIN) process.kill(-pid, 'SIGKILL'); else if (basename(run.child!.spawnfile) === 'wall.exe') run.child!.kill('SIGKILL'); else spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }) } catch { /* already over */ }
  }
  cancel(id?: string) { if (this.run && (!id || this.run.id === id)) this.stop(this.run, 'person') }

  // ---- The copy
  private async copy(id: string, files: FileEntry[], main: string) {
    const src = join(this.dir(id), 'src')
    let old = this.copies.get(id)
    if (!old) { await fs.rm(src, { recursive: true, force: true }); old = new Map() }
    // Until everything is written, nothing is known about the copy.
    this.copies.delete(id)
    await fs.mkdir(src, { recursive: true })
    const now = new Map(files.map((f) => [f.name, f]))
    for (const n of old.keys()) if (!now.has(n)) await fs.rm(join(src, n), { recursive: true, force: true })
    for (const f of files) if (old.get(f.name) !== f) {
      const path = join(src, f.name)
      await fs.mkdir(dirname(path), { recursive: true })
      await fs.writeFile(path, encode(f, false))
    }
    // The app's own support for Unicode text lies next to the main file, unless the project has a file of that name.
    const beside = dirname(join(src, main)), before = dirname(main) === '.' ? '' : `${dirname(main)}/`
    for (const n of await fs.readdir(this.at.support)) if (!now.has(before + n)) await fs.copyFile(join(this.at.support, n), join(beside, n))
    this.copies.set(id, now)
    return src
  }
  /** Sources from the app's library can be cited in every project: the ones a text mentions join its .bib file in the copy. */
  private withLibrary(files: FileEntry[], library: string) {
    const texts = files.filter((f) => f.data === undefined && /\.(tex|sty|cls)$/i.test(f.name)).map((f) => f.content).join('\n')
    const named = /\\(?:addbibresource(?:\[[^\]]*\])?|bibliography)\s*\{\s*([^},]+)/.exec(texts)?.[1].trim()
    if (!library.trim() || !named || named.includes('..') || named.startsWith('/') || (WIN && /[\\:]/.test(named))) return files
    const name = /\.bib$/i.test(named) ? named : `${named}.bib`, own = files.find((f) => f.name === name)
    if (own?.data !== undefined) return files
    const have = new Set(files.filter((f) => /\.bib$/i.test(f.name)).flatMap((f) => parseBib(f.content).map((e) => e.key)))
    const more = parseBib(library).filter((e) => !have.has(e.key) && texts.includes(e.key)).map((e) => e.raw).join('\n\n')
    if (!more && own) return files
    // Added below, so that line numbers stay right.
    const content = `${own ? `${own.content}\n\n` : ''}${more}\n`, before = this.joined
    this.joined = before?.name === name && before.content === content ? before : { name, content }
    return own ? files.map((f) => (f === own ? this.joined! : f)) : [...files, this.joined]
  }
  private joined: FileEntry | null = null

  /** Changes whenever the PDF would have to be made again. */
  private mark(files: FileEntry[], main: string) {
    const h = createHash('sha256').update(main)
    for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) h.update(`\0${f.name}\0${f.data ?? f.content}`)
    return h.digest('hex')
  }

  // ---- Making a PDF
  async compile(id: string, all: FileEntry[], library: string, main: string): Promise<Compiled> {
    // Only the open project is of interest. A run that is no longer wanted ends first.
    while (this.run) { this.stop(this.run, 'person'); await new Promise((r) => setTimeout(r, 30)) }
    const run: Run = this.run = { id, child: null, stopped: '' }, fresh = new Set<string>()
    const texts = new Map(all.filter((f) => f.data === undefined).map((f) => [f.name, f.content]))
    const only = (kind: TexNote['kind'], raw = ''): Compiled => ({ state: 'failed', notes: [{ file: main, line: 0, kind, raw, error: true }] })
    let ran = false
    try {
      const files = this.withLibrary(all, library), mark = this.mark(files, main), dir = this.dir(id), out = join(dir, 'out'), tmp = join(dir, 'tmp')
      this.tell(id, { step: 'prepare' })
      const held = await guarded()
      await this.room()
      await this.seed()
      for (const d of [out, tmp]) { await fs.rm(d, { recursive: true, force: true, maxRetries: 3 }); await fs.mkdir(d, { recursive: true }) }
      // Tectonic does not start when Windows can not name the folders of the person. Behind the wall the real ones are closed, so it gets empty ones.
      // In a container Windows takes the folder of that container for the local one; its name comes from wall/windows.c.
      if (WIN) for (const d of ['Roaming', 'Local/Packages/Blattwerk.tectonic/AC']) await fs.mkdir(join(tmp, 'AppData', d), { recursive: true })
      const src = await fs.realpath(await this.copy(id, files, main))
      // What Tectonic gives biber as input instead of the device NUL, see tools/fetch.mjs. A file of the project with this name is as good.
      if (WIN) await fs.writeFile(join(src, 'empty.0'), '', { flag: 'a' }).catch(() => {})
      const unpacked = [...texts.values()].some((t) => t.includes('biblatex')) ? await this.unpack(run) : join(this.at.work, `biber-${BIBER}`)
      const [bin, work] = await Promise.all([fs.realpath(this.at.bin), fs.realpath(this.at.work)])
      const real = { OUT: await fs.realpath(out), TMP: await fs.realpath(tmp), UNPACKED: join(work, basename(unpacked)), PACKAGES: join(work, 'packages') }
      // Behind the wall of Linux and Windows, LaTeX finds a stand-in for biber, which first takes away the internet.
      const beside = MAC || !held ? bin : join(bin, 'path')
      this.tell(id, { step: 'tex' })
      ran = true
      const { code, out: said } = await this.start(run, join(bin, `tectonic${EXE}`), ['-X', 'compile', join(src, main), '--outdir', real.OUT, '--untrusted', '--keep-logs', '--synctex'], {
        cwd: src,
        env: { HOME: real.TMP, PATH: beside, LANG: 'en_US.UTF-8', TMPDIR: real.TMP, TECTONIC_CACHE_DIR: real.PACKAGES, TECTONIC_UNTRUSTED_MODE: '1', PAR_GLOBAL_TEMP: real.UNPACKED, ...(MAC ? {} : { BLATTWERK_BIBER: join(bin, `biber${EXE}`), TEMP: real.TMP, TMP: real.TMP }), ...(WIN ? { USERPROFILE: real.TMP } : {}) },
        wall: { ...real, LOCK: join(real.UNPACKED, 'inc.lock'), BIN: bin, SRC: src, HOME: await fs.realpath(homedir()), HIDE: await fs.realpath(this.at.hide).catch(() => work), FONTS: join(homedir(), 'Library/Fonts'), TECTONIC: join(bin, `tectonic${EXE}`), BIBER: join(bin, WIN ? 'inner/biber.exe' : 'biber'), ...(MAC ? {} : { STAND_IN: join(beside, `biber${EXE}`) }) },
        line: (l) => {
          const got = /^note: downloading (.+)$/.exec(l)
          if (got) { fresh.add(got[1].trim()); this.tell(id, { step: 'download', name: got[1].trim() }) }
          else if (/^note: Running (external tool|BibTeX)/.test(l)) this.tell(id, { step: 'sources' })
          else if (/^note: Running xdvipdfmx/.test(l)) this.tell(id, { step: 'pdf' })
          else if (/^note: (Running|Rerunning) TeX/.test(l)) this.tell(id, { step: 'tex' })
        },
      })
      if (run.stopped === 'person') return { state: 'cancelled', notes: [] }
      if (run.stopped === 'time') return only('time')
      const stem = basename(main).replace(/\.[^.]*$/, ''), made = join(out, `${stem}.pdf`)
      if (code !== 0 || !(await exists(made))) return { state: 'failed', notes: [code === null ? { file: main, line: 0, kind: 'big', raw: 'killed', error: true } : failure(said, texts, main)] }
      const log = await fs.readFile(join(out, `${stem}.log`), 'utf8').catch(() => '')
      const sources = await fs.readFile(join(out, `${stem}.blg`), 'utf8').catch(() => '')
      const sync = await fs.readFile(join(out, `${stem}.synctex.gz`)).then((b) => promisify(gunzip)(b)).then((b) => positions(b.toString('utf8'), src)).catch((): Sync => ({ files: [], pages: [] }))
      const last: Last = { main, mark, sync }
      await fs.writeFile(join(out, 'last.json'), JSON.stringify(last))
      await place(made, join(dir, 'last.pdf'))
      await place(join(out, 'last.json'), join(dir, 'last.json'))
      return { state: 'done', notes: warnings(said, log, sources, texts, main), built: { pdf: new Uint8Array(await fs.readFile(join(dir, 'last.pdf'))), sync, main, fresh: true } }
    } catch (e) {
      if (run.stopped) return { state: 'cancelled', notes: [] }
      const code = (e as NodeJS.ErrnoException)?.code ?? ''
      return only(code === 'NOWALL' ? 'nowall' : /^(ENOSPC|EDQUOT)$/.test(code) ? 'full' : 'start', String(e))
    } finally {
      if (ran) await this.settle(run.stopped ? null : fresh).catch(() => {})
      await fs.rm(join(this.dir(id), 'tmp'), { recursive: true, force: true }).catch(() => {})
      this.run = null
    }
  }

  /** The last PDF that worked, and whether it still fits the text. */
  async last(id: string, files: FileEntry[], library: string, main: string): Promise<Built | null> {
    try {
      const dir = this.dir(id), [pdf, info] = await Promise.all([fs.readFile(join(dir, 'last.pdf')), fs.readFile(join(dir, 'last.json'), 'utf8')]), l = JSON.parse(info) as Last
      return { pdf: new Uint8Array(pdf), sync: l.sync, main: l.main, fresh: l.mark === this.mark(this.withLibrary(files, library), main) }
    } catch { return null }
  }
  pdf(id: string) { return fs.readFile(join(this.dir(id), 'last.pdf')).catch(() => null) }
  /** Copies of projects that are gone for good are not kept. */
  async tidy(ids: string[]) {
    const keep = new Set(ids.map((x) => basename(this.dir(x)))), dir = join(this.at.work, 'build')
    for (const d of await fs.readdir(dir).catch(() => [])) if (!keep.has(d)) await fs.rm(join(dir, d), { recursive: true, force: true }).catch(() => {})
  }
}
