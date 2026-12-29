import { useMemo, useState } from 'react'
import { addProject, update, useData } from './store'
import { templates } from './seed'
import { useT } from './i18n'
import { parseBib, plain, shortAuthor, year } from './latex/bib'
import { Dialog, Icon } from './ui'
import { Create } from './Places'
import { mac, useCommand } from './mac'
import { Lookup } from './Lookup'
import { join } from './latex/sources'

export function Templates() {
  const t = useT()
  const [picked, setPicked] = useState<(typeof templates)[number] | null>(null)
  return (
    <>
      <div className="head"><h1>{t('Start from a template')}</h1></div>
      <ul className="cards">
        {templates.map((x) => (
          <li key={x.id}>
            <button type="button" onClick={() => { if (mac) setPicked(x); else location.hash = `#/project/${addProject(t(x.title), x.files())}` }}>
              <span className={`thumb ${x.id}`} aria-hidden><i /><i /><i /><i /><i /></span>
              <b>{t(x.title)}</b><span>{t(x.about)}</span>
            </button>
          </li>
        ))}
      </ul>
      {picked && <Create head={t(picked.title)} title={t(picked.title)} files={picked.files} onClose={() => setPicked(null)} />}
    </>
  )
}

export function Library() {
  const t = useT()
  const { library } = useData()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const [copied, setCopied] = useState('')
  const [asking, setAsking] = useState(false)
  useCommand('lookup', () => setAsking(true))
  const entries = useMemo(() => parseBib(library), [library])
  const add = () => {
    const fresh = parseBib(text)
    if (!fresh.length) return setBad(true)
    const keys = new Set(fresh.map((e) => e.key))
    update((d) => ({ ...d, library: [...parseBib(d.library).filter((e) => !keys.has(e.key)), ...fresh].map((e) => e.raw).join('\n\n') }))
    setOpen(false); setText('')
  }
  return (
    <>
      <div className="head"><h1>{t('Library')}</h1>{mac && <button type="button" className="button plain" onClick={() => setAsking(true)}>{t('By DOI or ISBN')}</button>}<button type="button" className="button" onClick={() => { setBad(false); setOpen(true) }}>{t('Add sources')}</button></div>
      <p className="lead">{t('Sources you keep here can be cited by key in every project.')}</p>
      <div className="card">
        {entries.length ? (
          <ul className="sources">
            {entries.map((e) => (
              <li key={e.key}>
                <div><b>{plain(e.fields.title ?? e.key)}</b><span>{plain(shortAuthor(e))}, {year(e)} · <code>{e.key}</code></span></div>
                <button type="button" className="button plain" onClick={() => navigator.clipboard?.writeText(`\\cite{${e.key}}`).then(() => setCopied(e.key), () => {})}>{t(copied === e.key ? 'Copied' : 'Copy citation')}</button>
                <button type="button" className="icon-button" aria-label={`${t('Delete')}: ${e.key}`} onClick={() => update((d) => ({ ...d, library: parseBib(d.library).filter((x) => x.key !== e.key).map((x) => x.raw).join('\n\n') }))}><Icon name="close" /></button>
              </li>
            ))}
          </ul>
        ) : <p className="empty">{t('Your library is empty.')}</p>}
      </div>
      {asking && mac && <Lookup targets={[{ id: '', name: t('Library'), text: library }]} onAdd={(_, entry) => update((d) => ({ ...d, library: join(d.library, entry) }))} onClose={() => setAsking(false)} />}
      {open && (
        <Dialog title={t('Add sources')} onClose={() => setOpen(false)} onSubmit={add}
          actions={<><button type="button" className="button plain" onClick={() => setOpen(false)}>{t('Cancel')}</button><button className="button" disabled={!text.trim()}>{t('Save')}</button></>}>
          <label className="field">{t('Paste BibTeX entries')}
            <textarea autoFocus rows={9} spellCheck={false} value={text} onChange={(e) => { setText(e.target.value); setBad(false) }} placeholder={'@book{key2024,\n  author = {…},\n  title = {…},\n  year = {2024}\n}'} />
          </label>
          {bad && <p className="error" role="alert">{t('No BibTeX entry found in this text.')}</p>}
        </Dialog>
      )}
    </>
  )
}

const HELP: [string, string][] = [
  ['Start', 'Create a blank project, pick a template, or import a .zip, Word or Markdown file with “New project”.'],
  ['Write', 'Open a project to see its files on the left, the code in the middle and the finished pages on the right. The pages follow while you type; “Recompile” refreshes them at once.'],
  ['Sources', 'Keep BibTeX entries in the library and cite them by key in every project. A .bib file of a project opens as a table: sort it by a click on a column, search it, and see what is there twice, incomplete or not cited. A click on a source edits it; everything else in the file stays as it is. “New source” adds one by hand, for example a website without a DOI. “Text” at the top shows the file itself.'],
  ['Suggestions', 'After \\cite{ you see your sources with author, year and title, after \\ref{ all labels, and after \\includegraphics{ or \\input{ the matching files. Just keep typing to search. Your own commands are suggested as well.'],
  ['Pictures', 'Paste a picture with ⌘V or Ctrl+V, or drag it into the text. It is stored in the folder “images”, and the code for it is written for you.'],
  ['Words', 'The number above the text shows the words of the whole document. Click it to see them per chapter and to set a goal.'],
  ['Comments', 'Select some text and press ⇧⌘M or Ctrl+Shift+M, or click the speech bubble above the text. The panel on the left shows all comments of the project; a click leads to the place. They stay in the project and never appear in the PDF. If the text they belong to is gone, they are listed under “Place not found”. A .zip file only takes them along if you want that.'],
  ...(mac ? [['History', 'While you write, a version of each project is kept about every five minutes. The clock on the left opens them: compare, name and restore single files or the whole project. The current state is always kept first. Versions with a name stay until you delete them. All of them are stored on this Mac, outside of your project folders.'], ['DOI and ISBN', 'In the library or under “Insert” you can add a source by its number. Only the number is sent, and only when you press “Look up”.']] as [string, string][] : []),
  ...(mac ? [['Format code', 'With ⇧⌘I, or under “Format”, the open file gets clean indentation and loses surplus spaces and blank lines. If you have selected something, only those lines do. Only spaces and line ends change, never your text; code blocks and comments stay as they are. ⌘Z takes it back, and the state before is in the version history. Indentation, line breaks and formatting when saving are in the settings of the editor. The work is done by tex-fmt by William Underwood (MIT licence), without internet.']] as [string, string][] : []),
  ...(mac ? [['Grammar check', 'The ✓ on the left sets up the check with LanguageTool. It is loaded once and then works without internet; your texts never leave this computer. Spelling is underlined in red waves, grammar with a blue double line, style with green dots. A click on such a place explains it and offers suggestions; ⌥Enter does the same at the cursor. Only running text is checked, no commands, formulas or code. The language comes from babel or polyglossia and can be changed for each project. Style hints, the dictionary, rules you turned off and removing everything are in the settings of the editor. LanguageTool is under the LGPL 2.1, Java (Eclipse Temurin) under the GPL 2 with Classpath Exception.']] as [string, string][] : []),
  ...(mac ? [['Folders', 'New projects go to one folder; you choose it in the settings. When you create or import something, “Change…” picks another place for just this project. “Open folder…” takes in a folder with LaTeX files as it is, and “Move project…” brings a project somewhere else. If a drive is not connected, the project stays in the list until it is back.']] as [string, string][] : []),
  ['PDF', '“Download PDF” opens the print window of your browser. Choose “Save as PDF” there.'],
  ['Backup', 'Your projects are stored only in this browser. Open the menu with your name and choose “Export backup (.zip)” from time to time: the file holds all projects, tags and your library. “Import backup (.zip)” brings them back without overwriting anything.'],
  ['Limits', 'The preview knows the common parts of LaTeX but is not a complete LaTeX program. Commands it does not know are listed under “Notes”.'],
]
export function Help() {
  const t = useT()
  return (
    <>
      <div className="head"><h1>{t('How it works')}</h1></div>
      <dl className="card help">{HELP.map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{t(v)}</dd></div>)}</dl>
    </>
  )
}
