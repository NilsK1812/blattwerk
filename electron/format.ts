/**
 * Runs tex-fmt. It gets text over its standard input and answers over its standard output; it never learns the name of a file.
 * A wall around it leaves nothing but the program itself and the system's libraries: no files, no internet, no other programs.
 * What of the answer is used is decided in src/latex/format.ts.
 */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { promises as fs } from 'node:fs'
import type { Style } from '../src/latex/format'
import { behind, EXE, guarded, heard, log, MAC, WIN } from './wall'

const WALL = `(version 1)
(deny default)
(allow process-exec (literal (param "TOOL")))
(allow file-read* (literal (param "TOOL")) (literal "/") (subpath "/usr/lib") (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes") (literal "/dev/urandom") (literal "/dev/null"))
(allow sysctl-read)`
/** A book of a thousand pages has about 3 million letters and takes a tenth of a second. */
const LARGEST = 20e6, LONGEST = 10_000

/** `wait` holds the text back for so many milliseconds and makes the limit shorter, for tests. */
export async function format(bin: string, text: string, style: Style, wait = 0): Promise<string> {
  if (text.length > LARGEST) throw new Error('too large')
  await guarded()
  const tool = await fs.realpath(join(bin, `tex-fmt${EXE}`))
  const args = ['--stdin', '--noconfig', '--quiet', ...(style.wrap ? ['--wraplen', String(style.wrap)] : ['--nowrap']), ...(style.indent === 'tab' ? ['--usetabs', '--tabsize', '1'] : ['--tabsize', String(style.indent)])]
  const [command, list] = MAC ? ['/usr/bin/sandbox-exec', ['-D', `TOOL=${tool}`, '-p', WALL, tool, ...args]] : behind({ run: [tool, ...(WIN ? [join(bin, 'vcruntime140.dll')] : [])] }, tool, args)
  return new Promise((done, fail) => {
    const child = heard(spawn(command, list, { cwd: WIN ? bin : '/', env: {}, stdio: ['pipe', 'pipe', log ? 'pipe' : 'ignore'], windowsHide: true }), [command, ...list]), parts: Buffer[] = []
    let size = 0
    const stop = (why: string) => { child.kill('SIGKILL'); fail(new Error(why)) }
    const timer = setTimeout(() => stop('time'), wait ? 2500 : LONGEST)
    child.stdout!.on('data', (d: Buffer) => { size += d.length; if (size > 2e8) stop('too much'); else parts.push(d) })
    child.on('error', (e) => { clearTimeout(timer); fail(e) })
    child.on('close', (code) => { clearTimeout(timer); if (code === 0 && size) done(Buffer.concat(parts).toString('utf8')); else fail(new Error(`ended with ${code}`)) })
    // A program that ends early closes its input; the exit code then says so.
    child.stdin!.on('error', () => {})
    if (wait) setTimeout(() => child.stdin!.end(text), wait); else child.stdin!.end(text)
  })
}
