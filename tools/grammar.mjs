/**
 * Only needed again for a new version of LanguageTool or a change in Bridge.java or Tool.java; the results belong to the source.
 * Reads the parts named in src-tauri/grammar/parts.json from Maven Central, compares them with the checksum published there, writes size and
 * SHA-256 back, collects the licences and compiles both. Usage: node tools/grammar.mjs <home folder of a JDK 21>
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)), HOME = join(HERE, '../src-tauri/grammar'), LIST = join(HOME, 'parts.json'), jdk = process.argv[2], tmp = mkdtempSync(join(tmpdir(), 'blattwerk-grammar-'))
if (!jdk) { console.error('Name the home folder of a JDK 21.'); process.exit(1) }
const list = JSON.parse(readFileSync(LIST, 'utf8')), hash = (kind, b) => createHash(kind).update(b).digest('hex'), LINE = '\n' + '='.repeat(78) + '\n'
const get = async (url) => { const r = await fetch(url, { headers: { 'user-agent': 'parts-list' } }); if (!r.ok) throw new Error(`${r.status} ${url}`); return Buffer.from(await r.arrayBuffer()) }
const inside = (jar, f) => execFileSync('unzip', ['-p', jar, f], { encoding: 'utf8', maxBuffer: 1e8 }).replace(/\r/g, '').trim()

/** The licence a part names in its description, or the description it builds on. */
async function terms(path) {
  for (let at = path.replace(/\.jar$/, '.pom'), n = 0; n < 5; n++) {
    const pom = (await get(list.from + at)).toString('utf8'), names = [...pom.matchAll(/<license>[\s\S]*?<name>([^<]+)<\/name>/g)].map((m) => m[1].trim())
    if (names.length) return names.join(', ')
    const up = /<parent>([\s\S]*?)<\/parent>/.exec(pom)?.[1], tag = (t) => new RegExp(`<${t}>([^<]+)</${t}>`).exec(up ?? '')?.[1].trim()
    if (!up) break
    at = `${tag('groupId').replaceAll('.', '/')}/${tag('artifactId')}/${tag('version')}/${tag('artifactId')}-${tag('version')}.pom`
  }
  return 'see the project'
}
const jars = [], texts = new Map(), about = []
for (const { path } of list.parts) {
  const raw = await get(list.from + path), said = (await get(`${list.from}${path}.sha1`)).toString('utf8').trim().slice(0, 40), jar = join(tmp, basename(path))
  if (hash('sha1', raw) !== said) throw new Error(`${path} is not what Maven Central announces`)
  writeFileSync(jar, raw)
  jars.push({ path, size: raw.length, sha256: hash('sha256', raw) })
  about.push(`${basename(path, '.jar')}: ${await terms(path)}`)
  for (const f of execFileSync('unzip', ['-Z1', jar], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n').filter((x) => /(^|\/)(licen[cs]e|copying|notice|copyright)[^/]*$/i.test(x) && !/\.class$/.test(x))) { const t = inside(jar, f); if (t.length > 40) texts.set(t, [...(texts.get(t) ?? []), basename(path, '.jar')]) }
}
writeFileSync(LIST, `${JSON.stringify({ ...list, parts: jars }, null, 1)}\n`)

const spdx = async (id) => `${id}\n\n${(await get(`https://raw.githubusercontent.com/spdx/license-list-data/v3.25.0/text/${id}.txt`)).toString('utf8')}`
writeFileSync(join(HOME, '../licenses/LanguageTool.txt'), [
  `LanguageTool ${list.version}, © Daniel Naber and the LanguageTool community\nhttps://languagetool.org, https://github.com/languagetool-org/languagetool\nLicence: GNU Lesser General Public License 2.1 or later\n\nLanguageTool does not come with Blattwerk. It is downloaded from Maven Central when you set up the grammar check, unchanged and as separate files.\nIt consists of these parts:\n\n${about.sort().join('\n')}`,
  ...[...texts].map(([t, who]) => `${[...new Set(who)].join(', ')}\n\n${t}`), await spdx('LGPL-2.1-or-later'), await spdx('Apache-2.0'), await spdx('MPL-1.1'), await spdx('CC-BY-SA-4.0'),
].join(LINE))
writeFileSync(join(HOME, '../licenses/Java (Eclipse Temurin).txt'), [
  `Eclipse Temurin ${list.java.version}, a build of OpenJDK by the Eclipse Adoptium project\nhttps://adoptium.net, source: https://github.com/adoptium/jdk21u\nLicence: GNU General Public License 2 with the Classpath Exception\n\nJava does not come with Blattwerk. It is downloaded from the Adoptium project when you set up the grammar check, unchanged.\nThe licences of the software inside it lie in its folder "legal".`,
  (await get('https://raw.githubusercontent.com/adoptium/jdk21u/master/LICENSE')).toString('utf8'),
].join(LINE))

mkdirSync(join(HOME, 'classes'), { recursive: true })
execFileSync(join(jdk, 'bin/javac'), ['--release', '21', '-nowarn', '-proc:none', '-cp', jars.map((j) => join(tmp, basename(j.path))).join(delimiter), '-d', join(HOME, 'classes'), join(HOME, 'Bridge.java'), join(HOME, 'Tool.java')], { stdio: 'inherit' })
console.log(`LanguageTool ${list.version}: ${jars.length} parts, ${Math.round(jars.reduce((n, j) => n + j.size, 0) / 1e6)} MB, ${texts.size} licence texts\n${about.join('\n')}`)
