// Small helpers that walk LaTeX source while respecting braces, escapes, comments and environments.

/** Index just after the group that opens at `i` (src[i] is `open`), or -1 when it never closes. */
export function closeGroup(src: string, i: number, open = '{', close = '}'): number {
  let depth = 0
  for (let k = i; k < src.length; k++) {
    const c = src[k]
    if (c === '\\') { k++; continue }
    if (c === '%') { while (k < src.length && src[k] !== '\n') k++; continue }
    if (open === '[' && c === '{') {
      const e = closeGroup(src, k)
      if (e < 0) return -1
      k = e - 1
      continue
    }
    if (c === open) depth++
    else if (c === close && --depth === 0) return k + 1
  }
  return -1
}

/** Finds the \end that matches an environment whose body starts at `i`: [start, end] of that \end. */
export function findEnd(src: string, i: number, name: string, raw = false): [number, number] | null {
  const esc = name.replace(/[*+?.()[\]|^$\\]/g, '\\$&')
  const re = new RegExp(raw ? `\\\\end\\{${esc}\\}` : `(?<!\\\\)%[^\\n]*|\\\\(begin|end)\\{${esc}\\}`, 'g')
  re.lastIndex = i
  let depth = 1
  for (let m; (m = re.exec(src));) {
    if (!raw && !m[1]) continue
    if (m[1] === 'begin') depth++
    else if (--depth === 0) return [m.index, re.lastIndex]
  }
  return null
}

export interface Piece { text: string; at: number }

/** Splits at the separator, but only outside braces, comments and nested environments. */
export function splitTop(src: string, sep: string): Piece[] {
  const out: Piece[] = []
  const word = /[a-z]$/.test(sep)
  let start = 0, env = 0
  for (let i = 0; i < src.length;) {
    const c = src[i]
    if (c === '%') { while (i < src.length && src[i] !== '\n') i++; continue }
    if (c === '{') { const e = closeGroup(src, i); i = e < 0 ? src.length : e; continue }
    const be = c === '\\' ? /^\\(begin|end)\{[^}]*\}/.exec(src.slice(i, i + 60)) : null
    if (be) { env += be[1] === 'begin' ? 1 : -1; i += be[0].length; continue }
    if (env <= 0 && src.startsWith(sep, i) && !(word && /[a-zA-Z]/.test(src[i + sep.length] ?? ''))) {
      out.push({ text: src.slice(start, i), at: start })
      i += sep.length
      start = i
      continue
    }
    i += c === '\\' ? 2 : 1
  }
  out.push({ text: src.slice(start), at: start })
  return out
}
