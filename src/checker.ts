/** The grammar check in the writing area: when it runs, what it underlines, and the small window with the suggestions. */
import { isolateHistory } from '@codemirror/commands'
import { Prec, StateEffect, StateField, type EditorState, type Extension, type Text } from '@codemirror/state'
import { Decoration, EditorView, keymap, showTooltip, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { hits, mainly, ordered, prose, REST, type Found, type Hit, type Lang, type Piece } from './latex/prose'
import { mac } from './mac'
import type { FileEntry } from './store'

/** `start`: LanguageTool is only just being loaded. `failed`: it ended several times in a row. */
/** `left`: paragraphs that could not be checked. */
export interface Report { state: 'start' | 'busy' | 'done' | 'failed'; left: number; hits: (Hit & { line: number })[] }
export interface Check {
  lang: Lang; files: () => FileEntry[]; t: (s: string) => string
  /** Whether the person wants to see this. */
  accept: (h: Hit) => boolean
  onReport: (r: Report) => void; onIgnore: (h: Hit) => void; onWord: (h: Hit) => void; onOff: (h: Hit) => void
}

const PAUSE = 700
export const KINDS = { word: 'Spelling', grammar: 'Grammar', style: 'Style' } as const
/** What was found in a text once is still right when the text comes back. So only changed paragraphs are ever checked. */
const known = new Map<string, Found[]>()
const keyOf = (p: Piece) => `${p.lang}\t${p.text}`
const remember = (p: Piece, f: Found[]) => { known.set(keyOf(p), f); if (known.size > 5000) known.delete(known.keys().next().value!) }
/** Texts at which the program ended twice. They get another try after a restart. */
const skipped = new Set<string>()
/** Texts for which there was not enough memory or time. Trying them again would only end the program again. */
const tooBig = new Set<string>()
/** When LanguageTool answered last. After a rest it has to start again. */
let answered = 0

const mark = (hit: Hit) => Decoration.mark({ class: `cm-found cm-found-${hit.kind}`, hit })
const setMarks = StateEffect.define<DecorationSet>(), openAt = StateEffect.define<{ from: number; to: number; hit: Hit; focus: boolean } | null>()
/** The underlines move along with every change, wherever it comes from. One whose words have changed goes at once. */
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    if (tr.docChanged) {
      tr.changes.iterChangedRanges((a, b) => { set = set.update({ filterFrom: a, filterTo: b, filter: () => false }) })
      set = set.map(tr.changes)
    }
    for (const e of tr.effects) if (e.is(setMarks)) set = e.value
    return set
  },
  provide: (f) => EditorView.decorations.from(f),
})
const markAt = (state: EditorState, pos: number) => {
  let best: { from: number; to: number; hit: Hit } | null = null
  state.field(marks, false)?.between(pos, pos, (from, to, d) => { best = { from, to, hit: d.spec.hit as Hit } })
  return best as { from: number; to: number; hit: Hit } | null
}

export function checker(get: () => Check): Extension {
  const popup = StateField.define<{ from: number; to: number; hit: Hit; focus: boolean } | null>({
    create: () => null,
    update(now, tr) {
      if (tr.docChanged || tr.selection) now = null
      for (const e of tr.effects) if (e.is(openAt)) now = e.value
      return now
    },
    provide: (f) => showTooltip.from(f, (p) => p && { pos: p.from, end: p.to, create: (view) => ({ dom: card(view, p, get()), mount: (v) => { if (p.focus) v.dom.querySelector<HTMLElement>('.cm-card button')?.focus() } }) }),
  })
  const shut = (v: EditorView) => { if (!v.state.field(popup)) return false; v.dispatch({ effects: openAt.of(null) }); v.focus(); return true }
  return [
    marks, popup, plugin(get), looks,
    EditorView.contentAttributes.of({ spellcheck: 'false' }),
    EditorView.domEventHandlers({ click: (e, v) => {
      const pos = v.state.selection.main.empty && (e.target as Element).closest?.('.cm-found') ? v.posAtCoords({ x: e.clientX, y: e.clientY }) : null, m = pos === null ? null : markAt(v.state, pos)
      if (m) v.dispatch({ effects: openAt.of({ ...m, focus: false }) })
      return false
    } }),
    Prec.high(keymap.of([{ key: 'Escape', run: shut }, { key: 'Alt-Enter', run: (v) => { const m = markAt(v.state, v.state.selection.main.head); if (m) v.dispatch({ effects: openAt.of({ ...m, focus: true }) }); return !!m } }])),
  ]
}

/** Brings the writing area to a finding and opens its suggestions. */
export function openHit(v: EditorView, h: Hit) {
  let best: { from: number; to: number; hit: Hit } | null = null
  v.state.field(marks, false)?.between(0, v.state.doc.length, (from, to, d) => { const hit = d.spec.hit as Hit; if (hit.key === h.key && (!best || Math.abs(from - h.from) < Math.abs(best.from - h.from))) best = { from, to, hit } })
  const m = best as { from: number; to: number; hit: Hit } | null
  if (!m) return
  v.focus()
  v.dispatch({ selection: { anchor: m.from }, effects: [EditorView.scrollIntoView(m.from, { y: 'center' }), openAt.of({ ...m, focus: true })] })
}

function card(v: EditorView, { from, to, hit }: { from: number; to: number; hit: Hit }, { t, onIgnore, onWord, onOff }: Check) {
  const dom = document.createElement('div'), add = (tag: string, text: string, into: Element = dom) => { const e = document.createElement(tag); e.textContent = text; into.append(e); return e }
  const button = (text: string, into: Element, run: () => void) => { const b = add('button', text, into) as HTMLButtonElement; b.type = 'button'; b.onclick = () => { v.dispatch({ effects: openAt.of(null) }); run(); v.focus() }; return b }
  dom.className = 'cm-card'
  dom.setAttribute('role', 'dialog')
  dom.setAttribute('aria-label', `${t(KINDS[hit.kind])}: ${hit.text}`)
  dom.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); v.dispatch({ effects: openAt.of(null) }); v.focus() } }
  add('b', t(KINDS[hit.kind])).className = `cm-card-${hit.kind}`
  add('p', hit.message || hit.short)
  if (hit.fixes.length) {
    const list = add('div', '')
    list.className = 'cm-card-fixes'
    // The window closes with every change of the text, so the place is still the one that was checked.
    for (const f of hit.fixes) button(f.label.trim() ? f.label : t('Remove'), list, () => v.dispatch({ changes: { from: from + f.from, to: from + f.to, insert: f.insert }, selection: { anchor: to + f.insert.length - (f.to - f.from) }, annotations: isolateHistory.of('full'), userEvent: 'input.grammar' }))
  } else if (hit.byHand.length) add('p', `${t('LaTeX code stands in between, so please change it by hand:')} ${hit.byHand.slice(0, 3).join(', ')}`)
  const more = add('div', '')
  more.className = 'cm-card-more'
  button(t('Ignore'), more, () => onIgnore(hit))
  if (hit.kind === 'word') button(t('Add to dictionary'), more, () => onWord(hit))
  // Without this one there would be no spelling check at all any more.
  else button(t('Turn off rule'), more, () => onOff(hit))
  return dom
}

const plugin = (get: () => Check) => ViewPlugin.fromClass(class {
  timer: ReturnType<typeof setTimeout> | undefined
  drawing: ReturnType<typeof setTimeout> | undefined
  pieces: Piece[] = []
  of: Text | null = null
  dead = false
  run = 0
  constructor(readonly view: EditorView) { this.soon(0); running.set(view, () => this.soon(0)) }
  update(u: ViewUpdate) { if (u.docChanged) { this.run++; this.soon(PAUSE) } }
  destroy() { this.dead = true; clearTimeout(this.timer); clearTimeout(this.drawing); running.delete(this.view) }
  soon(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => void this.pass(), ms) }

  async pass() {
    // A letter that is still being put together must not be disturbed.
    if (this.view.composing) return this.soon(PAUSE)
    const run = ++this.run, { doc, selection: { main: { head } } } = this.view.state, { lang, files } = get(), old = () => this.dead || run !== this.run
    this.pieces = prose(doc.toString(), files(), lang); this.of = doc
    const keep = mainly(this.pieces), todo = ordered(this.pieces.filter((p) => !known.has(keyOf(p))), keep, head)
    this.draw(todo.length ? 'busy' : 'done')
    for (const p of todo) {
      if (known.has(keyOf(p))) continue
      let found: Found[] | null = null
      for (let n = 0; !found; n++) {
        try { found = await mac!.checkText(p.lang, p.text, keep) }
        catch (e) {
          answered = 0
          const big = /too big/.test(String(e))
          // This one is remembered even when the text has changed since, or it would end the program again when it comes back.
          if (big) { found = []; tooBig.add(keyOf(p)); break }
          if (old()) return
          if (/failed|not set up/.test(String(e))) { for (const k of skipped) known.delete(k); skipped.clear(); return this.draw('failed') }
          // The program ended twice at this very text. The others still get their turn.
          if (n) { found = []; skipped.add(keyOf(p)) }
        }
      }
      if (!tooBig.has(keyOf(p))) answered = Date.now()
      remember(p, found)
      // Whatever was found in a text that is no longer there is not shown.
      if (old()) return
      this.drawing ??= setTimeout(() => { this.drawing = undefined; if (!old()) this.draw('busy') }, 250)
    }
    clearTimeout(this.drawing); this.drawing = undefined
    if (todo.length) this.draw('done')
  }

  draw(state: Report['state']) {
    const v = this.view, { accept, onReport } = get()
    if (this.of !== v.state.doc) return
    const all: { from: number; to: number; hit: Hit }[] = [], open: [number, number][] = []
    for (const p of this.pieces) {
      const found = known.get(keyOf(p))
      if (found) for (const h of clear(hits(p, found).filter(accept))) all.push({ from: h.from, to: h.to, hit: h })
      else open.push([p.from[0], p.to[p.to.length - 1]])
    }
    // Until a changed paragraph is checked again, it keeps the underlines that were not touched.
    if (state !== 'failed') v.state.field(marks).between(0, v.state.doc.length, (from, to, d) => { const hit = d.spec.hit as Hit; if (accept(hit) && open.some(([a, b]) => from >= a && to <= b)) all.push({ from, to, hit }) })
    all.sort((a, b) => a.from - b.from)
    const shown = state === 'failed' ? [] : all
    v.dispatch({ effects: setMarks.of(Decoration.set(shown.map((x) => mark(x.hit).range(x.from, x.to)), true)) })
    onReport({ state: state === 'busy' && Date.now() - answered > REST ? 'start' : state, left: this.pieces.filter((p) => tooBig.has(keyOf(p)) || skipped.has(keyOf(p))).length, hits: shown.map((x) => ({ ...x.hit, from: x.from, to: x.to, line: v.state.doc.lineAt(x.from).number })) })
  }
})
/** One underline per place: spelling goes before grammar, and grammar before style. */
const clear = (all: Hit[]) => (['word', 'grammar', 'style'] as const).flatMap((k) => all.filter((h) => h.kind === k)).reduce<Hit[]>((out, h) => (out.some((x) => x.from < h.to && x.to > h.from) ? out : [...out, h]), [])

const running = new WeakMap<EditorView, () => void>()
/** After a change of the settings. What is known already is only drawn again. */
export const recheck = (v: EditorView) => running.get(v)?.()

const line = (style: string) => ({ textDecoration: `underline ${style}`, textDecorationSkipInk: 'none', textUnderlineOffset: '3px', cursor: 'pointer' })
const looks = EditorView.baseTheme({
  '.cm-found-word': line('wavy var(--danger) 1px'),
  '.cm-found-grammar': line('double var(--code-command) 2px'),
  '.cm-found-style': line('dotted var(--add) 2px'),
  '.cm-tooltip.cm-card, .cm-card': { maxWidth: 'min(340px, 90vw)', padding: '10px 12px', font: '14px/1.45 "Instrument Sans Variable", sans-serif', borderRadius: '6px', boxShadow: '0 4px 16px rgb(0 0 0 / .18)' },
  '.cm-card p': { margin: '4px 0 8px' },
  '.cm-card-word': { color: 'var(--danger)' }, '.cm-card-grammar': { color: 'var(--code-command)' }, '.cm-card-style': { color: 'var(--add)' },
  '.cm-card div': { display: 'flex', flexWrap: 'wrap', gap: '6px' },
  '.cm-card button': { font: 'inherit', padding: '3px 10px', borderRadius: '6px', border: '1px solid var(--field)', background: 'none', color: 'var(--text)', cursor: 'pointer' },
  '.cm-card-fixes button': { background: 'var(--accent)', borderColor: 'var(--accent)', color: 'var(--on-accent)', fontWeight: '600' },
  '.cm-card-more': { marginTop: '10px', paddingTop: '8px', borderTop: '1px solid var(--hair)' },
  '.cm-card-more button': { border: '0', padding: '3px 4px', textDecoration: 'underline' },
  '.cm-card button:focus-visible': { outline: '2px solid var(--accent)', outlineOffset: '2px' },
})
