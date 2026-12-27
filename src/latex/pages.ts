/** Breaks the rendered document into sheets of paper, the way a printed document breaks. */
import type { Layout, PageStyle } from './layout'

const ATOMIC = '.katex, img, .eq, figure, .tablewrap, .noimg, .row, .box, .latex, .rule, .title, svg, h1, h2, h3, h4, h5, h6'
const HEADING = 'h2, h3, h4, h5, h6'
const MAX_PAGES = 800
const el = (cls: string, html = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; return d }
const px = (v: number) => `${v.toFixed(2)}px`

/** Everything a sheet needs to know about sizes travels as CSS variables. */
export function dress(node: HTMLElement, page: Layout) {
  node.lang = page.lang
  const set = (k: string, v: string) => node.style.setProperty(k, v)
  set('--w', px(page.w)); set('--h', px(page.h)); set('--text', px(page.w - page.left - page.right))
  page.sizes.forEach((s, i) => { set(`--z${i + 1}`, px(s)); set(`--l${i + 1}`, px(page.leads[i])); set(`--t${i + 1}`, `${page.tracks[i].toFixed(4)}em`) })
  set('--st', String(page.stretch)); set('--indent', px(page.indent)); set('--skip', px(page.skip))
  node.classList.toggle('koma', page.koma)
  node.classList.toggle('slides', page.slides)
}

interface Bit { node: Text | Element; top: number; mid: number; bottom: number; left: number }
interface Line { mid: number; bottom: number; first: Bit; block: Element | null }

/** The lines of a block as the browser laid them out. */
function linesOf(root: Element): Line[] {
  const lines: Line[] = [], leads = new Map<Element, number>(), range = document.createRange()
  let last: Bit | undefined
  const add = (b: Bit) => {
    const line = lines.at(-1)
    if (!line || !last || b.mid > line.mid + 10 || (b.mid > line.mid + 4 && b.left < last.left)) lines.push({ mid: b.mid, bottom: b.bottom, first: b, block: (b.node instanceof Element ? b.node : b.node.parentElement)!.closest('p, li, dt, dd, pre, a') })
    else line.bottom = Math.max(line.bottom, b.bottom)
    last = b
  }
  const walk = (n: Node) => {
    if (n instanceof Text) {
      if (!n.data.trim()) return
      const parent = n.parentElement!
      let lead = leads.get(parent)
      if (lead === undefined) leads.set(parent, lead = parseFloat(getComputedStyle(parent).lineHeight) || 0)
      range.selectNodeContents(n)
      for (const r of range.getClientRects()) if (r.width > 0) { const mid = (r.top + r.bottom) / 2; add({ node: n, top: r.top, mid, bottom: mid + (lead || r.height) / 2, left: r.left }) }
    } else if (n instanceof Element) {
      if (n.matches(ATOMIC)) { const r = n.getBoundingClientRect(); if (r.height) add({ node: n, top: r.top, mid: (r.top + r.bottom) / 2, bottom: r.bottom, left: r.left }) } else n.childNodes.forEach(walk)
    }
  }
  walk(root)
  return lines
}

/** Where in the text of `node` the line below `cut` starts. */
function offsetBelow(node: Text, cut: number) {
  const range = document.createRange(), size = node.data.length
  const below = (i: number) => {
    for (let k = i; k < Math.min(size, i + 8); k++) {
      range.setStart(node, k); range.setEnd(node, k + 1)
      // A letter after an automatic hyphen reports the hyphen's box first.
      const all = range.getClientRects(), r = all[all.length - 1]
      if (r && r.width) return (r.top + r.bottom) / 2 > cut
    }
    return false
  }
  let lo = 0, hi = size
  while (lo < hi) { const m = (lo + hi) >> 1; if (below(m)) hi = m; else lo = m + 1 }
  return lo
}

const nothingBefore = (n: Node) => { for (let p = n.previousSibling; p; p = p.previousSibling) if (p.textContent!.trim() || (p instanceof Element && (p.matches(ATOMIC) || p.querySelector('img')))) return false; return true }

/** Splits a block so that its first part ends above `limit`. The rest stays in `block`; the first part is returned. */
function split(block: Element, limit: number, tall: boolean): Element | null {
  if (block.matches('.tablewrap')) return tall || block.matches('.long') ? splitRows(block, limit) : null
  if (block.matches(ATOMIC)) return null
  const lines = linesOf(block)
  let k = 0
  while (k < lines.length && lines[k].bottom <= limit + 0.5) k++
  if (k >= lines.length) return null
  // No single line of a paragraph is left alone on either side of the break.
  const run = (from: number, step: number) => { let n = 0; for (let i = from; lines[i] && lines[i].block === lines[from].block; i += step) n++; return n }
  if (k > 0 && lines[k].block === lines[k - 1].block) {
    if (run(k, 1) === 1) k--
    if (k > 0 && lines[k].block === lines[k - 1].block && run(k - 1, -1) === 1) k--
  }
  if (k <= 0) return null

  const first = lines[k].first.node, cut = (lines[k - 1].mid + lines[k].mid) / 2, range = document.createRange()
  let at: Node = first, offset = first instanceof Text ? offsetBelow(first, cut) : 0, hyphen = false
  if (first instanceof Text && first.data.slice(0, offset).trim()) {
    hyphen = /[\p{L}\u00ad]/u.test(first.data[offset - 1] ?? '') && /\p{L}/u.test(first.data[offset] ?? '')
    at = first.parentElement!
  } else { offset = -1; while (at.parentNode !== block && nothingBefore(at)) at = at.parentNode!; if (at.parentNode === block && nothingBefore(at)) return null }
  const chain: Element[] = []
  for (let p: Element | null = offset < 0 ? at.parentElement : (at as Element); p; p = p.parentElement) { chain.unshift(p); if (p === block) break }
  range.setStart(block, 0)
  if (offset < 0) range.setEndBefore(at)
  else range.setEnd(first, offset)
  const head = block.cloneNode(false) as Element
  head.append(range.extractContents())

  let twin: Element | null = head
  chain.forEach((rest, i) => {
    if (twin) {
      twin.classList.add('cut')
      if (rest instanceof HTMLOListElement) {
        const done = [...twin.children].filter((x) => x.tagName === 'LI').length
        rest.start = rest.start + done - (chain[i + 1]?.tagName === 'LI' ? 1 : 0)
      }
      if (i === chain.length - 1 && hyphen) twin.append('-')
      twin = i < chain.length - 1 ? twin.lastElementChild : null
    }
    rest.classList.add('rest')
    rest.removeAttribute('id')
  })
  return head
}

function splitRows(wrap: Element, limit: number): Element | null {
  const rows = [...wrap.querySelectorAll('tr')].filter((r) => r.getBoundingClientRect().bottom <= limit)
  if (!rows.length) return null
  const head = wrap.cloneNode(false) as Element, table = wrap.firstElementChild!.cloneNode(false) as Element, body = document.createElement('tbody')
  // The first row is the heading of the columns in nearly every table, and column widths have to stay the same.
  const widths = [...wrap.querySelector('tr')!.children].map((c) => c.getBoundingClientRect().width)
  body.append(...rows)
  table.append(body)
  head.append(table)
  ;[...(wrap.querySelector('tr')?.children ?? [])].forEach((c, i) => { if (widths[i]) (c as HTMLElement).style.minWidth = px(widths[i]) })
  return head
}

const ROMAN: [string, number][] = [['m', 1000], ['cm', 900], ['d', 500], ['cd', 400], ['c', 100], ['xc', 90], ['l', 50], ['xl', 40], ['x', 10], ['ix', 9], ['v', 5], ['iv', 4], ['i', 1]]
function numeral(n: number, kind: string) {
  if (/^alph$/i.test(kind)) return String.fromCharCode((kind === 'Alph' ? 64 : 96) + Math.max(1, Math.min(26, n)))
  if (!/^roman$/i.test(kind)) return String(n)
  let out = ''
  for (const [s, v] of ROMAN) while (n >= v) { out += s; n -= v }
  return kind === 'Roman' ? out.toUpperCase() : out
}

/** `bench` is an empty, invisible element in the document used for measuring. */
export function paginate(bench: HTMLElement, html: string, notes: string[], page: Layout): HTMLElement[] {
  dress(bench, page)
  const flow = el('text', html), foot = el('foot', notes.map((n, i) => `<p id="fn${i + 1}"><sup>${i + 1}</sup>${n}</p>`).join('')), probe = el('text', '<p>x<span style="display:inline-block"></span></p>')
  bench.replaceChildren(probe, foot, flow)
  const line = probe.firstElementChild!.getBoundingClientRect(), dip = probe.querySelector('span')!.getBoundingClientRect().bottom - line.top, fall = (2 * dip - line.height) / page.sizes[4]
  const noteHeight = [...foot.children].map((n) => n.getBoundingClientRect().height), items = [...foot.children]
  probe.remove()
  // TeX sets the first baseline one type size below the margin and the last one right on it; a browser centres text in its line.
  const lift = (first: Element) => {
    const look = getComputedStyle(first), size = parseFloat(look.fontSize)
    return first.matches('.vs, .vfill, .title, .eq, figure, .tablewrap, .row') || first.matches('.h-chapter, .h-part') ? 0 : Math.max(0, (parseFloat(look.lineHeight) + fall * size) / 2 - Math.max(page.sizes[4], size * 0.7))
  }
  const down = page.slides ? 0 : Math.max(0, line.height - dip), room = page.h - page.top - page.bottom
  const sheets: HTMLElement[] = []
  let num = 1, kind = 'arabic', style: PageStyle = page.style, floats: Element[] = [], mark = ''

  while ((flow.firstElementChild || floats.length) && sheets.length < MAX_PAGES) {
    let own: PageStyle | '' = '', reset = false
    const obey = (m: Element) => {
      const d = (m as HTMLElement).dataset
      if (d.this) own = d.this as PageStyle
      if (d.style) style = d.style as PageStyle
      if (d.num) { kind = d.num; num = 1 }
      if (d.page) num = Number(d.page)
      m.remove()
    }
    for (let f: Element | null; (f = flow.firstElementChild);) {
      if (f.matches('.mark')) obey(f)
      else if (f.matches('.newpage, .vs:not(.star)')) f.remove()
      else break
    }
    flow.prepend(...floats)
    floats = []
    if (!flow.firstElementChild) break
    const shift = page.slides ? 0 : lift(flow.firstElementChild), limit = room + shift + down
    const taken: Element[] = [], seen: number[] = []
    let used = 0, ended = false
    const refs = (n: Element) => [...n.querySelectorAll<HTMLElement>('.fn')].map((x) => Number(x.dataset.n))
    const cost = (list: number[]) => list.reduce((sum, r) => sum + (noteHeight[r - 1] ?? 0), list.length && !seen.length ? 16 : 0)
    const top = flow.getBoundingClientRect().top
    const take = (n: Element) => { const r = refs(n); used += cost(r); seen.push(...r); taken.push(n) }

    for (let n: Element | null = flow.firstElementChild; n;) {
      const next: Element | null = n.nextElementSibling
      if (n.matches('.newpage')) {
        // \clearpage also brings out the figures that are still waiting.
        if (!('clear' in (n as HTMLElement).dataset && floats.length)) { reset = 'reset' in (n as HTMLElement).dataset; n.remove() }
        ended = true
        break
      }
      if (n.matches('.mark')) { obey(n); n = next; continue }
      const extra = cost(refs(n)), bottom = n.getBoundingClientRect().bottom - top
      if (bottom <= limit - used - extra + 0.5 || n.matches('.vfill')) { take(n); n = next; continue }
      if (n.matches('.vs')) { n.remove(); break }
      if (n.matches('[data-float]') && taken.length) { floats.push(n); n.remove(); n = next; continue }
      let space = limit - used, head: Element | null = null
      const tall = n.getBoundingClientRect().height > limit
      if (extra) {
        // The notes of the lines that stay need room too, so the cut moves up until both fit.
        const need = (y: number) => cost([...n!.querySelectorAll<HTMLElement>('.fn')].filter((x) => x.getBoundingClientRect().top - top < y).map((x) => Number(x.dataset.n)))
        for (let i = 0; i < 4; i++) space = Math.min(space, limit - used - need(space))
      }
      head = split(n, top + space, tall)
      if (head) { flow.insertBefore(head, n); take(head) } else if (!taken.length) take(n)
      break
    }
    if (!ended && flow.contains(taken.at(-1)?.nextElementSibling ?? null)) while (taken.length > 1 && taken.at(-1)!.matches(HEADING + ', .vs')) taken.pop()

    const fills = taken.filter((n) => n.matches('.vfill')) as HTMLElement[]
    if (fills.length) {
      const end = taken.at(-1)!.getBoundingClientRect().bottom - top, free = Math.max(0, limit - used - end) / fills.length
      fills.forEach((f) => { f.style.height = px(free) })
    }
    const sheet = el('sheet'), body = el('text')
    body.append(...taken)
    body.style.cssText = `left:${px(page.left)};top:${px(page.top - shift)}`
    sheet.append(body)
    if (seen.length) {
      const f = el('foot')
      f.append(...seen.map((r) => items[r - 1]).filter(Boolean))
      f.style.cssText = `left:${px(page.left)};bottom:${px(page.bottom - 3)}`
      sheet.append(f)
    }
    const heads = body.querySelectorAll('.h-chapter, .h-section')
    const label = numeral(num, kind), now: PageStyle = own || style, f = page.fancy
    if (heads.length) mark = heads[heads.length - 1].innerHTML.replace(/<[^>]*>/g, ' ').trim()
    const strip = (cls: string, l: string, c: string, r: string, rule: boolean) => { const d = el(`${cls}${rule ? ' ruled' : ''}`, `<span>${l}</span><span>${c}</span><span>${r}</span>`); d.style.left = px(page.left); return d }
    if (now === 'plain') sheet.append(strip('page-foot', '', '<span class="pgno"></span>', '', false))
    if (now === 'fancy') sheet.append(strip('page-head', f.hl, f.hc, f.hr, f.rule), strip('page-foot', f.fl, f.fc, f.fr, f.footRule))
    const low = sheet.querySelector<HTMLElement>('.page-foot'), high = sheet.querySelector<HTMLElement>('.page-head')
    if (low) low.style.top = px(Math.min(page.h - 22, page.h - page.bottom + 26))
    if (high) high.style.bottom = px(Math.min(page.h - 22, page.h - page.top + (page.slides ? 0 : 20)))
    sheet.querySelectorAll('.pgno').forEach((x) => { x.textContent = label })
    sheet.querySelectorAll('.page-head .pgmark, .page-foot .pgmark').forEach((x) => { x.innerHTML = mark })
    sheet.dataset.label = label
    sheets.push(sheet)
    num = reset ? 1 : num + 1
  }
  bench.replaceChildren()

  if (!sheets.length) sheets.push(el('sheet'))
  const where = new Map<string, string>()
  for (const s of sheets) s.querySelectorAll('[id]').forEach((x) => { if (!where.has(x.id)) where.set(x.id, s.dataset.label!) })
  for (const s of sheets) {
    s.querySelectorAll<HTMLElement>('.pg').forEach((x) => { x.textContent = where.get(x.dataset.of!) ?? '' })
    s.querySelectorAll('.pgs').forEach((x) => { x.textContent = sheets.at(-1)!.dataset.label! })
  }
  return sheets
}
