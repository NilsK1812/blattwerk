import { decide, useData, useHeld } from './store'
import { useT } from './i18n'
import { Dialog } from './ui'

/** Asks which version stays when another program has changed a file that is being written here. */
export function Conflict() {
  const t = useT()
  const { projects } = useData()
  const h = useHeld()[0]
  if (!h) return null
  const title = projects.find((p) => p.id === h.id)?.title
  // Closing the window without a choice keeps both, so nothing gets lost.
  const pick = (c: 'mine' | 'theirs' | 'both') => () => decide(h, c)
  return (
    <Dialog key={`${h.id}/${h.name}`} title={t('Changed outside Blattwerk')} onClose={pick(h.theirs ? 'both' : 'mine')} onSubmit={pick(h.theirs ? 'both' : 'mine')}
      actions={h.theirs
        ? <><button type="button" className="button plain" onClick={pick('theirs')}>{t('Use the other version')}</button><button type="button" className="button plain" onClick={pick('mine')}>{t('Keep my version')}</button><button className="button">{t('Keep both')}</button></>
        : <><button type="button" className="button plain" onClick={pick('theirs')}>{t('Delete it here too')}</button><button className="button">{t('Keep my version')}</button></>}>
      <ul className="names"><li>{title}: {h.name}</li></ul>
      <p>{t(h.theirs ? 'Another program changed this file while you were writing in it. Nothing has been overwritten yet. Which version should stay?' : 'Another program deleted this file while you were writing in it. Should your version stay?')}</p>
    </Dialog>
  )
}
