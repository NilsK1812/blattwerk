// Checks the lines beside the list of all states with small and made-up histories.
import assert from 'node:assert/strict'
import { lanes } from '../src/lanes.ts'

const of = (s) => s.split(' ').map((x) => { const [id, from] = x.split(':'); return { id, from: from ? from.split(',') : [] } })
const say = ({ rows }) => rows.map((r) => `${r.at}|${r.by}|${r.into}|${r.out}`)
assert.deepEqual(say(lanes(of('c:b b:a a'), 'c')), ['0|||0', '0||0|0', '0||0|'])
// Two sides that come together again
assert.deepEqual(say(lanes(of('m:a,b b:r a:r r'), 'm')), ['0|||0,1', '1|0|1|1', '0|1|0|0', '0||0,1|'])
// The other branch is newer: the first column stays free, without a line above
assert.deepEqual(say(lanes(of('w:v h:r v:r r'), 'h')), ['1|||1', '0|1||0', '1|0|1|1', '0||0,1|'])
// Someone else went on from the state that is in use
assert.deepEqual(say(lanes(of('t:h h:r r'), 'h')), ['1|||1', '0||1|0', '0||0|'])
assert.deepEqual(lanes([], null), { rows: [], wide: 1 })

/** Whatever leaves a row downwards arrives in the next, and each line ends at the state it belongs to. */
function whole(states, head) {
  const { rows, wide } = lanes(states, head)
  let open = new Set()
  rows.forEach((r, i) => {
    assert.deepEqual(new Set([...r.by, ...r.into]), open, `row ${i}`)
    assert(!r.by.includes(r.at) && Math.max(r.at, ...r.by, ...r.out) < wide)
    open = new Set([...r.by, ...r.out])
  })
  return { open, rows }
}
let seed = 7
const any = (n) => (seed = (seed * 48271) % 2147483647) % n
for (let round = 0; round < 300; round++) {
  const n = 1 + any(40), all = Array.from({ length: n }, (_, i) => ({ id: `s${i}`, from: [...new Set(Array.from({ length: any(4) }, () => i + 1 + any(6)).filter((x) => x < n))].map((x) => `s${x}`) }))
  assert.equal(whole(all, any(3) ? `s${any(n)}` : null).open.size, 0)
}
const long = Array.from({ length: 20000 }, (_, i) => ({ id: `s${i}`, from: [i + 1, ...(i % 7 ? [] : [i + 5])].filter((x) => x < 20000).map((x) => `s${x}`) })), began = performance.now()
whole(long, 's0')
const took = performance.now() - began
assert(took < 1000, `${took} ms`)
console.log('lines of the states: all fine')
