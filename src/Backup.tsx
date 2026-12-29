import { useRef, useState } from 'react'
import { usePrefs } from './store'
import { useT } from './i18n'
import { Note, type Item } from './ui'
import { useCommand } from './mac'
import type { Restored } from './archive'

/** Says what a backup has brought back. */
export function RestoredNote({ result: r, onClose }: { result: Restored; onClose: () => void }) {
  const t = useT()
  const { lang } = usePrefs()
  const de = lang === 'de', n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`
  const parts = de
    ? [n(r.projects, 'Projekt', 'Projekte'), n(r.tags, 'Tag', 'Tags'), n(r.sources, 'Quelle', 'Quellen')]
    : [n(r.projects, 'project', 'projects'), n(r.tags, 'tag', 'tags'), n(r.sources, 'source', 'sources')]
  const say = [
    `${de ? 'Hinzugefügt' : 'Added'}: ${parts[0]}, ${parts[1]} ${de ? 'und' : 'and'} ${parts[2]}.`,
    r.collections ? (de ? `Dazu ${n(r.collections, 'Sammlung', 'Sammlungen')} der Bibliothek.` : `Also ${n(r.collections, 'collection', 'collections')} of the library.`) : '',
    r.copies ? (de ? `${n(r.copies, 'Projekt hat', 'Projekte haben')} sich seit der Sicherung geändert und ${r.copies === 1 ? 'steht' : 'stehen'} deshalb zusätzlich als „(Sicherung)“ in der Liste.` : `${n(r.copies, 'project has', 'projects have')} changed since the backup and ${r.copies === 1 ? 'was' : 'were'} added as a second one named “(Backup)”.`) : '',
    r.kept ? (de ? `${n(r.kept, 'Quelle', 'Quellen')} mit gleichem Schlüssel, aber anderem Inhalt ${r.kept === 1 ? 'blieb' : 'blieben'}, wie sie hier ${r.kept === 1 ? 'war' : 'waren'}.` : `${n(r.kept, 'source', 'sources')} with the same key but different content stayed as ${r.kept === 1 ? 'it was' : 'they were'} here.`) : '',
    de ? 'Nichts Vorhandenes wurde überschrieben.' : 'Nothing that was already here has been overwritten.',
  ]
  return <Note title={t('Backup imported')} text={say.filter(Boolean).join(' ')} onClose={onClose} />
}

/** The two menu entries for a backup of everything, and what they need on the page. */
export function useBackup() {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  const [result, setResult] = useState<Restored | string | null>(null)
  const take = async (file?: File) => {
    if (!file) return
    try {
      const { readBackup, restore } = await import('./archive'), backup = await readBackup(file)
      setResult(backup ? restore(backup, t('Backup')) : 'This file is not a backup. You can import single projects with “New project”.')
    } catch { setResult('This backup is damaged. Nothing has been changed.') }
  }
  const save = () => { import('./archive').then((m) => m.exportBackup()).then((left) => { if (left.length) setResult(`${t('These projects are missing in the backup, because their folders can’t be reached:')} ${left.join(', ')}`) }).catch(() => setResult('The backup could not be created.')) }
  const items: Item[] = [
    { label: t('Export backup (.zip)'), onPick: save },
    { label: t('Import backup (.zip)'), onPick: () => input.current?.click() },
  ]
  useCommand('export', save)
  useCommand('restore', () => input.current?.click())
  const shut = () => setResult(null)
  const node = (
    <>
      <input ref={input} type="file" accept=".zip" hidden data-backup onChange={(e) => { void take(e.target.files?.[0]); e.target.value = '' }} />
      {typeof result === 'string' ? <Note title={t('Backup')} text={t(result)} onClose={shut} /> : result && <RestoredNote result={result} onClose={shut} />}
    </>
  )
  return { items, node }
}
