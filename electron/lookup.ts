/**
 * Asks public catalogues about one DOI or ISBN. Only these four servers can be reached from here, only over https,
 * and all they get is the number: no name, no account, no cookies, nothing about the project or this Mac.
 */
import { session, type Session } from 'electron'
import { fromCrossref, fromDatacite, fromDnb, fromOpenLibrary, type Id, type Looked, type Source } from '../src/latex/lookup'

const HOSTS = ['api.crossref.org', 'api.datacite.org', 'services.dnb.de', 'openlibrary.org']
const WAIT = 15_000, MAX = 2 * 1024 * 1024
class Trouble extends Error { constructor(public kind: 'offline' | 'busy' | 'other') { super(kind) } }

const lines = new Map<string, Session>()
/** A connection that reaches nothing but these servers, only over https. */
export function closed(name: string, hosts: string[]): Session {
  const known = lines.get(name)
  if (known) return known
  // Kept only in memory and shared with nothing else.
  const own = session.fromPartition(name, { cache: false })
  own.setUserAgent('LaTeX-Editor', 'en')
  own.webRequest.onBeforeRequest((d, go) => { const u = new URL(d.url); go({ cancel: u.protocol !== 'https:' || !hosts.includes(u.hostname) || !!u.port || !!u.username }) })
  own.setPermissionRequestHandler((_, __, ok) => ok(false))
  lines.set(name, own)
  return own
}

/** The answer as text, or nothing when the catalogue does not know the number. */
async function ask(url: string, type: string, again = true): Promise<string | null> {
  const u = new URL(url)
  if (u.protocol !== 'https:' || !HOSTS.includes(u.hostname)) throw new Trouble('other')
  const stop = AbortSignal.timeout(WAIT)
  let r: Response
  try { r = await closed('lookup', HOSTS).fetch(url, { headers: { accept: type }, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', signal: stop }) } catch { throw new Trouble('offline') }
  if (r.status === 404) return null
  if (r.status === 429 || r.status === 503) {
    await r.body?.cancel().catch(() => {})
    if (!again) throw new Trouble('busy')
    await new Promise((ok) => setTimeout(ok, 2500))
    return ask(url, type, false)
  }
  if (!r.ok || !r.body) throw new Trouble('other')
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (const from = r.body.getReader(); ;) {
      const { done, value } = await from.read()
      if (done) break
      size += value.length
      if (size > MAX) { void from.cancel(); throw new Trouble('other') }
      parts.push(value)
    }
  } catch (e) { throw e instanceof Trouble ? e : new Trouble('offline') }
  return Buffer.concat(parts).toString('utf8')
}
const json = async (url: string) => { const s = await ask(url, 'application/json'); if (s === null) return null; try { return JSON.parse(s) as unknown } catch { throw new Trouble('other') } }

/** One after the other: the next catalogue is asked only when the one before did not know the number. */
export async function lookup({ kind, value }: Id): Promise<Looked> {
  const crossref = async () => fromCrossref(await json(`https://api.crossref.org/works/${encodeURIComponent(value)}`))
  const datacite = async () => fromDatacite(await json(`https://api.datacite.org/dois/${encodeURIComponent(value)}`))
  const library = async () => fromOpenLibrary(await json(`https://openlibrary.org/api/books?bibkeys=ISBN:${value}&format=json&jscmd=data`), value)
  const dnb = async () => fromDnb((await ask(`https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&query=num%3D${value}&recordSchema=MARC21-xml&maximumRecords=5`, 'application/xml')) ?? '', value)
  // Books from German-speaking countries are best known in Frankfurt.
  const order: (() => Promise<Source | null>)[] = kind === 'doi' ? [crossref, datacite] : value.startsWith('9783') ? [dnb, library] : [library, dnb]
  let problem: Looked['problem'] = 'none'
  for (const next of order) {
    try { const source = await next(); if (source) return { source } } catch (e) { problem = e instanceof Trouble ? e.kind : 'other' }
  }
  return { problem }
}
