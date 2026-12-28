/** What a project looks like: the first page of its last PDF. Drawn when it comes into sight, one after the other, and kept only as long as the app runs. */
import { useEffect, useRef, useState } from 'react'
import { mac } from './mac'

const kept = new Map<string, string[]>()
let last: Promise<unknown> = Promise.resolve()
/** Its PDF is a new one, or the project is gone. */
export const forget = (id: string) => { kept.delete(id) }
/** Nothing stays of projects that are not there any more. */
export const only = (ids: Set<string>) => { for (const id of kept.keys()) if (!ids.has(id)) kept.delete(id) }

/** `wanted`: whoever scrolls on does not wait for what has gone by. */
const draw = (id: string, wanted: () => boolean) => (last = last.then(async () => {
  if (kept.has(id) || !wanted()) return
  let pages: string[] = []
  try { const pdf = await mac!.pages(id); if (pdf) pages = await (await import('./pdf')).firstPages(pdf) } catch { /* A PDF that can not be read is as good as none. */ }
  if (wanted()) kept.set(id, pages)
}))

export function Cover({ id, title }: { id: string; title: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState(mac ? kept.get(id) : [])
  useEffect(() => {
    if (pages) return
    let near = false
    const o = new IntersectionObserver(([e]) => {
      near = e.isIntersecting
      if (near) void draw(id, () => near).then(() => { if (near && kept.has(id)) { o.disconnect(); setPages(kept.get(id)) } })
    }, { root: box.current!.closest('.scroll'), rootMargin: '400px 0px' })
    o.observe(box.current!)
    return () => { near = false; o.disconnect() }
  }, [])
  return (
    <div ref={box} className={`cover${pages && !pages.length ? ' none' : ''}`} aria-hidden>
      {pages?.length ? pages.map((x, i) => <img key={i} src={x} alt="" draggable={false} />) : pages && <span>{title}</span>}
    </div>
  )
}
