import { useState } from 'react'
import { usePrefs } from './store'
import { percent, useT } from './i18n'
import { Dialog } from './ui'
import type { Count } from './latex/words'

const KEEP = 'blattwerk-goals'
const goals = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(KEEP) ?? '{}') ?? {} } catch { return {} } }
/** How many words a project should get. It belongs to this computer, not to the project's files. */
export function useGoal(id: string) {
  const [goal, set] = useState(() => { const n = goals()[id]; return Number.isInteger(n) && n > 0 ? n : 0 })
  return [goal, (n: number) => {
    set(n)
    const { [id]: _, ...rest } = goals()
    try { localStorage.setItem(KEEP, JSON.stringify(n ? { ...rest, [id]: n } : rest)) } catch { /* then it only lasts until the page closes */ }
  }] as const
}

export function Words({ count, goal, onGoal, onGoto, onClose }: { count: Count; goal: number; onGoal: (n: number) => void; onGoto: (file: string, line: number) => void; onClose: () => void }) {
  const t = useT()
  const { lang } = usePrefs()
  const [text, setText] = useState(goal ? String(goal) : '')
  const say = (n: number) => n.toLocaleString(lang), open = goal - count.total
  const change = (s: string) => { const d = s.replace(/\D/g, '').slice(0, 7); setText(d); onGoal(Number(d)) }
  return (
    <Dialog title={t('Count words')} onClose={onClose} actions={<button className="button">OK</button>}>
      <p className="words-total"><b>{say(count.total)}</b> {t(count.total === 1 ? 'word' : 'words')}</p>
      {goal > 0 && (
        <>
          <progress className="words-bar" max={goal} value={Math.min(goal, count.total)} aria-label={t('Goal')} />
          <p className="hint" role="status">{percent(Math.floor((count.total / goal) * 100), lang)} · {open > 0 ? (lang === 'de' ? `noch ${say(open)} bis zum Ziel` : `${say(open)} to go`) : (lang === 'de' ? `Ziel erreicht${open ? `, ${say(-open)} darüber` : ''}` : `Goal reached${open ? `, ${say(-open)} over` : ''}`)}</p>
        </>
      )}
      {count.parts.length > 0 && count.by !== '' && (
        <ul className="words-parts" aria-label={t(count.by === 'chapter' ? 'Words per chapter' : 'Words per section')}>
          {count.parts.map((p, i) => <li key={i}><button type="button" onClick={() => { onGoto(p.file, p.line); onClose() }}><span>{p.title || t(i ? 'Without a title' : 'Before the first heading')}</span><b>{say(p.words)}</b></button></li>)}
        </ul>
      )}
      <label className="field words-goal">{t('Goal (optional)')}<input inputMode="numeric" value={text} placeholder={t('for example 10000')} onChange={(e) => change(e.target.value)} /></label>
      <p className="hint">{t('Headings, footnotes, captions and tables count. Commands, formulas, program code, citations and the bibliography do not.')}</p>
    </Dialog>
  )
}
