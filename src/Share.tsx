/** Before a project is handed on: sources it cites that stand only in the library on this computer. */
import { usePrefs, type FileEntry, type Project } from './store'
import { useT } from './i18n'
import { many } from './Git'
import { Dialog } from './ui'
import { plain } from './latex/bib'
import { field } from './latex/sources'
import { handOver, needed, targetOf, type Need } from './latex/shelf'

export interface Lack { p: Project; needs: Need[]; /** The .bib file with the sources in it, unless that can not be done for certain. */ file: FileEntry | null; named: boolean }
export const lacking = (list: Project[], library: string): Lack[] => list.flatMap((p) => { const needs = needed(p.files, library); return needs.length ? [{ p, needs, file: handOver(p.files, library, needs), named: !!targetOf(p.files)?.named }] : [] })
export const countOf = (lacks: Lack[]) => lacks.reduce((n, l) => n + l.needs.length, 0)

export function Lacks({ lacks }: { lacks: Lack[] }) {
  const t = useT(), de = usePrefs().lang === 'de', all = lacks.flatMap((l) => l.needs.map((n) => ({ ...n, p: l.p }))), bare = lacks.find((l) => l.file && !l.named)
  return <>
    <ul className="names">{all.slice(0, 30).map(({ e, sure, p }) => <li key={`${p.id} ${e.at}`}>{plain(field(e, 'title')) || e.key} <small>{[e.key, lacks.length > 1 && p.title, !sure && t('perhaps cited')].filter(Boolean).join(' · ')}</small></li>)}{all.length > 30 && <li>…</li>}</ul>
    {lacks.some((l) => !l.file) && <p className="warning">{t('They can’t be put into the .bib file for certain. Please copy them there yourself.')}</p>}
    {bare && <p className="warning">{(de ? 'Der Text nennt noch keine .bib-Datei. Damit LaTeX die Quellen findet, muss $ darin stehen.' : 'The text does not name a .bib file yet. For LaTeX to find the sources, $ has to stand in it.').replace('$', () => `\\addbibresource{${bare.file!.name}}`)}</p>}
  </>
}
export const lackSay = (n: number, de: boolean) => (de ? `${many(n, 'Quelle liegt', 'Quellen liegen')} nur in deiner Bibliothek.` : `${many(n, 'source stands', 'sources stand')} only in your library.`)
export const intoSay = (lacks: Lack[], de: boolean) => { const names = [...new Set(lacks.flatMap((l) => l.file?.name ?? []))].join(', '); return de ? `In ${names} übernehmen` : `Put into ${names}` }

/** Asked before the upload. What is taken over first has to be saved as a state. */
export function LackDialog({ lack, onTake, onAnyway, onClose }: { lack: Lack; onTake: () => void; onAnyway: () => void; onClose: () => void }) {
  const t = useT(), de = usePrefs().lang === 'de', { file } = lack
  return (
    <Dialog title={t('Sources are missing in the project')} onClose={onClose} onSubmit={() => { if (file) onTake(); else onAnyway() }}
      actions={<>{file && <button type="button" className="button plain" onClick={onAnyway}>{t('Upload anyway')}</button>}<button className="button">{file ? intoSay([lack], de) : t('Upload anyway')}</button></>}>
      <p>{lackSay(lack.needs.length, de)} {t('They would be missing on GitHub, and the PDF can’t be made completely there.')}</p>
      <Lacks lacks={[lack]} />
      {file && <p className="hint">{t('After that, save a state first and then upload it. In the library they stay.')}</p>}
    </Dialog>
  )
}
