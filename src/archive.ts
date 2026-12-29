/** One .zip with everything: readable folders for people, and backup.json with what is needed to put it all back. */
import { getData, update, type Collection, type Data, type FileEntry, type Project, type Tag } from './store'
import { withBackup } from './collections'
import { restored } from './latex/shelf'
import { safe, saveAs } from './latex/convert'

const LIST = 'backup.json'
const MARK = 'blattwerk-backup'
/** Text files and pictures lie at `path` in the .zip; `type` is the start of a picture's data: URL. */
interface SavedFile { name: string; path?: string; type?: string; data?: string }
type SavedProject = Omit<Project, 'files'> & { files: SavedFile[] }
interface Saved { format: string; version: number; saved: string; library: string; tags: Tag[]; projects: SavedProject[]; /** Since 1.1. */ collections?: Collection[] }

/** A name nobody has used yet; upper and lower case count as the same, as on most computers. */
const unique = (name: string, taken: Set<string>) => {
  let out = name
  for (let n = 2; taken.has(out.toLowerCase()); n++) out = name.replace(/(\.\w+)?$/, (end) => ` (${n})${end}`)
  taken.add(out.toLowerCase())
  return out
}

/** Answers with the projects that could not be put in, because their folder is not there right now. */
export async function exportBackup() {
  const { projects: every, tags, library, collections } = getData(), projects = every.filter((p) => !p.away)
  const zip = new (await import('jszip')).default(), folders = new Set<string>()
  // Where a project lies on this Mac is nobody else's business.
  const list = projects.map(({ place: _, away: __, into: ___, ...p }): SavedProject => {
    const dir = unique(safe(p.title).replace(/^\.+|[. ]+$/g, '').slice(0, 80) || 'project', folders), taken = new Set<string>()
    const files = p.files.map((f): SavedFile => {
      const cut = f.data?.indexOf(',') ?? -1, type = f.data?.slice(0, cut)
      if (f.data && !type?.endsWith(';base64')) return { name: f.name, data: f.data }
      const parts = f.name.split('/').map(safe).filter((x) => x && x !== '.' && x !== '..')
      const path = `projects/${dir}/${unique(parts.join('/') || 'file', taken)}`
      zip.file(path, f.data ? f.data.slice(cut + 1) : f.content, { base64: !!f.data })
      return { name: f.name, path, type }
    })
    return { ...p, files }
  })
  const now = new Date()
  zip.file('library.bib', library)
  zip.file(LIST, JSON.stringify({ format: MARK, version: 1, saved: now.toISOString(), library, tags, projects: list, collections } satisfies Saved, null, 1))
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
  saveAs(await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' }), `Blattwerk-Backup-${day}.zip`)
  return every.filter((p) => p.away).map((p) => p.title)
}

const text = (x: unknown): x is string => typeof x === 'string'
const id = (x: unknown): x is string => text(x) && /^[\w-]{1,200}$/.test(x)
const all = <T,>(x: unknown, ok: (y: T) => boolean): x is T[] => Array.isArray(x) && x.every((y) => !!y && ok(y as T))

/** Reads a backup completely before anything is changed. `null`: some other file. An error: a damaged backup. */
export async function readBackup(file: File): Promise<Data | null> {
  const zip = await (await import('jszip')).default.loadAsync(file).catch(() => null), list = zip?.file(LIST)
  if (!zip || !list) return null
  const s: Saved = JSON.parse(await list.async('string'))
  if (s?.format !== MARK) return null
  if (s.version !== 1 || !text(s.library) || !(s.collections === undefined || all<Collection>(s.collections, (c) => id(c.id) && text(c.name) && !!c.name.trim() && all<string>(c.keys, text)))
    || !all<Tag>(s.tags, (t) => id(t.id) && text(t.name) && /^#[0-9a-f]{3,8}$/i.test(t.color))
    || !all<SavedProject>(s.projects, (p) => id(p.id) && text(p.title) && Number.isFinite(p.created) && Number.isFinite(p.modified) && Array.isArray(p.tags) && p.tags.every(id) && (p.shelves == null || all<string>(p.shelves, id)) && (p.quiet == null || all<string>(p.quiet, text))
      && all<SavedFile>(p.files, (f) => text(f.name) && !!f.name && (text(f.path) || text(f.data)) && (f.type === undefined || /^data:[\w.+/-]*;base64$/.test(f.type)) && (f.data === undefined || /^data:/.test(f.data))))) throw new Error('damaged backup')
  const known = new Set(s.tags.map((t) => t.id))
  const open = async (f: SavedFile): Promise<FileEntry> => {
    if (f.data !== undefined) return { name: f.name, content: '', data: f.data }
    const z = zip.file(f.path!)
    if (!z) throw new Error('missing file')
    return f.type ? { name: f.name, content: '', data: `${f.type},${await z.async('base64')}` } : { name: f.name, content: await z.async('string') }
  }
  const projects = await Promise.all(s.projects.map(async (p): Promise<Project> => ({
    id: p.id, title: p.title, created: p.created, modified: p.modified, archived: p.archived === true, trashed: p.trashed === true,
    tags: p.tags.filter((t) => known.has(t)), ...(p.shelves ? { shelves: p.shelves } : {}), ...(p.quiet?.length ? { quiet: p.quiet } : {}), files: await Promise.all(p.files.map(open)),
  })))
  return { projects, tags: s.tags.map(({ id, name, color }) => ({ id, name, color })), library: s.library, collections: (s.collections ?? []).map(({ id, name, keys }) => ({ id, name, keys })) }
}

export interface Restored { projects: number; copies: number; tags: number; sources: number; collections: number; kept: number }
const lines = (s: string) => s.replaceAll('\r\n', '\n')
const alike = (a: Project, b: Project) => a.title === b.title && a.files.length === b.files.length
  && a.files.every((f) => b.files.some((g) => g.name === f.name && lines(g.content) === lines(f.content) && g.data === f.data))

/** Adds what is missing. Nothing that is already here gets overwritten: a project that changed since comes in as a second one. */
export function restore(backup: Data, word: string): Restored {
  const done: Restored = { projects: 0, copies: 0, tags: 0, sources: 0, collections: 0, kept: 0 }
  update((d) => {
    const tags = [...d.tags], as = new Map<string, string>()
    for (const t of backup.tags) {
      const same = tags.find((x) => x.id === t.id) ?? tags.find((x) => x.name === t.name && x.color === t.color)
      if (!same) { tags.push(t); done.tags++ }
      as.set(t.id, same?.id ?? t.id)
    }
    const got = restored(d.library, backup.library), { data, as: shelf, takes } = withBackup(d, backup, got.library, got.stayed)
    done.sources = got.added; done.kept = got.kept; done.collections = data.collections.length - d.collections.length
    const projects = [...data.projects]
    for (const b of backup.projects) {
      const { shelves, quiet, ...rest } = b, own = shelves?.flatMap((c) => shelf.get(c) ?? []), silent = quiet?.filter(takes)
      // Without a single collection that is known, nothing counts as chosen.
      const p: Project = { ...rest, tags: b.tags.map((t) => as.get(t)!), ...(own && (own.length || !shelves!.length) ? { shelves: own } : {}), ...(silent?.length ? { quiet: silent } : {}) }, i = projects.findIndex((x) => x.id === p.id)
      if (i < 0) { projects.push(p); done.projects++; continue }
      const old = projects[i], copy = `${p.id}-${p.modified}`
      if (alike(old, p)) {
        const next = { ...old, tags: [...new Set([...old.tags, ...p.tags])], archived: !!old.archived && !!p.archived, trashed: !!old.trashed && !!p.trashed, shelves: old.shelves ?? p.shelves, quiet: old.quiet ?? p.quiet }
        if (next.shelves !== old.shelves || next.quiet !== old.quiet || next.tags.length > old.tags.length || next.archived !== !!old.archived || next.trashed !== !!old.trashed) projects[i] = next
      } else if (!projects.some((x) => x.id === copy)) { projects.push({ ...p, id: copy, title: `${p.title} (${word})` }); done.copies++ }
    }
    return { ...data, projects, tags }
  })
  return done
}
