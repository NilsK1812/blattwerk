/** Which folders may hold projects, and which never. */
import { promises as fs } from 'node:fs'
import { dirname, sep } from 'node:path'

/** As on most disks, upper and lower case and the two ways to write an umlaut count as the same. */
export const fold = (s: string) => s.normalize('NFC').toLowerCase()
/** Is it this folder or something below it? Both have to be real paths. */
export const inside = (dir: string, top: string) => fold(dir) === fold(top) || fold(dir).startsWith(fold(top.endsWith(sep) ? top : top + sep))
/** Is the folder there, at exactly this place and not behind a link? */
export const reachable = async (dir: string) => { try { return (await fs.lstat(dir)).isDirectory() && fold(await fs.realpath(dir)) === fold(dir) } catch { return false } }

const SYSTEM = process.platform === 'win32'
  ? [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData].filter((x): x is string => !!x)
  : ['/System', '/Library', '/Applications', '/usr', '/bin', '/sbin', '/etc', '/dev', '/opt', '/cores', '/private/etc', '/private/var', '/boot', '/lib', '/lib64', '/proc', '/sys', '/run', '/root', '/var', '/snap']
const EXACT = ['/Volumes', '/private', '/private/tmp', '/tmp', '/media', '/mnt', '/Network']

/** `home` and `own` (the app's own folder) have to be real paths as well. */
export function forbidden(dir: string, home: string, own: string): 'home' | 'system' | null {
  if (fold(dir) === fold(home)) return 'home'
  if (dirname(dir) === dir || inside(home, dir) || inside(dir, own) || SYSTEM.some((x) => inside(dir, x)) || EXACT.some((x) => fold(x) === fold(dir))) return 'system'
  // Hidden folders and the insides of programs and photo libraries.
  if (dir.split(sep).some((x) => /^\.|\.(app|framework|bundle|photoslibrary)$/i.test(x))) return 'system'
  // iCloud Drive, Dropbox and others lie in the person's Library, but belong to their documents.
  const library = `${home}${sep}Library`, clouds = ['Mobile Documents', 'CloudStorage'].map((x) => `${library}${sep}${x}`)
  return inside(dir, library) && !clouds.some((x) => inside(dir, x) && fold(dir) !== fold(x)) ? 'system' : null
}
