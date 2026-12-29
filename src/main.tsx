import { lazy, Suspense, useEffect, useLayoutEffect, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/noto-sans/latin-400.css'
import '@fontsource/noto-sans/latin-600.css'
import '@fontsource/noto-sans/latin-700.css'
import '@fontsource/noto-sans/latin-ext-400.css'
import '@fontsource/noto-sans/latin-ext-600.css'
import '@fontsource/dm-mono/latin-400.css'
import '@fontsource/noto-sans-mono/latin-400.css'
import '@fontsource/cmu-serif/500.css'
import '@fontsource/cmu-serif/500-italic.css'
import '@fontsource/cmu-serif/700.css'
import '@fontsource/cmu-serif/700-italic.css'
import '@fontsource/cmu-sans-serif/500.css'
import '@fontsource/cmu-sans-serif/700.css'
import '@fontsource/cmu-typewriter-text/500.css'
import '@fontsource/cmu-typewriter-text/700.css'
import '@fontsource-variable/instrument-sans/wght.css'
import '@fontsource/commit-mono/400.css'
import '@fontsource/commit-mono/500.css'
import './styles.css'
import './new.css'
import { load, useData, useNew, usePrefs } from './store'
import { useT } from './i18n'
import { useMedia } from './ui'
import { Shell, VIEWS } from './Shell'
import { Conflict } from './Conflict'
import { Projects } from './Projects'
import { Library } from './Library'
import { Help, Templates } from './Pages'

const Editor = lazy(() => import('./Editor'))

const useHash = () => useSyncExternalStore((f) => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, () => location.hash)

/** The parts of the address after the #, or nothing if it is broken. */
const parts = (hash: string) => { try { return hash.split('/').slice(1).map(decodeURIComponent) } catch { return [] } }

function App() {
  const hash = useHash()
  const [route = '', arg = '', extra = ''] = parts(hash)
  const { theme, lang } = usePrefs()
  const { projects, tags } = useData()
  const t = useT()
  const systemDark = useMedia('(prefers-color-scheme: dark)')
  // A project whose folder is missing since the start has nothing to show yet.
  const project = route === 'project' ? projects.find((p) => p.id === arg && !(p.away && !p.files.length)) : undefined
  const found = /^(.+):(\d+)$/.exec(extra)
  const page = !arg && ['library', 'templates', 'help'].includes(route)
  const list = route === 'list' && !extra && (arg === 'trash' || VIEWS.some((v) => v.id === arg) || tags.some((x) => `tag-${x.id}` === arg))
  // Whatever leads nowhere shows the overview, and the address says so too.
  const lost = !project && !page && !list && !['', '#', '#/'].includes(hash)
  useEffect(() => { if (lost) history.replaceState(null, '', '#/') }, [lost, hash])
  useEffect(() => { document.documentElement.dataset.theme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme }, [theme, systemDark])
  const fresh = useNew()
  useLayoutEffect(() => { document.documentElement.dataset.look = fresh ? 'new' : 'classic' }, [fresh])
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  useEffect(() => { document.title = project ? project.title : lang === 'de' ? 'Deine Projekte - Blattwerk, LaTeX-Editor' : 'Your projects - Blattwerk, LaTeX Editor' }, [project, lang])

  if (project) return <Suspense fallback={<p className="loading" role="status">{t('Loading')}…</p>}><Editor key={project.id} project={project} pdf={extra === 'pdf'} at={found ? { file: found[1], line: Number(found[2]) } : undefined} /></Suspense>
  if (page && route === 'library') return <Shell at="library"><Library /></Shell>
  if (page && route === 'templates') return <Shell at="templates"><Templates /></Shell>
  if (page && route === 'help') return <Shell at="help"><Help /></Shell>
  const view = list ? arg : 'all'
  return <Shell at={view}><Projects key={view} view={view} /></Shell>
}

load().then(() => createRoot(document.getElementById('root')!).render(<><App /><Conflict /></>))
