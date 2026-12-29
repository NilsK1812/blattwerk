import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowDownIcon, ArrowUpIcon, BookBookmarkIcon, CaretRightIcon, FilesIcon, ListIcon, SquaresFourIcon, TrashIcon } from '@phosphor-icons/react'
import { addProject, dropProjects, patchProjects, useData, useNew, usePrefs, type Project } from './store'
import { ago, useT } from './i18n'
import { AskDialog, Dialog, Icon, Menu, useMedia, type Item } from './ui'
import { TagDialog, VIEWS } from './Shell'
import { mac } from './mac'
import { Away, MoveProject, Remove, useReveal } from './Places'
import { NewProject } from './NewProject'
import { Cover, only } from './Cover'
import { useChanges } from './Git'
import { withFile, zipAsks, ZipDialog } from './Comments'

type Key = 'title' | 'owner' | 'modified'
const KEYS: [Key, string][] = [['title', 'Title'], ['owner', 'Owner'], ['modified', 'Last modified']]
const SHOWN = 'blattwerk-overview'
const listed = () => { try { return localStorage.getItem(SHOWN) === 'list' } catch { return false } }
type Ask = { kind: 'rename' | 'move' | 'away'; p: Project } | { kind: 'remove'; list: Project[]; then?: string[] } | { kind: 'erase' | 'tag'; ids: string[] } | { kind: 'zip'; list: Project[] } | null
function Caret() { return useNew() ? <Icon name="chevron" /> : <span className="caret" aria-hidden /> }

export function Projects({ view }: { view: string }) {
  const t = useT()
  const { lang, name } = usePrefs()
  const { projects, tags, library } = useData()
  const phone = useMedia('(max-width: 767.98px)')
  const wide = useMedia('(min-width: 992px)')
  const fresh = useNew()
  const [list, setList] = useState(listed)
  const show = (on: boolean) => { setList(on); try { localStorage.setItem(SHOWN, on ? 'list' : 'cards') } catch { /* it is then simply not remembered */ } }
  useEffect(() => only(new Set(projects.map((p) => p.id))), [projects])
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ key: Key; up: boolean }>({ key: 'modified', up: false })
  const [picked, setPicked] = useState<string[]>([])
  const [ask, setAsk] = useState<Ask>(null)
  const reveal = useReveal()
  const changes = useChanges(projects)
  /** What lies outside of the usual folder can also just leave the list. */
  const remove = (list: Project[], flagged: () => void) => { const out = list.filter((p) => p.place); if (out.length < list.length) flagged(); if (out.length) setAsk({ kind: 'remove', list: out }) }

  const tag = tags.find((x) => `tag-${x.id}` === view)
  const title = tag?.name ?? t(view === 'trash' ? 'Trashed projects' : VIEWS.find((v) => v.id === view)?.title ?? 'All projects')
  const inView = useMemo(() => projects.filter((p) =>
    view === 'trash' ? p.trashed : p.trashed ? false : view === 'archive' ? p.archived : p.archived ? false : view === 'shared' ? false : tag ? p.tags.includes(tag.id) : true,
  ), [projects, view, tag])
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase(), hit = q ? inView.filter((p) => p.title.toLowerCase().includes(q)) : [...inView]
    hit.sort((a, b) => (sort.key === 'title' ? a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }) : sort.key === 'owner' ? 0 : a.modified - b.modified) || a.modified - b.modified)
    return sort.up ? hit : hit.reverse()
  }, [inView, query, sort])
  const chosen = rows.filter((p) => picked.includes(p.id)), ids = chosen.map((p) => p.id)

  const by = (key: Key) => setSort((s) => (s.key === key ? { key, up: !s.up } : { key, up: key !== 'modified' }))
  const pack = async (list: Project[], comments = false) => (await import('./latex/convert')).downloadZip(list.length === 1 ? list[0].title : title, list, comments)
  const zip = (list: Project[]) => (zipAsks(list, library) ? setAsk({ kind: 'zip', list }) : void pack(list))
  const flag = (list: string[], change: Partial<Project>) => { patchProjects(list, () => change); setPicked((x) => x.filter((id) => !list.includes(id))) }
  const copy = (p: Project) => addProject(`${p.title} (${t('Copy')})`, p.files)
  const pdf = (p: Project) => { location.hash = `#/project/${p.id}/pdf` }

  const tagItems = (list: Project[]): Item[] => [
    ...tags.map((x): Item => {
      const on = list.every((p) => p.tags.includes(x.id))
      return {
        label: x.name, selected: on, indent: true, icon: undefined,
        onPick: () => patchProjects(list.map((p) => p.id), (p) => ({ tags: on ? p.tags.filter((y) => y !== x.id) : [...new Set([...p.tags, x.id])] })),
      }
    }),
    { label: t('New tag'), indent: true, onPick: () => setAsk({ kind: 'tag', ids: list.map((p) => p.id) }) },
  ]
  const actions = (p: Project): Item[] => p.away ? [
    { label: t('Find folder…'), onPick: () => setAsk({ kind: 'away', p }) },
    { label: t('Tags'), sub: tagItems([p]) },
    { kind: 'line' },
    { label: t('Remove from list'), danger: true, onPick: () => setAsk({ kind: 'remove', list: [p] }) },
  ] : p.trashed ? [
    { label: t('Restore'), onPick: () => flag([p.id], { trashed: false }) },
    { label: t(p.place ? 'Remove…' : 'Delete forever'), danger: true, onPick: () => (p.place ? setAsk({ kind: 'remove', list: [p] }) : setAsk({ kind: 'erase', ids: [p.id] })) },
  ] : [
    { label: t('Rename'), onPick: () => setAsk({ kind: 'rename', p }) },
    { label: t('Copy'), onPick: () => copy(p) },
    { label: t('Download .zip file'), onPick: () => void zip([p]) },
    { label: t('Download PDF'), onPick: () => pdf(p) },
    { label: t('Tags'), sub: tagItems([p]) },
    ...(mac ? [{ kind: 'line' } as Item, { label: t('Show in Finder'), onPick: () => reveal.show(p.id) }, { label: t('Move project…'), onPick: () => setAsk({ kind: 'move', p }) }] : []),
    { kind: 'line' },
    p.archived ? { label: t('Restore'), onPick: () => flag([p.id], { archived: false }) } : { label: t('Archive'), onPick: () => flag([p.id], { archived: true }) },
    { label: t(p.place ? 'Remove…' : 'Move to trash'), danger: true, onPick: () => remove([p], () => flag([p.id], { trashed: true })) },
  ]

  const searchBox = (
    <form className="search" role="search" onSubmit={(e) => e.preventDefault()}>
      <Icon name="search" size={20} />
      <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`${t('Search in')} ${view === 'all' ? title.toLowerCase().replace('projekte', 'Projekten').replace('alle ', 'allen ') : title}…`} aria-label={`${t('Search in')} ${title}`} />
      {query && <button type="button" aria-label={t('Clear search')} onClick={() => setQuery('')}><Icon name="close" size={18} /></button>}
    </form>
  )
  const empty = query ? t('No projects match your search.') : view === 'shared' ? t('Sharing isn’t part of this version: your projects stay in this browser.') : t('No projects here yet.')
  const count = lang === 'de' ? `${rows.length} von ${inView.length} Projekten` : `${rows.length} of ${inView.length} projects`
  const chips = (p: Project) => tags.filter((x) => p.tags.includes(x.id)).map((x) => <a key={x.id} className="chip" href={`#/list/tag-${x.id}`}><span className="dot" style={{ background: x.color }} />{x.name}</a>)
  const name1 = (p: Project) => p.away ? <button type="button" className="gone" onClick={() => setAsk({ kind: 'away', p })}>{p.title}</button> : <a href={`#/project/${p.id}`}>{p.title}</a>
  const place = (p: Project) => p.place && <span className="place" title={p.place}>{p.away && <b>{t('Not available')}</b>}<bdi>{p.place}</bdi></span>
  const check = (p: Project) => <input type="checkbox" aria-label={`${t('Select')} ${p.title}`} checked={picked.includes(p.id)} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, p.id] : x.filter((id) => id !== p.id)))} />
  const arrow = (key: Key) => sort.key === key && <Icon name="down" size={20} className={sort.up ? 'turned' : ''} />
  const go = (id: string) => () => { location.hash = id === 'all' ? '#/' : `#/list/${id}` }

  const bulk = chosen.length > 0 && (
    <div className="bulk" role="toolbar" aria-label={t('Actions')}>
      <span>{chosen.length} {t('selected')}</span>
      {view === 'trash' ? (
        <><button type="button" className="button plain" onClick={() => flag(ids, { trashed: false })}>{t('Restore')}</button>
          <button type="button" className="button plain" onClick={() => { const out = chosen.filter((p) => p.place), rest = ids.filter((id) => !out.some((p) => p.id === id)); setAsk(out.length ? { kind: 'remove', list: out, then: rest } : { kind: 'erase', ids }) }}>{t('Delete forever')}</button></>
      ) : (
        <><button type="button" className="icon-button" title={t('Download .zip file')} aria-label={t('Download .zip file')} onClick={() => void zip(chosen.filter((p) => !p.away))}><Icon name="download" /></button>
          <Menu className="icon-button" place="right" label={t('Actions')} items={[
            { label: t('Tags'), sub: tagItems(chosen) },
            { label: t(view === 'archive' ? 'Restore' : 'Archive'), onPick: () => flag(ids, { archived: view !== 'archive' }) },
            { label: t('Move to trash'), danger: true, onPick: () => remove(chosen, () => flag(chosen.filter((p) => !p.place).map((p) => p.id), { trashed: true })) },
          ]}><Icon name="more" /></Menu></>
      )}
    </div>
  )
  const sorting = (
    <Menu className="phone-sort" place="right" items={[
      { kind: 'head', label: t('Sort by:').toUpperCase() },
      ...KEYS.map(([k, l]): Item => ({
        label: t(l), end: sort.key === k ? (sort.up ? <ArrowUpIcon size={12} weight="bold" /> : <ArrowDownIcon size={12} weight="bold" />) : undefined, onPick: () => by(k),
      })),
    ]}>{t(sort.key === 'title' ? 'Title' : sort.key === 'owner' ? 'Owner' : 'Last modified')}<Caret /></Menu>
  )
  const phoneRows = (
    <ul className="phone-list">
      {rows.map((p) => (
        <li key={p.id}>
          <div>{name1(p)}{chips(p)}{place(p)}<small>{ago(p.modified, lang)} {t('by You')} — {t('owned by You')} {changes(p.id)}</small></div>
          <Menu className="icon-button" place="right" label={`${t('Actions')}: ${p.title}`} items={actions(p)}><Icon name="more" size={20} /></Menu>
        </li>
      ))}
    </ul>
  )
  const table = (
    <table className="list">
      <thead>
        <tr>
          <th className="c-check"><input type="checkbox" aria-label={t('Select all projects')} checked={chosen.length === rows.length}
            ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < rows.length }}
            onChange={(e) => setPicked(e.target.checked ? rows.map((p) => p.id) : [])} /></th>
          {KEYS.map(([k, l]) => (
            <th key={k} className={`c-${k}`} aria-sort={sort.key === k ? (sort.up ? 'ascending' : 'descending') : undefined}>
              <button type="button" onClick={() => by(k)}>{t(l).split(' ').slice(0, -1).join(' ')} <span>{t(l).split(' ').at(-1)}{arrow(k)}</span></button>
            </th>
          ))}
          <th className="c-actions"><span className="hidden">{t('Actions')}</span></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.id} className={picked.includes(p.id) ? 'on' : ''}
            onDoubleClick={(e) => { if (!(e.target as Element).closest('a, button, input')) e.currentTarget.querySelector<HTMLElement>('.c-title > :first-child')!.click() }}>
            <td className="c-check">{check(p)}</td>
            <td className="c-title">{name1(p)}{chips(p)}{place(p)}</td>
            <td title={name}>{t('You')}</td>
            <td title={new Date(p.modified).toLocaleString(lang)}>{ago(p.modified, lang)} {t('by You')} {changes(p.id)}</td>
            <td className="c-actions"><div>
              {wide && !p.trashed && !p.away && <>
                <button type="button" className="icon-button" title={t('Copy')} aria-label={`${t('Copy')}: ${p.title}`} onClick={() => copy(p)}><Icon name="copy" /></button>
                <button type="button" className="icon-button" title={t('Download .zip file')} aria-label={`${t('Download .zip file')}: ${p.title}`} onClick={() => void zip([p])}><Icon name="download" /></button>
                <button type="button" className="icon-button" title={t('Download PDF')} aria-label={`${t('Download PDF')}: ${p.title}`} onClick={() => pdf(p)}><Icon name="pdf" /></button>
              </>}
              <Menu className="icon-button" place="right" label={`${t('Actions')}: ${p.title}`} items={actions(p)}><Icon name="more" /></Menu>
            </div></td>
          </tr>
        ))}
      </tbody>
    </table>
  )

  const phoneList = (button: ReactNode) => (
    <>
      <p className="phone-count" aria-live="polite">{count}</p>
      <h1 className="hidden">{title}</h1>
      <div className="phone-bar">
        <Menu className="phone-title" items={[
          { label: t('All projects'), icon: <FilesIcon size={18} />, selected: view === 'all', onPick: go('all') },
          ...VIEWS.slice(1).map((v): Item => ({ label: t(v.title), indent: true, selected: view === v.id, onPick: go(v.id) })),
          { label: t('Tags'), indent: true, sub: [...tags.map((x): Item => ({ label: x.name, icon: <span className="dot" style={{ background: x.color }} />, onPick: go(`tag-${x.id}`) })), { label: t('New tag'), indent: true, onPick: () => setAsk({ kind: 'tag', ids: [] }) }] },
          { kind: 'line' },
          { label: t('Library'), icon: <BookBookmarkIcon size={18} />, href: '#/library' },
          { label: t('Trash'), icon: <TrashIcon size={20} style={{ margin: -1 }} />, end: <CaretRightIcon size={14} weight="bold" />, onPick: go('trash') },
        ]}>{title}<Caret /></Menu>
        {sorting}
      </div>
      <div className="card phone-card">
        <div className="phone-tools">{searchBox}{button}</div>
        {rows.length ? phoneRows : <p className="empty">{empty}</p>}
      </div>
    </>
  )

  const wideList = (button: ReactNode) => (
    <>
      <div className="head">
        <h1>{title}</h1>
      </div>
      <div className="tools">
        {searchBox}
        {bulk}
        {button}
      </div>
      <div className="card">
        {rows.length ? table : <p className="empty">{empty}</p>}
      </div>
    </>
  )

  /** The new interface: the pages themselves, or the same list as in the classic one. */
  const shelf = (
    <>
      <div className="shelf-head">
        <h1>{title}</h1>
        {bulk}
        {sorting}
        <div className="shelf-how" role="group" aria-label={t('View')}>
          {([[false, 'Pages', <SquaresFourIcon size={18} />], [true, 'List', <ListIcon size={18} />]] as const).map(([on, label, icon]) => <button key={label} type="button" className="icon-button" aria-pressed={list === on} aria-label={t(label)} title={t(label)} onClick={() => show(on)}>{icon}</button>)}
        </div>
      </div>
      {!rows.length ? <p className="empty">{empty}</p> : list ? (phone ? phoneRows : table) : (
        <ul className="shelf" data-picking={chosen.length > 0 || undefined}>
          {rows.map((p) => (
            <li key={p.id} data-on={picked.includes(p.id) || undefined}>
              <Cover id={p.id} title={p.title} />
              {check(p)}
              <div className="shelf-name">{name1(p)}<Menu className="icon-button" place="right" label={`${t('Actions')}: ${p.title}`} items={actions(p)}><Icon name="more" /></Menu></div>
              <div className="shelf-more"><small title={new Date(p.modified).toLocaleString(lang)}>{ago(p.modified, lang)}</small>{changes(p.id)}{chips(p)}</div>
              {place(p)}
            </li>
          ))}
        </ul>
      )}
    </>
  )

  const shut = () => setAsk(null)
  return (
    <>
      {fresh ? shelf : <NewProject>{phone ? phoneList : wideList}</NewProject>}
      {!fresh && !phone && <p className="count" aria-live="polite">{count}</p>}
      {ask?.kind === 'move' && <MoveProject project={ask.p} onClose={shut} />}
      {ask?.kind === 'away' && <Away project={ask.p} onRemove={() => setAsk({ kind: 'remove', list: [ask.p] })} onClose={shut} />}
      {ask?.kind === 'zip' && <ZipDialog list={ask.list} onClose={() => setAsk(null)} onTake={(p, f) => patchProjects([p.id], (x) => ({ files: withFile(x.files, f) }))} onOk={(along, list) => void pack(list, along)} />}
      {ask?.kind === 'remove' && <Remove list={ask.list} onClose={() => { setPicked([]); setAsk(ask.then?.length ? { kind: 'erase', ids: ask.then } : null) }} />}
      {reveal.node}
      {ask?.kind === 'rename' && <AskDialog title={t('Rename')} label={t('Project name')} value={ask.p.title} ok={t('Save')} onClose={shut} onOk={(v) => patchProjects([ask.p.id], () => ({ title: v }))} />}
      {ask?.kind === 'tag' && <TagDialog onClose={shut} onDone={(id) => patchProjects(ask.ids, (p) => ({ tags: [...p.tags, id] }))} />}
      {ask?.kind === 'erase' && (
        <Dialog title={t('Delete forever?')} onClose={shut} onSubmit={() => { dropProjects(ask.ids); setPicked([]); shut() }}
          actions={<><button type="button" className="button plain" autoFocus onClick={shut}>{t('Cancel')}</button><button className="button danger">{t('Delete')}</button></>}>
          <ul className="names">{projects.filter((p) => ask.ids.includes(p.id)).map((p) => <li key={p.id}>{p.title}</li>)}</ul>
          <p>{t('This can’t be undone.')}</p>
        </Dialog>
      )}
    </>
  )
}
