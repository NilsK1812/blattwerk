// Checks what happens to folders the person has chosen: npm --prefix electron run check. Everything lies in a new folder below /tmp.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync, statSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const top = realpathSync(mkdtempSync('/tmp/blattwerk-check-')), out = join(top, 'disk.mjs')
await build({ entryPoints: [new URL('../disk.ts', import.meta.url).pathname, new URL('../where.ts', import.meta.url).pathname], bundle: true, platform: 'node', format: 'esm', outdir: top, outExtension: { '.js': '.mjs' }, logLevel: 'error' })
const { Disk } = await import(pathToFileURL(out)), { forbidden } = await import(pathToFileURL(join(top, 'where.mjs')))
const HOME = join(top, 'home'), ROOT = join(HOME, 'Documents/Blattwerk'), OWN = join(HOME, 'Library/Application Support/Blattwerk'), BIN = join(top, 'bin'), UNI = join(HOME, 'Uni')
for (const d of [HOME, BIN, UNI, ROOT]) mkdirSync(d, { recursive: true })
let bins = 0, broken = false
const open = async () => { const d = new Disk(ROOT, OWN, HOME, async (p) => { if (broken) throw new Error('no trash'); renameSync(p, join(BIN, `${++bins}`)) }, () => {}); await d.load(); return d }
const make = (dir, files) => { for (const [n, s] of Object.entries(files)) { mkdirSync(join(dir, n, '..'), { recursive: true }); writeFileSync(join(dir, n), s) } }
const tree = (dir) => readdirSync(dir, { recursive: true }).map(String).sort().map((n) => { const p = join(dir, n), s = statSync(p); return s.isFile() ? `${n}:${readFileSync(p)}:${s.mtimeMs}` : n }).join('\n')
const NONE = { added: [], gone: [], changed: [], tags: [], library: null }, none = () => {}
const titled = (d, t) => d.data.projects.find((p) => p.title === t), state = () => JSON.parse(readFileSync(join(OWN, 'projects.json'), 'utf8'))
const change = (id, meta = {}, files = [], tagsOn = []) => ({ ...NONE, changed: [{ id, meta, tagsOn, tagsOff: [], files }] })
const text = (name, content) => ({ name, content })

try {
  // Which folders are allowed
  for (const [dir, want] of [['/', 'system'], ['/Users', 'system'], ['/Users/a', 'home'], ['/Users/a/Library/Mail', 'system'], ['/Users/a/Library/Mobile Documents/com~apple~CloudDocs/Uni', null], ['/Users/a/Library/Mobile Documents', 'system'], ['/Users/a/.ssh', 'system'],
    ['/System/x', 'system'], ['/Volumes', 'system'], ['/Volumes/Stick/Uni', null], ['/Users/a/Documents/Arbeit', null], ['/Users/a/X.app/Contents', 'system'], ['/Users/ab', null]]) assert.equal(forbidden(dir, '/Users/a', '/Users/a/Library/Application Support/Blattwerk'), want, dir)

  // A list as the version before this one wrote it
  make(join(ROOT, 'Alt'), { 'main.tex': 'alt' })
  const { ino } = statSync(join(ROOT, 'Alt'))
  make(OWN, { 'projects.json': JSON.stringify({ version: 1, tags: [{ id: 't1', name: 'Uni', color: '#123456' }], projects: [
    { id: 'gone-long-ago', folder: 'Weg', ino: '1', title: 'Weg', created: 5, modified: 5, archived: false, trashed: false, tags: [] }, { id: 'old-1', folder: 'Alt', ino: String(ino), title: 'Alt: schön', created: 5, modified: 6, archived: false, trashed: false, tags: ['t1'] }] }) })
  let d = await open()
  assert.deepEqual(d.data.projects.map((p) => [p.id, p.title, p.tags.join(), p.modified, p.place, p.away]), [['old-1', 'Alt: schön', 't1', 6, undefined, undefined]])

  // Opening a folder changes nothing in it
  const A = join(UNI, 'Arbeit'); make(A, { 'main.tex': 'a\r\nb\r\n', 'kapitel/eins.tex': 'eins', '.latexmkrc': 'x', '.git/HEAD': 'ref' }); symlinkSync('main.tex', join(A, 'link')); utimesSync(join(A, 'main.tex'), 1e9, 1e9)
  const before = tree(A)
  let got = await d.open(A); const id = got.id
  assert.ok(id && !got.no); assert.equal(titled(d, 'Arbeit').place, '~/Uni/Arbeit'); assert.equal(tree(A), before)
  assert.equal((await d.open(A)).id, id)
  for (const [dir, no] of [[UNI, 'nested'], [join(A, 'kapitel'), 'nested'], [ROOT, 'nested'], [HOME, 'home'], [join(HOME, 'Documents'), 'nested'], ['/usr', 'system'], [join(UNI, 'nein'), 'missing']]) assert.equal((await d.open(dir)).no, no, dir)
  // Writing keeps the line ends, and another title does not rename the folder
  await d.save(change(id, { title: 'Neuer Titel' }, [{ name: 'main.tex', was: text('main.tex', 'a\nb\n'), now: text('main.tex', 'a\nc\n') }], ['t1']))
  assert.equal(readFileSync(join(A, 'main.tex'), 'utf8'), 'a\r\nc\r\n'); assert.ok(existsSync(A)); assert.equal(titled(d, 'Neuer Titel').id, id)
  // In the usual folder it does
  await d.save(change('old-1', { title: 'Umbenannt' })); assert.ok(existsSync(join(ROOT, 'Umbenannt')))

  // Out of the list, also over a restart, and in again
  await d.leave([id, 'old-1']); assert.ok(!titled(d, 'Neuer Titel') && existsSync(A)); assert.ok(titled(d, 'Umbenannt'), 'a project in the usual folder would come back by itself, so it stays')
  d.close(); d = await open(); assert.equal(d.data.projects.length, 1)
  renameSync(A, join(UNI, 'Arbeit 2')); got = await d.open(join(UNI, 'Arbeit 2')); assert.equal(got.id, id); assert.deepEqual([titled(d, 'Neuer Titel').tags, titled(d, 'Neuer Titel').title], [['t1'], 'Neuer Titel']); renameSync(join(UNI, 'Arbeit 2'), A)

  // Missing: it stays in the list, over a restart as well, and nothing is lost
  await d.scan(); assert.ok(titled(d, 'Neuer Titel').away); assert.equal(titled(d, 'Neuer Titel').files.length, 3)
  let saved = await d.save(change(id, { archived: true }, [{ name: 'main.tex', was: text('main.tex', 'a\nc\n'), now: text('main.tex', 'x') }])); assert.equal(saved.problem, 'away'); assert.equal(readFileSync(join(A, 'main.tex'), 'utf8'), 'a\r\nc\r\n')
  d.close(); d = await open(); assert.deepEqual([titled(d, 'Neuer Titel').away, titled(d, 'Neuer Titel').archived, titled(d, 'Neuer Titel').tags.join()], [true, true, 't1'])
  assert.equal((await d.locate(id, join(ROOT, 'Umbenannt'))).no, 'taken'); assert.equal((await d.locate(id, A)).id, id); assert.ok(!titled(d, 'Neuer Titel').away)
  // A folder that disappears from the usual place stays as well, and comes back by itself
  renameSync(join(ROOT, 'Umbenannt'), join(top, 'x')); await d.scan(); assert.ok(titled(d, 'Umbenannt').away); renameSync(join(top, 'x'), join(ROOT, 'Umbenannt')); await d.scan(); assert.deepEqual([titled(d, 'Umbenannt').id, titled(d, 'Umbenannt').away], ['old-1', undefined])

  // Moving
  const B = join(HOME, 'Ziel'); mkdirSync(B); make(join(B, 'Arbeit'), { 'fremd.txt': 'bleibt' })
  const orig = tree(A), ends = (dir) => readdirSync(dir).filter((n) => n.startsWith('.blattwerk-'))
  assert.equal((await d.move(id, UNI, none)).no, 'same'); assert.equal((await d.move(id, A, none)).no, 'nested'); assert.equal((await d.move(id, join(ROOT, 'Umbenannt'), none)).no, 'nested')
  assert.equal((await d.move(id, B, () => d.stop())).no, 'stopped'); assert.equal(tree(A), orig); assert.deepEqual(ends(B), []); assert.equal(state().half, undefined)
  let hit = false; assert.equal((await d.move(id, B, () => { if (!hit) { hit = true; writeFileSync(join(A, 'neu.tex'), 'von außen') } })).no, 'changed'); assert.ok(existsSync(join(A, 'neu.tex'))); assert.deepEqual(ends(B), []); rmSync(join(A, 'neu.tex'))
  const parts = []; got = await d.move(id, B, (x) => parts.push(x)); assert.ok(!got.no && !got.left, got.no); assert.equal(parts.at(-1), 1)
  assert.equal(tree(join(B, 'Arbeit 2')), orig); assert.equal(tree(join(B, 'Arbeit')).split(':')[1], 'bleibt'); assert.ok(!existsSync(A)); assert.equal(tree(join(BIN, String(bins))), orig); assert.equal(titled(d, 'Neuer Titel').id, id)
  // Without a Trash the original stays, and does not come back as a second project
  broken = true; got = await d.move('old-1', B, none); broken = false; assert.equal(got.left, '~/Documents/Blattwerk/Umbenannt'); assert.ok(existsSync(join(ROOT, 'Umbenannt/main.tex')) && existsSync(join(B, 'Umbenannt/main.tex'))); await d.scan(); d.close(); d = await open(); assert.equal(d.data.projects.length, 2)
  // Back into the usual folder
  assert.equal((await d.move('old-1', ROOT, none)).id, 'old-1'); assert.equal(titled(d, 'Umbenannt').place, undefined)

  // Another folder for new projects
  assert.equal((await d.setBase(HOME)).no, 'home'); assert.ok(!(await d.setBase(B)).no); assert.equal(titled(d, 'Neuer Titel').place, undefined); assert.match(titled(d, 'Umbenannt').place, /Documents/)
  const fresh = (pid, title, more = {}) => ({ ...NONE, added: [{ id: pid, title, created: 1, modified: 1, tags: [], files: [text('main.tex', title)], ...more }] })
  await d.save(fresh('n1', 'Arbeit')); assert.ok(existsSync(join(B, 'Arbeit 3/main.tex'))); assert.equal(readFileSync(join(B, 'Arbeit/fremd.txt'), 'utf8'), 'bleibt')
  await d.save(fresh('n2', 'Woanders', { into: 'k1' }), new Map([['k1', UNI]])); assert.ok(existsSync(join(UNI, 'Woanders/main.tex'))); assert.equal(titled(d, 'Woanders').place, '~/Uni/Woanders'); assert.equal(titled(d, 'Woanders').into, undefined)
  assert.equal((await d.save(fresh('n3', 'Nirgends', { into: 'unknown' }))).problem, 'away'); assert.ok(!titled(d, 'Nirgends'))
  await assert.rejects(d.save(change('n1', { place: '/etc' })))
  // While that folder is away, the usual one takes over
  renameSync(B, join(HOME, 'Zz')); await d.scan(); assert.deepEqual([(await d.where()).away, (await d.where()).dir], [true, ROOT]); await d.save(fresh('n4', 'Ersatz')); assert.ok(existsSync(join(ROOT, 'Ersatz'))); renameSync(join(HOME, 'Zz'), B); await d.scan(); assert.ok(!d.data.projects.some((p) => p.away))
  // Into the Trash with all files
  await d.save({ ...NONE, gone: ['n2'] }); assert.ok(!existsSync(join(UNI, 'Woanders'))); assert.equal(readFileSync(join(BIN, String(bins), 'main.tex'), 'utf8'), 'Woanders')

  // What a crash leaves behind is cleared away
  d.close(); const rest = join(UNI, '.blattwerk-00000000-0000-0000-0000-000000000000'); make(rest, { 'x.tex': 'halb' }); writeFileSync(join(OWN, 'projects.json'), JSON.stringify({ ...state(), half: [rest, UNI] })); d = await open(); assert.ok(!existsSync(rest) && existsSync(UNI)); assert.equal(state().half, undefined)

  // Files that are only in iCloud: neither shown as empty, nor taken for deleted, nor written over
  if (process.platform === 'darwin') {
    const C = join(UNI, 'Wolke'); make(C, { 'main.tex': 'da', '.fern.tex.icloud': 'bplist', 'leer.tex': '' }); writeFileSync(join(C, 'luecke.tex'), ''); truncateSync(join(C, 'luecke.tex'), 50)
    got = await d.open(C); const names = () => d.data.projects.find((p) => p.id === got.id).files.map((f) => f.name).sort().join()
    assert.equal(got.problem, 'cloud'); assert.equal(names(), 'leer.tex,main.tex')
    saved = await d.save(change(got.id, {}, [{ name: 'fern.tex', was: null, now: text('fern.tex', 'neu') }])); assert.equal(saved.problem, 'cloud'); assert.ok(!existsSync(join(C, 'fern.tex')))
    assert.equal((await d.move(got.id, B, none)).no, 'cloud')
    for (let n = 0; n < 40 && !names().includes('luecke'); n++) { await new Promise((r) => setTimeout(r, 100)); await d.scan() }
    assert.equal(names(), 'leer.tex,luecke.tex,main.tex')
    // One the app knows is taken back to iCloud: it stays in the project
    renameSync(join(C, 'main.tex'), join(C, '.main.tex.icloud')); await d.scan(); assert.ok(names().includes('main.tex'))
  }
  d.close()
  console.log('Places: all fine')
} finally { rmSync(top, { recursive: true, force: true }) }
process.exit(0)
