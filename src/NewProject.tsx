import { useRef, useState, type ReactNode } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react'
import { addProject, type FileEntry } from './store'
import { blank, example } from './seed'
import { useT } from './i18n'
import { Menu, Note, type Item } from './ui'
import { RestoredNote } from './Backup'
import type { Restored } from './archive'
import { mac, useCommand } from './mac'
import { Create, useOpenFolder } from './Places'

type Ask = { kind: 'new' | 'github' | 'failed' } | { kind: 'create'; head: string; title: string; files: FileEntry[] } | { kind: 'restored'; result: Restored } | null
const ACCEPT = { zip: '.zip,.tex', word: '.docx', md: '.md,.markdown' }

/** The button for a new project and everything that can follow. */
export function useNewProject() {
  const t = useT()
  const [asked, ask] = useState<Ask>(null)
  const folder = useOpenFolder()
  useCommand('new', () => ask({ kind: 'new' }))
  const input = useRef<HTMLInputElement>(null)
  const pick = (type: keyof typeof ACCEPT) => { input.current!.accept = ACCEPT[type]; input.current!.click() }
  // The app also asks where to put it.
  const add = (head: string, title: string, files: FileEntry[]) => { if (mac) ask({ kind: 'create', head, title, files }); else location.hash = `#/project/${addProject(title, files)}` }
  const take = async (f?: File) => {
    if (!f) return
    try {
      if (/\.zip$/i.test(f.name)) {
        const { readBackup, restore } = await import('./archive'), backup = await readBackup(f)
        if (backup) return ask({ kind: 'restored', result: restore(backup, t('Backup')) })
      }
      const { importFile } = await import('./latex/convert')
      const { title, files } = await importFile(f)
      add(t('Import'), title, files)
    } catch { ask({ kind: 'failed' }) }
  }
  const items: Item[] = [
    { label: t('Blank project'), onPick: () => ask({ kind: 'new' }) },
    ...(mac ? [{ label: t('Open folder…'), onPick: folder.open }] : []),
    { kind: 'line' }, { kind: 'head', label: t('Import') },
    { label: t('Existing project (.zip)'), onPick: () => pick('zip') },
    { label: t('Word document'), onPick: () => pick('word') },
    { label: t('Markdown document'), onPick: () => pick('md') },
    { label: t('GitHub repo'), onPick: () => ask({ kind: 'github' }) },
    { kind: 'line' }, { kind: 'head', label: t('Templates') },
    { label: t('Example project'), onPick: () => add(t('Example project'), t('Example project'), example()) },
    { label: t('More templates'), end: <span className="menu-end"><CaretRightIcon size={14} weight="bold" /></span>, href: '#/templates' },
  ]
  const shut = () => ask(null)
  return {
    items,
    button: <Menu className="button new" place="right" items={items}>{t('New project')}</Menu>,
    node: <>
      <input ref={input} type="file" hidden onChange={(e) => { take(e.target.files?.[0]); e.target.value = '' }} />
      {folder.node}
      {asked?.kind === 'new' && <Create head={t('Blank project')} files={blank} onClose={shut} />}
      {asked?.kind === 'create' && <Create head={asked.head} title={asked.title} files={() => asked.files} onClose={shut} />}
      {asked?.kind === 'github' && <Note title={t('Not available yet')} text={t('Importing from GitHub needs a server, which this version doesn’t have. You can import the repository as a .zip file instead.')} onClose={shut} />}
      {asked?.kind === 'failed' && <Note title={t('Import failed')} text={t('This file could not be imported.')} onClose={shut} />}
      {asked?.kind === 'restored' && <RestoredNote result={asked.result} onClose={shut} />}
    </>,
  }
}
/** In the classic interface the button stands in the overview itself. */
export function NewProject({ children }: { children: (button: ReactNode) => ReactNode }) {
  const make = useNewProject()
  return <>{children(make.button)}{make.node}</>
}
