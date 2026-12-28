import { useMemo, useRef, useState } from 'react'
import { ArrowDownIcon, ArrowUpIcon, BookBookmarkIcon, CaretRightIcon, FilesIcon, TrashIcon } from '@phosphor-icons/react'
import { addProject, dropProjects, patchProjects, useData, usePrefs, type FileEntry, type Project } from './store'
import { blank, example } from './seed'
import { ago, useT } from './i18n'
import { AskDialog, Dialog, Icon, Menu, Note, useMedia, type Item } from './ui'
import { TagDialog, VIEWS } from './Shell'
import { RestoredNote } from './Backup'
import type { Restored } from './archive'
import { mac, useCommand } from './mac'
import { Away, Create, MoveProject, Remove, useOpenFolder, useReveal } from './Places'

type Key = 'title' | 'owner' | 'modified'
type Ask = { kind: 'new' | 'github' | 'failed' } | { kind: 'create'; head: string; title: string; files: FileEntry[] } | { kind: 'restored'; result: Restored } | { kind: 'rename' | 'move' | 'away'; p: Project } | { kind: 'remove'; list: Project[]; then?: string[] } | { kind: 'erase' | 'tag'; ids: string[] } | null
const ACCEPT = { zip: '.zip,.tex', word: '.docx', md: '.md,.markdown' }

function Caret() { return <span className="caret" aria-hidden /> }

function NewProject({ ask, openFolder }: { ask: (a: Ask) => void; openFolder: () => void }) {
  const t = useT()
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
  return (
    <>
      <Menu className="button new" place="right" items={[
        { label: t('Blank project'), onPick: () => ask({ kind: 'new' }) },
        ...(mac ? [{ label: t('Open folder…'), onPick: openFolder }] : []),
        { kind: 'line' }, { kind: 'head', label: t('Import') },
        { label: t('Existing project (.zip)'), onPick: () => pick('zip') },
        { label: t('Word document'), onPick: () => pick('word') },
        { label: t('Markdown document'), onPick: () => pick('md') },
        { label: t('GitHub repo'), onPick: () => ask({ kind: 'github' }) },
        { kind: 'line' }, { kind: 'head', label: t('Templates') },
        { label: t('Example project'), onPick: () => add(t('Example project'), t('Example project'), example()) },
        { label: t('More templates'), end: <span className="menu-end"><CaretRightIcon size={14} weight="bold" /></span>, href: '#/templates' },
      ]}>{t('New project')}</Menu>
      <input ref={input} type="file" hidden onChange={(e) => { take(e.target.files?.[0]); e.target.value = '' }} />
    </>
  )
}

export function Projects({ view }: { view: string }) {
  const t = useT()
  const { lang, name } = usePrefs()
  const { projects, tags } = useData()
  const phone = useMedia('(max-width: 767.98px)')
  const wide = useMedia('(min-width: 992px)')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{ key: Key; up: boolean }>({ key: 'modified', up: false })
  const [picked, setPicked] = useState<string[]>([])
  const [ask, setAsk] = useState<Ask>(null)
  useCommand('new', () => setAsk({ kind: 'new' }))
  const folder = useOpenFolder(), reveal = useReveal()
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
  const zip = async (list: Project[]) => (await import('./latex/convert')).downloadZip(list.length === 1 ? list[0].title : title, list)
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
  const arrow = (key: Key) => sort.key === key && <Icon name="down" size={20} className={sort.up ? 'turned' : ''} />
  const go = (id: string) => () => { location.hash = id === 'all' ? '#/' : `#/list/${id}` }

  const phoneList = (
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
        <Menu className="phone-sort" place="right" items={[
          { kind: 'head', label: t('Sort by:').toUpperCase() },
          ...([['title', 'Title'], ['owner', 'Owner'], ['modified', 'Last modified']] as [Key, string][]).map(([k, l]): Item => ({
            label: t(l), end: sort.key === k ? (sort.up ? <ArrowUpIcon size={12} weight="bold" /> : <ArrowDownIcon size={12} weight="bold" />) : undefined, onPick: () => by(k),
          })),
        ]}>{t(sort.key === 'title' ? 'Title' : sort.key === 'owner' ? 'Owner' : 'Last modified')}<Caret /></Menu>
      </div>
      <div className="card phone-card">
        <div className="phone-tools">{searchBox}<NewProject ask={setAsk} openFolder={folder.open} /></div>
        {rows.length ? (
          <ul className="phone-list">
            {rows.map((p) => (
              <li key={p.id}>
                <div>{name1(p)}{chips(p)}{place(p)}<small>{ago(p.modified, lang)} {t('by You')} — {t('owned by You')}</small></div>
                <Menu className="icon-button" place="right" label={`${t('Actions')}: ${p.title}`} items={actions(p)}><Icon name="more" size={20} /></Menu>
              </li>
            ))}
          </ul>
        ) : <p className="empty">{empty}</p>}
      </div>
    </>
  )

  const table = (
    <>
      <div className="head">
        <h1>{title}</h1>
      </div>
      <div className="tools">
        {searchBox}
        {chosen.length > 0 && (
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
        )}
        <NewProject ask={setAsk} openFolder={folder.open} />
      </div>
      <div className="card">
        {rows.length ? (
          <table className="list">
            <thead>
              <tr>
                <th className="c-check"><input type="checkbox" aria-label={t('Select all projects')} checked={chosen.length === rows.length}
                  ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < rows.length }}
                  onChange={(e) => setPicked(e.target.checked ? rows.map((p) => p.id) : [])} /></th>
                {([['title', 'Title'], ['owner', 'Owner'], ['modified', 'Last modified']] as [Key, string][]).map(([k, l]) => (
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
                  <td className="c-check"><input type="checkbox" aria-label={`${t('Select')} ${p.title}`} checked={picked.includes(p.id)}
                    onChange={(e) => setPicked((x) => (e.target.checked ? [...x, p.id] : x.filter((id) => id !== p.id)))} /></td>
                  <td className="c-title">{name1(p)}{chips(p)}{place(p)}</td>
                  <td title={name}>{t('You')}</td>
                  <td title={new Date(p.modified).toLocaleString(lang)}>{ago(p.modified, lang)} {t('by You')}</td>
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
        ) : <p className="empty">{empty}</p>}
      </div>
    </>
  )

  const shut = () => setAsk(null)
  return (
    <>
      {phone ? phoneList : table}
      {!phone && <p className="count" aria-live="polite">{count}</p>}
      {ask?.kind === 'new' && <Create head={t('Blank project')} files={blank} onClose={shut} />}
      {ask?.kind === 'create' && <Create head={ask.head} title={ask.title} files={() => ask.files} onClose={shut} />}
      {ask?.kind === 'move' && <MoveProject project={ask.p} onClose={shut} />}
      {ask?.kind === 'away' && <Away project={ask.p} onRemove={() => setAsk({ kind: 'remove', list: [ask.p] })} onClose={shut} />}
      {ask?.kind === 'remove' && <Remove list={ask.list} onClose={() => { setPicked([]); setAsk(ask.then?.length ? { kind: 'erase', ids: ask.then } : null) }} />}
      {folder.node}{reveal.node}
      {ask?.kind === 'rename' && <AskDialog title={t('Rename')} label={t('Project name')} value={ask.p.title} ok={t('Save')} onClose={shut} onOk={(v) => patchProjects([ask.p.id], () => ({ title: v }))} />}
      {ask?.kind === 'tag' && <TagDialog onClose={shut} onDone={(id) => patchProjects(ask.ids, (p) => ({ tags: [...p.tags, id] }))} />}
      {ask?.kind === 'github' && <Note title={t('Not available yet')} text={t('Importing from GitHub needs a server, which this version doesn’t have. You can import the repository as a .zip file instead.')} onClose={shut} />}
      {ask?.kind === 'failed' && <Note title={t('Import failed')} text={t('This file could not be imported.')} onClose={shut} />}
      {ask?.kind === 'restored' && <RestoredNote result={ask.result} onClose={shut} />}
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
