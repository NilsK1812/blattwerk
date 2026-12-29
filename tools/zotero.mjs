/** A stand-in for the Zotero on this computer, with made-up sources only. It answers as server_localAPI.js and search.js of Zotero 7 and 10 do; `z.version` says which. The real one is never asked in a check. */
import { createServer } from 'node:http'

const esc = (s) => String(s).replace(/[{}\\]/g, (c) => (c === '\\' ? '{\\textbackslash}' : `\\${c}`)).replace(/[#$%&_]/g, '\\$&')
const KINDS = { book: ['book', 'book'], journalArticle: ['article', 'article'], webpage: ['online', 'misc'], bookSection: ['incollection', 'incollection'], report: ['report', 'techreport'] }
/** The fields as the two translators of Zotero write them, also those that must never get into a project. */
function written(d, form) {
  if (d.itemType === 'note' || d.itemType === 'attachment') return ''
  const lax = form === 'biblatex', year = /\d{4}/.exec(d.date ?? '')?.[0], who = (kind) => (d.creators ?? []).filter((c) => c.creatorType === kind).map((c) => (c.name ? `{${esc(c.name)}}` : `${esc(c.lastName)}, ${esc(c.firstName)}`)).join(' and ')
  const extra = (d.extra ?? '').split('\n').filter((l) => l && !/^citation key:/i.test(l)).join('\n'), f = {
    title: esc(d.title ?? ''), publisher: esc(d.publisher ?? ''), volume: d.volume, isbn: d.ISBN, url: d.url, doi: d.DOI, abstract: esc(d.abstractNote ?? ''), pages: d.pages?.replace(/-/g, '--'), author: who('author'), editor: who('editor'),
    [lax ? 'journaltitle' : 'journal']: esc(d.publicationTitle ?? ''), ...(lax ? { date: d.date } : { year }), note: esc(extra), keywords: (d.tags ?? []).map((t) => t.tag).join(', '), file: d.path && `Volltext:${d.path}:application/pdf`, ...d.raw,
  }
  const month = !lax && /\d{4}-(\d\d)/.exec(d.date ?? '')?.[1], key = /^citation key: (.+)$/im.exec(d.extra ?? '')?.[1] ?? d.citationKey ?? `erzeugt_${d.key.toLowerCase()}`
  return `\n@${(KINDS[d.itemType] ?? ['misc', 'misc'])[lax ? 0 : 1]}{${key}${Object.entries(f).filter(([, v]) => v).map(([k, v]) => `,\n\t${k} = {${v}}`).join('')}${month ? `,\n\tmonth = ${'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')[month - 1]}` : ''},\n}\n`
}
/** `z`: { user, items, collections: [{ key, name, parent, items }], groups: [{ id, name, items, collections }] }. `z.act(url, answer)` may spoil an answer. */
export async function zotero(z) {
  const asked = [], server = createServer((q, r) => {
    const u = new URL(q.url, 'http://x'), get = (n) => u.searchParams.get(n); asked.push(`${q.method} ${q.url}`)
    const say = (status, body, more = {}) => { const a = { status, body: typeof body === 'string' ? body : JSON.stringify(body, null, 4), head: { 'X-Zotero-Version': z.version ?? '10.0.10', 'Zotero-API-Version': '3', 'Zotero-Schema-Version': '41', 'Content-Type': 'application/json', ...more } }; if (status === 500) delete a.head['Zotero-API-Version']; if (z.act?.(u, a, r) === true) return; r.writeHead(a.status, a.head).end(a.body) }
    if (q.method !== 'GET') return say(500, 'Only reading')
    if (z.off) return say(403, 'Local API is not enabled')
    const m = /^\/api\/(?:users\/0|groups\/(\d+))\/(?:(groups)|(collections)|(?:collections\/(\w+)\/)?items(\/top)?)$/.exec(u.pathname), lib = m?.[1] ? z.groups?.find((g) => String(g.id) === m[1]) : z
    if (!m || !lib) return say(404, 'Not found')
    const library = m[1] ? { type: 'group', id: lib.id, name: lib.name } : { type: 'user', id: z.user ?? 0, name: z.user ? 'jemand' : 'My Library' }
    let all
    if (m[2]) all = (z.groups ?? []).map((g) => ({ id: g.id, version: 1, data: { id: g.id, name: g.name } }))
    else if (m[3]) all = (lib.collections ?? []).map((c) => ({ key: c.key, version: 1, library, meta: { numItems: c.items.filter((k) => lib.items.some((d) => d.key === k && !d.deleted)).length }, data: { key: c.key, name: c.name, parentCollection: c.parent ?? false } }))
    else {
      // A collection that is not there (any more) is no condition for Zotero: then the whole library comes.
      const of = m[4] && lib.collections?.find((c) => c.key === m[4]), gone = new Set(lib.items.filter((d) => d.deleted).map((d) => d.key))
      const keys = get('itemKey')?.split(','), form = (get('include') ?? '').split(',').find((x) => /^bib(la)?tex$/.test(x))
      let some = lib.items.filter((d) => !gone.has(d.key) && !gone.has(d.parentItem) && (!of || of.items.includes(d.key)) && (!keys || keys.includes(d.key)))
      // With “/top” no file, note or annotation of an entry comes along. Without it they all do since Zotero 8, also when only the entry was asked for.
      if (m[5]) some = some.filter((d) => !d.parentItem)
      else if (parseInt(z.version ?? '10') > 7) for (let i = 0; i < 2; i++) { const have = new Set(some.map((d) => d.key)); some = lib.items.filter((d) => have.has(d.key) || (have.has(d.parentItem) && !gone.has(d.key))) }
      all = some.map((d) => ({ key: d.key, version: 1, library, meta: {}, get data() { const { raw, path, deleted, ...x } = d; return d.parentItem ? x : { ...x, collections: (lib.collections ?? []).filter((c) => c.items.includes(d.key)).map((c) => c.key) } }, ...(form ? { get [form]() { return written(d, form) } } : {}) }))
    }
    const start = Number(get('start') ?? 0), limit = Number(get('limit')) || all.length
    say(200, all.slice(start, start + limit), { 'Total-Results': String(all.length) })
  })
  await new Promise((ok) => server.listen(z.port ?? 0, '127.0.0.1', ok))
  return { z, asked, port: server.address().port, end: () => { server.closeAllConnections(); return new Promise((ok) => server.close(ok)) } }
}
/** A key as Zotero makes them, always the same for the same number. */
export const mark = (n, head = 'QX') => { let s = ''; for (let i = 0; i < 6; i++, n = Math.floor(n / 33)) s = '23456789ABCDEFGHIJKLMNPQRSTUVWXYZ'[n % 33] + s; return head + s }
/** What hangs on an entry in a real library: a PDF with a marked place, and a note. */
export const files = (n) => [{ key: mark(n, 'PD'), itemType: 'attachment', parentItem: mark(n), title: 'GEHEIM.pdf', path: '/Users/jemand/GEHEIM.pdf' }, { key: mark(n, 'AN'), itemType: 'annotation', parentItem: mark(n, 'PD'), annotationText: 'GEHEIM' }, { key: mark(n, 'NT'), itemType: 'note', parentItem: mark(n), note: 'GEHEIM' }]
export const book = (n, more = {}) => ({ key: mark(n), itemType: 'book', title: `Erfundenes Buch ${n}`, creators: [{ creatorType: 'author', firstName: 'Erika', lastName: `Beispiel${n}` }], date: String(1950 + (n % 70)), publisher: 'Beispielverlag', ...more })
