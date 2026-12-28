/** Checks how two edits of the same text are brought together, see src/sync.ts. */
import { strict as assert } from 'node:assert'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const { outputFiles: [{ text }] } = await build({ entryPoints: [fileURLToPath(new URL('../src/sync.ts', import.meta.url))], bundle: true, format: 'esm', write: false, logLevel: 'error' })
const { agreed, clash, mergeParts, mergeText } = await import(`data:text/javascript,${encodeURIComponent(text)}`)
const base = 'Kräuter brauchen Licht.\nSie stehen draußen.\nGieße sie jeden Morgen.\n', edit = (...x) => x.reduce((s, [a, b]) => { assert(s.includes(a)); return s.replace(a, b) }, base)
const mine = edit(['Licht', 'viel Licht'], ['jeden Morgen', 'zweimal am Tag']), theirs = edit(['draußen', 'drinnen'], ['jeden Morgen', 'jeden Abend'])
const parts = mergeParts(base, mine, theirs, true), where = parts.filter(clash)
// Every side can be put together again from its parts, so nothing gets lost.
for (const near of [true, false]) for (const [a, b] of [[mine, theirs], [theirs, mine], ['', theirs], [mine, ''], [base, theirs], ['😀 ' + base, base + '👍🏽'], [base + 'Ende', base + 'Schluss']]) {
  const all = mergeParts(base, a, b, near)
  assert.equal(all.map((p) => p.was).join(''), base); assert.equal(all.map((p) => p.mine).join(''), a); assert.equal(all.map((p) => p.theirs).join(''), b)
}
// Only the place both have changed is a question.
assert.equal(where.length, 1)
assert.equal(parts.map((p) => (clash(p) ? '?' : agreed(p))).join(''), 'Kräuter brauchen viel Licht.\nSie stehen drinnen.\nGieße sie ?.\n')
// The same edit on both sides, or an edit on only one, is none.
assert.equal(mergeParts(base, mine, mine).filter(clash).length, 0); assert.equal(mergeText(base, base, theirs), theirs); assert.equal(mergeText(base, mine, base), mine)
const both = mergeText(base, mine, theirs)
for (const word of ['viel Licht', 'drinnen', 'zweimal', 'am Tag', 'Abend']) assert(both.includes(word), word)
console.log('two edits of a text: all fine')
