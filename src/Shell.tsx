import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArchiveIcon, BookBookmarkIcon, CaretDownIcon, CaretUpIcon, DotsThreeVerticalIcon, FilesIcon, DesktopIcon, MoonIcon, PlusIcon,
  GearIcon, QuestionIcon, SignOutIcon, SunIcon, TagSimpleIcon, TranslateIcon, TrashIcon, UserCircleIcon, UserIcon, UsersIcon, XIcon,
} from '@phosphor-icons/react'
import { setPrefs, uid, update, useData, useNew, usePrefs, useStorageFailed, type Project, type Theme } from './store'
import { useT } from './i18n'
import { useBackup } from './Backup'
import { barless, command, keyName, mac, useCommand } from './mac'
import { useNewProject } from './NewProject'
import { asCommands, FindButton, Finder, linesWith, useFind, type Row } from './Finder'
import { version } from '../package.json'
import { DefaultPlace } from './Places'
import { AskDialog, Dialog, Flag, Icon, Leaf, Logo, Menu, Note, useMedia, type Item } from './ui'

export function Banner() {
  const { lang, banner } = usePrefs()
  const t = useT()
  if (!banner) return null
  const other = lang === 'en' ? 'de' : 'en'
  return (
    <div className="banner">
      <button type="button" className="banner-link" lang={lang} onClick={() => setPrefs({ lang: other })}>
        <span>{lang === 'en' ? <>Use Blattwerk in <b>German</b></> : <>Blattwerk auf <b>Englisch</b> verwenden</>}</span> <Flag lang={other} />
      </button>
      <button type="button" className="banner-close" aria-label={t('Close')} onClick={() => setPrefs({ banner: false })}><Icon name="close" size={20} /></button>
    </div>
  )
}

function useAccountMenu() {
  const t = useT()
  const { mail } = usePrefs()
  const [dialog, setDialog] = useState<'' | 'settings' | 'out'>('')
  const backup = useBackup()
  const items: Item[] = [
    { kind: 'head', label: mail, muted: true }, { kind: 'line' },
    { label: t('Account settings'), onPick: () => setDialog('settings') }, ...backup.items, { kind: 'line' },
    { label: t('Log out'), end: <SignOutIcon size={16} style={{ marginRight: 0 }} />, onPick: () => setDialog('out') },
  ]
  const shut = () => setDialog('')
  const open = dialog === 'settings' ? <Settings onClose={shut} />
      : dialog === 'out' ? <Note title={t('Log out')} text={t('There is no account to log out of: your projects live in this browser.')} onClose={shut} /> : null
  return { items, node: <>{backup.node}{open}</>, settings: () => setDialog('settings') }
}

function Settings({ onClose }: { onClose: () => void }) {
  const t = useT()
  const p = usePrefs(), fresh = useNew()
  const [name, setName] = useState(p.name === 'Your name' ? '' : p.name)
  const [mail, setMail] = useState(p.mail)
  return (
    <Dialog title={t('Account settings')} onClose={onClose} onSubmit={() => { setPrefs({ name: name.trim() || p.name, mail: mail.trim() }); onClose() }}
      actions={<><button type="button" className="button plain" onClick={onClose}>{t('Cancel')}</button><button className="button">{t('Save')}</button></>}>
      <label className="field">{t('Display name')}<input autoFocus value={name} placeholder={t('Your name')} onChange={(e) => setName(e.target.value)} /></label>
      <label className="field">{t('Email')}<input type="email" value={mail} onChange={(e) => setMail(e.target.value)} /></label>
      <p className="hint">{t('Both are only shown in the menu and stay in this browser.')}</p>
      <LookSetting />
      {fresh && <><div className="setting"><span>{t('Theme')}</span><ThemeSwitch name="settings-theme" /></div><LanguageSetting /></>}
      {mac && <DefaultPlace />}
    </Dialog>
  )
}

function Fold({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <li>
      <button type="button" className="big-item" aria-expanded={open} onClick={() => setOpen(!open)}>{label}{open ? <CaretUpIcon size={16} weight="bold" /> : <CaretDownIcon size={16} weight="bold" />}</button>
      {open && <ul className="big-sub">{children}</ul>}
    </li>
  )
}

type Account = ReturnType<typeof useAccountMenu>
function TopNav({ account }: { account: Account }) {
  const t = useT()
  const wide = useMedia('(min-width: 992px)')
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) setOpen(false) }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [open])
  return (
    <nav className="topnav" aria-label={t('Menu')}>
      <a className="brand" href="#/" aria-label="Blattwerk" onClick={() => setOpen(false)}><Logo /></a>
      {wide ? (
        <ul className="nav-items">
          <li><a className="nav-item" href="#/templates">{t('Templates')}</a></li>
        </ul>
      ) : (
        <div className="nav-small">
          <button type="button" className="burger" aria-label={t('Menu')} aria-expanded={open} aria-controls="big-menu" onClick={() => setOpen(!open)}>
            {open ? <XIcon size={28} /> : <svg width="22" height="16" viewBox="0 0 22 16" aria-hidden><path d="M1.5 2h19M1.5 8h19M1.5 14h19" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" /></svg>}
          </button>
        </div>
      )}
      {!wide && open && (
        <div className="big-menu" id="big-menu">
          <ul>
            <li><a className="big-item" href="#/templates" onClick={() => setOpen(false)}>{t('Templates')}</a></li>
            <li><a className="big-item" href="#/library" onClick={() => setOpen(false)}>{t('Library')}</a></li>
          </ul>
          <hr />
          <ul>
            <li><a className="big-item" href="#/help" onClick={() => setOpen(false)}>{t('Help')}</a></li>
            <Fold label={t('Account')}>
              {account.items.map((it, i) => it.kind === 'head' ? <li key={i} className="big-mail">{it.label}</li>
                : it.kind === 'line' ? null : <li key={i}><button type="button" onClick={it.onPick}>{it.label}</button></li>)}
              <li className="big-theme"><ThemeSwitch name="menu-theme" /></li>
            </Fold>
          </ul>
        </div>
      )}
    </nav>
  )
}

export function ThemeSwitch({ name = 'theme' }: { name?: string }) {
  const { theme } = usePrefs()
  const t = useT()
  const all: [Theme, string, ReactNode][] = [
    ['light', 'Light theme', <SunIcon size={20} />], ['system', 'System theme', <DesktopIcon size={20} />], ['dark', 'Dark theme', <MoonIcon size={20} />],
  ]
  return (
    <div className="themes" role="radiogroup" aria-label={t('Theme')}>
      {all.map(([id, label, icon]) => (
        <label key={id} title={t(label)}>
          <input type="radio" name={name} checked={theme === id} onChange={() => setPrefs({ theme: id })} aria-label={t(label)} />{icon}
        </label>
      ))}
    </div>
  )
}

/** Which interface to use. It changes at once and touches nothing that is open. */
export function LookSetting() {
  const { look } = usePrefs()
  const t = useT()
  return <label className="setting"><span>{t('Interface')}</span><select value={look} onChange={(e) => setPrefs({ look: e.target.value === 'new' ? 'new' : 'classic' })}><option value="classic">{t('Classic')}</option><option value="new">{t('New')}</option></select></label>
}

export function LanguageSetting() {
  const t = useT()
  return <div className="setting"><span>{t('Language')}</span><span><button type="button" className="text-button" onClick={() => setPrefs({ lang: 'de' })}>Deutsch</button> · <button type="button" className="text-button" onClick={() => setPrefs({ lang: 'en' })}>English</button></span></div>
}
export function About({ onClose }: { onClose: () => void }) {
  const t = useT()
  return <Note title="Blattwerk" text={`${t('Version')} ${version}. ${t('Your LaTeX writing space')}.`} onClose={onClose} />
}
/** What stands only in the menu bar elsewhere. Outside of the Mac the new interface has none. */
export const appMenus = (t: (s: string) => string, about: () => void): [string, Item[]][] => (barless ? [
  ['File', [{ label: t('New project'), keys: keyName(t, 'new'), onPick: () => command('new') }, { label: t('Open folder…'), keys: keyName(t, 'openFolder'), onPick: () => command('openFolder') }, { label: t('Export backup (.zip)'), onPick: () => command('export') }, { label: t('Import backup (.zip)'), onPick: () => command('restore') }, { kind: 'line' }, { label: t('Exit'), onPick: () => void mac!.menu('quit') }]],
  ['View', [{ label: t('Everything larger'), keys: keyName(t, 'zoomIn'), onPick: () => void mac!.menu('zoomIn') }, { label: t('Everything smaller'), keys: keyName(t, 'zoomOut'), onPick: () => void mac!.menu('zoomOut') }, { label: t('Usual size'), keys: keyName(t, 'zoomReset'), onPick: () => void mac!.menu('zoomReset') }, { kind: 'line' }, { label: t('Full screen on or off'), keys: 'F11', onPick: () => void mac!.menu('fullscreen') }, { label: t('Minimize'), onPick: () => void mac!.menu('minimize') }]],
  ['Help', [{ label: t('Licenses'), onPick: () => void mac!.menu('licenses') }, { label: t('About Blattwerk'), onPick: about }]],
] : [])

export const COLORS = ['#13c965', '#366cbf', '#c0392b', '#d98e04', '#8e5bd0', '#0f9aa8']
export function TagDialog({ id, onClose, onDone }: { id?: string; onClose: () => void; onDone?: (id: string) => void }) {
  const t = useT()
  const { tags } = useData()
  const tag = tags.find((x) => x.id === id)
  const [color, setColor] = useState(tag?.color ?? COLORS[tags.length % COLORS.length])
  return (
    <AskDialog title={t(tag ? 'Edit tag' : 'New tag')} label={t('Tag name')} value={tag?.name} ok={t(tag ? 'Save' : 'Create')} onClose={onClose}
      onOk={(name) => {
        const key = id ?? uid()
        update((d) => ({ ...d, tags: tag ? d.tags.map((x) => (x.id === key ? { ...x, name, color } : x)) : [...d.tags, { id: key, name, color }] }))
        onDone?.(key)
      }}>
      <fieldset className="swatches">
        <legend>{t('Color')}</legend>
        {COLORS.map((c) => <label key={c} style={{ background: c }}><input type="radio" name="tag-color" checked={color === c} onChange={() => setColor(c)} aria-label={c} /></label>)}
      </fieldset>
    </AskDialog>
  )
}

export const VIEWS = [
  { id: 'all', label: 'All projects', title: 'All projects', icon: <FilesIcon size={18} /> },
  { id: 'own', label: 'Your workspace', title: 'Your workspace', icon: <UserIcon size={18} /> },
  { id: 'shared', label: 'Shared with you', title: 'Shared with you', icon: <UsersIcon size={18} /> },
  { id: 'archive', label: 'Archive', title: 'Archived projects', icon: <ArchiveIcon size={18} /> },
]

function Sidebar({ at, account }: { at: string; account: Account }) {
  const t = useT()
  const { name } = usePrefs()
  const { projects, tags } = useData()
  const fresh = useNew()
  const [dialog, setDialog] = useState<string | null>(null)
  const item = (id: string, label: string, icon: ReactNode, href: string, end?: ReactNode) => (
    <a className="side-item" href={href} aria-current={at === id ? 'page' : undefined}>{icon}<span>{label}</span>{end}</a>
  )
  const many = (of: (p: Project) => boolean) => <small>{projects.filter((p) => !p.trashed && !p.archived && of(p)).length}</small>
  const tagRows = tags.map((x) => (
      <li key={x.id} className="side-tag">
        {item(`tag-${x.id}`, x.name, <span className="dot" style={{ background: x.color }} />, `#/list/tag-${x.id}`, fresh && many((p) => p.tags.includes(x.id)))}
        <Menu className="icon-button" label={`${t('Actions')}: ${x.name}`} items={[
          { label: t('Edit tag'), onPick: () => setDialog(x.id) },
          {
            label: t('Delete tag'), danger: true, onPick: () => {
              if (at === `tag-${x.id}`) location.hash = '#/'
              update((d) => ({ ...d, tags: d.tags.filter((y) => y.id !== x.id), projects: d.projects.map((p) => ({ ...p, tags: p.tags.filter((y) => y !== x.id) })) }))
            },
          },
        ]}><DotsThreeVerticalIcon size={18} weight="bold" /></Menu>
      </li>
    ))
  const edit = dialog !== null && <TagDialog id={dialog || undefined} onClose={() => setDialog(null)} />
  if (fresh) return (
    <aside className="sidebar">
      <nav className="side-top" aria-label={t('Menu')}>
        <ul>
          <li>{item('all', t('All projects'), null, '#/', many(() => true))}</li>
          {VIEWS.slice(1).map((v) => <li key={v.id}>{item(v.id, t(v.label), null, `#/list/${v.id}`)}</li>)}
          <li>{item('trash', t('Trash'), null, '#/list/trash')}</li>
        </ul>
        <div className="side-title"><h2>{t('Tags')}</h2><button type="button" className="icon-button" aria-label={t('New tag')} title={t('New tag')} onClick={() => setDialog('')}><Icon name="add" /></button></div>
        {tags.length ? <ul>{tagRows}</ul> : <p className="side-hint">{t('Sort your projects with tags of your own.')}</p>}
        <div className="side-title"><h2>{t('Tools')}</h2></div>
        <ul>
          <li>{item('library', t('Library'), null, '#/library')}</li>
          <li>{item('templates', t('Templates'), null, '#/templates')}</li>
        </ul>
      </nav>
      <nav className="side-ends" aria-label={t('Account')}>
        <a href="#/help" aria-label={t('How it works')} title={t('How it works')} aria-current={at === 'help' ? 'page' : undefined}><QuestionIcon size={20} /></a>
        <Menu place="above" label={t('Settings')} items={account.items}><GearIcon size={20} /></Menu>
      </nav>
      {edit}
    </aside>
  )
  return (
    <aside className="sidebar">
      <nav className="side-top" aria-label={t('All projects')}><div>
        <ul>
          <li>{item('all', t('All projects'), VIEWS[0].icon, '#/')}</li>
          <li className="side-line" />
          {VIEWS.slice(1).map((v) => <li key={v.id}>{item(v.id, t(v.label), v.icon, `#/list/${v.id}`)}</li>)}
          <li className="side-line" />
          <li>
            <div className="side-tags"><TagSimpleIcon size={18} className="flip" /><span>{t('Project tags')}</span>
              <button type="button" aria-label={t('New tag')} onClick={() => setDialog('')}><PlusIcon size={14} /></button></div>
            {!tags.length && <p className="side-hint">{t('Sort your projects with tags of your own.')}</p>}
          </li>
          {tagRows}
        </ul>
        <div className={`side-line${tags.length ? '' : ' far'}`} />
        {item('library', t('Library'), <BookBookmarkIcon size={18} />, '#/library', <span className="badge">{t('New')}</span>)}
        {item('trash', t('Trash'), <TrashIcon size={18} />, '#/list/trash')}
      </div></nav>
      <nav className="side-bottom" aria-label={t('Account')}>
        <div className="side-account">
          <Menu className="side-item" place="side" items={account.items}><UserCircleIcon size={18} /><span>{name === 'Your name' ? t(name) : name}</span><DotsThreeVerticalIcon size={18} /></Menu>
        </div>
        <div className="side-tools">
          <Menu className="side-help" place="above" label={t('Help')} items={[{ label: t('How it works'), href: '#/help' }, { label: t('Templates'), href: '#/templates' }]}><QuestionIcon size={18} /></Menu>
          <ThemeSwitch />
        </div>
      </nav>
      <div className="side-sign">{t('LaTeX workspace')}</div>
      {edit}
    </aside>
  )
}

function Footer() {
  const t = useT()
  const { lang } = usePrefs()
  return (
    <footer className="footer">
      <div className="footer-end">
        <span>© {new Date().getFullYear()} Blattwerk</span>
        <Menu label={t('Language')} place="above" items={[
          { label: 'English', selected: lang === 'en', onPick: () => setPrefs({ lang: 'en' }) },
          { label: 'Deutsch', selected: lang === 'de', onPick: () => setPrefs({ lang: 'de' }) },
        ]}><TranslateIcon size={18} /> {lang === 'en' ? 'English' : 'Deutsch'}</Menu>
      </div>
    </footer>
  )
}

export function StorageWarning() {
  const t = useT()
  const why = useStorageFailed()
  const text = {
    browser: 'Your browser is not saving changes. Download your projects before you close this page.',
    denied: 'Blattwerk may not use the folder Documents/Blattwerk, so nothing is being saved. Allow it in System Settings under Privacy & Security, Files & Folders, and then come back here.',
    full: 'There is no space left on the disk, so nothing is being saved. Make some room; saving then goes on by itself.',
    trash: 'This could not be put in the macOS Trash, so it was not deleted.',
    unread: 'Some files in Documents/Blattwerk could not be read. They were left as they are and are not shown here.',
    away: 'The folder of a project can’t be reached, so its changes are not saved yet. Connect the drive again; saving then goes on by itself.',
    locked: 'A project folder can’t be written to, so its changes are not saved. Check in the Finder whether the folder or a file in it is locked.',
    cloud: 'Some files are still in iCloud and are being downloaded. They appear as soon as they are on this Mac.',
    other: 'Saving does not work right now. Blattwerk keeps trying; leave this window open.',
  }
  return why ? <div className="storage" role="alert">{t(text[why])}</div> : null
}

/** The top of the new interface, the same on every page outside of a project. */
function Top({ phone, account }: { phone: boolean; account: Account }) {
  const t = useT()
  const { projects, tags } = useData()
  const make = useNewProject()
  const [ask, setAsk] = useState<'' | 'find' | 'about'>('')
  useFind(true, () => setAsk('find'))
  const places: Item[] = [{ label: t('All projects'), href: '#/' }, ...VIEWS.slice(1).map((v): Item => ({ label: t(v.label), href: `#/list/${v.id}` })), { label: t('Trash'), href: '#/list/trash' }, ...tags.map((x): Item => ({ label: x.name, icon: <span className="dot" style={{ background: x.color }} />, href: `#/list/tag-${x.id}` }))]
  const tools: Item[] = [{ label: t('Library'), href: '#/library' }, { label: t('Templates'), href: '#/templates' }, { label: t('How it works'), href: '#/help' }]
  const app = appMenus(t, () => setAsk('about')), name = <><Leaf /><b>Blattwerk</b></>
  const menu: Item[] = [...(phone ? [...places, { kind: 'line' }, ...tools, { kind: 'line' }, ...account.items, ...(app.length ? [{ kind: 'line' }] : [])] as Item[] : []), ...app.map(([label, items]): Item => ({ label: t(label), sub: items }))]
  const lost = (p: Project) => Boolean(p.away && !p.files.length), live = projects.filter((p) => !p.trashed && !lost(p)), hint = t('Search all projects')
  return (
    <header className="top">
      <div className="top-start">
        {menu.length ? <><a className="top-logo" href="#/" aria-label="Blattwerk"><Leaf /></a><Menu className="top-name" items={menu}><span>Blattwerk</span><Icon name="chevron" /></Menu></> : <a className="top-home" href="#/">{name}</a>}
      </div>
      <FindButton hint={hint} onClick={() => setAsk('find')} />
      {make.button}
      {make.node}
      {ask === 'about' && <About onClose={() => setAsk('')} />}
      {ask === 'find' && (
        <Finder hint={hint} onClose={() => setAsk('')} commands={asCommands([[t('New project'), make.items], [t('View'), [...places, ...tools]], [t('Account'), account.items], ...app.map(([label, items]): [string, Item[]] => [t(label), items])])}
          things={[...projects].sort((a, b) => Number(a.trashed) - Number(b.trashed) || b.modified - a.modified).map((p) => ({ group: t('Projects'), label: p.title, more: p.trashed ? t('Trash') : p.away ? t('Not available') : p.archived ? t('Archive') : undefined, run: () => { location.hash = p.trashed ? '#/list/trash' : lost(p) ? '#/' : `#/project/${p.id}` } }))}
          text={(what, most) => {
            const out: Row[] = []
            for (const p of live) { for (const l of linesWith(p.files, what, most - out.length)) out.push({ group: t('Text'), label: l.text, more: `${p.title}, ${l.line}`, run: () => { location.hash = `#/project/${p.id}/${encodeURIComponent(`${l.file}:${l.line}`)}` } }); if (out.length >= most) break }
            return out
          }} />
      )}
    </header>
  )
}

export function Shell({ at, children }: { at: string; children: ReactNode }) {
  const t = useT()
  const phone = useMedia('(max-width: 767.98px)')
  const scroll = useRef<HTMLDivElement>(null)
  const fresh = useNew(), account = useAccountMenu()
  useCommand('settings', account.settings)
  useEffect(() => { scroll.current?.scrollTo(0, 0) }, [at])
  return (
    <div className="shell">
      <button type="button" className="skip-link" onClick={() => document.getElementById('content')?.focus()}>{t('Skip to content')}</button>
      <Banner />
      {fresh ? <Top phone={phone} account={account} /> : <TopNav account={account} />}
      <div className="under">
        {!phone && <Sidebar at={at} account={account} />}
        <div className="right-side">
          <div className="scroll" ref={scroll}>
            <StorageWarning />
            <div className="page"><main id="content" tabIndex={-1}>{children}</main></div>
            {!fresh && <Footer />}
          </div>
        </div>
      </div>
      {account.node}
    </div>
  )
}
