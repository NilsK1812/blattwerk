/** Uses the packed app like a person would, with an empty test folder. Needs the build for checks: npm run dist:test
 * Usage: node src-tauri/check.mjs [the installed program]; without it the build on this Mac is used. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDocument } from '../node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import JSZip from '../node_modules/jszip/lib/index.js'
import { book, files, mark, zotero } from '../tools/zotero.mjs'

const MAC = process.platform === 'darwin', WIN = process.platform === 'win32'
const bundle = join(dirname(fileURLToPath(import.meta.url)), 'target/release/bundle/macos/Blattwerk Test.app'), program = process.argv[2] ?? join(bundle, 'Contents/MacOS/blattwerk')
const home = realpathSync.native(mkdtempSync(join(WIN ? tmpdir() : '/tmp', 'Blattwerk Prüfung '))), own = join(home, MAC ? 'Library/Application Support' : WIN ? 'AppData/Roaming' : '.config', 'local.blattwerk.editor'), project = join(home, 'Documents/Blattwerk/Balkon'), main = join(project, 'main.tex'), secret = join(home, 'secret.txt'), escaped = join(home, 'escaped.txt')
/** On a Mac what the page itself keeps goes to the test folder as well. */
process.env.CFFIXED_USER_HOME = home
/** Files of the app itself that make no sense, by name. */
const BROKEN = { projects: '{"version":1,', settings: 'kaputt', window: '[1' }
/** Where the app with Electron had its files. */
const old = ['Library/Application Support/Blattwerk', 'AppData/Roaming/Blattwerk', '.config/Blattwerk'].flatMap((d) => ['projects.json', 'settings.json', 'library.bib', 'History/x/versions/y.json'].map((f) => join(home, d, f)))
/** Nobody may put anything into this folder, or everybody again. */
const shut = (dir, on) => { if (WIN) execFileSync('icacls', [dir, ...(on ? ['/deny', '*S-1-1-0:(AD,WD)'] : ['/remove:d', '*S-1-1-0'])], { stdio: 'ignore' }); else chmodSync(dir, on ? 0o555 : 0o755) }
// The computers of GitHub are much slower than a desk.
const MORE = process.env.CI ? 4 : 1
const tex = (body, head = '') => `\\documentclass{article}\n${head}\\begin{document}\n${body}\n\\end{document}\n`

/** What every script in the page needs. */
const kit = (more) => {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms)), until = async (what, look) => { for (let n = 0; n < 600 * more; n++, await wait(50)) { const x = await look(); if (x) return x } throw new Error(`Waited in vain: ${what}`) }
  const view = () => { const c = document.querySelector('.cm-content'); return c?.cmTile?.view ?? c?.cmView?.view }, type = (text) => view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: text } })
  const saved = async (text) => { const id = decodeURIComponent(location.hash.split('/')[2]); return (await window.__TAURI_INTERNALS__.invoke('load'))[0].files[id]?.['main.tex']?.content === text }
  const click = (what, find) => until(what, () => { const x = find(); if (!x || x.disabled) return false; x.click(); return true }), menu = (name) => dispatchEvent(new CustomEvent('menu-command', { detail: name })), idle = () => until('LaTeX is through', () => !document.querySelector('.running'))
  const write = async (text) => { type(text); await until('the text is saved', () => saved(text)) }
  const enter = async (title) => { await click(`${title} is listed`, () => [...document.querySelectorAll('main .c-title a')].find((a) => a.textContent === title)); await until('the project opens', view); return decodeURIComponent(location.hash.split('/')[2]) }
  /** The editor makes a PDF of its own when a project opens, and a newer one always takes the place of an older one. Then it is asked for again. */
  const typeset = (id) => until('LaTeX has an answer', async () => { const x = await blattwerk.compile(id, 'main.tex'); return x.state !== 'cancelled' && x })
  return { wait, until, view, type, saved, click, menu, idle, write, enter, typeset }
}
/** Runs in the page. */
const page = async (report, { more, first, wrong, evil, last, cites, moved, messy }, { wait, until, view, type, saved, click, menu, idle, typeset }) => {
  const rows = () => [...document.querySelectorAll('main .c-title a')].map((a) => a.textContent)
  const name = (x) => until('a name can be given', () => { const i = document.querySelector('dialog[open] input'); if (!i) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, x); i.dispatchEvent(new Event('input', { bubbles: true })); return true })
  const send = () => click('the dialog can be confirmed', () => [...document.querySelectorAll('dialog[open] footer button')].at(-1)), shut = () => until('the dialog is closed', () => !document.querySelector('dialog'))
  const broken = []; addEventListener('securitypolicyviolation', (e) => broken.push(`${e.violatedDirective} ${e.blockedURI}`)); addEventListener('error', (e) => broken.push(e.message))
  try {
    (await until('the project is listed', () => document.querySelector('main .c-title a'))).click()
    await until('the first PDF', () => document.querySelector('.pdf-sheet canvas'))
    const id = decodeURIComponent(location.hash.split('/')[2]), out = { shown: (await until('its text', () => document.querySelector('.pdf-text')?.textContent)) }
    type(first); await until('the text is saved', () => saved(first)); report({ at: 'saved' })
    const made = await typeset(id); Object.assign(out, { state: made.state, sync: made.built.sync.files, pdf: String.fromCharCode(...made.built.pdf.slice(0, 5)) })
    type(wrong); await until('the mistake is saved', () => saved(wrong)); const went = await typeset(id); out.wrong = went.notes[0]; out.went = [went.state, went.built?.wrong, went.built?.good]
    await blattwerk.savePdf(id, 'old'); report({ at: 'old' })
    type(evil); await until('the evil text is saved', () => saved(evil)); out.evil = await typeset(id).then((x) => ({ state: x.state, notes: JSON.stringify(x.notes), log: x.built ? x.built.pdf.length : 0 }))
    out.refused = await Promise.all([['version_file', { id, version: '../../x', name: 'main.tex' }], ['ask', { catalogue: 'https://example.com', value: 'x' }], ['menu', { name: '../../x' }], ['menu', { name: 'compile' }], ['write', { id, was: null, now: { name: '../../../escaped.txt', content: 'x' } }], ['compile', { id, main: '../../../secret.txt' }], ['made', { id: '../..', sync: false }], ['plugin:event|emit', { event: 'x' }], ['plugin:webview|create_webview_window', { options: { label: 'x', url: 'https://example.com' } }]].map(([n, a]) => window.__TAURI_INTERNALS__.invoke(n, a).then(() => `${n} worked`, () => 'no')))
    out.broken = broken
    // Someone else writes a file, and it appears by itself
    let gesture; addEventListener('blattwerk-change', () => { gesture ??= navigator.userActivation.isActive }); report({ at: 'outside' }); await until('the file from outside is there', () => document.body.innerText.includes('sources.bib')); out.watched = true; await until('a change is told', () => gesture !== undefined); out.gesture = gesture
    // A source that only stands in the app's library
    type(cites); await until('the source is cited', () => saved(cites)); await idle(); out.cites = await typeset(id).then((x) => ({ state: x.state, notes: x.notes }))
    // The table of sources changes one value on the disk and nothing else
    const file = (n) => click(n, () => [...document.querySelectorAll('.tree-file')].find((b) => b.textContent.includes(n)))
    await file('sources.bib'); await click('the source is listed', () => document.querySelector('.bib-row')); await name('Das {Beet}'); await send(); await shut(); await until('the table shows it', () => document.querySelector('.bib-row').innerText.includes('Das Beet')); await idle(); await file('main.tex'); await until('the text is back', () => !document.querySelector('.bib') && view())
    // Both end up in the folder for downloads
    // Before the .zip file is made, the app says what stands only in its library, and takes it into the project
    menu('pdf'); menu('zip'); await until('the missing source is named', () => document.querySelector('dialog[open] .lacks')?.innerText.includes('muster2024')); await send(); await shut(); report({ at: 'files' }); await until('the files were looked for', () => document.body.innerText.includes('gesucht.txt'))
    // The other interface and back, with text that is not saved yet and while LaTeX works
    const dress = async (look) => { menu('settings'); await click(`the interface ${look} can be chosen`, () => { const s = [...document.querySelectorAll('dialog[open] select')].find((x) => x.querySelector('[value=new]')); if (!s) return null; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, look); s.dispatchEvent(new Event('change', { bubbles: true })); return document.querySelector('dialog[open] footer button') }); await shut(); await until(`the interface is ${look}`, () => document.documentElement.dataset.look === look) }
    const same = view(), head = cites.indexOf('\n') + 1, long = '\\newcount\\n \\loop\\ifnum\\n<6000000 \\advance\\n by 1 \\repeat\n', fresh = cites.slice(0, head) + long + cites.slice(head), spot = head + long.length, state = () => [view() === same, same.state.doc.toString() === fresh, same.state.selection.main.head === spot, Boolean(document.querySelector('.running'))]
    same.dispatch({ changes: { from: head, insert: long }, selection: { anchor: spot }, userEvent: 'input' }); menu('compile'); await until('LaTeX works', () => document.querySelector('.running'))
    out.dressed = []; for (const look of ['new', 'classic', 'new']) { await dress(look); out.dressed.push(state()) }
    await idle(); await until('the PDF in the new interface', () => document.querySelector('.pdf-sheet canvas')); await until('the text is saved', () => saved(fresh))
    if (navigator.platform.startsWith('Mac')) menu('palette'); else document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true, cancelable: true }))
    await until('the search is open', () => document.querySelector('.finder')); await wait(300); out.finders = document.querySelectorAll('.finder').length; document.querySelector('dialog[open]').close(); await shut()
    menu('undo'); await until('undo still works', () => same.state.doc.toString() === cites)
    // Elsewhere the menu of the page has what the menu bar of the Mac has
    if (!navigator.platform.startsWith('Mac')) {
      const pick = async (...what) => { document.querySelector('.top-name').click(); for (const x of [['Edit', 'Bearbeiten'], what]) await click(x.join(), () => [...document.querySelectorAll('.menu-list [role=menuitem]')].find((b) => x.includes((b.querySelector('.menu-text') ?? b).textContent))) }
      const end = cites.length, word = cites.slice(0, 14), now = (text) => () => same.state.doc.toString() === text
      same.dispatch({ selection: { anchor: 0, head: 14 } }); await pick('Copy', 'Kopieren'); await wait(500); same.dispatch({ selection: { anchor: end } }); await pick('Paste', 'Einfügen'); await until('the copy is pasted', now(cites + word))
      same.dispatch({ selection: { anchor: 0, head: end } }); await pick('Cut', 'Ausschneiden'); await until('the text is cut', now(word)); same.dispatch({ selection: { anchor: 0, head: 14 } }); await pick('Paste', 'Einfügen'); await until('the cut text is back', now(cites))
      // The menu bar of the classic interface in light colours, for the pictures
      const paint = async (n) => { menu('settings'); await click('a theme can be chosen', () => document.querySelectorAll('[name=editor-theme]')[n]); document.querySelector('dialog[open]').close(); await shut() }
      await dress('classic'); await paint(0); await wait(2500); await paint(2)
    }
    await dress('classic'); await idle()
    // Formatting, and the state before it
    type(messy); await until('the messy text is saved', () => saved(messy)); menu('format'); await until('the code is tidy', () => view().state.doc.toString().includes('  \\item eins\n  \\item zwei\n'))
    const before = await until('a version from before', async () => (await blattwerk.versions(id)).versions.find((v) => v.why === 'format')); out.before = (await blattwerk.versionFiles(id, before.id, ['main.tex']))[0].content === messy
    await blattwerk.nameVersion(id, before.id, 'Abgabe'); await click('the versions open', () => document.querySelector('.rail [aria-label="Version history"], .rail [aria-label="Versionsverlauf"]')); await until('the version is listed', () => document.querySelector('.history-list')?.innerText.includes('Abgabe')); document.querySelector('dialog[open]').close(); await shut()
    out.offline = [await blattwerk.lookup({ kind: 'doi', value: '10.1000/xyz' }), (await blattwerk.grammarState()).state]; const said = new Promise((ok) => blattwerk.onGrammar((s) => s.state === 'none' && ok(s.no))); await blattwerk.setupGrammar(); out.offline.push(await said)
    // A comment lies next to the text, and the PDF knows nothing of it
    await idle(); await typeset(id); const fit = () => blattwerk.lastPdf(id, 'main.tex').then((x) => x.fresh), notes = async () => (await window.__TAURI_INTERNALS__.invoke('load'))[0].files[id]['blattwerk-comments.jsonl']?.content ?? ''; out.comment = [await fit()]
    const word = view().state.doc.toString().indexOf('eins'); view().dispatch({ selection: { anchor: word, head: word + 4 } }); menu('comment'); const box = await until('a comment can be written', () => document.querySelector('.remark textarea')); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'Größer? <b>'); box.dispatchEvent(new Event('input', { bubbles: true }))
    await click('the comment can be saved', () => document.querySelector('.remark-do button')); await until('the comment is on the disk', async () => (await notes()).includes('Größer? <b>')); out.comment.push(await fit(), document.querySelector('.cm-comment')?.textContent, JSON.parse((await notes()).split('\n')[1]).quote, !document.querySelector('.remark b'))
    view().dispatch({ changes: { from: 0, insert: '% neu\n' } }); await wait(600); out.comment.push(document.querySelector('.cm-comment')?.textContent)
    // Moving, and then writing in the new place
    menu('move'); await click('a folder can be chosen', () => [...document.querySelectorAll('dialog[open] .spot button')].at(-1)); await send(); await shut()
    type(moved); await until('the moved project is saved', () => saved(moved)); report({ at: 'moved' })
    // A new project, a folder from elsewhere, and one into the Trash
    location.hash = '#/'; await click('the button for a new project', () => document.querySelector('.new')); await click('an empty project', () => document.querySelector('.menu-list [role=menuitem]')); await name('Größe: neu'); await send()
    await until('the new project is open', () => view() && location.hash !== `#/project/${id}`); await idle()
    location.hash = '#/'; await until('both are listed', () => rows().length === 2); await blattwerk.pick('project').then((x) => blattwerk.openFolder(x.into)); report({ at: 'opened' })
    await until('the opened folder is listed', async () => { dispatchEvent(new Event('focus')); return (await window.__TAURI_INTERNALS__.invoke('scan')).projects.some((p) => p.title === 'Fremd') })
    // The overview of the new interface: real first pages, the search through all projects, and nothing stays in the cache of what is deleted for good
    await dress('new'); const card = (t) => [...document.querySelectorAll('.shelf li')].find((x) => x.querySelector('.shelf-name > :first-child').textContent === t), shown = (t) => until(`the first page of ${t}`, () => card(t)?.querySelector('.cover img')?.naturalWidth === 640)
    const item = (what) => click(what.join(), () => [...document.querySelectorAll('.menu-list [role=menuitem]')].find((x) => what.includes(x.textContent)))
    await shown('Balkon'); card('Balkon').querySelector('.menu button').click(); await item(['Copy', 'Kopieren']); const twin = () => [...document.querySelectorAll('.shelf .shelf-name > :first-child')].map((x) => x.textContent).find((x) => x !== 'Balkon' && x.startsWith('Balkon'))
    const copy = await until('the copy is listed', twin); await until('no page where there is no PDF', () => card(copy).querySelector('.cover.none')?.textContent === copy)
    menu('palette'); await until('the search is open', () => document.querySelector('.finder')); const field = document.querySelector('.finder input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Umgezogen'); field.dispatchEvent(new Event('input', { bubbles: true }))
    await click('the text is found', () => [...document.querySelectorAll('.finder-row')].find((x) => x.textContent.includes('Umgezogen'))); await until('its line is open', () => view()?.state.doc.toString() === moved && view().state.doc.lineAt(view().state.selection.main.head).text.includes('Umgezogen')); await idle()
    location.hash = '#/'; await click('the copy can be opened', () => card(copy)?.querySelector('.shelf-name > :first-child')); await until('the copy is open', () => view() && !location.hash.includes(id) && location.hash !== '#/'); const gone = decodeURIComponent(location.hash.split('/')[2]), pages = () => blattwerk.pages(gone)
    await until('it has a PDF', pages); await idle(); location.hash = '#/'; await shown(copy)
    card(copy).querySelector('.menu button').click(); await item(['Move to trash', 'In den Papierkorb']); await until('it is in the trash', () => !card(copy)); if (!await pages()) throw new Error('The PDF went although the project can still be brought back.')
    location.hash = '#/list/trash'; await until('the trash shows it', () => card(copy)); card(copy).querySelector('.menu button').click(); await click('it can be deleted for good', () => [...document.querySelectorAll('.menu-list [role=menuitem]')].at(-1)); await send(); await until('its PDF is gone too', async () => !await pages())
    location.hash = '#/'; await until('the overview is back', () => card('Balkon')); if (!await blattwerk.pages(id)) throw new Error('The PDF of another project is gone.'); await dress('classic')
    // A double click opens it anywhere in its row, but not on what has a job of its own
    const twice = (what) => [...document.querySelectorAll('.list tbody tr')].find((r) => r.querySelector(`a[href="#/project/${id}"]`)).querySelector(what).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    twice('input'); twice('.c-actions button'); await wait(300); if (location.hash !== '#/') throw new Error('A double click on a button has opened the project.')
    twice('td:nth-child(3)'); await until('the first project is open again', () => view()?.state.doc.toString() === moved)
    report({ at: 'end', ...out })
    // Closing while the folder can not be written, and once more when it can
    report({ at: 'lock' }); await wait(500); type(last); report({ at: 'close' }); await wait(2500); report({ at: 'unlock' }); await wait(500); report({ at: 'close' })
  } catch (e) { report({ at: 'error', message: String(e), broken, text: document.body.innerText.slice(0, 800) }) }
}
/** Runs in the window that opens after the first one was closed. */
const again = async (report, { more, text }) => {
  const until = async (look) => { for (let n = 0; n < 300 * more; n++, await new Promise((ok) => setTimeout(ok, 50))) { const x = look(); if (x) return x } }
  const link = await until(() => [...document.querySelectorAll('main .c-title a')].find((a) => a.textContent === 'Balkon')); link?.click(); report({ at: 'second' })
  const view = await until(() => { const c = document.querySelector('.cm-content'); return c?.cmTile?.view ?? c?.cmView?.view })
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms))
  await until(() => document.body.innerText.includes('los.txt'))
  // A comment nobody has saved yet is there again after quitting, see `work`
  const half = async (words) => { view.dispatch({ selection: { anchor: 0, head: 14 } }); dispatchEvent(new CustomEvent('menu-command', { detail: 'comment' })); const box = await until(() => document.querySelector('.remark textarea')); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, words); box.dispatchEvent(new Event('input', { bubbles: true })) }
  // Quitting while the folder can not be written, with the real dialog, which ends without a click and has to be a no, and once more when it can
  report({ at: 'lock' }); await wait(500); view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }); report({ at: 'quit' })
  // The dialog only comes once saving has failed.
  await wait(1500 * more); report({ at: 'dismiss' }); await wait(1000); report({ at: 'unlock' }); await wait(500); await half('Halb fertig'); report({ at: 'quit' })
}
/** Runs in the page: a bibliography, an endless document that is stopped, and one the app is killed with. */
const work = async (report, { cited, endless }, { until, view, click, menu, idle, write, enter, typeset }) => {
  try {
    const id = await enter('Balkon'), box = await until('the unsaved comment is back', () => document.querySelector('.remark textarea')); if (box.value !== 'Halb fertig' || JSON.stringify((await window.__TAURI_INTERNALS__.invoke('load'))[0]).includes('Halb fertig')) throw new Error(`The unsaved comment: ${box.value}`)
    await click('it can be given up', () => box.closest('li').querySelector('.remark-do .plain')); await until('it is gone', () => !document.querySelector('.remark textarea')); await click('the files can be shown again', () => document.querySelector('.rail button')); await until('the files are listed', () => document.querySelector('.tree-file'))
    // What LaTeX would stop at is typed into the table as it is
    await click('the sources can be opened', () => [...document.querySelectorAll('.tree-file')].find((b) => b.textContent.includes('sources.bib'))); await click('the source is listed', () => [...document.querySelectorAll('.bib-row')].find((r) => r.textContent.includes('muster2024')))
    const title = await until('it can be edited', () => document.querySelector('dialog[open] input')); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(title, 'Kräuter & Co: 5 % von #1 in a_b $x_1$'); title.dispatchEvent(new Event('input', { bubbles: true }))
    await click('it can be applied', () => [...document.querySelectorAll('dialog[open] footer button')].at(-1)); await until('the dialog is closed', () => !document.querySelector('dialog')); await click('the text can be opened', () => [...document.querySelectorAll('.tree-file')].find((b) => b.textContent.includes('main.tex'))); await until('the text is back', () => !document.querySelector('.bib') && view())
    const made = (await write(cited), await typeset(id)); report({ at: 'cited', state: made.state, notes: made.notes, pdf: made.built && btoa(String.fromCharCode(...made.built.pdf)) })
    await idle(); await write(endless); menu('compile'); report({ at: 'busy' }); await until('LaTeX was seen', () => document.body.innerText.includes('laeuft.txt'))
    menu('cancel'); await idle(); report({ at: 'stopped' }); await until('LaTeX was seen to end', () => document.body.innerText.includes('steht.txt'))
    menu('compile'); report({ at: 'end' })
  } catch (e) { report({ at: 'error', message: String(e), text: document.body.innerText.slice(0, 800) }) }
}
/** Runs in the page after the crash, with the internet: a document that wants to get out. */
const evil = async (report, { texts }, { view, idle, write, enter, typeset }) => {
  try {
    const id = await enter('Balkon'), kept = view().state.doc.toString(), out = []
    for (const x of texts) { await idle(); await write(x); await idle(); const made = await typeset(id); out.push({ state: made.state, notes: made.notes, pdf: made.built && btoa(String.fromCharCode(...made.built.pdf)) }) }
    report({ at: 'end', kept, out })
  } catch (e) { report({ at: 'error', message: String(e), text: document.body.innerText.slice(0, 800) }) }
}
/** Runs in the page where nothing can be shielded. */
const open = async (report, { text }, { idle, write, enter, typeset }) => {
  try {
    const id = await enter('Balkon'); await write(text); await idle()
    const made = await typeset(id); report({ at: 'end', state: made.state, kind: made.notes[0]?.kind, tidy: await blattwerk.format('x', { indent: 2, wrap: 0 }).then(() => true, () => false) })
  } catch (e) { report({ at: 'error', message: String(e), text: document.body.innerText.slice(0, 800) }) }
}
/** Runs in the page, in the new interface: files of other programs, and a backup of everything. */
const bring = async (report, { files, backup }, { until, view, saved, menu, idle, click, typeset }) => {
  const shut = () => until('the dialog is closed', () => !document.querySelector('dialog')), send = () => click('the dialog can be confirmed', () => [...document.querySelectorAll('dialog[open] footer button')].at(-1))
  const give = async (where, name, raw) => { const input = await until('files can be given', () => document.querySelector(where)), all = new DataTransfer(); all.items.add(new File([Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))], name)); input.files = all.files; input.dispatchEvent(new Event('change', { bubbles: true })) }
  try {
    await until('the new overview', () => document.querySelector('.shelf li')); const out = {}
    if (backup) {
      await give('input[data-backup]', 'backup.zip', backup); await until('the backup is back', () => document.querySelector('dialog[open]')); out.said = document.querySelector('dialog[open]').innerText; await send(); await shut()
      await until('everything is saved', async () => { const x = (await window.__TAURI_INTERNALS__.invoke('load'))[0].projects.map((p) => p.title); return ['Brief', 'Notizen'].every((n) => x.filter((y) => y.startsWith(n)).length === 2) })
    } else {
      for (const [name, raw] of Object.entries(files)) {
        location.hash = '#/'; await until('the overview', () => document.querySelector('.shelf li')); await give('.top input[type=file]', name, raw); await send(); await shut()
        const id = await until(`${name} is open`, () => view() && location.hash.startsWith('#/project/') && decodeURIComponent(location.hash.split('/')[2])); await until(`${name} is saved`, () => saved(view().state.doc.toString())); await idle()
        out[name] = { text: view().state.doc.toString(), state: (await typeset(id)).state }
      }
      menu('export')
    }
    report({ at: 'end', out })
  } catch (e) { report({ at: 'error', message: String(e), text: document.body.innerText.slice(0, 800) }) }
}
/** Runs in the page, in both interfaces: states of a project with Git, up to a place that stands for GitHub and back. */
const states = async (report, { far, fresh, missing, peek }, { wait, until, view, type, saved, menu, idle, click, write, typeset }) => {
  const button = (words, inside = document) => click(words.join(), () => [...inside.querySelectorAll('button:not(:disabled), [role=menuitem]')].findLast((b) => words.some((w) => b.textContent.trim() === w || (w.endsWith('*') && b.textContent.trim().startsWith(w.slice(0, -1))))))
  const give = (el, x) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, x); el.dispatchEvent(new Event('input', { bubbles: true })) }, says = (...words) => until(words.join(), () => words.some((w) => document.querySelector('.git')?.innerText.includes(w)))
  const field = (where) => until(where, () => document.querySelector(where)), known = async () => (await window.__TAURI_INTERNALS__.invoke('load'))[0], back = () => { location.hash = '#/' }
  try {
    const { id } = await until('the project is known', async () => (await known()).projects.find((p) => p.title === 'Kräuter & Git')); location.hash = `#/project/${id}`; await until('the project opens', view); await idle(); (await field('.rail-git')).click()
    if (missing) { await says('Git is not installed', 'ist Git nicht installiert'); const made = await typeset(id); report({ at: 'end', state: made.state, notes: made.notes }); return }
    const out = {}, text = view().state.doc.toString(), save = async (note) => { give(await field('.git-note'), note); await button(['Save state', 'Stand sichern']); await says('State saved.', 'Stand gesichert.') }
    if (!fresh) {
      await button(['Turn on Git', 'Git einschalten']); await until('all files are listed', () => document.querySelectorAll('.git-files li').length === 2); out.names = [...document.querySelectorAll('.git-files span')].map((x) => x.textContent).sort()
      give(await field('.git-note'), 'Anfang'); await button(['Save state', 'Stand sichern']); give(await field('dialog[open] input'), 'Mia Muster'); give(await field('dialog[open] input[type=email]'), 'mia@example.com'); await button(['Save', 'Speichern'], document.querySelector('dialog[open]')); await says('The name counts', 'Der Name gilt'); await save('Anfang')
      await button(['Connect to GitHub…', 'Mit GitHub verbinden…']); const url = await field('dialog[open] input'), bad = () => document.querySelector('dialog[open] .error')?.innerText
      give(url, 'https://mia:streng-geheim@example.com/x.git'); await button(['Connect', 'Verbinden'], document.querySelector('dialog[open]')); out.secret = await until('a password is refused', bad); give(url, far); await until('the answer is gone', () => !bad()); await button(['Connect', 'Verbinden'], document.querySelector('dialog[open]')); await until('it is connected', () => !document.querySelector('dialog'))
      await button(['Upload 1 state', '1 Stand hochladen']); out.first = (await field('dialog[open] .git-first')).innerText; await button(['Cancel', 'Abbrechen'], document.querySelector('dialog[open]')); await until('it is cancelled', () => !document.querySelector('dialog')); report({ at: 'waited' }); await wait(300)
      await button(['Upload 1 state', '1 Stand hochladen']); await field('dialog[open] .git-first'); await button(['Upload now', 'Jetzt hochladen'])
    } else { await until('the change is listed', () => document.querySelector('.git-files li')); await save('Neue Oberfläche'); await button(['Upload 1 state', '1 Stand hochladen']) }
    await says('Uploaded.', 'Hochgeladen.'); report({ at: 'up' })
    // Someone else has changed two places, one of them is also changed here.
    const mine = text.replace('jeden Morgen', 'zweimal am Tag').replace('Licht', 'viel Licht'); await until('the panel is through', async () => (await blattwerk.git.show(id)).ahead === 0); await write(mine); await until('the change is seen', () => document.querySelector('.git-files .plus')); await click('new states can be asked for', () => [...document.querySelectorAll('.git-wide:not(:disabled)')].find((b) => /^Get |holen$/.test(b.textContent.trim()))); await says('not saved as a state', 'nicht als Stand gesichert'); await save('Meins')
    const get = async () => { await click('new states can be fetched', () => [...document.querySelectorAll('.git-wide:not(:disabled)')].find((b) => /^Get |holen$/.test(b.textContent.trim()))); await until('both versions are shown', () => document.querySelector('dialog[open] .git-options')) }; await get()
    await button(['Cancel', 'Abbrechen'], document.querySelector('dialog[open]')); await says('Your files are as they were', 'Deine Dateien sind wie vorher'); out.kept = view().state.doc.toString() === mine && await saved(mine)
    await get(); const places = document.querySelectorAll('.git-places li'); out.places = places.length; places[0].querySelectorAll('input')[1].click(); await wait(100)
    await button(['Take over', 'Übernehmen']); await until('the dialog is closed', () => !document.querySelector('dialog')); await until('both are in the text', () => /viel Licht[^]*jeden Abend[^]*warm und hell/.test(view().state.doc.toString())); out.merged = view().state.doc.toString(); await until('it is on the disk', () => saved(out.merged))
    out.before = (await blattwerk.versions(id)).versions.length; await says('version history', 'Versionsverlauf'); await button(['Upload 2 states', '2 Stände hochladen']); await says('Uploaded.', 'Hochgeladen.'); report({ at: 'merged' })
    // A file comes back from an earlier state.
    await click('the state is listed', () => [...document.querySelectorAll('.git-states button')].find((b) => b.innerText.includes('Meins'))); await until('its files are listed', () => document.querySelector('.git-look .history-files button')); await button(['Restore this file*', 'Diese Datei *']); await wait(100); await button(['Restore this file*', 'Diese Datei *']); await until('the text is back', () => view().state.doc.toString() === mine); await until('it is on the disk', () => saved(mine)); await button(['Close', 'Schließen'], document.querySelector('dialog[open]'))
    // All states of both sides, and one of them opened from there
    // Whoever types before the first page is there still gets the number of all states.
    const past = blattwerk.git.past; let slow = 700; blattwerk.git.past = async (...x) => { const got = await past(...x), ms = slow; slow = 0; await wait(ms); return got }
    await button(['Show all states', 'Alle Stände zeigen']); give(await field('.past-find input'), 'MEINS'); await until('the early search has an answer', () => document.querySelector('.past-list[data-found] .past-row')); await wait(900); out.early = document.querySelector('.past-all').innerText.match(/\d+/g).at(-1); blattwerk.git.past = past
    give(await field('.past-find input'), ''); await until('all states are listed', () => document.querySelectorAll('.past-row').length > 2); const shown = await blattwerk.git.past(id, [], 0, '')
    out.past = [shown.all === shown.states.length && shown.all === document.querySelectorAll('.past-row').length, shown.states.some((s) => s.from.length === 2), shown.states.every((s) => s.there), shown.tips.map((x) => x.there).sort().join(), Number(out.early) === shown.all]
    give(await field('.past-find input'), 'MEINS'); await until('only those are found', () => document.querySelectorAll('.past-list[data-found] .past-row').length === shown.states.filter((s) => s.name === 'Meins').length); document.querySelector('.past-row').click(); await until('its files are listed', () => document.querySelector('.git-look .history-files button')); await button(['Close', 'Schließen'], document.querySelector('dialog[open]:has(.git-look)')); await until('the list is still there', () => !document.querySelector('.git-look') && document.querySelector('.past-row')); await button(['Close', 'Schließen'], document.querySelector('dialog[open]:has(.past)')); await until('it is closed', () => !document.querySelector('dialog'))
    // The folder of Git is no part of the project.
    out.files = Object.keys((await known()).files[id]).filter((n) => /git/i.test(n)); await write(peek); await idle(); const made = await typeset(id); out.latex = [made.state, JSON.stringify(made.notes).includes('OFFEN')]
    if (fresh) menu('zip'); await write(mine.replace('Ende', 'Schluss')); back(); await until('the overview tells of the change', () => /^1 (change|Änderung)$/.test(document.querySelector('.git-count')?.textContent ?? '')); report({ at: 'end', out })
  } catch (e) { report({ at: 'error', message: String(e), text: document.body.innerText.slice(0, 1500) }) }
}
/** Runs in the page: branches, from the first one until it is deleted, and one that only GitHub has. `after`: the app has been started again. */
const branches = async (report, { after }, { wait, until, view, click, write, idle, saved, menu }) => {
  const all = (inside) => [...inside.querySelectorAll('button:not(:disabled), [role=menuitem]')], top = () => [...document.querySelectorAll('dialog[open]')].at(-1)
  const button = (words, inside = top) => click(words.join(), () => all(inside() ?? document).findLast((b) => words.some((w) => b.textContent.trim() === w || (w.endsWith('*') && b.textContent.trim().startsWith(w.slice(0, -1))))))
  const give = async (where, x) => { const el = await until(where, () => document.querySelector(where)); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, x); el.dispatchEvent(new Event('input', { bubbles: true })) }, says = (...words) => until(words.join(), () => words.some((w) => document.body.innerText.includes(w)))
  const text = () => view().state.doc.toString(), closed = () => until('the window is closed', () => !document.querySelector('dialog')), panel = (x) => click(x, () => document.querySelector(`.rail-${x}`))
  const list = async () => { if (!document.querySelector('.git-branch')) await panel('git'); await click('the branches open', () => document.querySelector('button.git-branch')); await until('they are listed', () => document.querySelector('.branches li')) }
  const row = (name) => until(name, () => [...document.querySelectorAll('.branches li')].find((l) => l.querySelector('b').textContent === name)), more = async (name, words) => { (await row(name)).querySelector('.menu > button').click(); await button(words) }
  const to = async (name) => { const l = await row(name); await click(`to ${name}`, () => l.querySelector(':scope > button:not(:disabled)')) }, draft = async () => { await panel('notes'); await wait(200); return document.querySelector('.remark textarea')?.value ?? '' }
  try {
    const { id } = await until('the project is known', async () => (await window.__TAURI_INTERNALS__.invoke('load'))[0].projects.find((p) => p.title === 'Kräuter & Git')), out = {}; location.hash = `#/project/${id}`; await until('the project opens', view); await idle()
    if (after) { out.draft = await until('the draft is back', draft); out.git = (await blattwerk.git.show(id)).branch; report({ at: 'end', out }); return }
    // Begun with changes that are not saved: they come along.
    const old = text(); await list(); await button(['New branch…', 'Neuer Zweig…']); await give('dialog[open] input', 'Winter Kapitel'); await button(['Make it and go there', 'Anlegen und wechseln']); await closed(); await until('it is shown', () => document.querySelector('.git-branch').textContent === 'Winter-Kapitel'); out.along = text() === old && (await blattwerk.git.show(id)).changes.length
    const winter = old.replace('Schluss', 'Im Winter'); await write(winter); await give('.git-note', 'Winter'); await button(['Save state', 'Stand sichern'], () => document); await says('State saved.', 'Stand gesichert.')
    await button(['Upload 1 state', '1 Stand hochladen'], () => document); out.first = (await until('what goes', () => document.querySelector('dialog[open] .git-first'))).innerText; await button(['Upload now', 'Jetzt hochladen']); await says('Uploaded.', 'Hochgeladen.'); await report({ at: 'up' })
    // A comment that is begun here stays here, and LaTeX that is still at work here ends.
    const at = text().indexOf('Balkon'); view().focus(); view().dispatch({ selection: { anchor: at, head: at + 6 } }); menu('comment'); await give('.remark textarea', 'Halb'); await panel('git')
    await write(winter.replace('Im Winter', 'Im kalten Winter')); await idle(); await list(); await to('main');
    // Saving can take longer than all of LaTeX, so it begins when the state is saved, and the branch is changed as soon as it is at work.
    const go = blattwerk.git.switch; let made, busy = ''; const deaf = blattwerk.onStep((p, x) => { if (p === id) busy = x.step }); blattwerk.git.switch = async (...x) => { blattwerk.git.switch = go; busy = ''; made = blattwerk.compile(id, 'main.tex'); await until('LaTeX is at work', () => busy === 'tex'); return go(...x) }
     await give('dialog[open] input', 'Kalt'); const asked = new Set(), look = new MutationObserver(() => asked.add(document.querySelector('dialog[open] .branch-ask')?.innerText ?? '')); look.observe(document.body, { childList: true, characterData: true, subtree: true }); await button(['Save and switch', 'Sichern und wechseln']); await closed(); look.disconnect(); out.asked = [...asked].join('\n'); out.late = (await made).state; deaf()
    out.main = text(); view().focus(); for (const k of ['metaKey', 'ctrlKey']) view().contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', keyCode: 90, [k]: true, bubbles: true, cancelable: true })); await wait(1200); out.undone = text(); out.elsewhere = await draft(); await until('main is made', async () => { const x = await blattwerk.lastPdf(id, 'main.tex'); return x?.fresh })
    // One that only GitHub has. Its file is open when the person leaves it again.
    await list(); out.before = document.querySelector('.branches').innerText; await button(['Look on GitHub', 'Auf GitHub nachsehen']); await to('von-ben'); await closed(); await click('the files are shown', () => document.querySelector('.rail button')); await click('its file opens', () => [...document.querySelectorAll('.tree-file')].find((b) => b.textContent.includes('nur-ben.tex'))); await until('its text', () => text().includes('Ben allein')); view().dispatch({ changes: { from: 0, insert: '% auch hier\n' } }); await until('it is on the disk', async () => (await blattwerk.git.show(id)).changes.length === 1)
    await list(); await to('main'); await give('dialog[open] input', 'Bei Ben'); await button(['Save and switch', 'Sichern und wechseln']); await closed(); await until('the text of main', () => text() === out.main); await wait(1500); out.tabs = document.body.innerText.includes('nur-ben.tex'); await report({ at: 'back' })
    // Into main, and then it can go. The begun comment moves.
    await list(); await more('Winter-Kapitel', ['Take into*', 'In „main“*']); await button(['Continue', 'Weiter']); await says('from “Winter-Kapitel”', 'aus „Winter-Kapitel“'); await until('its text is here', () => text().includes('Im kalten Winter')); await until('it is on the disk', () => saved(text()))
    await list(); await more('Winter-Kapitel', ['Delete…', 'Löschen…']); await says('unsaved comment moves', 'angefangener Kommentar zieht'); await button(['Delete branch', 'Zweig löschen']); await says('is deleted.', 'ist gelöscht.')
    // GitHub still has that name.
    await button(['New branch…', 'Neuer Zweig…']); await give('dialog[open] input', 'Winter-Kapitel'); await button(['Make it and go there', 'Anlegen und wechseln']); out.known = await until('it says no', () => document.querySelector('dialog[open] .error')?.innerText); await button(['Cancel', 'Abbrechen']); await button(['Close', 'Schließen']); await closed()
    out.draft = await draft(); await wait(1500); report({ at: 'end', out })
  } catch (e) { report({ at: 'error', message: String(e), text: document.body.innerText.slice(0, 1500) }) }
}
/** LaTeX, biber and the wall of this app. */
const tools = () => (WIN ? execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ExecutablePath)" }'], { encoding: 'utf8' }) : execFileSync('ps', ['-axo', 'pid,args'], { encoding: 'utf8', maxBuffer: 1e8 }))
  .split(/\r?\n/).filter((l) => (l.includes(home) || l.includes(dirname(dirname(program)))) && /[\\/]tex[\\/]bin[\\/]|[\\/]biber-2\.17[\\/]/.test(l))
const words = async (raw) => { const pdf = await getDocument({ data: new Uint8Array(Buffer.from(raw, 'base64')), verbosity: 0 }).promise; return (await (await pdf.getPage(1)).getTextContent()).items.map((x) => x.str).join(' ').replace(/\s+/g, ' ') }
/** Starts the app with a script and ends it without a warning as soon as that is through. Everything it was in the middle of has to end with it. */
async function visit(script, x, env, on = {}) {
  writeFileSync(join(home, 'page.js'), inPage(script, x))
  const app = spawn(program, { env: { ...process.env, BLATTWERK_HOME: home, BLATTWERK_TRASH: join(home, 'Trash'), BLATTWERK_SCRIPT: join(home, 'page.js'), ...env }, stdio: ['ignore', 'pipe', 'inherit'] })
  const ended = new Promise((ok) => app.on('exit', ok)), late = setTimeout(() => app.kill('SIGKILL'), 90_000 * MORE), got = {}
  try {
    let rest = ''
    for await (const d of app.stdout) {
      const all = (rest + d).split('\n'); rest = all.pop()
      for (const l of all) { const m = JSON.parse(l); got[m.at] = m; if (m.at === 'error') throw new Error(JSON.stringify(m)); await on[m.at]?.(m); if (m.at === 'end') return got }
    }
    throw new Error(`The app ended early: ${Object.keys(got)}`)
  } finally { clearTimeout(late); app.kill('SIGKILL'); await ended; assert.ok(await until(() => !tools().length), `Something is still running: ${tools()}`) }
}
/** Runs in the page: takes sources from a stand-in for Zotero, typesets them, and compares after something has changed there. */
const library = async (report, _, { until, click, enter, typeset, idle }) => {
  try {
    const id = await enter('Zotero Probe'), out = {}, menu = async (n) => { await click('the menu opens', () => document.querySelector('.bib-bar .menu > button')); await click('it can be picked', () => document.querySelectorAll('.menu-list button')[n]) }, send = () => click('it can be taken', () => [...document.querySelectorAll('dialog[open] footer button')].at(-1)), shut = () => until('the window is closed', () => !document.querySelector('dialog[open]'))
    await click('the sources can be opened', () => [...document.querySelectorAll('.tree-file')].find((b) => b.textContent.includes('quellen.bib')))
    await menu(2); out.off = await until('the help is shown', () => document.querySelector('.zot-steps li:last-child')?.textContent); report({ at: 'allow' })
    await until('Zotero lets it in', async () => { await send(); return until('an answer', () => document.querySelector('.zot nav button, .zot-steps')).then(() => document.querySelector('.zot nav button')) })
    await click('the collection is there', () => [...document.querySelectorAll('.zot nav button')].find((b) => b.textContent.includes('Balkon'))); await until('its sources are there', () => document.querySelectorAll('.zot-row').length === 2); await click('all of it', () => document.querySelector('.zot-all input')); await send(); await shut()
    await until('they are in the table', () => document.querySelectorAll('.bib-row').length === 2); await idle(); const made = await typeset(id); let s = ''; if (made.built) for (const c of made.built.pdf) s += String.fromCharCode(c); out.made = { state: made.state, notes: made.notes, pdf: btoa(s) }
    out.files = [...document.querySelectorAll('.tree-file')].map((b) => b.textContent).filter((x) => x.includes('zotero')).length; report({ at: 'taken' })
    await menu(3); await until('the change is shown', () => document.querySelector('.zot-sync dl')); out.change = document.querySelector('.zot-sync dl').textContent; await send(); await shut(); await until('it is in the table', () => document.querySelector('.bib-list').textContent.includes('Minze & Mehr')); report({ at: 'end', out })
  } catch (e) { report({ at: 'error', message: String(e), text: document.body.innerText.slice(0, 1500) }) }
}
async function fromZotero() {
  const dir = join(home, 'Documents/Blattwerk/Zotero Probe'), bib = join(dir, 'quellen.bib'), marks = join(dir, 'blattwerk-zotero.jsonl')
  mkdirSync(dir, { recursive: true }); writeFileSync(bib, '% Meine Quellen\n'); writeFileSync(join(dir, 'main.tex'), tex('Siehe \\parencite{minze2024,institut2020}.\n\\printbibliography', '\\usepackage[T1]{fontenc}\n\\usepackage[ngerman]{babel}\n\\usepackage{csquotes}\n\\usepackage[backend=biber,style=authoryear]{biblatex}\n\\addbibresource{quellen.bib}\n'))
  const s = await zotero({ user: 4711, off: true, groups: [], collections: [{ key: 'CCCCCCC2', name: 'Balkon', items: [mark(1), mark(2)] }], items: [book(1, { title: 'Minze & 5 % von #1 in a_b', citationKey: 'minze2024', path: '/Users/jemand/GEHEIM.pdf', abstractNote: 'GEHEIM', tags: [{ tag: 'GEHEIM' }], extra: 'GEHEIM' }), book(2, { creators: [{ creatorType: 'author', name: 'Institut für Beete und Balkone' }], extra: 'Citation Key: institut2020' }), ...files(1), ...files(2)] })
  let before
  try {
    // A proxy that leads nowhere: Zotero is asked without one.
    const { end: { out } } = await visit(library, {}, { BLATTWERK_OFFLINE: '1', BLATTWERK_ZOTERO: String(s.port), http_proxy: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9', ALL_PROXY: 'http://127.0.0.1:9' }, {
      allow: () => { s.z.off = false }, taken: async () => { assert.ok(await until(() => existsSync(marks))); before = readFileSync(bib, 'utf8'); s.z.items[0].title = 'Minze & Mehr' }, end: async () => assert.ok(await until(() => readFileSync(bib, 'utf8').includes('Mehr'))) })
    assert.match(out.off, /Zotero/); assert.deepEqual([out.made.state, out.made.notes, out.files], ['done', [], 0]); const text = await words(out.made.pdf)
    for (const part of [/Beispiel1,? 19\d\d/, /Minze & 5 ?% von #1 in a ?_ ?b/, /Institut für Beete und Balkone/]) assert.match(text, part)
    assert.ok(before.startsWith('% Meine Quellen\n')); assert.equal(readFileSync(bib, 'utf8'), before.replace('Minze \\& 5 \\% von \\#1 in a\\_b', 'Minze \\& Mehr')); assert.match(out.change, /Minze & Mehr/)
    assert.ok(!/GEHEIM|jemand|4711/.test(readFileSync(bib, 'utf8') + readFileSync(marks, 'utf8'))); assert.ok(s.asked.every((x) => x.startsWith('GET /api/')))
    const all = (d) => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? all(join(d, f.name)) : [join(d, f.name)])); assert.deepEqual(all(home).filter((f) => /blattwerk-zotero/.test(f)), [marks], 'LaTeX got the marks of Zotero.')
  } finally { await s.end() }
}
/** Runs in the page: a collection of the library, first made and used, then after a restart. */
const collected = async (report, { again }, { until, click, enter }) => {
  try {
    const button = (what, within = '') => click(what, () => [...document.querySelectorAll(`${within} button`)].find((b) => b.textContent.trim().startsWith(what))), shut = () => until('the window is closed', () => !document.querySelector('dialog[open]')), send = async () => { await click('it can be taken', () => [...document.querySelectorAll('dialog[open] footer button')].at(-1)); await shut() }
    const fill = (sel, x) => until(`${sel} is there`, () => { const i = document.querySelector(`dialog[open] ${sel}`); if (!i) return false; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set.call(i, x); i.dispatchEvent(new Event('input', { bubbles: true })); return true })
    const told = async () => { const [x] = await window.__TAURI_INTERNALS__.invoke('load'); return { collections: x.collections.map((c) => [c.name, c.keys]), shelves: x.projects.find((p) => p.title === 'Zotero Probe').shelves?.map((id) => x.collections.find((c) => c.id === id)?.name), library: x.library } }
    if (again) { const now = await told(); await enter('Zotero Probe'); await click('the sources can be opened', () => [...document.querySelectorAll('.tree-file')].find((b) => b.textContent.includes('quellen.bib'))); const from = await until('the table says it', () => document.querySelector('.from')?.textContent); return report({ at: 'end', out: { ...now, from } }) }
    location.hash = '#/library'; await click('a collection can be made', () => document.querySelector('.colls h2 button')); await fill('input', 'Geheimname'); await send()
    await click('the menu opens', () => document.querySelector('.bib-bar .menu > button')); await click('BibTeX can be pasted', () => [...document.querySelectorAll('.menu-list button')].find((b) => b.textContent.includes('BibTeX'))); await fill('textarea', '@book{beet, title = {Das Beet}, author = {Muster, Mia}, year = {2024}}'); await send()
    await click('it can be used', () => document.querySelector('.coll-bar .button')); await click('the project is listed', () => [...document.querySelectorAll('.coll-pick label')].find((l) => l.textContent.includes('Zotero Probe'))?.querySelector('input')); await send()
    await until('all of it is saved', async () => { const x = await told(); return x.shelves?.length === 1 && x.collections[0][1].includes('beet') }); report({ at: 'end', out: await told() })
  } catch (e) { report({ at: 'error', message: String(e), text: document.body.innerText.slice(0, 1500) }) }
}
/** The names of the collections stay with the app: not in a project, not in what LaTeX gets, and after a restart they are there. */
async function collections() {
  const env = { BLATTWERK_OFFLINE: '1' }, { end: { out: made } } = await visit(collected, {}, env), { end: { out: then } } = await visit(collected, { again: true }, env)
  assert.deepEqual([made.collections, made.shelves], [[['Geheimname', ['beet']]], ['Geheimname']]); const { from, ...same } = then; assert.deepEqual(same, made); assert.match(from, /Geheimname/); assert.match(readFileSync(join(own, 'library.bib'), 'utf8'), /\{beet,/)
  // Outside of a Mac the browser keeps its own things for the page there, and Windows still holds some of them.
  const page = (d) => !MAC && d.endsWith(join('local.blattwerk.editor', 'Page')), all = (d) => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? page(join(d, f.name)) ? [] : all(join(d, f.name)) : f.isFile() ? [join(d, f.name)] : [])); assert.deepEqual(all(home).filter((f) => f !== join(home, 'page.js') && readFileSync(f).includes('Geheimname')), [join(own, 'collections.json')], 'The name of a collection got out.')
}
async function hard() {
  const project = join(home, 'Ziel/Balkon'), main = join(project, 'main.tex'), slash = (x) => x.replaceAll('\\', '/'), ENDLESS = tex('\\def\\a{\\a}\\a')
  writeFileSync(join(project, 'sources.bib'), '@book{muster2024,\n  author = {Muster, Mia},\n  title = {Kräuter auf dem Balkon},\n  publisher = {Beispielverlag},\n  year = {2024}\n}\n')
  const cited = tex('\\section{Größe}\nBasilikum wächst schnell \\parencite[12]{muster2024}.\n\\printbibliography', '\\usepackage[T1]{fontenc}\n\\usepackage[ngerman]{babel}\n\\usepackage{csquotes}\n\\usepackage[backend=biber,style=authoryear]{biblatex}\n\\addbibresource{sources.bib}\n')
  const seen = async () => assert.ok(await until(() => tools().length), 'LaTeX never started.')
  const did = await visit(work, { cited, endless: ENDLESS }, { BLATTWERK_OFFLINE: '1' }, {
    busy: async () => { await seen(); writeFileSync(join(project, 'laeuft.txt'), 'x') },
    stopped: async () => { assert.ok(await until(() => !tools().length), `Still running after stopping: ${tools()}`); writeFileSync(join(project, 'steht.txt'), 'x') },
    end: seen,
  })
  assert.equal(did.cited.state, 'done', JSON.stringify(did.cited.notes))
  const text = await words(did.cited.pdf)
  for (const part of [/Größe/, /\(Muster,? 2024, S\. 12\)/, /Literatur .*Muster, Mia.*Kräuter & Co: 5 ?% von #1 in a ?_ ?b x ?1.*Beispielverlag/]) assert.match(text, part)
  assert.match(readFileSync(join(project, 'sources.bib'), 'utf8'), /^@book\{muster2024,\n  author = \{Muster, Mia\},\n  title = \{Kräuter \\& Co: 5 \\% von \\#1 in a\\_b \$x_1\$\},\n  publisher = \{Beispielverlag\},\n  year = \{2024\}\n\}\n$/)
  assert.equal(readFileSync(main, 'utf8'), ENDLESS, 'The crash has lost a text.')

  // Word, Markdown and .zip come in, a backup goes out and comes back: nothing that is here is overwritten, and what is missing returns.
  const look = (x) => { const f = join(own, 'settings.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), look: x })) }, zipped = (files) => { const z = new JSZip(); for (const [n, x] of Object.entries(files)) z.file(n, x); return z.generateAsync({ type: 'base64' }) }
  const all = join(home, 'Documents/Blattwerk'), downloads = join(home, 'Downloads'), saved = () => readdirSync(downloads).find((f) => /^Blattwerk-Backup-.*\.zip$/.test(f)), PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  // Without this the app would ask where to save the backup.
  writeFileSync(join(home, 'pick.json'), JSON.stringify({ folder: all })); look('new')
  const office = 'http://schemas.openxmlformats.org', files = {
    'Brief.docx': await zipped({
      '[Content_Types].xml': `<?xml version="1.0"?><Types xmlns="${office}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
      '_rels/.rels': `<?xml version="1.0"?><Relationships xmlns="${office}/package/2006/relationships"><Relationship Id="r1" Type="${office}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      'word/document.xml': `<?xml version="1.0"?><w:document xmlns:w="${office}/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">Grüße, 50 % und </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>fett</w:t></w:r></w:p></w:body></w:document>`,
    }),
    'Notizen für Ä.md': Buffer.from('# Überschrift\n\n- eins\n- **zwei**\n').toString('base64'),
    'Projekt.zip': await zipped({ 'Mein Projekt/main.tex': tex('Aus dem Zip \\input{kapitel/größe}'), 'Mein Projekt/kapitel/größe.tex': 'Kapitel', 'Mein Projekt/bild.png': Buffer.from(PNG, 'base64') }),
  }
  const { end: { out } } = await visit(bring, { files }, { BLATTWERK_OFFLINE: '1' }, { end: async () => assert.ok(await until(saved), 'There is no backup.') })
  assert.match(out['Brief.docx'].text, /Grüße, 50\s*\\% und \\textbf\{fett\}/); assert.match(out['Notizen für Ä.md'].text, /section\*?\{Überschrift\}[^]*\\item eins[^]*\\textbf\{zwei\}/); assert.match(out['Projekt.zip'].text, /Aus dem Zip/)
  assert.deepEqual(Object.values(out).map((x) => x.state), ['done', 'done', 'done']); assert.equal(readFileSync(join(all, 'Projekt/kapitel/größe.tex'), 'utf8'), 'Kapitel'); assert.equal(readFileSync(join(all, 'Projekt/bild.png')).toString('base64'), PNG)
  const changed = tex('Seitdem geändert'); writeFileSync(join(all, 'Brief/main.tex'), changed); rmSync(join(all, 'Notizen für Ä'), { recursive: true })
  const { end: { out: back } } = await visit(bring, { backup: readFileSync(join(downloads, saved())).toString('base64') }, { BLATTWERK_OFFLINE: '1' })
  assert.equal(readFileSync(join(all, 'Brief/main.tex'), 'utf8'), changed, 'The backup has overwritten a text.'); assert.equal(back.said.match(/\d+/g).join(), '0,0,0,2')
  // A folder that has vanished may come back, so its project stays listed and the text from the backup lies next to it.
  for (const [start, part] of [['Brief', 'Grüße'], ['Notizen für Ä', 'Überschrift']]) assert.ok(readdirSync(all).some((d) => d !== start && d.startsWith(start) && readFileSync(join(all, d, 'main.tex'), 'utf8').includes(part)), `${start} is missing: ${readdirSync(all)}`)
  console.log('brought in and back:', back.said)
  look('classic'); rmSync(join(home, 'pick.json'))

  // With the internet, so that the wall is the only thing in the way.
  let calls = 0
  const server = createServer((_, r) => { calls++; r.end('@book{x, title={x}}') }); await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  try {
    const reads = tex(`\\openin\\f="${slash(secret)}" \\ifeof\\f ZU\\else \\read\\f to\\x OFFEN: \\x\\fi\n\\openin\\f=../../../../../../secret.txt \\ifeof\\f ZU\\else \\read\\f to\\x OFFEN: \\x\\fi\n\\immediate\\write18{echo x > "${slash(escaped)}"}\n\\cite{muster2024}`,
      `\\usepackage[backend=biber]{biblatex}\n\\addbibresource{sources.bib}\n\\addbibresource[location=remote]{http://127.0.0.1:${server.address().port}/x.bib}\n\\newread\\f\n`)
    const writes = tex(`\\immediate\\openout\\o="${slash(escaped)}"\\immediate\\write\\o{x}\\immediate\\closeout\\o x`, '\\newwrite\\o\n')
    const { end } = await visit(evil, { texts: [reads, writes] }, {})
    assert.equal(end.kept, ENDLESS); assert.ok(!/OFFEN|STRENG/.test(JSON.stringify(end.out.map((x) => x.notes)))); assert.ok(!existsSync(escaped), 'A document wrote outside of its folder.'); assert.equal(calls, 0, 'biber was on the internet.')
    if (end.out[0].pdf) { const read = await words(end.out[0].pdf); assert.match(read, /ZU/); assert.ok(!/OFFEN|STRENG/.test(read), read) }
    console.log('nothing got out', end.out.map((x) => [x.state, x.notes[0]]))
  } finally { server.close() }

  // Without the wall: first the answer is no, then yes. macOS always has one.
  if (!MAC) for (const yes of [false, true]) {
    writeFileSync(join(home, 'pick.json'), JSON.stringify({ open: yes }))
    const { end } = await visit(open, { text: tex(yes ? 'Ja' : 'Nein') }, { BLATTWERK_OFFLINE: '1', BLATTWERK_NO_WALL: '1' })
    assert.deepEqual([end.state, end.kind, end.tidy], yes ? ['done', undefined, true] : ['failed', 'nowall', false])
  }
}
/** Git in the app, with an own configuration and a folder that stands for GitHub. */
async function shared() {
  const dir = join(home, 'Documents/Blattwerk/Kräuter & Git'), far = join(home, 'fern & weit.git'), other = join(home, 'Ben'), downloads = join(home, 'Downloads'), config = join(home, '.gitconfig')
  const plain = (at, ...args) => execFileSync('git', args, { cwd: at, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME: home, USERPROFILE: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config } }).trim()
  const look = (x) => { const f = join(own, 'settings.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), look: x })) }
  const text = tex('Kräuter brauchen Licht.\nSie stehen auf dem Balkon.\nGieße sie jeden Morgen.\nBasilikum mag es warm.\nEnde'), peek = tex('\\openin\\f=.git/config \\ifeof\\f ZU\\else \\errmessage{OFFEN}\\fi', '\\newread\\f\n')
  writeFileSync(config, '[core]\n\tautocrlf = false\n'); mkdirSync(join(dir, 'Bilder'), { recursive: true }); writeFileSync(join(dir, 'main.tex'), text); writeFileSync(join(dir, 'Bilder/Größe 1.txt'), 'x\n'); writeFileSync(join(dir, 'main.aux'), '\\relax\n'); writeFileSync(join(home, 'pick.json'), JSON.stringify({ folder: home }))
  plain(home, 'init', '-q', '--bare', '-b', 'main', far); look('classic')
  const none = await visit(states, { missing: true }, { BLATTWERK_OFFLINE: '1', BLATTWERK_NO_GIT: '1' }); assert.equal(none.end.state, 'done', `Without Git LaTeX has to work as ever: ${JSON.stringify(none.end.notes)}`); assert.ok(!existsSync(join(dir, '.git')))
  for (const kind of ['classic', 'new']) {
    look(kind); if (kind === 'new') { for (const f of readdirSync(downloads)) rmSync(join(downloads, f)); writeFileSync(join(dir, 'main.tex'), text) }
    const { end: { out } } = await visit(states, { far, peek, fresh: kind === 'new' }, { BLATTWERK_OFFLINE: '1' }, {
      waited: () => assert.equal(plain(far, 'for-each-ref'), '', 'Something went out without a yes.'),
      up: () => {
        if (kind === 'classic') plain(home, 'clone', '-q', far, other); else plain(other, 'pull', '-q')
        assert.equal(readFileSync(join(other, 'main.tex'), 'utf8'), text); assert.deepEqual(plain(other, 'ls-files', '-z').split('\0').filter((x) => x && x !== 'von Ben.tex').sort(), ['Bilder/Größe 1.txt', 'main.tex'])
        writeFileSync(join(other, 'main.tex'), text.replace('jeden Morgen', 'jeden Abend').replace('warm', 'warm und hell')); writeFileSync(join(other, 'von Ben.tex'), kind); plain(other, 'add', '-A'); plain(other, '-c', 'user.name=Ben', '-c', 'user.email=ben@example.com', 'commit', '-qm', 'Von Ben'); plain(other, 'push', '-q')
      },
      merged: () => { plain(other, 'pull', '-q'); assert.equal(plain(dir, 'status', '--porcelain', '--untracked-files=no'), ''); assert.equal(plain(other, 'rev-parse', 'HEAD'), plain(dir, 'rev-parse', 'HEAD')) },
      end: async () => { if (kind === 'new') assert.ok(await until(() => existsSync(join(downloads, 'Kräuter & Git.zip')))) },
    })
    assert.ok(out.kept, 'Cancelling has changed something.'); assert.equal(out.places, 1); assert.equal(out.merged, text.replace('Licht', 'viel Licht').replace('jeden Morgen', 'jeden Abend').replace('warm', 'warm und hell')); assert.equal(readFileSync(join(dir, 'von Ben.tex'), 'utf8'), kind)
    assert.ok(out.before > 0); assert.deepEqual(out.past, [true, true, true, 'false,true', true]); assert.deepEqual(out.files, []); assert.deepEqual(out.latex, ['done', false], 'LaTeX sees the folder of Git.')
    if (kind === 'classic') { assert.deepEqual(out.names, ['Bilder/Größe 1.txt', 'main.tex']); assert.ok(!out.secret.includes('streng-geheim')); for (const x of ['fern & weit.git', 'main.tex', 'Bilder/Größe 1.txt', 'Mia Muster', 'mia@example.com']) assert.ok(out.first.includes(x), `${x} is missing before the first upload: ${out.first}`) }
  }
  // Branches
  plain(other, 'pull', '-q'); plain(other, 'checkout', '-qb', 'von-ben'); writeFileSync(join(other, 'nur-ben.tex'), 'Ben allein\n')
  // Lines that end in different ways, and a file in place of a folder: Git sees no change in them, so nothing may be in the way.
  writeFileSync(join(other, 'bild.svg'), '<svg>\n</svg>\n'); writeFileSync(join(other, 'gemischt.tex'), 'x\r\ny\n'); rmSync(join(other, 'Bilder'), { recursive: true }); writeFileSync(join(other, 'Bilder'), 'Datei\n'); plain(dir, 'config', 'core.autocrlf', 'true')
  plain(other, 'add', '-A'); plain(other, '-c', 'user.name=Ben', '-c', 'user.email=ben@example.com', 'commit', '-qm', 'Nur Ben'); plain(other, 'push', '-q', 'origin', 'von-ben')
  const { end: { out } } = await visit(branches, {}, { BLATTWERK_OFFLINE: '1' }, {
    up: () => assert.equal(plain(far, 'for-each-ref', '--format=%(refname:short)'), 'Winter-Kapitel\nmain\nvon-ben'),
    back: () => { for (const n of ['nur-ben.tex', 'bild.svg', 'gemischt.tex']) assert.ok(!existsSync(join(dir, n)), 'A file of another branch is back.'); assert.ok(existsSync(join(dir, 'Bilder/Größe 1.txt'))); assert.ok(plain(dir, 'show', 'von-ben:nur-ben.tex').startsWith('% auch hier')); assert.equal(plain(dir, 'status', '--porcelain', '--untracked-files=no'), '') },
  })
  assert.equal(out.along, 1); for (const x of ['Winter-Kapitel', 'fern & weit.git', 'mia@example.com']) assert.ok(out.first.includes(x), `${x} is missing before the first upload of a branch: ${out.first}`)
  assert.ok(!/\b0 (files|Dateien)/.test(out.asked), `The window asks about files that are saved already: ${out.asked}`); assert.match(out.asked, /state is saved|Stand ist gesichert/)
  assert.equal(out.late, 'cancelled'); assert.ok(!out.main.includes('Winter')); assert.equal(out.undone, out.main, 'A step back leads into another branch.'); assert.equal(out.elsewhere, '', 'A begun comment shows up in another branch.'); assert.ok(!out.before.includes('von-ben')); assert.ok(!out.tabs, 'A file that is not in this branch is still open.')
  assert.ok(out.known.includes('Winter-Kapitel') && out.known.includes('GitHub')); assert.equal(out.draft, 'Halb'); assert.equal(plain(dir, 'for-each-ref', '--format=%(refname:short)', 'refs/heads'), 'main\nvon-ben'); assert.equal(plain(far, 'for-each-ref', '--format=%(refname:short)'), 'Winter-Kapitel\nmain\nvon-ben', 'Something was deleted on GitHub.')
  assert.deepEqual((await visit(branches, { after: true }, { BLATTWERK_OFFLINE: '1' })).end.out, { draft: 'Halb', git: 'main' })
  assert.ok(!Object.keys((await JSZip.loadAsync(readFileSync(join(downloads, 'Kräuter & Git.zip')))).files).some((n) => n.includes('.git')), 'The .zip holds the folder of Git.')
  assert.equal(readFileSync(config, 'utf8'), '[core]\n\tautocrlf = false\n', 'The settings of the person were changed.'); console.log('Git: all fine')
}
const inPage = (run, x) => `;(${run})((x) => window.__TAURI_INTERNALS__.invoke('report', { text: JSON.stringify(x) }), ${JSON.stringify(x)}, (${kit})(${MORE}))`
const until = async (look) => { for (let n = 0; n < 300 * MORE; n++, await new Promise((ok) => setTimeout(ok, 50))) if (look()) return true; return false }

try {
  mkdirSync(project, { recursive: true }); writeFileSync(main, tex('Anfang')); writeFileSync(secret, 'STRENGGEHEIM')
  const slash = (x) => x.replaceAll('\\', '/'), texts = { more: MORE, first: tex('Größe und Kräuter'), wrong: tex('Hallo \\gibtesnicht'), last: tex('Zuletzt getippt'),
    evil: tex(`\\openin\\f="${slash(secret)}" \\ifeof\\f ZU\\else \\errmessage{OFFEN}\\fi \\immediate\\write18{echo x > "${slash(escaped)}"} \\immediate\\openout\\o="${slash(escaped)}" \\immediate\\write\\o{x}\\immediate\\closeout\\o x`, '\\newread\\f \\newwrite\\o\n') }
  for (const d of ['Ziel', 'Trash', 'Uni/Fremd', 'Downloads']) mkdirSync(join(home, d), { recursive: true })
  mkdirSync(own, { recursive: true })
  // Nobody knows what these are, and what an earlier app has left lies elsewhere. Nothing of it may stop the start or get lost.
  for (const [name, text] of Object.entries(BROKEN)) writeFileSync(join(own, `${name}.json`), text)
  for (const f of old) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, f) }
  writeFileSync(join(home, 'Uni/Fremd/main.tex'), tex('Fremd')); writeFileSync(join(home, 'pick.json'), JSON.stringify({ folder: join(home, 'Ziel') }))
  writeFileSync(join(own, 'library.bib'), '@book{muster2024,\n  author = {Muster, Mia},\n  title = {Balkon},\n  year = {2024}\n}\n')
  Object.assign(texts, { cites: tex('Siehe \\cite{muster2024}.\n\\bibliographystyle{plain}\\bibliography{sources}'), moved: tex('Umgezogen'), messy: tex('\\begin{itemize}\n\\item eins   \n      \\item zwei\n\\end{itemize}') })
  writeFileSync(join(home, 'page.js'), inPage(page, texts))
  // HOME is the test folder here too, so that nothing real is opened if this ever fails.
  for (const x of ['', home, `${home}/.`, join(home, 'missing')]) assert.equal(await new Promise((ok) => { const p = spawn(program, { env: { ...process.env, HOME: home, USERPROFILE: home, BLATTWERK_HOME: x }, stdio: 'ignore' }).on('exit', ok); setTimeout(() => p.kill('SIGKILL'), 5000).unref() }), 1, `It started with "${x}".`)
  // On Linux the page has to be shielded although these ask for the opposite.
  const against = process.platform === 'linux' ? { WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: '1', WEBKIT_FORCE_SANDBOX: '0', SNAP: 'x', SNAP_NAME: 'x', SNAP_REVISION: '1' } : {}
  const start = (stdio) => spawn(program, { env: { ...process.env, ...against, BLATTWERK_HOME: home, BLATTWERK_OFFLINE: '1', BLATTWERK_TRASH: join(home, 'Trash'), BLATTWERK_SCRIPT: join(home, 'page.js') }, stdio })
  let app, said = ''
  const seen = {}, downloads = join(home, 'Downloads'), after = tex('Nach dem Öffnen'), on = {
    old: () => { seen.old = readdirSync(downloads).length },
    files: async () => { await until(() => existsSync(join(downloads, 'Balkon.pdf')) && existsSync(join(downloads, 'Balkon.zip'))); const mine = (await JSZip.loadAsync(readFileSync(join(downloads, 'Balkon.zip')))).files, text = () => readFileSync(join(project, 'sources.bib'), 'utf8'); await until(() => text().includes('muster2024')); const bib = text(); seen.taken = [/Das \{Beet\}[^]*muster2024/.test(bib), await Object.values(mine).find((f) => f.name.endsWith('sources.bib')).async('string') === bib]; seen.files = Object.fromEntries(readdirSync(downloads).map((f) => [f, readFileSync(join(downloads, f)).toString('latin1', 0, 4)])); writeFileSync(join(project, 'gesucht.txt'), 'x') },
    dismissed: () => { seen.dismissed = true },
    lock: () => { if (seen.closed) rmSync(join(home, 'pick.json')); shut(join(home, 'Ziel/Balkon'), true) },
    unlock: async () => {
      // Only a page that is still there can say this: once after closing, once after quitting.
      seen.held = (seen.held ?? 0) + 1; shut(join(home, 'Ziel/Balkon'), false)
      if (seen.held === 2) return
      seen.closed = await until(() => existsSync(join(own, 'window.json'))); if (!MAC) await until(() => app.exitCode !== null); await new Promise((ok) => setTimeout(ok, 500))
      seen.last = readFileSync(join(home, 'Ziel/Balkon/main.tex'), 'utf8'); seen.stays = app.exitCode === null; seen.code = app.exitCode
      writeFileSync(join(home, 'page.js'), inPage(again, { more: MORE, text: after }))
      // On the Mac the app stays in the Dock, and a click there opens the window again. Elsewhere it has ended with its window and is started again; one more start only brings it forward.
      if (MAC) spawn('/usr/bin/open', [bundle])
      else run()
    },
    second: async () => {
      if (!MAC) { seen.second = await new Promise((ok) => start('ignore').on('exit', ok)); seen.front = await until(() => !existsSync(join(own, 'front'))) }
      writeFileSync(join(home, 'Ziel/Balkon/los.txt'), 'los')
    },
    // Just what the Dock does, and logging out. Elsewhere the page asks for the same as the menu.
    quit: () => { if (MAC) spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${app.pid}).terminate`]) },
    outside: () => writeFileSync(join(project, 'sources.bib'), '% leer\n@book{kraut, title = {Das {Kraut}}}\n'),
    moved: () => { seen.moved = existsSync(join(home, 'Ziel/Balkon/main.tex')) && !existsSync(project) && readdirSync(join(home, 'Trash')).length === 1; writeFileSync(join(home, 'pick.json'), JSON.stringify({ folder: join(home, 'Uni/Fremd') })) },
  }
  let over; const ended = new Promise((ok) => { over = ok })
  const run = () => {
    const mine = app = start(['ignore', 'pipe', 'inherit'])
    mine.stdout.on('data', (d) => { const old = said.split('\n').length - 1; said += d; for (const l of said.split('\n').slice(old, -1)) on[JSON.parse(l).at]?.() })
    // Elsewhere the first of two starts ends in the middle, and that is right if everything before it was.
    mine.on('exit', (code) => { if (MAC || seen.held === 2 || code !== 0 || !said.includes('{"at":"end"')) over(code) })
  }
  run()
  const late = setTimeout(() => { over('too late'); app.kill('SIGKILL') }, 90_000 * MORE), code = await ended; clearTimeout(late)
  const got = said.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.at === 'end' || x.at === 'error')
  console.log(got, seen, said.match(/(?<=^{"at":")\w+/gm)?.join(' '))
  assert.equal(got?.at, 'end'); assert.equal(code, 0, 'It did not end by itself.')
  assert.match(got.shown, /Anfang/); assert.deepEqual([got.state, got.pdf, got.sync], ['done', '%PDF-', ['main.tex']])
  assert.deepEqual([got.wrong.kind, got.wrong.line, got.wrong.arg], ['undefined', 3, '\\gibtesnicht']); assert.deepEqual([got.went, got.wrong.spot], [['done', true, true], { at: 6, text: '\\gibtesnicht' }])
  assert.ok(!/OFFEN|STRENG/.test(got.evil.notes)); assert.ok(!existsSync(escaped), 'A document wrote outside of its folder.')
  assert.deepEqual(new Set(got.refused), new Set(['no'])); assert.deepEqual(got.broken, [])
  assert.deepEqual(got.dressed, Array(3).fill([true, true, true, true]), 'Changing the interface lost something.'); assert.equal(got.finders, 1)
  assert.ok(got.before, 'The state before formatting is not there.'); assert.deepEqual(got.comment, [true, true, 'eins', 'eins', true, 'eins']); assert.deepEqual(got.offline, [{ problem: 'offline' }, 'none', 'offline'])
  assert.ok(got.watched); assert.deepEqual(got.cites, { state: 'done', notes: [] }); assert.ok(seen.moved, 'It was not moved.'); assert.deepEqual(readdirSync(join(home, 'Documents/Blattwerk')), ['Größe_ neu'])
  assert.equal(seen.old, 0, 'An older PDF was saved without a yes.'); assert.deepEqual(seen.files, { 'Balkon.pdf': '%PDF', 'Balkon.zip': 'PK\x03\x04' }); assert.deepEqual(seen.taken, [true, true], 'The source from the library is not where it belongs.'); assert.ok(got.gesture, 'The menu could not open a file window.')
  assert.ok(seen.dismissed, 'There was no dialog.'); assert.equal(seen.held, 2, 'It closed or ended although not everything was saved.'); assert.ok(seen.closed); assert.equal(seen.stays, MAC, 'Only on the Mac the app stays when its window is closed.'); if (!MAC) assert.deepEqual([seen.code, seen.second, seen.front], [0, 0, true], 'A second start does not bring the first one forward.');
  assert.equal(said.includes('{"at":"shielded"}'), process.platform === 'linux'); assert.equal(seen.last, texts.last, 'What was typed last is lost.')
  assert.equal(readFileSync(join(home, 'Ziel/Balkon/main.tex'), 'utf8'), after, 'What was typed before quitting is lost.')
  assert.equal(readFileSync(join(home, 'Uni/Fremd/main.tex'), 'utf8'), tex('Fremd')); assert.equal(readFileSync(join(home, 'Ziel/Balkon/sources.bib'), 'utf8'), '% leer\n@book{kraut, title = {Das {Beet}}}\n\n@book{muster2024,\n  author = {Muster, Mia},\n  title = {Balkon},\n  year = {2024}\n}\n')
  assert.deepEqual(old.map((f) => readFileSync(f, 'utf8')), old, 'The files of an earlier app were touched.')
  assert.deepEqual(readdirSync(own).filter((f) => /-damaged-\d+\./.test(f)).map((f) => [f.split('-')[0], readFileSync(join(own, f), 'utf8')]).sort(), Object.entries(BROKEN).sort(), 'A broken file was not put aside.')
  await hard()
  await fromZotero()
  await collections()
  await shared()
  console.log('the app: all fine')
} finally { try { shut(join(home, 'Ziel/Balkon'), false) } catch { /* not moved yet */ } try { rmSync(home, { recursive: true, force: true, maxRetries: 5 }) } catch (e) { console.warn(`${home} could not be removed: ${e.code}`) } }
