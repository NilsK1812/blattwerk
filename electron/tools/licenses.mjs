/**
 * Collects the licences of everything that comes with the app into electron/licenses. Only needed again when tools.json
 * or packages.sha256 change; the result belongs to the source. Usage: node tools/licenses.mjs [tectonic|biber|packages|interface|tex-fmt|systems|rust ...], without a name all of
 * them. biber needs BIBER, the folder biber unpacked itself into. Where the source code lies stands in THIRD-PARTY.md.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url)), TO = join(HERE, '../licenses'), tmp = mkdtempSync(join(tmpdir(), 'blattwerk-lic-')), biber = process.env.BIBER, wanted = process.argv.slice(2)
const { systems } = JSON.parse(readFileSync(join(HERE, 'tools.json'), 'utf8')), version = systems['darwin-arm64'].tectonic.version
if ((!wanted.length || wanted.includes('biber')) && !existsSync(biber ?? '')) { console.error('BIBER has to name the folder biber unpacked itself into.'); process.exit(1) }
mkdirSync(TO, { recursive: true })
const get = async (url) => { for (let n = 0; ; n++) try { const r = await fetch(url, { headers: { 'user-agent': 'license-collector' } }); if (!r.ok) throw new Error(`${r.status} ${url}`); return Buffer.from(await r.arrayBuffer()) } catch (e) { if (n > 2) throw e; await new Promise((r) => setTimeout(r, 1000)) } }
const text = async (url) => (await get(url)).toString('utf8')
const each = async (all, job) => { const left = [...all]; await Promise.all(Array.from({ length: 8 }, async () => { while (left.length) await job(left.shift()) })) }
const LINE = '\n' + '='.repeat(78) + '\n', SPDX = (id) => text(`https://raw.githubusercontent.com/spdx/license-list-data/v3.25.0/text/${id}.txt`)
const LICENCE = /(^|\/)(licen[cs]e|copying|notice|copyright)[^/]*$/i

// ---- The Rust packages a program is built from: a list, and every licence text once
async function crates(lock) {
  const all = [...lock.matchAll(/\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"(\nsource = "registry)?/g)].filter((m) => m[3]).map((m) => ({ name: m[1], version: m[2] }))
  const same = new Map(), list = []
  await each(all, async (c) => {
    const at = join(tmp, `${c.name}-${c.version}.crate`)
    writeFileSync(at, await get(`https://static.crates.io/crates/${c.name}/${c.name}-${c.version}.crate`))
    const names = execFileSync('tar', ['-tzf', at], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n').filter((f) => LICENCE.test(f) && !f.endsWith('/') && f.split('/').length <= 4)
    const read = (f) => execFileSync('tar', ['-xzOf', at, f], { encoding: 'utf8', maxBuffer: 1e8 })
    const terms = /^license\s*=\s*"([^"]+)"/m.exec(read(`${c.name}-${c.version}/Cargo.toml`))?.[1] ?? 'see text'
    list.push(`${c.name} ${c.version}: ${terms}`)
    for (const f of names) { const x = read(f).replace(/\r/g, '').trim(); if (x.length > 40) same.set(x, [...(same.get(x) ?? []), `${c.name} ${c.version}`]) }
  })
  return { count: all.length, texts: [list.sort().join('\n'), ...[...same].sort((a, b) => b[1].length - a[1].length).map(([x, who]) => `${[...new Set(who)].sort().join(', ')}\n\n${x}`)] }
}
async function tectonic() {
  const base = `https://raw.githubusercontent.com/tectonic-typesetting/tectonic/tectonic%40${version}`
  const [own, lock] = await Promise.all([text(`${base}/LICENSE`), text(`${base}/Cargo.lock`)]), { count, texts: [list, ...texts] } = await crates(lock)
  const libs = await Promise.all([
    ['HarfBuzz', 'https://raw.githubusercontent.com/harfbuzz/harfbuzz/main/COPYING'], ['ICU', 'https://raw.githubusercontent.com/unicode-org/icu/main/LICENSE'], ['FreeType', 'https://raw.githubusercontent.com/freetype/freetype/master/docs/FTL.TXT'],
    ['Graphite2', 'https://raw.githubusercontent.com/silnrsi/graphite/master/COPYING'], ['libpng', 'https://raw.githubusercontent.com/pnggroup/libpng/libpng16/LICENSE'], ['zlib', 'https://raw.githubusercontent.com/madler/zlib/master/LICENSE'],
    ['bzip2', 'https://gitlab.com/bzip2/bzip2/-/raw/master/COPYING'], ['Brotli', 'https://raw.githubusercontent.com/google/brotli/master/LICENSE'],
  ].map(async ([n, url]) => `${n}\n\n${await text(url)}`))
  writeFileSync(join(TO, 'Tectonic.txt'), [`Tectonic ${version}\nhttps://github.com/tectonic-typesetting/tectonic\n\n${own}`, ...libs, `Tectonic contains these Rust packages:\n\n${list}`, ...texts].join(LINE))
  console.log('Tectonic:', count, 'packages,', texts.length, 'texts')
}
async function texFmt() {
  const v = systems['darwin-arm64']['tex-fmt'].version, base = `https://raw.githubusercontent.com/WGUNDERWOOD/tex-fmt/v${v}`
  const [own, lock] = await Promise.all([text(`${base}/LICENSE`), text(`${base}/Cargo.lock`)]), { count, texts: [list, ...texts] } = await crates(lock)
  writeFileSync(join(TO, 'tex-fmt.txt'), [`tex-fmt ${v} by William Underwood\nhttps://github.com/WGUNDERWOOD/tex-fmt\n\n${own}`, `tex-fmt contains these Rust packages:\n\n${list}`, ...texts].join(LINE))
  console.log('tex-fmt:', count, 'packages,', texts.length, 'texts')
}

/** What the app itself is made of with Tauri, on all systems together. Only its packages contain this file. */
async function rust() {
  const { count, texts: [list, ...texts] } = await crates(readFileSync(join(HERE, '../../src-tauri/Cargo.lock'), 'utf8'))
  // The start of WebView2 for Windows lies in one of these packages, but its licence does not.
  const at = join(tmp, 'webview2.zip')
  writeFileSync(at, await get('https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3650.58/microsoft.web.webview2.1.0.3650.58.nupkg'))
  const loader = execFileSync('unzip', ['-p', at, 'LICENSE.txt'], { encoding: 'utf8' }).replace(/\r/g, '').trim()
  mkdirSync(join(HERE, '../../src-tauri/licenses'), { recursive: true })
  writeFileSync(join(HERE, '../../src-tauri/licenses/Rust packages.txt'), [`Blattwerk contains these Rust packages. Some of them are only in the app for one system, and some only help to build it.\n\n${list}`, `WebView2 Loader by Microsoft, in the app for Windows\n\n${loader}`, ...texts].join(LINE))
  console.log('Rust:', count, 'packages,', texts.length, 'texts')
}

// ---- biber, Perl and the modules inside
async function biberPart() {
  const modules = new Set()
  for (const f of readdirSync(biber, { recursive: true }).map(String)) if (/\.p[ml]$/.test(f)) { const m = /^\s*package\s+([\w:]+)/m.exec(readFileSync(join(biber, f), 'latin1')); if (m && !/^(main|PAR::.*::)/.test(m[1])) modules.add(m[1]) }
  const [artistic2, artistic1, gpl, gpl3, lgpl, apache, xml, xslt, icu, zlib, expat] = await Promise.all([SPDX('Artistic-2.0'), SPDX('Artistic-1.0-Perl'), SPDX('GPL-2.0-only'), SPDX('GPL-3.0-only'), SPDX('LGPL-2.1-only'), SPDX('Apache-2.0'), text('https://raw.githubusercontent.com/GNOME/libxml2/master/Copyright'), text('https://raw.githubusercontent.com/GNOME/libxslt/master/Copyright'), text('https://raw.githubusercontent.com/unicode-org/icu/release-67-1/icu4c/LICENSE'), text('https://raw.githubusercontent.com/madler/zlib/v1.2.11/README'), text('https://raw.githubusercontent.com/libexpat/libexpat/master/expat/COPYING')])
  writeFileSync(join(TO, 'biber.txt'), [
    `biber 2.17 by Philip Kime and François Charette\nhttps://github.com/plk/biber\nLicence: Artistic License 2.0\n\nThe program contains Perl and the modules listed below. Perl and, unless their own documentation says otherwise, the modules may be used under the\nArtistic License or the GNU General Public License. Text::BibTeX contains btparse (GNU Library General Public License).\nXML::LibXML and XML::LibXSLT contain libxml2 and libxslt, Net::SSLeay contains OpenSSL 3.0.1 (Apache License 2.0).\nIt also brings GDBM 1.22 (GNU General Public License 3 or later), GNU libiconv and libintl (GNU Lesser General Public License 2.1 or later), ICU 67,\nExpat, SQLite and liblzma (both public domain) and zlib. The source code of all of them is named in “Source code.txt” next to this file.`,
    `Artistic License 2.0\n\n${artistic2}`, `Artistic License 1.0 (Perl)\n\n${artistic1}`, gpl, gpl3, lgpl, `libxml2\n\n${xml}`, `libxslt\n\n${xslt}`, `OpenSSL\n\n${apache}`, `ICU\n\n${icu}`, `zlib\n\n${zlib.slice(zlib.indexOf('Copyright notice:'))}`, `Expat\n\n${expat}`, `Modules:\n\n${[...modules].sort().join('\n')}`,
  ].join(LINE))
  console.log('biber:', modules.size, 'modules')
}

// ---- The LaTeX packages: which file belongs to which package of TeX Live 2022, and under which licence
async function packages() {
  const xz = join(tmp, 'tlpdb.xz')
  writeFileSync(xz, await get('https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2022/tlnet-final/tlpkg/texlive.tlpdb.xz'))
  const db = execFileSync('xz', ['-dc', xz], { encoding: 'utf8', maxBuffer: 1e9 }), owner = new Map(), about = new Map()
  for (const part of db.split('\n\n')) {
    const name = /^name (\S+)$/m.exec(part)?.[1]
    if (!name || name.includes('.')) continue
    about.set(name, { licence: /^catalogue-license (.+)$/m.exec(part)?.[1] ?? '', what: /^shortdesc (.+)$/m.exec(part)?.[1] ?? '' })
    for (const m of part.matchAll(/^ (?:RELOC|texmf-dist)\/(\S+)/gm)) { const f = m[1].split('/').at(-1); if (!/^(doc|source)\//.test(m[1]) && !owner.has(f)) owner.set(f, name) }
  }
  const files = readFileSync(join(HERE, 'packages.sha256'), 'utf8').trim().split('\n').map((l) => l.slice(66)).filter((f) => /^data\/[0-9a-f]{64}\//.test(f)).map((f) => f.split('/').at(-1))
  const by = new Map(), rest = []
  for (const f of files) { const o = owner.get(f); if (o) by.set(o, [...(by.get(o) ?? []), f]); else rest.push(f) }
  const NAMES = { lppl: 'LPPL-1.3c', 'lppl1.0': 'LPPL-1.0', 'lppl1.1': 'LPPL-1.1', 'lppl1.2': 'LPPL-1.2', 'lppl1.3': 'LPPL-1.3a', 'lppl1.3a': 'LPPL-1.3a', 'lppl1.3b': 'LPPL-1.3c', 'lppl1.3c': 'LPPL-1.3c', gpl: 'GPL-2.0-only', 'gpl1+': 'GPL-2.0-only', gpl2: 'GPL-2.0-only', 'gpl2+': 'GPL-2.0-only', gpl3: 'GPL-3.0-only', 'gpl3+': 'GPL-3.0-only', lgpl: 'LGPL-2.1-only', 'lgpl2.1': 'LGPL-2.1-only', lgpl3: 'LGPL-3.0-only', ofl: 'OFL-1.1', apache2: 'Apache-2.0', mit: 'MIT', bsd: 'BSD-3-Clause', bsd2: 'BSD-2-Clause', bsd3: 'BSD-3-Clause', bsd4: 'BSD-4-Clause', fdl: 'GFDL-1.3-only', artistic: 'Artistic-1.0', artistic2: 'Artistic-2.0', 'cc-by-4': 'CC-BY-4.0', 'cc-by-sa-4': 'CC-BY-SA-4.0', cc0: 'CC0-1.0' }
  const used = [...new Set([...by.keys()].flatMap((n) => (about.get(n).licence || 'lppl').split(/\s+/)))].sort(), unknown = used.filter((l) => !NAMES[l])
  const texts = await Promise.all([...new Set(used.map((l) => NAMES[l]).filter(Boolean))].sort().map(async (id) => `${id}\n\n${await SPDX(id)}`))
  const gust = await text('https://www.gust.org.pl/projects/e-foundry/licenses/GUST-FONT-LICENSE.txt').catch(() => '')
  const said = { knuth: 'knuth: Donald Knuth’s files may be passed on freely; changed versions need another name.', pd: 'pd: public domain, no conditions.', 'other-free': 'other-free: a free licence of its own, written at the top of the files listed here.', gfsl: 'gfsl: GUST Font Source License, LPPL-1.3c with a request to rename changed fonts.', gfl: 'gfl: GUST Font License, see below.', collection: 'collection: several free licences, written in the files.', noinfo: 'noinfo: TeX Live accepted it as free software; conditions, if any, stand in the files.' }
  writeFileSync(join(TO, 'LaTeX packages.txt'), [
    `LaTeX packages and fonts from TeX Live 2022, in the collection of the Tectonic project.\nThe files are unchanged. The sources of all packages are at https://ctan.org and in https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2022/\n\nPackages: ${by.size}, files: ${files.length}`,
    [...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, f]) => `${n} (${about.get(n).licence || 'see files'}) ${about.get(n).what}\n    ${f.sort().join(', ')}`).join('\n'),
    `Files made by the Tectonic project or for LaTeX itself (LPPL-1.3c or MIT, see Tectonic.txt):\n    ${rest.sort().join(', ')}`,
    unknown.map((l) => said[l] ?? `${l}: see the files.`).join('\n'), ...(gust ? [`GUST Font License\n\n${gust}`] : []), ...texts,
  ].join(LINE))
  console.log('packages:', by.size, 'files:', files.length, 'without package:', rest.length, rest.slice(0, 20).join(' '), '| own names:', unknown.join(' '), '| gust:', gust.length)
}

/** What the page itself is made of. */
function web() {
  const root = join(HERE, '../../node_modules'), names = Object.keys(JSON.parse(readFileSync(join(HERE, '../../package-lock.json'), 'utf8')).packages).filter((p) => p.startsWith('node_modules/')), lock = JSON.parse(readFileSync(join(HERE, '../../package-lock.json'), 'utf8')).packages
  const out = []
  for (const p of names) {
    // The symbols are only needed while building, but their drawings end up in the page.
    if ((lock[p].dev && !p.endsWith('/@material-symbols/svg-400')) || lock[p].optional) continue
    const dir = join(root, p.slice('node_modules/'.length)), texts = existsSync(dir) ? readdirSync(dir).filter((f) => LICENCE.test(f)).map((f) => readFileSync(join(dir, f), 'utf8').trim()) : []
    // Some packages only have it in their description.
    const readme = join(dir, 'README.md'), own = !texts.length && existsSync(readme) && /^#+ Licen[cs]e\s*([\s\S]*Copyright[\s\S]*)/im.exec(readFileSync(readme, 'utf8'))?.[1].trim()
    if (own) texts.push(own)
    out.push(`${p.replace(/^.*node_modules\//, '')} ${lock[p].version} (${lock[p].license ?? 'see text'})\n\n${texts.join('\n\n') || 'The package names its licence but brings no text of its own.'}`)
  }
  const wasm = join(root, 'pdfjs-dist/wasm'), fonts = join(root, 'pdfjs-dist/standard_fonts')
  for (const d of [wasm, fonts]) for (const f of readdirSync(d)) if (/^LICENSE/.test(f)) out.push(`pdfjs-dist, ${f}\n\n${readFileSync(join(d, f), 'utf8').trim()}`)
  writeFileSync(join(TO, 'Blattwerk interface.txt'), `Software in the interface of Blattwerk. Electron and Chromium have their own files, LICENSE.electron.txt and LICENSES.chromium.html, in the folder above.${LINE}${out.join(LINE)}\n`)
  console.log('interface:', out.length)
}

/** What only the packages for Linux and Windows bring along: other libraries in biber, the start of the AppImage, the installer. */
async function others() {
  const git = 'https://raw.githubusercontent.com', x11 = (name) => text(`https://gitlab.freedesktop.org/xorg/lib/${name}/-/raw/master/COPYING`)
  const [ssl, gcc, mingw, threads, musl, run, squash, zstd, nsis, lgpl3, xss, xtst] = await Promise.all([SPDX('OpenSSL'), SPDX('GCC-exception-3.1'), text(`${git}/mingw-w64/mingw-w64/master/COPYING.MinGW-w64-runtime/COPYING.MinGW-w64-runtime.txt`), text(`${git}/mingw-w64/mingw-w64/master/mingw-w64-libraries/winpthreads/COPYING`), text(`${git}/kraj/musl/master/COPYRIGHT`), text(`${git}/AppImage/type2-runtime/main/LICENSE`), text(`${git}/vasi/squashfuse/master/LICENSE`), text(`${git}/facebook/zstd/dev/LICENSE`), text(`${git}/NSIS-Dev/nsis/master/COPYING`), SPDX('LGPL-3.0-only'), x11('libxscrnsaver'), x11('libxtst')])
  writeFileSync(join(TO, 'Linux and Windows.txt'), [
    `What only the packages for Linux and Windows contain. Tectonic, biber, tex-fmt and the interface have their own files.
The GNU GPL 3, the GNU LGPL 2.1 and the licence of zlib stand in biber.txt.

biber for Linux: Perl 5.32.0, OpenSSL 0.9.8o (OpenSSL and SSLeay licences), libxml2, libxslt, zlib 1.2.8, btparse, SQLite
biber for Windows: Perl 5.32 of Strawberry Perl, OpenSSL 1.1.1g (OpenSSL and SSLeay licences), libxml2, libxslt, GNU libiconv, liblzma, zlib 1.2.11, btparse, SQLite,
    libgcc and libstdc++ (GNU GPL 3 with the GCC Runtime Library Exception), winpthreads
wall for Windows, Blattwerk's own program (MIT): parts of the MinGW-w64 runtime and of libgcc
Tectonic and tex-fmt for Linux: the C library musl
vcruntime140.dll for Windows: part of the Microsoft Visual C++ runtime, unchanged, as a file that may be passed on with a program under the licence terms of Microsoft Visual Studio
AppImage: type2-runtime 20251108 with musl, libfuse (GNU LGPL 2.1), squashfuse, zstd and zlib, and in usr/lib: libXss and libXtst (MIT), libnotify and GConf (GNU LGPL 2 or later),
    libappindicator (GNU LGPL 2.1 or 3), libindicator (GNU GPL 3)
Installer for Windows: NSIS
Electron for Linux and Windows brings its licences in the folder of the app: LICENSE.electron.txt and LICENSES.chromium.html`,
    `OpenSSL and SSLeay\n\n${ssl}`, `GCC Runtime Library Exception\n\n${gcc}`, `MinGW-w64 runtime\n\n${mingw}`, `winpthreads\n\n${threads}`, `musl\n\n${musl}`, `AppImage type2-runtime\n\n${run}`, `squashfuse\n\n${squash}`, `zstd\n\n${zstd}`, `NSIS\n\n${nsis}`, `libXss\n\n${xss}`, `libXtst\n\n${xtst}`, `GNU LGPL 3\n\n${lgpl3}`,
  ].join(LINE))
  console.log('systems: written')
}

const parts = { systems: others, tectonic, biber: biberPart, packages, interface: async () => web(), 'tex-fmt': texFmt, rust }
for (const r of await Promise.allSettled((wanted.length ? wanted : Object.keys(parts)).map((n) => parts[n]()))) if (r.status === 'rejected') { console.error('MISSING', r.reason); process.exitCode = 1 }
