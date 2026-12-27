/**
 * The wall around LaTeX, biber, tex-fmt and LanguageTool on Linux and Windows. macOS brings its own, see the profiles in tex.ts, grammar.ts and format.ts.
 * It is a small helper of the app itself, see wall/linux.c and wall/windows.c. Two rules hold everywhere:
 * only what is named here can be used, everything else is closed;
 * where the wall does not hold, nothing runs before the person has been asked.
 */
import { execFile, type ChildProcess } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { release } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

export const MAC = process.platform === 'darwin', WIN = process.platform === 'win32', EXE = WIN ? '.exe' : ''
/** `write` includes reading, `run` as well. `biber`: only on Windows, the program LaTeX may have started without the internet. */
interface Doors { read?: string[]; write?: string[]; run?: string[]; net?: boolean; biber?: string }

/** For tests: every start line, what the programs said and how they ended goes into this file. What stands in the environment never does. */
export let log = ''
export function setLog(dir: string) { mkdirSync(dir, { recursive: true }); log = join(dir, 'programs.txt'); say(`${process.platform} ${release()} ${process.arch}\n`) }
const say = (x: string | Buffer) => { if (log) appendFileSync(log, x) }
export function heard<T extends ChildProcess>(child: T, line: string[]) {
  if (!log) return child
  say(`\n> ${line.join(' ')}\n`)
  for (const s of [child.stdout, child.stderr]) s?.on('data', say)
  child.on('error', (e) => say(`\n= ${e}\n`)).on('close', (code, signal) => say(`\n= ended with ${signal ?? code}\n`))
  return child
}

/** Libraries of the system, which programs on Linux need before they can do anything. What is not there is left out. On Windows every container may read them anyway. */
const LIBRARIES = WIN ? [] : ['/lib', '/lib64', '/usr/lib', '/usr/lib64', '/etc/ld.so.cache', '/dev/urandom', '/dev/random']
const LOADERS = WIN ? [] : ['/lib64/ld-linux-x86-64.so.2', '/lib/ld-linux-aarch64.so.1']

let answer: Promise<'held' | 'open' | 'refused'> | null = null, open = false
let bin = '', broken = false, ask = async (_why: string) => false
/** `ask` tells the person that there is no wall and says whether to go on. `missing`: for tests, as if there was none. */
export function setWall(at: string, asks: typeof ask, missing = false) { bin = at; ask = asks; broken = missing; answer = null; open = false }

/** Has to be waited for before any of the programs starts. Tried once, with every promise the wall makes; the person is asked once as well. */
export async function guarded() {
  answer ??= (async () => {
    if (MAC) return 'held'
    const why = broken ? 'test' : await promisify(execFile)(join(bin, `wall${EXE}`), ['--check'], { cwd: bin, timeout: 30_000, windowsHide: true }).then(() => '', (e: { stderr?: string; code?: unknown }) => `${e.stderr?.trim() || e} (${e.code})`)
    say(`\nwall --check: ${why || 'it holds'}\n`)
    if (!why) return 'held'
    open = await ask(why)
    return open ? 'open' : 'refused'
  })()
  if ((await answer) === 'refused') throw Object.assign(new Error('no wall'), { code: 'NOWALL' })
  return (await answer) === 'held'
}

/** The start line for a program behind the wall. */
export function behind({ read = [], write = [], run = [], net, biber }: Doors, program: string, args: string[]): [string, string[]] {
  if (open) return [program, args]
  const each = (name: string, all: string[]) => all.flatMap((x) => [name, x])
  return [join(bin, `wall${EXE}`), ['--parent', String(process.pid), ...(net ? ['--net'] : []), ...(WIN && biber ? ['--biber', biber] : []), ...each('--read', [...LIBRARIES, ...read]), ...each('--write', write), ...each('--run', [...LOADERS, ...run]), '--', program, ...args]]
}
