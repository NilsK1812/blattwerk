import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, screen, session, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron'
import { promises as fs, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, extname, isAbsolute, join, normalize } from 'node:path'
import { Disk, putWhole } from './disk'
import { EXE, MAC, setLog, setWall, WIN } from './wall'
import { fit } from '../src/names'
import { Tex } from './tex'
import { format } from './format'
import { Grammar } from './grammar'
import { isLang } from '../src/latex/prose'
import { goodStyle } from '../src/latex/format'
import { goodTitle, goodVersion, History } from './history'
import { lookup } from './lookup'
import { readId } from '../src/latex/lookup'
import type { Prefs } from '../src/store'
import type { Patch } from '../src/sync'

// For tests: everything the app reads and writes then lies in this folder instead of the home folder.
const TEST = process.env.BLATTWERK_HOME && isAbsolute(process.env.BLATTWERK_HOME) ? process.env.BLATTWERK_HOME : null
app.setName('Blattwerk')
/** Where each system wants settings and things that can be made again. */
const [KEPT, AGAIN] = MAC ? ['Library/Application Support', 'Library/Caches'] : WIN ? ['AppData/Roaming', 'AppData/Local'] : ['.config', '.cache']
const OWN = TEST ? join(TEST, KEPT, 'Blattwerk') : join(app.getPath('appData'), 'Blattwerk')
const ROOT = TEST ? join(TEST, 'Documents/Blattwerk') : join(app.getPath('documents'), 'Blattwerk')
/** What can be made again at any time lies here: the copies LaTeX works on, downloaded packages and the last PDFs. */
const CACHE = join(TEST ? join(TEST, AGAIN) : (WIN ? process.env.LOCALAPPDATA : MAC ? '' : process.env.XDG_CACHE_HOME) || join(app.getPath('home'), AGAIN), 'Blattwerk')
const DOWNLOADS = TEST ? join(TEST, 'Downloads') : app.getPath('downloads')
app.setPath('userData', OWN)
if (TEST && process.env.BLATTWERK_LOG) setLog(process.env.BLATTWERK_LOG)
if (WIN) app.setAppUserModelId('local.blattwerk.app')
/** The packed AppImage adds this switch by itself where the system does not let Chromium build its sandbox. Blattwerk never runs without it. */
const BARE = app.commandLine.hasSwitch('no-sandbox') || !!process.env.ELECTRON_DISABLE_SANDBOX

const HOST = 'app://blattwerk/'
const DIST = join(__dirname, '../dist')
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' }
const RULES = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])

let win: BrowserWindow | null = null
let prefs: Partial<Prefs> = {}
const tell = (channel: string, ...args: unknown[]) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args) }
/** Counts as a click in the page, because only a click may open a file window. */
const command = (name: string) => { void win?.webContents.executeJavaScript(`dispatchEvent(new CustomEvent('menu-command', { detail: ${JSON.stringify(name)} }))`, true).catch(() => {}) }
const VENDOR = join(__dirname, '../electron/vendor'), TOOLS = join(process.resourcesPath, 'tex')
const BIN = app.isPackaged ? join(TOOLS, 'bin') : join(VENDOR, `${process.platform}-${process.arch}`)
const tex = new Tex({ bin: BIN, ...(app.isPackaged ? { packages: join(TOOLS, 'packages'), support: join(TOOLS, 'support') } : { packages: join(VENDOR, 'packages'), support: join(__dirname, '../electron/support') }), work: CACHE, hide: TEST ?? app.getPath('home'), offline: !!TEST && !!process.env.BLATTWERK_OFFLINE }, (id, step) => tell('step', id, step))
const grammar = new Grammar({ dir: join(WIN ? CACHE : OWN, 'Grammar'), bridge: app.isPackaged ? join(process.resourcesPath, 'grammar') : join(__dirname, '../electron/grammar/classes'), offline: !!TEST && !!process.env.BLATTWERK_OFFLINE, bad: TEST ? process.env.BLATTWERK_GRAMMAR_BAD : undefined, room: TEST ? Number(process.env.BLATTWERK_GRAMMAR_MB) || undefined : undefined }, (s) => tell('grammar', s))
setWall(BIN, async (why) => {
  // Like the window for folders, this one can not be used by a test.
  if (TEST) return !!(await picked())?.open
  const text = {
    type: 'warning' as const, cancelId: 0, defaultId: 0, noLink: true, buttons: [say('Do not run them', 'Nicht ausführen'), say('Go on without protection', 'Ohne Schutz weitermachen')],
    message: say('This computer can’t shield LaTeX.', 'Dieser Computer kann LaTeX nicht abschotten.'),
    detail: `${say('Usually LaTeX, the bibliography, formatting and the grammar check run shielded: a document can then neither read your files nor start other programs. That does not work here.', 'Normalerweise laufen LaTeX, Literaturverzeichnis, Formatierung und Grammatikprüfung abgeschottet: Ein Dokument kann dann weder deine Dateien lesen noch andere Programme starten. Das geht hier nicht.')} ${WIN ? '' : say('It needs Linux 5.13 or newer with Landlock.', 'Nötig ist Linux 5.13 oder neuer mit Landlock.')}\n\n${say('Without protection, only open documents you trust completely. Your answer counts until you quit Blattwerk.', 'Öffne ohne Schutz nur Dokumente, denen du völlig vertraust. Deine Antwort gilt, bis du Blattwerk beendest.')}\n\n${why.slice(-300)}`,
  }
  return (await (win ? dialog.showMessageBox(win, text) : dialog.showMessageBox(text))).response === 1
}, !!TEST && !!process.env.BLATTWERK_NO_WALL)
/** Tests must not fill the person's Trash, so they can name a folder in its place. */
const trash = async (path: string) => { if (TEST && process.env.BLATTWERK_TRASH) await fs.rename(path, join(process.env.BLATTWERK_TRASH, `${Date.now()}-${basename(path)}`)); else await shell.trashItem(path) }
const disk = new Disk(ROOT, OWN, TEST ?? app.getPath('home'), trash, () => tell('change'), join(BIN, `wall${EXE}`))
/** Earlier states of the projects, kept outside of their folders. Tests may ask for them more often. */
const EVERY = 5 * 60_000
const history = new History(join(OWN, 'History'), (id) => disk.data.projects.find((p) => p.id === id), (TEST && Number(process.env.BLATTWERK_HISTORY_MS)) || EVERY)
/** Runs something that may change the projects and tells the history about it. */
const noted = async <T,>(run: () => Promise<T>) => { const before = disk.data; try { return await run() } finally { history.changed(before, disk.data) } }
const de = () => prefs.lang === 'de'
/** `other`: the German word outside of the Mac. */
const say = (en: string, german: string, other = german) => (!de() ? en : MAC ? german : other)

// ---- Settings
const SETTINGS = join(OWN, 'settings.json'), PLACE = join(OWN, 'window.json')
function takePrefs(p: unknown) {
  const x = (p ?? {}) as Record<string, unknown>, text = (v: unknown) => typeof v === 'string' && v.length < 500
  prefs = {
    ...(x.lang === 'de' || x.lang === 'en' ? { lang: x.lang } : {}), ...(x.theme === 'light' || x.theme === 'dark' || x.theme === 'system' ? { theme: x.theme } : {}),
    ...(typeof x.banner === 'boolean' ? { banner: x.banner } : {}), ...(text(x.name) ? { name: x.name as string } : {}), ...(text(x.mail) ? { mail: x.mail as string } : {}),
  }
  nativeTheme.themeSource = prefs.theme ?? 'dark'
}

// ---- One window
const outside = (url: string) => { if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url) }
function openWindow() {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return }
  let at: Partial<Electron.Rectangle> = {}
  try {
    const r = JSON.parse(readFileSync(PLACE, 'utf8')) as Electron.Rectangle, a = screen.getDisplayMatching(r).workArea
    if ([r.x, r.y, r.width, r.height].every(Number.isFinite) && r.x < a.x + a.width - 80 && r.x + r.width > a.x + 80 && r.y >= a.y - 5 && r.y < a.y + a.height - 40) at = r
  } catch { /* first start */ }
  const w = win = new BrowserWindow({
    width: 1360, height: 880, ...at, minWidth: 480, minHeight: 400, show: false, title: 'Blattwerk', backgroundColor: '#1b222c', ...(process.platform === 'linux' ? { icon: app.isPackaged ? join(process.resourcesPath, 'icon.png') : join(__dirname, '../electron/assets/icon.png') } : {}),
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, devTools: !app.isPackaged, spellcheck: MAC },
  })
  w.once('ready-to-show', () => (TEST ? w.showInactive() : w.show()))
  w.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' } })
  w.webContents.on('will-navigate', (e) => { if (!e.url.startsWith(HOST)) { e.preventDefault(); outside(e.url) } })
  w.webContents.on('will-attach-webview', (e) => e.preventDefault())
  w.webContents.on('render-process-gone', (_, d) => { if (d.reason !== 'clean-exit' && !w.isDestroyed()) w.webContents.reload() })
  w.webContents.on('did-navigate-in-page', buildMenu)
  w.webContents.on('context-menu', (_, p) => {
    const items: MenuItemConstructorOptions[] = p.dictionarySuggestions.map((word) => ({ label: word, click: () => w.webContents.replaceMisspelling(word) }))
    if (items.length) items.push({ type: 'separator' })
    if (p.isEditable) items.push({ role: 'cut', label: say('Cut', 'Ausschneiden'), enabled: p.editFlags.canCut })
    if (p.isEditable || p.selectionText) items.push({ role: 'copy', label: say('Copy', 'Kopieren'), enabled: p.editFlags.canCopy })
    if (p.isEditable) items.push({ role: 'paste', label: say('Paste', 'Einsetzen', 'Einfügen'), enabled: p.editFlags.canPaste })
    if (items.length) Menu.buildFromTemplate(items).popup({ window: w })
  })
  w.on('focus', () => tell('change'))
  w.on('close', (e) => {
    if (closing === 'ready') { try { writeFileSync(PLACE, JSON.stringify(w.getNormalBounds())) } catch { /* the place is then simply not remembered */ } return }
    e.preventDefault()
    if (!closing) void finish(w)
  })
  w.on('closed', () => { win = null; void grammar.end(); closing = ''; buildMenu() })
  void w.loadURL(`${HOST}index.html`)
}

// ---- Closing only after everything is stored
let closing: '' | 'asking' | 'ready' = ''
let quitting = false
async function finish(w: BrowserWindow) {
  closing = 'asking'
  disk.stop()
  const done = await new Promise<boolean>((r) => {
    const late = setTimeout(() => { ipcMain.removeAllListeners('flushed'); r(false) }, 15000)
    ipcMain.once('flushed', (e, ok) => { clearTimeout(late); r(e.sender === w.webContents && ok === true) })
    w.webContents.send('flush')
  })
  if (!done && !w.isDestroyed()) {
    const { response } = await dialog.showMessageBox(w, {
      type: 'warning', cancelId: 0, defaultId: 0, buttons: [say('Go back', 'Zurück'), say('Close anyway', 'Trotzdem schließen')],
      message: say('Not everything is saved yet.', 'Es ist noch nicht alles gespeichert.'),
      detail: say('If you close now, the latest changes are lost.', 'Wenn du jetzt schließt, gehen die letzten Änderungen verloren.'),
    })
    if (response === 0) { closing = ''; quitting = false; return }
  }
  // The last state of every project that was worked on. A slow disk does not keep the window open forever.
  await Promise.race([history.flush(), new Promise((r) => setTimeout(r, 10_000))])
  closing = 'ready'
  if (!w.isDestroyed()) w.close()
  if (quitting) app.quit()
}

// ---- Menu bar
/** Whether the open file is one that can be formatted. Only the page knows which file is open. */
let formattable = false
function buildMenu() {
  const hash = /#\/project\/([^/]+)/.exec(win?.webContents.getURL() ?? ''), id = hash ? decodeURIComponent(hash[1]) : ''
  const go = (label: string, name: string, accelerator?: string, enabled = true): MenuItemConstructorOptions => ({ id: name, label, accelerator, enabled, click: () => { if (win) command(name); else openWindow() } })
  const line: MenuItemConstructorOptions = { type: 'separator' }, inside = !!id
  const about: MenuItemConstructorOptions = { role: 'about', label: say('About Blattwerk', 'Über Blattwerk') }, settings = go(say('Settings…', 'Einstellungen…'), 'settings', 'CmdOrCtrl+,')
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(MAC ? [{ label: 'Blattwerk', submenu: [
      about, line, settings, line,
      { role: 'services', label: say('Services', 'Dienste') }, line,
      { role: 'hide', label: say('Hide Blattwerk', 'Blattwerk ausblenden') }, { role: 'hideOthers', label: say('Hide Others', 'Andere ausblenden') }, { role: 'unhide', label: say('Show All', 'Alle einblenden') }, line,
      { role: 'quit', label: say('Quit Blattwerk', 'Blattwerk beenden') },
    ] } as MenuItemConstructorOptions] : []),
    { label: say('File', 'Ablage', 'Datei'), submenu: [
      go(say('New Project…', 'Neues Projekt…'), 'new', 'CmdOrCtrl+N'), go(say('New File…', 'Neue Datei…'), 'newFile', 'Shift+CmdOrCtrl+N', inside), go(say('Upload Files…', 'Dateien hochladen…'), 'upload', 'CmdOrCtrl+O', inside), go(say('Version History…', 'Versionsverlauf…'), 'history', undefined, inside), line,
      go(say('Open Folder…', 'Ordner öffnen…'), 'openFolder', 'Shift+CmdOrCtrl+O'), go(say('Move Project…', 'Projekt verschieben…'), 'move', undefined, inside), line,
      go(say('Export Backup…', 'Backup exportieren…'), 'export'), go(say('Import Backup…', 'Backup importieren…'), 'restore'), line,
      go(say('Save as PDF…', 'Als PDF sichern…'), 'pdf', 'CmdOrCtrl+P', inside), go(say('Save as .zip…', 'Als .zip sichern…'), 'zip', undefined, inside), line,
      { id: 'finder', label: WIN ? say('Show in File Explorer', 'Im Explorer zeigen') : MAC ? say('Show in Finder', 'Im Finder zeigen') : say('Show in File Manager', 'Im Dateimanager zeigen'), accelerator: 'Shift+CmdOrCtrl+R', click: () => { if (id) reveal(id); else void disk.where().then((x) => shell.openPath(x.dir)) } }, line,
      // Elsewhere the app ends with its only window.
      ...(MAC ? [{ role: 'close', label: say('Close Window', 'Fenster schließen') } as MenuItemConstructorOptions] : [settings, line, { role: 'quit', label: say('Exit', 'Beenden') } as MenuItemConstructorOptions]),
    ] },
    { label: say('Edit', 'Bearbeiten'), submenu: [
      go(say('Undo', 'Widerrufen', 'Rückgängig'), 'undo', 'CmdOrCtrl+Z'), go(say('Redo', 'Wiederholen'), 'redo', 'Shift+CmdOrCtrl+Z'), line,
      { role: 'cut', label: say('Cut', 'Ausschneiden') }, { role: 'copy', label: say('Copy', 'Kopieren') }, { role: 'paste', label: say('Paste', 'Einsetzen', 'Einfügen') }, { role: 'selectAll', label: say('Select All', 'Alles auswählen') }, line,
      go(say('Find and Replace…', 'Suchen und ersetzen…'), 'find', 'CmdOrCtrl+F', inside), go(say('Search All Files…', 'Alle Dateien durchsuchen…'), 'searchAll', 'Shift+CmdOrCtrl+F', inside), line,
      go(say('Add Source by DOI or ISBN…', 'Quelle per DOI oder ISBN hinzufügen…'), 'lookup', undefined, inside || /#\/library/.test(win?.webContents.getURL() ?? '')), go(say('Count Words…', 'Wörter zählen…'), 'words', undefined, inside), go(say('Grammar Check', 'Grammatikprüfung'), 'grammar', undefined, inside),
    ] },
    { label: 'Format', submenu: [go(say('Format Code', 'Code formatieren'), 'format', 'Shift+CmdOrCtrl+I', inside && formattable)] },
    { label: say('View', 'Darstellung', 'Ansicht'), submenu: [
      go(say('Create PDF', 'PDF erstellen'), 'compile', 'CmdOrCtrl+S', inside), go(say('Stop', 'Abbrechen'), 'cancel', undefined, inside), line,
      go(say('Show PDF', 'PDF zeigen'), 'real', undefined, inside), go(say('Show Quick Preview', 'Schnelle Vorschau zeigen'), 'quick', undefined, inside), line,
      { role: 'resetZoom', label: say('Actual Size', 'Originalgröße') }, { role: 'zoomIn', label: say('Zoom In', 'Vergrößern') }, { role: 'zoomOut', label: say('Zoom Out', 'Verkleinern') }, line,
      { role: 'togglefullscreen', label: say('Toggle Full Screen', 'Vollbild ein/aus') }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' } as MenuItemConstructorOptions]),
    ] },
    { label: say('Window', 'Fenster'), role: 'window', submenu: [
      { role: 'minimize', label: say('Minimize', 'Im Dock ablegen', 'Minimieren') }, ...(MAC ? [{ role: 'zoom', label: say('Zoom', 'Zoomen') }, line, { role: 'front', label: say('Bring All to Front', 'Alle nach vorne bringen') }] as MenuItemConstructorOptions[] : []),
    ] },
    { label: say('Help', 'Hilfe'), role: 'help', submenu: [go(say('How It Works', 'So funktioniert es'), 'help'), { label: say('Licenses', 'Lizenzen'), click: () => { void shell.openPath(app.isPackaged ? join(process.resourcesPath, 'licenses') : join(__dirname, '../electron/licenses')) } }, ...(MAC ? [] : [line, about])] },
  ]))
}

// ---- What the page may ask for
const mine = (e: IpcMainInvokeEvent) => !!win && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame && !!e.senderFrame?.url.startsWith(HOST)
const answer = (name: string, run: (arg: never) => unknown) => ipcMain.handle(name, (e, arg) => { if (!mine(e)) throw new Error('refused'); return run(arg as never) })
let loaded: ReturnType<Disk['load']> | null = null
answer('load', async () => {
  // The projects are read once. A window that opens again gets what is known by then.
  const { problem } = await (loaded ??= disk.load()), now = problem ? await disk.scan() : { problem }
  if (!problem) void tex.tidy(disk.data.projects.map((p) => p.id))
  return { data: disk.data, prefs, problem: now.problem }
})
answer('scan', () => noted(() => disk.scan()))
answer('save', (patch: Patch) => noted(() => disk.save(patch, spots)))
answer('prefs', async (p: unknown) => { takePrefs(p); buildMenu(); await putWhole(SETTINGS, JSON.stringify(prefs, null, 1)) })

// ---- Folders the person has chosen. Only this file opens the window for it; the page gets a key and can never name a folder itself.
const spots = new Map<string, string>()
const picked = () => fs.readFile(join(TEST!, 'pick.json'), 'utf8').then(JSON.parse).catch(() => null) as Promise<{ folder?: string; big?: boolean; open?: boolean } | null>
async function ask(w: BrowserWindow, what: 'project' | 'place') {
  // The window of the system can not be used by a test. Then a file in the test folder says what the person chooses.
  if (TEST) { const x = await picked(); return { dir: x?.folder, big: x?.big } }
  const text = what === 'place' ? say('Choose the folder the project folder is put into.', 'Wähle den Ordner, in den der Projektordner kommt.') : say('Choose the folder with your LaTeX files.', 'Wähle den Ordner mit deinen LaTeX-Dateien.')
  const { filePaths } = await dialog.showOpenDialog(w, {
    properties: what === 'place' ? ['openDirectory', 'createDirectory'] : ['openDirectory'], buttonLabel: what === 'place' ? say('Choose', 'Auswählen') : say('Open', 'Öffnen'),
    // The Mac shows one, the other systems the other.
    message: text, title: text,
  })
  return { dir: filePaths[0] as string | undefined, big: undefined }
}
let choosing = false
answer('pick', async (x: unknown) => {
  const { what, id } = (x ?? {}) as { what?: unknown; id?: unknown }, w = win
  if (!w || choosing || (what !== 'project' && what !== 'place')) throw new Error('bad request')
  choosing = true
  try {
    const got = await ask(w, what), dir = got.dir && await fs.realpath(got.dir).catch(() => got.dir!)
    if (!dir) return null
    const label = disk.label(dir), no = await disk.refuse(dir, what, typeof id === 'string' ? id : undefined)
    // A folder that is in the list already is simply opened.
    if (no && !(no === 'taken' && !id)) return { label, no }
    if (what === 'project' && !no && await disk.big(dir)) {
      const go = got.big ?? (TEST ? false : (await dialog.showMessageBox(w, {
        type: 'warning', cancelId: 0, defaultId: 0, buttons: [say('Cancel', 'Abbrechen'), say('Open anyway', 'Trotzdem öffnen')],
        message: say('This folder is very large.', 'Dieser Ordner ist sehr groß.'),
        detail: say('Blattwerk reads all files in it and can get slow. A folder with only one document is better.', 'Blattwerk liest alle Dateien darin und kann langsam werden. Besser ist ein Ordner mit nur einem Dokument.'),
      })).response === 1)
      if (!go) return null
    }
    const into = randomUUID()
    spots.set(into, dir)
    return { into, label }
  } finally { choosing = false }
})
const placeOf = (x: unknown) => { const { id, into } = (x ?? {}) as { id?: unknown; into?: unknown }, dir = typeof into === 'string' ? spots.get(into) : undefined; if (!dir) throw new Error('bad request'); return { id, dir } }
const placed = (x: unknown) => { const { dir } = placeOf(x); return { id: whose(x).id, dir } }
answer('where', async () => { const { dir, own, away } = await disk.where(); return { label: disk.label(dir), own, away } })
answer('setBase', (x: unknown) => noted(() => disk.setBase((x as { into?: unknown } | null)?.into === null ? null : placeOf(x).dir)))
answer('openFolder', (x: unknown) => noted(() => disk.open(placeOf(x).dir)))
answer('locate', (x: unknown) => { const { id, dir } = placed(x); return noted(() => disk.locate(id, dir)) })
answer('move', (x: unknown) => { const { id, dir } = placed(x); return noted(() => disk.move(id, dir, (done) => tell('moving', done))) })
answer('stopMove', () => disk.stop())
answer('leave', (x: unknown) => { const ids = (x as { ids?: unknown } | null)?.ids; if (!Array.isArray(ids)) throw new Error('bad request'); return noted(() => disk.leave(ids.map((id) => whose({ id }).id))) })
const reveal = (id: string) => { const f = disk.folderOf(id); if (f) shell.showItemInFolder(f); return !!f }
answer('reveal', (x: unknown) => reveal(whose(x).id))

// ---- Real PDFs. A project is named by its id and a main file by its name; both have to be known to the app.
const asked = (x: unknown) => {
  const { id, main } = (x ?? {}) as { id?: unknown; main?: unknown }, p = disk.data.projects.find((q) => q.id === id)
  if (!p || !p.files.some((f) => f.name === main && f.data === undefined && /\.tex$/i.test(f.name))) throw new Error('bad request')
  return { p, main: main as string }
}
answer('compile', (x: unknown) => { const { p, main } = asked(x); return tex.compile(p.id, p.files, disk.data.library, main) })
answer('format', (x: unknown) => {
  const { text, style } = (x ?? {}) as { text?: unknown; style?: unknown }
  if (typeof text !== 'string' || !goodStyle(style)) throw new Error('bad request')
  return format(BIN, text, style, (TEST && Number(process.env.BLATTWERK_FORMAT_MS)) || 0)
})
answer('formattable', (on: unknown) => { formattable = on === true; const item = Menu.getApplicationMenu()?.getMenuItemById('format'); if (item) item.enabled = formattable })
// ---- The grammar check. The page can start and stop the download, but names no address, no file and no version.
answer('grammarState', () => grammar.state())
answer('setupGrammar', () => { void grammar.setup() })
answer('stopSetup', () => grammar.stop())
answer('removeGrammar', () => grammar.remove())
answer('restGrammar', () => grammar.end())
answer('checkText', (x: unknown) => {
  const { lang, text, keep } = (x ?? {}) as { lang?: unknown; text?: unknown; keep?: unknown }
  if (!isLang(lang) || !Array.isArray(keep) || keep.length > 5 || !keep.every(isLang) || typeof text !== 'string' || text.length > 20_000) throw new Error('bad request')
  return grammar.check(lang, text, keep)
})
answer('cancel', () => tex.cancel())
answer('lastPdf', (x: unknown) => { const { p, main } = asked(x); return tex.last(p.id, p.files, disk.data.library, main) })
answer('savePdf', async (x: unknown) => {
  const { id, old } = (x ?? {}) as { id?: unknown; old?: unknown }, p = disk.data.projects.find((q) => q.id === id), w = win
  const pdf = p && await tex.pdf(p.id)
  if (!p || !w) return
  if (!pdf) { dialog.showErrorBox(say('There is no PDF yet.', 'Es gibt noch kein PDF.'), say('LaTeX found a mistake in the document. It is shown under “Notes”.', 'LaTeX hat im Dokument einen Fehler gefunden. Er steht unter „Hinweise“.')); return }
  if (old === true) {
    const { response } = await dialog.showMessageBox(w, {
      type: 'warning', cancelId: 0, defaultId: 0, buttons: [say('Cancel', 'Abbrechen'), say('Save the older PDF', 'Älteres PDF sichern')],
      message: say('This text could not be turned into a PDF.', 'Aus dem jetzigen Text ließ sich kein PDF erstellen.'),
      detail: say('The last PDF that worked is older than your text.', 'Das letzte funktionierende PDF ist älter als dein Text.'),
    })
    if (response === 0) return
  }
  const name = fit(`${p.title.replace(/[/:\\\0-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 100) || 'Blattwerk'}.pdf`)
  const to = TEST ? join(DOWNLOADS, name) : (await dialog.showSaveDialog(w, { defaultPath: join(DOWNLOADS, name), filters: [{ name: 'PDF', extensions: ['pdf'] }] })).filePath
  if (to) try { await putWhole(to, pdf) } catch { dialog.showErrorBox(say('The PDF could not be saved.', 'Das PDF konnte nicht gesichert werden.'), to) }
})

// ---- Earlier versions. The window names a project, a version and files, never a place on the disk.
const whose = (x: unknown) => {
  const { id, version, name, names, why } = (x ?? {}) as Record<string, unknown>
  if (!disk.data.projects.some((p) => p.id === id)) throw new Error('bad request')
  return { id: id as string, version, name, names, why }
}
const which = (x: unknown) => { const w = whose(x); if (!goodVersion(w.version)) throw new Error('bad request'); return { ...w, version: w.version } }
answer('versions', (x: unknown) => history.list(whose(x).id))
answer('versionFiles', (x: unknown) => {
  const { id, version, names } = which(x)
  if (names !== undefined && !(Array.isArray(names) && names.every((n) => typeof n === 'string'))) throw new Error('bad request')
  return history.files(id, version, names as string[] | undefined)
})
answer('addVersion', (x: unknown) => { const { id, name, why } = whose(x); if (name !== null && !goodTitle(name)) throw new Error('bad request'); return history.add(id, name === null ? null : name.trim(), why === 'format' ? 'format' : 'before') })
answer('nameVersion', (x: unknown) => { const { id, version, name } = which(x); if (!goodTitle(name)) throw new Error('bad request'); return history.rename(id, version, name.trim()) })
answer('dropVersion', (x: unknown) => { const { id, version } = which(x); return history.remove(id, version) })

// ---- Sources by number. What the window sends is checked again here, so nothing but a real DOI or ISBN can go out.
let asking = false
answer('lookup', async (x: unknown) => {
  const value = (x as { value?: unknown } | null)?.value, id = typeof value === 'string' && value.length <= 400 ? readId(value) : null
  if (!id || asking) throw new Error('bad request')
  if (TEST && process.env.BLATTWERK_OFFLINE) return { problem: 'offline' as const }
  asking = true
  try { return await lookup(id) } finally { asking = false }
})

// ---- Start
if (BARE) void app.whenReady().then(() => {
  const de = app.getPreferredSystemLanguages()[0]?.startsWith('de'), title = de ? 'Blattwerk startet nicht ohne seinen Schutz.' : 'Blattwerk does not start without its protection.'
  const text = de ? 'Dieses System lässt den Sandkasten von Chromium nicht zu, oder er wurde abgeschaltet. Unter Ubuntu ab 24.04 hilft das .deb-Paket: Es meldet Blattwerk beim System an. Die AppImage-Datei kann das nicht.' : 'This system does not allow the sandbox of Chromium, or it was switched off. On Ubuntu 24.04 and newer, use the .deb package: it registers Blattwerk with the system. The AppImage can not do that.'
  console.error(`${title}\n${text}`)
  if (!TEST) dialog.showErrorBox(title, text)
  app.exit(1)
})
else if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => openWindow())
  app.on('activate', () => { if (app.isReady()) openWindow() })
  app.on('before-quit', () => { quitting = true })
  // As usual on the Mac, the app stays in the Dock when its window is closed. Elsewhere it ends.
  app.on('window-all-closed', () => { if (!MAC) app.quit() })
  app.on('will-quit', () => { tex.cancel(); grammar.stop(); void grammar.end(); disk.close() })
  app.on('web-contents-created', (_, c) => { c.on('will-redirect', (e) => { if (!e.url.startsWith(HOST)) e.preventDefault() }) })
  void app.whenReady().then(async () => {
    protocol.handle('app', async (r) => {
      const u = new URL(r.url), path = normalize(decodeURIComponent(u.pathname))
      if (u.host !== 'blattwerk' || path.includes('..')) return new Response(null, { status: 404 })
      try { return new Response(new Uint8Array(await fs.readFile(join(DIST, path))), { headers: { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'content-security-policy': RULES, 'x-content-type-options': 'nosniff' } }) } catch { return new Response(null, { status: 404 }) }
    })
    const s = session.defaultSession
    s.setPermissionRequestHandler((_, what, ok) => ok(what === 'clipboard-sanitized-write'))
    s.setPermissionCheckHandler((_, what) => what === 'clipboard-sanitized-write')
    s.on('will-download', (_, item) => { const to = join(DOWNLOADS, item.getFilename()); if (TEST) item.setSavePath(to); else item.setSaveDialogOptions({ defaultPath: to }) })
    takePrefs(await fs.readFile(SETTINGS, 'utf8').then(JSON.parse).catch(() => ({ lang: app.getPreferredSystemLanguages()[0]?.startsWith('de') ? 'de' : 'en' })))
    app.setAboutPanelOptions({ applicationName: 'Blattwerk', applicationVersion: app.getVersion(), copyright: say('Your LaTeX writing space', 'Dein Platz für LaTeX-Texte') })
    buildMenu()
    openWindow()
  })
}
