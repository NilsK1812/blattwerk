/** Everything around the grammar check that is not in the writing area: setting it up, its settings and the list of findings. */
import { useEffect, useState } from 'react'
import { KINDS, type Report } from './checker'
import { useT } from './i18n'
import { isLang, LANGS, type Hit, type Lang } from './latex/prose'
import { mac, type GrammarState } from './mac'
import { usePrefs } from './store'
import { Icon } from './ui'

const KEEP = 'blattwerk-grammar'
interface Kept { on: boolean; style: boolean; words: string[]; off: { id: string; label: string }[]; langs: Record<string, Lang>; ignored: Record<string, string[]> }
const kept = (): Kept => {
  const d: Kept = { on: true, style: false, words: [], off: [], langs: {}, ignored: {} }
  try { const x = { ...d, ...JSON.parse(localStorage.getItem(KEEP) ?? '{}') }; return Array.isArray(x.words) && Array.isArray(x.off) && x.langs && x.ignored ? x : d } catch { return d }
}

/** The settings belong to this computer. Only the language and what was ignored differ from project to project. */
export function useGrammar(project: string, suggested: Lang | null | undefined) {
  const { lang: ui } = usePrefs()
  const [set, setSet] = useState(kept), [app, setApp] = useState<GrammarState | null>(null), [report, setReport] = useState<Report | null>(null)
  useEffect(() => { if (!mac) return; void mac.grammarState().then(setApp); return mac.onGrammar(setApp) }, [])
  useEffect(() => () => void mac?.restGrammar(), [])
  const change = (part: Partial<Kept>) => setSet((old) => {
    const next = { ...old, ...part }
    try { localStorage.setItem(KEEP, JSON.stringify(next)) } catch { /* then it only lasts until the window closes */ }
    return next
  })
  const chosen = isLang(set.langs[project]) ? set.langs[project] : null, ready = app?.state === 'ready'
  /** `null`: the document is in a language that can not be checked. */
  const lang = chosen ?? (suggested === undefined ? (ui === 'de' ? 'de-DE' as const : 'en-US' as const) : suggested)
  const ignored = set.ignored[project] ?? []
  return {
    app, set, change, lang, chosen, ready, report, setReport, active: ready && set.on,
    choose: (l: Lang | null) => { const { [project]: _, ...rest } = set.langs; change({ langs: l ? { ...rest, [project]: l } : rest }) },
    turn: (on: boolean) => { change({ on }); if (!on) void mac?.restGrammar() },
    setup: () => { change({ on: true }); void mac?.setupGrammar() },
    // A word that is written small in the dictionary may also start a sentence.
    accept: (h: Hit) => !(h.kind === 'style' && !set.style) && !set.off.some((r) => r.id === h.rule) && !ignored.includes(h.key) && !(h.kind === 'word' && set.words.some((w) => w === h.text || w === h.text[0].toLowerCase() + h.text.slice(1))),
    ignore: (h: Hit) => change({ ignored: { ...set.ignored, [project]: [...ignored, h.key].slice(-1000) } }),
    forgive: () => { const { [project]: _, ...rest } = set.ignored; change({ ignored: rest }) },
    ignoredCount: ignored.length,
    addWord: (h: Hit) => change({ words: [...new Set([...set.words, h.text])].sort((a, b) => a.localeCompare(b)) }),
    turnOff: (h: Hit) => change({ off: [...set.off.filter((r) => r.id !== h.rule), { id: h.rule, label: h.short || h.message }] }),
  }
}
export type Grammar = ReturnType<typeof useGrammar>

const NAMES: Record<Lang, string> = { 'de-DE': 'German (Germany)', 'de-AT': 'German (Austria)', 'de-CH': 'German (Switzerland)', 'en-US': 'English (US)', 'en-GB': 'English (UK)' }
const WHY = { offline: 'There is no connection to the internet, or it broke off. What is loaded already is kept.', wrong: 'A file was not what Blattwerk expects, so it was thrown away and nothing was installed.', full: 'There is not enough space on the disk.', other: 'The download did not work. Please try again later.' }

/** Offers the download, and shows how it goes. */
function Setup({ g }: { g: Grammar }) {
  const t = useT()
  const { lang } = usePrefs()
  const s = g.app
  if (!s) return null
  if (s.state === 'unsupported') return <p>{t('The grammar check does not work on this computer.')}</p>
  const mb = (n: number) => `${Math.round(n / 1e6).toLocaleString(lang)} MB`
  if (s.state === 'loading') return (
    <>
      <p role="status">{s.done < s.total ? `${t('Loading')}: ${mb(s.done)} / ${mb(s.total)}` : `${t('Unpacking')}…`}</p>
      <progress max={s.total} value={s.done} aria-label={t('Loading')} />
      <button type="button" className="button plain" onClick={() => void mac?.stopSetup()}>{t('Cancel')}</button>
    </>
  )
  return (
    <>
      <p>{t('LanguageTool checks spelling and grammar on this computer. Your texts never leave it.')}</p>
      <p>{t('This is loaded once, only after your click:')}</p>
      <ul>
        <li>LanguageTool {s.version}: {mb(s.total - s.java)}, {t('from')} repo1.maven.org (Maven Central)</li>
        <li>Java 21, Eclipse Temurin: {mb(s.java)}, {t('from')} github.com (Adoptium)</li>
      </ul>
      <p>{t('Altogether $, unpacked about 210 MB. After that it works without internet.').replace('$', mb(s.total))}</p>
      {s.no && <p className="error" role="alert">{t(WHY[s.no])}</p>}
      <button type="button" className="button" onClick={g.setup}>{t('Set up grammar check')}</button>
    </>
  )
}

function Language({ g }: { g: Grammar }) {
  const t = useT()
  return <label className="setting"><span>{t('Language of this project')}</span>
    <select value={g.chosen ?? ''} onChange={(e) => g.choose(isLang(e.target.value) ? e.target.value : null)}>
      <option value="">{`${t('Automatic')}${g.chosen ? '' : `: ${g.lang ? t(NAMES[g.lang]) : t('not supported')}`}`}</option>
      {LANGS.map((l) => <option key={l} value={l}>{t(NAMES[l])}</option>)}
    </select></label>
}

const MOST = 500
export function GrammarPanel({ g, tex, onOpen }: { g: Grammar; tex: boolean; onOpen: (h: Hit) => void }) {
  const t = useT()
  if (!g.ready) return <div className="grammar"><Setup g={g} /></div>
  if (!g.set.on) return <div className="grammar"><p>{t('The grammar check is off. macOS checks the spelling.')}</p><button type="button" className="button" onClick={() => g.turn(true)}>{t('Turn on')}</button></div>
  const r = g.report
  return (
    <div className="grammar">
      <Language g={g} />
      {!tex ? <p className="side-note">{t('Only .tex files are checked.')}</p>
        : !g.lang ? <p className="side-note">{t('This document is in a language the check does not know. macOS checks the spelling.')}</p>
        : r?.state === 'failed' ? <><p className="error" role="alert">{t('LanguageTool ended several times. Until you restart it, macOS checks the spelling.')}</p><button type="button" className="button" onClick={() => { void mac?.restGrammar().then(() => g.setReport(null)) }}>{t('Restart')}</button></>
        : <>
          <p className="side-note" role="status">{!r || r.state === 'start' ? `${t('LanguageTool is starting')}…` : r.state === 'busy' ? `${t('Checking')}…` : r.hits.length ? `${r.hits.length} ${t(r.hits.length === 1 ? 'finding' : 'findings')}` : t('Nothing found.')}</p>
          {!!r?.left && <p className="side-note">{t('LanguageTool could not cope with $ paragraphs. They are not checked.').replace('$', String(r.left))}</p>}
          <ul className="hits">{r?.hits.slice(0, MOST).map((h, i) => <li key={i}><button type="button" onClick={() => onOpen(h)}><b className={`kind-${h.kind}`}>{t(KINDS[h.kind])}, {t('Line')} {h.line}</b><span><mark>{h.text}</mark> {h.short || h.message}</span></button></li>)}</ul>
          {(r?.hits.length ?? 0) > MOST && <p className="side-note">{t('Only the first 500 are listed.')}</p>}
        </>}
    </div>
  )
}

export function GrammarSettings({ g }: { g: Grammar }) {
  const t = useT()
  const [sure, setSure] = useState(false)
  const gone = (label: string, run: () => void) => <button type="button" className="icon-button" aria-label={`${t('Remove')}: ${label}`} onClick={run}><Icon name="close" size={16} /></button>
  return (
    <section className="grammar">
      <h3>{t('Grammar check')}</h3>
      {!g.ready ? <Setup g={g} /> : <>
        <label className="setting"><span>{t('Check spelling and grammar')}</span><input type="checkbox" checked={g.set.on} onChange={(e) => g.turn(e.target.checked)} /></label>
        <label className="setting"><span>{t('Style hints')}</span><input type="checkbox" checked={g.set.style} onChange={(e) => g.change({ style: e.target.checked })} /></label>
        <Language g={g} />
        {g.set.words.length > 0 && <details><summary>{t('Dictionary')} ({g.set.words.length})</summary><ul>{g.set.words.map((w) => <li key={w}><span>{w}</span>{gone(w, () => g.change({ words: g.set.words.filter((x) => x !== w) }))}</li>)}</ul></details>}
        {g.set.off.length > 0 && <details><summary>{t('Rules turned off')} ({g.set.off.length})</summary><ul>{g.set.off.map((r) => <li key={r.id}><span title={r.id}>{r.label}</span>{gone(r.label, () => g.change({ off: g.set.off.filter((x) => x.id !== r.id) }))}</li>)}</ul></details>}
        {g.ignoredCount > 0 && <div className="setting"><span>{t('Ignored in this project')}: {g.ignoredCount}</span><button type="button" className="text-button" onClick={g.forgive}>{t('Show again')}</button></div>}
        <div className="setting"><span>LanguageTool {g.app?.version}, Java 21</span>{sure
          ? <span><button type="button" className="text-button" onClick={() => { setSure(false); void mac?.removeGrammar() }}>{t('Really remove')}</button> · <button type="button" className="text-button" onClick={() => setSure(false)}>{t('Cancel')}</button></span>
          : <button type="button" className="text-button" onClick={() => setSure(true)}>{t('Remove from this computer')}</button>}</div>
      </>}
      <p className="hint">{t('LanguageTool is under the LGPL 2.1, Java (Eclipse Temurin) under the GPL 2 with Classpath Exception. The full texts are in the folder “licenses” of the app.')}</p>
    </section>
  )
}
