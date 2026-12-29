/** Checks the colours in src/styles.css: everything can be read, in both modes, and the main button is not taken for a red one. Part of: npm run check */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8') + readFileSync(new URL('../src/new.css', import.meta.url), 'utf8')
const tags = [...readFileSync(new URL('../src/Shell.tsx', import.meta.url), 'utf8').match(/COLORS = \[(.*?)\]/)[1].matchAll(/'(#\w{6})'/g)]
assert.equal(tags.length, 6)
const block = (head) => Object.fromEntries([...css.slice(css.indexOf(head)).split('\n}')[0].matchAll(/--([\w-]+): (#[0-9a-f]{6,8});/g)].map((m) => [m[1], m[2]]))
const dark = block(':root {'), light = { ...dark, ...block(':root[data-theme="light"] {') }
const parts = (h) => [1, 3, 5, 7].map((i) => (h.length > i ? parseInt(h.slice(i, i + 2), 16) / 255 : 1))
const over = (a, b) => { const x = parts(a), y = parts(b); return '#' + [0, 1, 2].map((i) => Math.round(255 * (x[i] * x[3] + y[i] * (1 - x[3]))).toString(16).padStart(2, '0')).join('') }
const lin = (h) => parts(h).slice(0, 3).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)), lum = (h) => { const [r, g, b] = lin(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const con = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
const lab = ([r, g, b]) => { const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b); return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s] }
/** How a colour looks to someone who does not see green well. */
const weak = ([r, g, b]) => [0.3673 * r + 0.8606 * g - 0.228 * b, 0.2801 * r + 0.6725 * g + 0.0474 * b, -0.0118 * r + 0.0429 * g + 0.9689 * b].map((x) => Math.min(1, Math.max(0, x)))
const far = (a, b, see) => { const x = lab(see(lin(a))), y = lab(see(lin(b))); return 100 * Math.hypot(...x.map((v, i) => v - y[i])) }

for (const [mode, c] of Object.entries({ light, dark })) {
  const here = over(c.accent + (mode === 'light' ? '0f' : '17'), c.sheet), code = ['command', 'math', 'comment', 'string', 'name'].map((n) => `code-${n}`), bad = []
  const need = (min, text, ...on) => { for (const t of [text].flat()) for (const o of on) { const back = c[o] ? over(c[o], c.sheet) : o, n = con(c[t] ?? t, back); if (!(n >= min)) bad.push(`${mode}: ${t} on ${o} is ${n.toFixed(2)}, not ${min}`) } }
  need(4.5, 'text', 'sheet', 'table', 'sel', 'well', 'hover', 'select', 'note', 'note-on', 'found', here); need(4.5, 'soft', 'sheet', 'table', 'sel', 'well', 'hover', here); need(4.5, ['accent', 'danger', 'add'], 'sheet', 'table', 'hover', here)
  need(4.5, 'on-main', 'main', 'press'); need(4.5, 'accent', 'sel', 'well'); need(4.5, 'deep-accent', 'deep', 'deep-on'); need(4.5, '#ffffff', 'fill'); need(4.5, ['deep-text', 'deep-soft'], 'deep', 'deep-on'); need(3, 'field', 'sheet'); need(3, ['lane-1', 'lane-2', 'lane-3', 'lane-4', 'note-edge'], 'sheet')
  need(4.5, code, 'sheet', here, 'select', 'came', 'came-word', 'went', 'went-word'); need(4.5, 'text', 'came-word', 'went-word')
  // Text selected on the marked line: the mark lies above the selection. It can still be read there, and seen beside the rest of the line.
  const chosen = over(c.accent + (mode === 'light' ? '0f' : '17'), c.select); need(4.5, ['text', ...code], chosen)
  assert.deepEqual(bad, [])
  for (const see of [(x) => x, weak]) {
    assert(far(chosen, here, see) > 12, `${mode}: selected text does not stand out on the marked line (${far(chosen, here, see).toFixed(1)})`)
    assert(far(c.accent, c['code-command'], see) > 10, `${mode}: links look like commands (${far(c.accent, c['code-command'], see).toFixed(1)})`)
    for (const [, tag] of tags) assert(far(c.accent, tag, see) > 8, `${mode}: the tag ${tag} looks like the accent (${far(c.accent, tag, see).toFixed(1)})`)
  }
  // So that nobody deletes by mistake, the two buttons lie far apart, also for eyes that see green badly.
  for (const see of [(x) => x, weak]) assert(far(c.main, c.fill, see) > 18, `${mode}: the main button looks like the red one (${far(c.main, c.fill, see).toFixed(1)})`)
}
// No other colours than these: whatever is written beside the names lies on the white pages or is a shadow.
assert(!/#(?:098842|13c965|195936|366cbf|1b222c|495365|2f3a4c)/i.test(css))
console.log('colours: all fine')
