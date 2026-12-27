/** The printed page: paper, margins and type sizes the way the standard classes set them. All lengths are CSS pixels. */

export type PageStyle = 'plain' | 'empty' | 'fancy'
export interface Fancy { hl: string; hc: string; hr: string; fl: string; fc: string; fr: string; rule: boolean; footRule: boolean }
export interface Layout {
  w: number; h: number; left: number; right: number; top: number; bottom: number
  /** Font sizes and line distances for \tiny … \Huge */
  sizes: number[]; leads: number[]
  /** How far letters move together at each size: TeX’s fonts are cut narrower the larger they get. */
  tracks: number[]
  stretch: number; indent: number; skip: number
  lang: 'de' | 'en'; style: PageStyle; koma: boolean; slides: boolean; fancy: Fancy
}

const PT = 96 / 72.27
export const UNIT: Record<string, number> = { pt: PT, bp: 96 / 72, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pc: 12 * PT, px: 1, dd: 1.07 * PT, sp: 0 }

const TABLE: Record<number, [number, number][]> = {
  10: [[5, 6], [7, 8], [8, 9.5], [9, 11], [10, 12], [12, 14], [14.4, 18], [17.28, 22], [20.74, 25], [24.88, 30]],
  11: [[6, 7], [8, 9.5], [9, 11], [10, 12], [10.95, 13.6], [12, 14], [14.4, 18], [17.28, 22], [20.74, 25], [24.88, 30]],
  12: [[6, 7], [8, 9.5], [10, 12], [10.95, 13.6], [12, 14.5], [14.4, 18], [17.28, 22], [20.74, 25], [24.88, 30], [24.88, 30]],
}
/** setspace's factors for one-half and double spacing at 10, 11 and 12 pt */
const SPACING: Record<string, number[]> = { onehalfspacing: [1.25, 1.213, 1.241], doublespacing: [1.667, 1.618, 1.655], singlespacing: [1, 1, 1] }
export const spacing = (name: string, base: number) => SPACING[name][base - 10]

export const splitOptions = (s = '') => Object.fromEntries(s.split(/,(?![^{]*\})/).map((o) => {
  const [k, ...v] = o.split('=')
  return [k.trim(), v.join('=').trim().replace(/^\{(.*)\}$/, '$1')]
}).filter(([k]) => k)) as Record<string, string>

const PAPER: Record<string, [number, number]> = { a4: [210, 297], a5: [148, 210], b5: [176, 250], letter: [215.9, 279.4], legal: [215.9, 355.6], executive: [184.2, 266.7] }

export function baseSize(cls: string, opts: Record<string, string>) {
  const o = Object.keys(opts).map((k) => /^(10|11|12)pt$/.exec(k)?.[1]).find(Boolean) ?? /^(10|11|12)/.exec(opts.fontsize ?? '')?.[1]
  return Number(o ?? (/^scr|^beamer/.test(cls) ? 11 : 10))
}

/** Width of the letters at a size compared with the 10 pt cut: [pt, width] */
const CUTS: Record<'cm' | 'ec', [number, number][]> = { cm: [[11, 1], [12, 0.979], [100, 0.979]], ec: [[10, 1], [12, 0.988], [14.4, 0.95], [17.28, 0.948], [20.74, 0.925], [24.88, 0.907], [100, 0.907]] }
function cut(pt: number, kind: 'cm' | 'ec') {
  const row = CUTS[kind], i = row.findIndex(([p]) => pt <= p)
  if (i <= 0) return 1
  const [a, wa] = row[i - 1], [b, wb] = row[i]
  return wa + (wb - wa) * (pt - a) / (b - a)
}

/** `len` turns a LaTeX length into pixels; `geo` holds what the geometry package was told, if it is used. */
export function pageLayout(cls: string, opts: Record<string, string>, geo: Record<string, string> | null, fonts: 'cm' | 'ec', len: (s: string) => number | undefined) {
  const base = baseSize(cls, opts), mm = UNIT.mm, all = { ...opts, ...geo }
  // Up to 4.5 % is taken from the space between letters, the rest from their size.
  const sizes = TABLE[base].map(([s]) => s * PT * Math.min(1, cut(s, fonts) + 0.045)), tracks = TABLE[base].map(([s]) => -0.55 * Math.min(0.045, 1 - cut(s, fonts))), leads = TABLE[base].map(([, l]) => l * PT)
  const out = { sizes, leads, tracks, indent: (base === 10 ? 15 : base === 11 ? 17 : 17.62) * PT }
  if (cls === 'beamer') {
    const wide = '169' in opts || opts.aspectratio === '169'
    return { ...out, indent: 0, w: (wide ? 160 : 128) * mm, h: (wide ? 90 : 96) * mm, left: 10 * mm, right: 10 * mm, top: 8 * mm, bottom: 8 * mm }
  }
  const named = Object.keys(all).map((k) => PAPER[k.replace(/paper$/, '')] && /paper$/.test(k) ? k.replace(/paper$/, '') : '').find(Boolean) ?? (PAPER[(all.paper ?? '').toLowerCase().replace(/paper$/, '')] ? all.paper.toLowerCase().replace(/paper$/, '') : 'a4')
  let [w, h] = PAPER[named].map((x) => x * mm)
  if ('landscape' in all) [w, h] = [h, w]
  if (geo) {
    const get = (...names: string[]) => { for (const n of names) if (geo[n]) { const v = len(geo[n].split(/[,:]/)[0]); if (v !== undefined) return v } }
    const side = (total: number, a: number | undefined, b: number | undefined, body: number | undefined, share: number): [number, number] => {
      if (a !== undefined && b !== undefined) return [a, b]
      const inner = body ?? total * 0.7
      if (a !== undefined) return [a, Math.max(0, total - inner - a)]
      if (b !== undefined) return [Math.max(0, total - inner - b), b]
      return [(total - inner) * share, (total - inner) * (1 - share)]
    }
    const [left, right] = side(w, get('left', 'lmargin', 'inner', 'hmargin', 'margin'), get('right', 'rmargin', 'outer', 'hmargin', 'margin'), get('textwidth', 'width'), 0.5)
    const [top, bottom] = side(h, get('top', 'tmargin', 'vmargin', 'margin'), get('bottom', 'bmargin', 'vmargin', 'margin'), get('textheight', 'height'), 0.4)
    // Margins that leave no room for text would make the page unreadable, so they are ignored.
    if (w - left - right > 60 && h - top - bottom > 60) return { ...out, w, h, left, right, top, bottom }
  }
  if (/^scr/.test(cls)) {
    const div = Number(opts.DIV) || (base === 10 ? 8 : base === 11 ? 10 : 12)
    return { ...out, w, h, left: w * 1.5 / div, right: w * 1.5 / div, top: h / div, bottom: 2 * h / div }
  }
  const tw = Math.min((base === 10 ? 345 : base === 11 ? 360 : 390) * PT, w - 144 * PT), lead = leads[4]
  const th = Math.floor((h - 252.94 * PT) / lead) * lead + 10 * PT, top = 109.27 * PT + (h - th - 211.54 * PT) / 2
  return { ...out, w, h, left: (w - tw) / 2, right: (w - tw) / 2, top, bottom: h - top - th }
}
