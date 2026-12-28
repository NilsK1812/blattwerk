/** Checks which lines are marked where someone writes. Part of: npm run check */
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'

const code = buildSync({ entryPoints: ['src/latex/place.ts'], bundle: true, write: false, format: 'esm' }).outputFiles[0].text
const { placeAt, before, areasOn } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
const text = String.raw`\documentclass{article}
\title{Kräuter}
\begin{document}
\section{Einleitung}
Eins
zwei \begin{math}x\end{math}
drei.

Vier.
\begin{equation}
  W = V
\end{equation}
Danach
\begin{table}
  \begin{tabular}{l}
    a \\
  \end{tabular}
\end{table}
\begin{itemize}
  \item eins
    weiter
  \item zwei
\end{itemize}
% Ende
\end{document}`.split('\n')
const at = (n) => { const p = placeAt((i) => text[i - 1], text.length, n, 3); return [p.from, p.to] }
for (const [n, want] of [[1, [1, 1]], [2, [2, 2]], [4, [4, 4]], [5, [5, 7]], [6, [5, 7]], [7, [5, 7]], [8, [8, 8]], [9, [9, 9]], [10, [10, 12]], [11, [10, 12]], [12, [10, 12]], [13, [13, 13]], [14, [14, 18]], [16, [14, 18]], [18, [14, 18]], [19, [19, 19]], [20, [20, 21]], [21, [20, 21]], [22, [22, 22]], [24, [24, 24]], [25, [25, 25]]]) assert.deepEqual(at(n), want, `line ${n}`)
// An area without its end takes nothing with it.
const bad = ['\\begin{table}', 'x', '', 'Text', 'mehr']; assert.deepEqual(placeAt((i) => bad[i - 1], 5, 4), { from: 4, to: 5 })
assert.deepEqual(placeAt(() => '', 1, 1), { from: 1, to: 1 })

const old = 'a\nb\nc\nd', p = (from, to = from) => ({ from, to })
assert.deepEqual(before(old, old, p(3)), p(3))
assert.deepEqual(before(old, 'a\nneu\nneu\nb\nc\nd', p(5)), p(3)) // two lines more above
assert.deepEqual(before(old, 'a\nneu\nneu\nb\nc\nd', p(1)), p(1))
assert.deepEqual(before(old, 'a\nd', p(2)), p(4)) // lines taken out above
assert.deepEqual(before(old, 'a\nb\ncc und mehr\nd', p(3)), p(3)) // written in the line itself
assert.deepEqual(before(old, '', p(1)), p(4)) // some line that was there
// A long text must not slow down typing.
const long = 'Ein Satz mit einigen Wörtern.\n'.repeat(40000), t = performance.now(); before(long, `${long.slice(0, 6e5)}x${long.slice(6e5)}`, p(30000)); assert.ok(performance.now() - t < 200)

// A real page: a heading, a paragraph of three lines with an empty one after it, one that ends in a formula, and a table.
const real = [[13, 126, 484, 286], [17, 126, 484, 310], [14, 168, 406, 310], [15, 466, 466, 310], [17, 126, 484, 324], [15, 160, 307, 324], [16, 344, 449, 324], [18, 126, 484, 358], [21, 126, 484, 382], [19, 146, 404, 382], [20, 479, 484, 382], [21, 126, 484, 396], [23, 253, 471, 409], [22, 348, 353, 409], [27, 126, 484, 448], [37, 126, 484, 487], [28, 211, 211, 487], [31, 211, 399, 465], [40, 126, 484, 561]].flatMap((r) => [0, ...r])
const area = (from, to, rows = real, file = 0) => areasOn(rows, file, { from, to }).map((a) => [a.left, a.right, a.top, a.bottom])
assert.deepEqual(area(14, 16), [[126, 484, 310, 324]]); assert.deepEqual(area(13, 13), [[126, 484, 286, 286]]); assert.deepEqual(area(19, 20), [[126, 484, 382, 396]])
assert.deepEqual(area(21, 23), [[253, 471, 409, 409]]); assert.deepEqual(area(25, 37), [[126, 484, 448, 487]]); assert.deepEqual(area(1, 1), []); assert.deepEqual(area(14, 16, real, 1), [])
// A single word has nothing inside its line, and a heading right after a paragraph is not part of it.
assert.deepEqual(area(8, 8, [0, 9, 126, 484, 100]), [[126, 484, 100, 100]]); assert.deepEqual(area(4, 5, [0, 6, 50, 90, 10, 0, 4, 60, 70, 10, 0, 6, 50, 90, 40]), [[50, 90, 10, 10]])
// From one column into the next
assert.deepEqual(area(2, 3, [0, 4, 50, 90, 700, 0, 2, 60, 70, 700, 0, 4, 110, 150, 100, 0, 3, 120, 130, 100, 0, 9, 50, 90, 100, 0, 8, 60, 70, 100]), [[50, 90, 700, 700], [110, 150, 100, 100]])
console.log('place: fine')
