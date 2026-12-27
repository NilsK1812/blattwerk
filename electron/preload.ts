/** The only door between the page and the computer: these few calls, nothing else. */
import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from '../src/mac'
import type { GrammarState } from '../src/mac'
import type { Step } from '../src/tex'

const bridge: Bridge = {
  load: () => ipcRenderer.invoke('load'),
  scan: () => ipcRenderer.invoke('scan'),
  save: (patch) => ipcRenderer.invoke('save', patch),
  prefs: (prefs) => ipcRenderer.invoke('prefs', prefs),
  compile: (id, main) => ipcRenderer.invoke('compile', { id, main }),
  format: (text, style) => ipcRenderer.invoke('format', { text, style }),
  formattable: (on) => ipcRenderer.invoke('formattable', on),
  grammarState: () => ipcRenderer.invoke('grammarState'),
  setupGrammar: () => ipcRenderer.invoke('setupGrammar'),
  stopSetup: () => ipcRenderer.invoke('stopSetup'),
  removeGrammar: () => ipcRenderer.invoke('removeGrammar'),
  restGrammar: () => ipcRenderer.invoke('restGrammar'),
  checkText: (lang, text, keep) => ipcRenderer.invoke('checkText', { lang, text, keep }),
  onGrammar: (run) => { const f = (_: unknown, s: GrammarState) => run(s); ipcRenderer.on('grammar', f); return () => { ipcRenderer.off('grammar', f) } },
  cancel: () => ipcRenderer.invoke('cancel'),
  lastPdf: (id, main) => ipcRenderer.invoke('lastPdf', { id, main }),
  savePdf: (id, old) => ipcRenderer.invoke('savePdf', { id, old }),
  versions: (id) => ipcRenderer.invoke('versions', { id }),
  versionFiles: (id, version, names) => ipcRenderer.invoke('versionFiles', { id, version, names }),
  addVersion: (id, name, why) => ipcRenderer.invoke('addVersion', { id, name, why }),
  nameVersion: (id, version, name) => ipcRenderer.invoke('nameVersion', { id, version, name }),
  dropVersion: (id, version) => ipcRenderer.invoke('dropVersion', { id, version }),
  lookup: (number) => ipcRenderer.invoke('lookup', number),
  pick: (what, id) => ipcRenderer.invoke('pick', { what, id }),
  where: () => ipcRenderer.invoke('where'),
  setBase: (into) => ipcRenderer.invoke('setBase', { into }),
  openFolder: (into) => ipcRenderer.invoke('openFolder', { into }),
  move: (id, into) => ipcRenderer.invoke('move', { id, into }),
  stopMove: () => ipcRenderer.invoke('stopMove'),
  locate: (id, into) => ipcRenderer.invoke('locate', { id, into }),
  leave: (ids) => ipcRenderer.invoke('leave', { ids }),
  reveal: (id) => ipcRenderer.invoke('reveal', { id }),
  onMove: (run) => { const f = (_: unknown, done: number) => run(done); ipcRenderer.on('moving', f); return () => { ipcRenderer.off('moving', f) } },
  onStep: (run) => { const f = (_: unknown, id: string, step: Step) => run(id, step); ipcRenderer.on('step', f); return () => { ipcRenderer.off('step', f) } },
  onChange: (run) => { ipcRenderer.on('change', () => run()) },
  onFlush: (run) => { ipcRenderer.on('flush', () => { run().catch(() => false).then((done) => ipcRenderer.send('flushed', done)) }) },
}
contextBridge.exposeInMainWorld('blattwerk', bridge)
