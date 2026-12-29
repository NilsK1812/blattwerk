/** The lines beside the list of all states. Each row only knows its own piece, so that rows can be drawn one by one. */
export interface Row {
  /** The column of the dot. */
  at: number
  /** Columns whose lines pass by, end in the dot from above, and leave it downwards. */
  by: number[]; into: number[]; out: number[]
}

/** The first column is kept for the branch that is in use. `states` come before those they were made of. */
export function lanes(states: { id: string; from: string[] }[], head: string | null): { rows: Row[]; wide: number } {
  /** Which state each column is waiting for. */
  const wait: (string | null)[] = head ? [head] : []
  let kept = !!head, wide = 1
  const free = () => { const i = wait.indexOf(null); return i < 0 ? wait.length : i }
  const rows = states.map(({ id, from }) => {
    const all = wait.flatMap((x, i) => (x === id ? [i] : [])), at = all[0] ?? free()
    // Above the newest state of this branch there is no line yet.
    const drawn = (i: number) => !(kept && i === 0)
    const into = all.filter(drawn), by = wait.flatMap((x, i) => (x !== null && x !== id && drawn(i) ? [i] : []))
    if (id === head) kept = false
    for (const i of all) wait[i] = null
    wait[at] = from[0] ?? null
    const out = from.length ? [at] : []
    for (const p of from.slice(1)) {
      let i = wait.findIndex((x, k) => x === p && k !== at && drawn(k))
      if (i < 0) wait[i = free()] = p
      if (!out.includes(i)) out.push(i)
    }
    wide = Math.max(wide, at + 1, wait.length)
    while (wait.length && wait.at(-1) === null) wait.pop()
    return { at, by, into, out }
  })
  return { rows, wide }
}
