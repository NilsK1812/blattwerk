/**
 * The grammar check: LanguageTool on a small Java of its own. Three rules hold everywhere in this file:
 * nothing is downloaded before the person asks for it, and nothing is used whose SHA-256 is not the one in grammar/parts.json;
 * texts go to the program over its standard input and come back over its standard output, there is no port and no file with them;
 * a wall around it leaves nothing but its own folder and the system's libraries: no internet, no projects, no other programs.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import { basename, delimiter, dirname, join, relative } from 'node:path'
import list from './grammar/parts.json'
import { readAnswer, REST, type Found, type Lang } from '../src/latex/prose'
import type { GrammarState } from '../src/mac'
import { place } from './disk'
import { closed } from './lookup'
import { behind, guarded, heard, log, MAC, WIN } from './wall'

const HOSTS = ['repo1.maven.org', 'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']
const JAVA = (list.java.systems as Record<string, { url: string; size: number; sha256: string; program: string } | undefined>)[`${process.platform}-${process.arch}`]
const PARTS = [...(JAVA ? [{ url: JAVA.url, name: 'java.tar.gz', size: JAVA.size, sha256: JAVA.sha256 }] : []), ...list.parts.map((p) => ({ url: list.from + p.path, name: basename(p.path), size: p.size, sha256: p.sha256 }))]
const TOTAL = PARTS.reduce((n, p) => n + p.size, 0)
/** Another set of parts gets another folder, so an update never runs with a mixture. */
const SET = `${list.version}-${createHash('sha256').update(PARTS.map((p) => p.sha256).join()).digest('hex').slice(0, 12)}`
/** Without a byte for this long a download counts as cut off. Starting with German takes about ten seconds, on a slow Mac longer. */
const SILENT = 30_000, LONGEST = 120_000
/** Ends within this time count together. It has to be longer than a few texts that each take LONGEST. */
const CRASHES = 15 * 60_000

/** What is unpacked for Windows: the archive and the folder in it. */
const NATIVE = [['jna-', 'com/sun/jna/win32-x86-64'], ['hunspell-', 'win32-x86-64']]

class Trouble extends Error { constructor(public kind: NonNullable<GrammarState['no']>) { super(kind) } }

const WALL = (up: number) => `(version 1)
(deny default)
(allow process-exec (literal (param "JAVA")))
(allow file-read* (literal "/") (subpath (param "HOME")) (subpath (param "BRIDGE")) (subpath "/usr/lib") (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes") (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/null"))
(allow file-read-metadata ${Array.from({ length: up }, (_, i) => `(literal (param "UP${i}"))`).join(' ')})
(allow file-write* (subpath (param "TMP")))
(allow sysctl-read)`

interface Places { dir: string; bridge: string; offline?: boolean; /** For tests: a part whose checksum shall not fit. */ bad?: string; /** For tests: how many MB Java may use for its data. */ room?: number }
export class Grammar {
  private stopper: AbortController | null = null
  private done = 0
  private no: GrammarState['no']
  private child: ChildProcess | null = null
  private starting: Promise<ChildProcess> | null = null
  private waiting = new Map<number, { child: ChildProcess; ok: (f: Found[]) => void; fail: (e: Error) => void; timer: NodeJS.Timeout }>()
  private last = 0
  private crashes: number[] = []
  private idle: NodeJS.Timeout | undefined
  /** Two languages did not fit, so from now on there is only one at a time. */
  private tight = false

  constructor(private at: Places, private tell: (s: GrammarState) => void) {}

  private get home() { return join(this.at.dir, SET) }
  async state(): Promise<GrammarState> {
    const ready = !this.stopper && !!(await fs.stat(this.home).catch(() => null))
    return { state: !JAVA ? 'unsupported' : this.stopper ? 'loading' : ready ? 'ready' : 'none', done: this.done, total: TOTAL, java: JAVA?.size ?? 0, version: list.version, ...(this.no ? { no: this.no } : {}) }
  }
  private async say() { this.tell(await this.state()) }

  // ---- Setting up and removing
  async setup() {
    if (this.stopper || !JAVA) return
    const stopper = this.stopper = new AbortController(), part = join(this.at.dir, 'part')
    this.done = 0; this.no = undefined
    await this.say()
    let shown = Date.now()
    const more = (n: number) => { this.done += n; if (Date.now() - shown > 200) { shown = Date.now(); void this.say() } }
    try {
      await fs.mkdir(part, { recursive: true })
      const { bavail, bsize } = await fs.statfs(part)
      if (bavail * bsize < TOTAL * 4) throw new Trouble('full')
      for (const p of PARTS) await this.fetch(p, join(part, p.name), stopper.signal, more)
      await fs.rm(join(part, 'java'), { recursive: true, force: true })
      await fs.mkdir(join(part, 'java'))
      // Every system Blattwerk runs on brings a tar that can do this. What is in the archive is fixed by its checksum.
      const tar = MAC ? '/usr/bin/tar' : WIN ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/tar.exe') : 'tar'
      // For Windows Java comes as .zip, which its tar knows too.
      await new Promise<void>((ok, fail) => spawn(tar, [WIN ? '-xf' : '-xzf', 'java.tar.gz', '-C', 'java', '--strip-components', '1'], { cwd: part, stdio: 'ignore', signal: stopper.signal, windowsHide: true }).on('error', fail).on('close', (c) => (c ? fail(new Error('tar')) : ok())))
      await fs.access(join(part, 'java', JAVA.program))
      // The German check needs two libraries out of these archives. Java would unpack them while it runs, but its way of making such a file asks about the whole drive, and the wall of Windows says no.
      if (WIN) for (const [name, what] of NATIVE) {
        const from = PARTS.find((p) => p.name.startsWith(name))!.name
        await fs.mkdir(join(part, 'native'), { recursive: true })
        await new Promise<void>((ok, fail) => spawn(tar, ['-xf', from, '-C', 'native', what], { cwd: part, stdio: 'ignore', signal: stopper.signal, windowsHide: true }).on('error', fail).on('close', (c) => (c ? fail(new Error('tar')) : ok())))
      }
      await fs.rm(join(part, 'java.tar.gz'))
      stopper.signal.throwIfAborted()
      await this.end()
      await fs.rm(this.home, { recursive: true, force: true })
      // Only a complete set gets its real name.
      await place(part, this.home)
      for (const d of await fs.readdir(this.at.dir)) if (d !== SET) await fs.rm(join(this.at.dir, d), { recursive: true, force: true })
    } catch (e) {
      if (stopper.signal.aborted) await fs.rm(part, { recursive: true, force: true }).catch(() => {})
      else this.no = e instanceof Trouble ? e.kind : /^(ENOSPC|EDQUOT)$/.test((e as NodeJS.ErrnoException)?.code ?? '') ? 'full' : 'other'
      // Otherwise the browser would hold its lines to the servers for some minutes more.
    } finally { if (!this.at.offline) await closed('grammar', HOSTS).closeAllConnections(); this.stopper = null; await this.say() }
  }
  stop() { this.stopper?.abort() }
  async remove() {
    this.stop()
    while (this.stopper) await new Promise((r) => setTimeout(r, 50))
    await this.end()
    this.no = undefined
    await fs.rm(this.at.dir, { recursive: true, force: true, maxRetries: 3 })
    await this.say()
  }
  /** One part, checked while it comes in. What is there already after a lost connection is not fetched again. */
  private async fetch(p: (typeof PARTS)[number], to: string, stop: AbortSignal, more: (n: number) => void) {
    const want = this.at.bad && p.name.includes(this.at.bad) ? '0'.repeat(64) : p.sha256, old = createHash('sha256')
    if (await fs.stat(to).catch(() => null)) { for await (const d of createReadStream(to)) old.update(d as Buffer); if (old.digest('hex') === want) return more(p.size) }
    if (this.at.offline) throw new Trouble('offline')
    const quiet = new AbortController(), hash = createHash('sha256')
    let timer = setTimeout(() => quiet.abort(), SILENT), size = 0
    const file = await fs.open(to, 'w')
    try {
      // The connection refuses every address outside of the list, also after a redirect.
      const r = await closed('grammar', HOSTS).fetch(p.url, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.any([stop, quiet.signal]) }).catch(() => { throw new Trouble('offline') })
      if (!r.ok || !r.body) throw new Trouble('other')
      for (const from = r.body.getReader(); ;) {
        const { done, value } = await from.read().catch(() => { throw new Trouble('offline') })
        if (done) break
        clearTimeout(timer); timer = setTimeout(() => quiet.abort(), SILENT)
        size += value.length
        if (size > p.size) { void from.cancel().catch(() => {}); throw new Trouble('wrong') }
        hash.update(value)
        await file.writeFile(value)
        more(value.length)
      }
    } finally { clearTimeout(timer); await file.close() }
    if (hash.digest('hex') !== want) { await fs.rm(to, { force: true }); throw new Trouble('wrong') }
  }

  // ---- Checking
  /**
   * Starts with the first text. `keep`: the languages the document really needs.
   * 'gone': the program ended in the middle of it. 'too big': this text needs more memory or time than there is, so another try is useless. 'failed': it ends again and again.
   */
  async check(lang: Lang, text: string, keep: Lang[]): Promise<Found[]> {
    this.crashes = this.crashes.filter((t) => t > Date.now() - CRASHES)
    if (this.crashes.length > 3) throw new Error('failed')
    const child = await (this.starting ??= this.start().catch((e) => { this.starting = null; throw e })), id = ++this.last
    clearTimeout(this.idle)
    return new Promise((ok, fail) => {
      this.waiting.set(id, { child, ok, fail, timer: setTimeout(() => { this.waiting.delete(id); fail(new Error('too big')); child.kill('SIGKILL') }, LONGEST) })
      if (child.exitCode !== null || child.signalCode !== null) return this.over(child)
      // One line is one text. Every letter keeps its place.
      child.stdin!.write(`${id}\t${lang}\t${this.tight ? lang : keep.join()}\t${text.replace(/[\0-\x1f\u2028\u2029]/g, ' ')}\n`)
    })
  }
  private async start() {
    if ((await this.state()).state !== 'ready') throw new Error('not set up')
    await guarded()
    const home = await fs.realpath(this.home), bridge = await fs.realpath(this.at.bridge), tmp = join(home, 'tmp'), java = join(home, 'java', JAVA!.program)
    await fs.rm(tmp, { recursive: true, force: true })
    await fs.mkdir(tmp)
    // Measured with long texts: the simple collector needs 60 MB less for itself than G1, and with a small space for new things its peak is lower too.
    // Every path is seen from its own folder: Java and hunspell only understand umlauts in them if the system's old character set has them.
    const near = relative(home, bridge), args = [`-Xmx${this.at.room ?? 512}m`, '-Xmn32m', '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', '-XX:+ExitOnOutOfMemoryError', '-XX:MaxHeapFreeRatio=20', '-XX:MinHeapFreeRatio=10', '-XX:-UsePerfData', '-Djava.awt.headless=true', '-Djava.io.tmpdir=tmp', '-Duser.home=tmp', `-Dparts=${[near, ...(WIN ? ['native'] : []), ...list.parts.map((p) => basename(p.path))].join(delimiter)}`, '-cp', near, 'Bridge']
    const up = new Set<string>()
    for (const p of [home, bridge]) for (let d = dirname(p); d !== dirname(d); d = dirname(d)) up.add(d)
    const [command, all] = MAC ? ['/usr/bin/sandbox-exec', [...Object.entries({ JAVA: java, HOME: home, BRIDGE: bridge, TMP: tmp, ...Object.fromEntries([...up].map((d, i) => [`UP${i}`, d])) }).flatMap(([k, v]) => ['-D', `${k}=${v}`]), '-p', WALL(up.size), java, ...args]] : behind({ read: [home, bridge], write: [tmp], run: [java] }, java, args)
    const child = this.child = heard(spawn(command, all, { cwd: home, env: { HOME: tmp, ...(MAC || WIN ? {} : { LANG: 'C.UTF-8' }) }, stdio: ['pipe', 'pipe', log ? 'pipe' : 'ignore'], windowsHide: true }), [command, ...all])
    let rest = ''
    child.stdout!.setEncoding('utf8').on('data', (d: string) => {
      const lines = (rest + d).split('\n')
      rest = lines.pop()!
      for (const l of lines) {
        const { id, found } = readAnswer(l), w = this.waiting.get(id)
        if (w) { this.waiting.delete(id); clearTimeout(w.timer); w.ok(found) }
      }
      // Its memory is only taken while someone writes.
      if (this.child === child && !this.waiting.size) { clearTimeout(this.idle); this.idle = setTimeout(() => void this.end(), REST) }
    })
    child.stdin!.on('error', () => {})
    child.on('error', () => this.over(child))
    child.on('exit', (code) => this.over(child, code))
    return child
  }
  private over(child: ChildProcess, code?: number | null) {
    // Java says with a 3 that its memory was full. The first time a second language may have been too much, so the text gets another try without it.
    const why = code === 3 && this.tight ? 'too big' : 'gone'
    if (code === 3) this.tight = true
    if (this.child === child) { this.child = null; this.starting = null; this.crashes.push(Date.now()) }
    for (const [id, w] of this.waiting) if (w.child === child) { this.waiting.delete(id); clearTimeout(w.timer); w.fail(new Error(why)) }
  }
  /** Ends the program. Should Blattwerk itself be gone, its closed input ends it. */
  async end() {
    clearTimeout(this.idle)
    this.crashes = []
    const child = this.child
    if (!child) return
    this.child = null; this.starting = null
    const gone = new Promise((r) => child.once('exit', r))
    child.kill('SIGKILL')
    await gone
  }
}
