/** Which lines belong together where someone writes, and where those lines were in the text a PDF was made from. */

/** First and last line. */
export interface Place { from: number; to: number }
const AREA = /\\(begin|end)\{((?:equation|align|alignat|gather|multline|eqnarray|flalign|displaymath|table|figure|tabular|tabularx|longtable)\*?)\}/g
/** A line of its own: nothing, a comment, or a command that belongs to no sentence. */
const ALONE = /^\s*(%|$|\\(part|chapter|(sub){0,2}section|(sub)?paragraph|begin|end|label|maketitle|tableofcontents|printbibliography|newpage|clearpage|input|include)(?![a-zA-Z]))/
const ITEM = /^\s*\\item(?![a-zA-Z])/
/** How far to look. Nobody writes longer paragraphs, and this runs with every step of the cursor. */
const FAR = 300

/** The paragraph, formula, table or figure at a line. `start`: the line with \begin{document}, or 0. */
export function placeAt(line: (n: number) => string, count: number, at: number, start = 0): Place {
  if (at <= start) return { from: at, to: at }
  // Up to an area that is still open here
  let from = 0, open = 0
  for (let n = at; n > Math.max(start, at - FAR); n--) for (const m of [...line(n).matchAll(AREA)].reverse()) {
    if (m[1] === 'end') { if (n < at) open-- } else if (++open > 0) { from = n; open = 0 }
  }
  if (from) {
    let depth = 0
    for (let n = from; n <= Math.min(count, from + FAR); n++) { for (const m of line(n).matchAll(AREA)) depth += m[1] === 'begin' ? 1 : -1; if (depth <= 0) { if (n >= at) return { from, to: n }; break } }
  }
  if (ALONE.test(line(at))) return { from: at, to: at }
  let a = at, b = at
  while (a > Math.max(start + 1, at - FAR) && !ITEM.test(line(a)) && !ALONE.test(line(a - 1))) a--
  while (b < Math.min(count, at + FAR) && !ITEM.test(line(b + 1)) && !ALONE.test(line(b + 1))) b++
  return { from: a, to: b }
}

const lines = (s: string, from: number, to: number) => { let n = 0; for (let i = s.indexOf('\n', from); i >= 0 && i < to; i = s.indexOf('\n', i + 1)) n++; return n }
/** The same place in an earlier text. What was changed since counts as one piece. */
export function before(old: string, now: string, p: Place): Place {
  if (old === now) return p
  let head = 0, tail = 0
  const most = Math.min(old.length, now.length)
  while (head < most && old.charCodeAt(head) === now.charCodeAt(head)) head++
  while (tail < most - head && old.charCodeAt(old.length - 1 - tail) === now.charCodeAt(now.length - 1 - tail)) tail++
  const first = 1 + lines(now, 0, head), last = first + lines(now, head, now.length - tail), end = first + lines(old, head, old.length - tail)
  const back = (n: number) => (n >= last ? n - last + end : n <= first ? n : Math.min(n, end))
  return { from: back(p.from), to: back(p.to) }
}

export interface Area { left: number; right: number; top: number; bottom: number }
/** Where those lines lie on a page of the PDF: one area, or one per column. `rows`: file, line, left, right and height of everything on it, five numbers each. */
export function areasOn(rows: number[], file: number, { from, to }: Place): Area[] {
  const mine = (i: number) => rows[i] === file && rows[i + 1] >= from && rows[i + 1] <= to + 1
  let any = false
  for (let i = 0; i < rows.length && !any; i += 5) any = mine(i)
  if (!any) return []
  // What is printed at one height and touches is one line.
  const all: { left: number; right: number; y: number; of: [number, number, number][] }[] = []
  for (let i = 0; i < rows.length; i += 5) {
    if (rows[i] !== file) continue
    const [, line, left, right, y] = rows.slice(i, i + 5), l = all.find((x) => x.y === y && left <= x.right && right >= x.left)
    if (l) { l.left = Math.min(l.left, left); l.right = Math.max(l.right, right); l.of.push([line, left, right]) } else all.push({ left, right, y, of: [[line, left, right]] })
  }
  // TeX gives the whole printed line to where the paragraph ended, which is the line after it. Only what stands inside knows its own.
  const sure = [], maybe = []
  for (const l of all) {
    const inside = l.of.filter(([, a, b]) => a > l.left || b < l.right), whole = l.of.filter((x) => !inside.includes(x)).map(([n]) => n)
    if (inside.some(([n]) => n >= from && n <= to) || whole.some((n) => (n > from || from === to) && n >= from && n <= to)) sure.push(l)
    else if (!inside.length && whole.includes(to + 1)) maybe.push(l)
  }
  const near = [...sure]
  for (const l of maybe.sort((a, b) => a.y - b.y)) if (!sure.length || near.some((x) => Math.abs(x.y - l.y) <= 20)) near.push(l)
  const out: Area[] = []
  for (const l of near) {
    const a = out.find((x) => l.left < x.right && l.right > x.left)
    if (a) { a.left = Math.min(a.left, l.left); a.right = Math.max(a.right, l.right); a.top = Math.min(a.top, l.y); a.bottom = Math.max(a.bottom, l.y) } else if (l.right > l.left) out.push({ left: l.left, right: l.right, top: l.y, bottom: l.y })
  }
  return out
}
