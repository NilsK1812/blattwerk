import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { usePrefs } from './store'
import { useT } from './i18n'
import { mac, type GitChange, type GitPage, type GitPast } from './mac'
import { Dialog, Icon } from './ui'
import { useWhy, when } from './Git'
import { nameOf } from './Comments'
import { lanes, type Row } from './lanes'

/** As high as the rows are in styles.css. Those with files need two lines. */
const HIGH = 44, TWO = 56
const colour = (i: number) => `var(--lane-${(i % 4) + 1})`

/** The piece of all lines that belongs to one state. */
function Lines({ row: { at, by, into, out }, gap, here }: { row: Row; gap: number; here: boolean }) {
  const x = (i: number) => 16 + i * gap, mid = HIGH / 2
  const line = (a: number, b: number, y: number, z: number) => (a === b ? `M${x(a)} ${y}V${z}` : `M${x(a)} ${y}C${x(a)} ${(y + z) / 2} ${x(b)} ${(y + z) / 2} ${x(b)} ${z}`)
  return (
    <svg aria-hidden>
      {by.map((i) => <path key={`b${i}`} d={line(i, i, 0, HIGH)} stroke={colour(i)} />)}
      {into.map((i) => <path key={`i${i}`} d={line(i, at, 0, mid)} stroke={colour(i)} />)}
      {out.map((i) => <path key={`o${i}`} d={line(at, i, mid, HIGH)} stroke={colour(i)} />)}
      <circle cx={x(at)} cy={mid} r={5} stroke={colour(at)} fill={here ? 'var(--bg)' : colour(at)} />
    </svg>
  )
}
const Dot = ({ here }: { here: boolean }) => <svg className="past-dot" aria-hidden><circle cx={6} cy={6} r={5} stroke={colour(0)} fill={here ? 'none' : colour(0)} /></svg>

/** Marks what was searched for. */
function Hit({ text, find }: { text: string; find: string }) {
  const low = text.toLowerCase(), i = find && low.length === text.length ? low.indexOf(find.toLowerCase()) : -1
  return i < 0 ? <>{text}</> : <>{text.slice(0, i)}<mark>{text.slice(i, i + find.length)}</mark>{text.slice(i + find.length)}</>
}

/** All states of all branches this computer knows. It only shows them; a click opens one. */
export function Timeline({ id, onOpen, onClose }: { id: string; onOpen: (s: GitPast) => void; onClose: () => void }) {
  const t = useT(), { lang } = usePrefs(), { why } = useWhy(), de = lang === 'de'
  const [typed, setTyped] = useState(''), [find, setFind] = useState('')
  /** `all` belongs to the page that came last, `first` to the list without a search. */
  const [got, setGot] = useState<{ find: string; all: number; states: GitPast[] } | null>(null), [first, setFirst] = useState<GitPage | null>(null)
  const [bad, setBad] = useState(''), [sel, setSel] = useState(0), [top, setTop] = useState(0)
  const box = useRef<HTMLDivElement>(null), turn = useRef(0), busy = useRef(false)

  const load = async (more: GitPast[], ends: string[]) => {
    const mine = ++turn.current
    busy.current = true; setBad('')
    try {
      const page = await mac!.git.past(id, ends, more.length, find)
      if (mine !== turn.current) return
      if (!first) setFirst(page)
      // The next page of the first one never comes back empty. Should it still, nothing asks for it forever.
      setGot({ find, all: page.states.length ? page.all : more.length, states: [...more, ...page.states] })
    } catch (e) { if (mine === turn.current) setBad(why(e)) }
    if (mine === turn.current) busy.current = false
  }
  useEffect(() => { const wait = setTimeout(() => setFind(typed.trim()), 200); return () => clearTimeout(wait) }, [typed])
  useEffect(() => { setSel(0); setTop(0); box.current?.scrollTo(0, 0); void load([], first?.ends ?? []) }, [find])
  useEffect(() => () => { turn.current++ }, [])

  const states = got?.states ?? [], plain = !got?.find, high = plain ? HIGH : TWO
  const from = Math.max(0, Math.floor(top / high) - 6), to = Math.min(states.length, from + 32)
  const left = !!got && states.length < got.all
  useEffect(() => { if (left && !bad && !busy.current && got.find === find && to > states.length - 30) void load(states, first!.ends) }, [got, to, bad])
  const drawn = useMemo(() => (plain ? lanes(states, first?.head ?? null) : null), [got, first])
  // Many columns move closer together, so that the notes keep their room.
  const gap = drawn ? Math.min(18, 180 / drawn.wide) : 0
  const tips = useMemo(() => { const m = new Map<string, string[]>(); for (const x of first?.tips ?? []) m.set(x.id, [...(m.get(x.id) ?? []), x.there ? `GitHub: ${x.name}` : x.name]); return m }, [first])

  const go = (i: number) => {
    const n = Math.max(0, Math.min(states.length - 1, i)), b = box.current
    setSel(n)
    if (b) b.scrollTop = Math.min(n * high, Math.max(b.scrollTop, (n + 1) * high - b.clientHeight + 8))
  }
  const open = () => { if (states[sel]) onOpen(states[sel]) }
  const keys = (e: KeyboardEvent) => {
    const inText = e.target instanceof HTMLInputElement
    const to = { ArrowDown: sel + 1, ArrowUp: sel - 1, PageDown: sel + 10, PageUp: sel - 10, ...(inText ? {} : { Home: 0, End: states.length - 1 }) }[e.key]
    if (to !== undefined) { e.preventDefault(); go(to) } else if (e.key === 'Enter' && e.target === box.current) { e.preventDefault(); open() }
  }
  const num = (n: number) => n.toLocaleString(lang), branches = new Set(first?.tips.map((x) => x.name)).size
  const total = first && (plain ? `${num(first.all)} ${de ? (first.all === 1 ? 'Stand' : 'Stände') : first.all === 1 ? 'state' : 'states'}, ${branches} ${de ? (branches === 1 ? 'Zweig' : 'Zweige') : branches === 1 ? 'branch' : 'branches'}` : de ? `${num(got!.all)} von ${num(first.all)} ${first.all === 1 ? 'Stand' : 'Ständen'}` : `${num(got!.all)} of ${num(first.all)} ${first.all === 1 ? 'state' : 'states'}`)
  const files = (all: GitChange[]) => (['changed', 'new', 'gone'] as const).map((s) => ({ s, some: all.filter((f) => f.state === s) })).filter((x) => x.some.length)
    .map(({ s, some }, k) => <span key={s}>{k > 0 && '; '}{t(s === 'gone' ? 'deleted' : s)}: {some.map((f, i) => <span key={f.name}>{i > 0 && ', '}<Hit text={nameOf(t, f.name)} find={got!.find} /></span>)}</span>)
  const active = states[sel] ? `past-${sel}` : undefined
  return (
    <Dialog wide title={t('All states')} onClose={onClose} onSubmit={open} actions={<><p className="hint past-keys">{t('Arrow keys choose, Enter opens a state to compare and restore.')}</p><button type="button" className="button" onClick={onClose}>{t('Close')}</button></>}>
      <div className="past" onKeyDown={keys}>
        <div className="past-bar">
          <label className="past-find"><Icon name="search" size={18} />
            <input value={typed} maxLength={200} spellCheck={false} autoComplete="off" role="combobox" aria-expanded aria-controls="past-list" aria-activedescendant={active} aria-label={t('Search notes, names or files')} placeholder={t('Search notes, names or files')} onChange={(e) => setTyped(e.target.value)} />
            {typed && <button type="button" className="icon-button" aria-label={t('Clear search')} onClick={(e) => { setTyped(''); e.currentTarget.closest('label')!.querySelector('input')!.focus() }}><Icon name="close" size={18} /></button>}</label>
          {first?.remote && <p className="past-key" title={t('As it was when you last uploaded or got something')}><span><Dot here={false} />{t('on GitHub')}</span><span><Dot here />{t('only here')}</span></p>}
          <p className="past-all" role="status">{total}</p>
        </div>
        <div className="past-list" id="past-list" ref={box} role="listbox" tabIndex={0} aria-label={t('All states')} aria-activedescendant={active} data-found={!plain || undefined} onScroll={(e) => setTop(e.currentTarget.scrollTop)} style={{ ['--lines' as string]: `${drawn ? 20 + drawn.wide * gap : 32}px` }}>
          <div role="presentation" style={{ height: states.length * high }}>
            {states.slice(from, to).map((s, k) => {
              const i = from + k, names = tips.get(s.id) ?? [], on = colour(drawn?.rows[i].at ?? 0)
              return (
                <div key={s.id} id={`past-${i}`} role="option" className="past-row" aria-selected={i === sel} aria-posinset={i + 1} aria-setsize={got!.all} data-now={s.id === first?.head || undefined} style={{ top: i * high }} onClick={() => { setSel(i); onOpen(s) }}>
                  {drawn ? <Lines row={drawn.rows[i]} gap={gap} here={!s.there} /> : <Dot here={!s.there} />}
                  <div className="past-note"><span title={s.name}><Hit text={s.name} find={got!.find} /></span>{names.slice(0, 3).map((n) => <b key={n} title={n} style={{ color: on }}>{n}</b>)}{names.length > 3 && <b title={names.slice(3).join(', ')} style={{ color: on }}>+{names.length - 3}</b>}
                    {!plain && <small>{files(s.files ?? [])}</small>}</div>
                  <span className="past-who"><Hit text={s.who} find={got!.find} /></span>
                  <time title={new Date(s.at).toLocaleString(lang)}>{when(s.at, lang)}</time>
                  {first?.remote && <span className="past-where">{s.there ? <><Icon name="cloud" size={18} />{t('on GitHub')}</> : t('only here')}</span>}
                </div>
              )
            })}
          </div>
          {bad ? <p className="error" role="alert">{bad} <button type="button" className="text-button" onClick={() => void load(states, first?.ends ?? [])}>{t('Look again')}</button></p>
            : !got ? <p role="status">{t('Loading')}…</p> : left ? <p>{t('Loading older ones…')}</p> : !states.length && <p>{t(plain ? 'There are no states yet.' : 'Nothing found.')}</p>}
        </div>
      </div>
    </Dialog>
  )
}
