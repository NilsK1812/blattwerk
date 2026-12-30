import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react'
import { basicSetup } from 'codemirror'
import { Annotation, Compartment, EditorSelection, EditorState, Prec, RangeSet, StateEffect, StateField, Transaction, type Extension } from '@codemirror/state'
import { Decoration, EditorView, gutterLineClass, GutterMarker, keymap, MatchDecorator, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { historyField, isolateHistory, redo, undo } from '@codemirror/commands'
import { openSearchPanel } from '@codemirror/search'
import { foldService, HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { acceptCompletion, completionStatus, snippet, startCompletion } from '@codemirror/autocomplete'
import { setDiagnostics } from '@codemirror/lint'
import { tags as k } from '@lezer/highlight'
import type { Note } from './latex/render'
import { tell } from './remarks'
import { textChanges, type TextChange } from './sync'
import { completion, type Around } from './complete'
import { checker, openHit, recheck, type Check } from './checker'
import type { Hit } from './latex/prose'
import { placeAt, type Place } from './latex/place'
import { picturesIn, spotFor } from './pictures'

// Its colours are those of the rest, in styles.css.
export const look = EditorView.theme({
  '&': { height: '100%', fontSize: 'var(--code-size)', backgroundColor: 'var(--bg)', color: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: '"Commit Mono", monospace', lineHeight: 'var(--code-line)' },
  '.cm-content': { padding: '0', caretColor: 'var(--text)' },
  '.cm-line': { padding: '0 var(--code-pad)' },
  '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--soft)', border: '0', borderRight: '1px solid var(--hair)' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '35px', padding: '0 0 0 5px' },
  '.cm-foldGutter .cm-gutterElement': { width: '12px', textAlign: 'center', padding: '0' },
  '.cm-activeLine, .cm-activeLineGutter': { background: 'none' },
  // They lie above what is selected, so their colours let that through.
  '.cm-here': { background: 'var(--here)' }, '.cm-gutterElement.cm-here': { color: 'var(--accent)' },
  '.cm-cursor': { borderLeftColor: 'var(--text)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--select) !important' },
  '.cm-tooltip, .cm-panels': { backgroundColor: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--field)' },
  '.cm-panels': { border: '0', borderBottom: '1px solid var(--hair)' },
  '.cm-wrong': { backgroundColor: 'color-mix(in srgb, var(--danger) 38%, transparent)', borderRadius: '3px', boxShadow: '0 0 0 1px var(--danger)' },
  '.cm-tooltip.cm-tooltip-autocomplete': { padding: '5px', border: '1px solid var(--hair)', borderRadius: '10px', boxShadow: '0 10px 32px rgb(0 0 0 / .24)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { minWidth: '260px', maxWidth: 'min(560px, 92vw)', maxHeight: '290px', fontFamily: '"Commit Mono", monospace', fontSize: '13px', scrollbarWidth: 'thin' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { display: 'flex', alignItems: 'center', gap: '9px', height: '32px', padding: '0 10px', borderRadius: '6px', lineHeight: '1.3' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--sel)', color: 'var(--text)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li:hover:not([aria-selected])': { backgroundColor: 'var(--well)' },
  '.cm-completionLabel': { flex: 'none', maxWidth: '70%', overflow: 'hidden', textOverflow: 'ellipsis' },
  '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '700', color: 'var(--accent)' },
  '.cm-tooltip-autocomplete ul li .cm-completionDetail': { flex: '1', minWidth: '0', margin: '0', overflow: 'hidden', textOverflow: 'ellipsis', textAlign: 'right', fontFamily: '"Instrument Sans Variable", sans-serif', fontSize: '12px', fontStyle: 'normal', color: 'var(--soft)' },
  '.cm-completionIcon': { display: 'none' },
  '.cm-textfield': { backgroundColor: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--field)' },
  '.cm-button': { background: 'var(--sel)', color: 'var(--text)', border: '0', borderRadius: '4px' },
  '.cm-foldPlaceholder': { background: 'var(--sel)', color: 'var(--soft)', border: '0' },
  '.cm-escaped, .cm-escaped span': { color: 'var(--code-command)' },
  '.cm-comment': { backgroundColor: 'var(--note)', borderBottom: '1px solid var(--note-edge)' },
  '.cm-comment-on': { backgroundColor: 'var(--note-on)' },
  '.cm-envname, .cm-envname span': { color: 'var(--code-name)' },
  '.cm-quiet, .cm-quiet span': { color: 'var(--code-comment)' },
})
export const colors = HighlightStyle.define([
  { tag: k.tagName, color: 'var(--code-command)' },
  { tag: k.keyword, color: 'var(--code-math)' },
  { tag: k.comment, color: 'var(--code-comment)' },
  { tag: k.string, color: 'var(--code-string)' },
  { tag: k.special(k.variableName), color: 'var(--code-math)' },
])
const escapes = new MatchDecorator({
  regexp: /\\\\|\\[&%$#_{}]|\\(?:begin|end)\{([^}\n]+)\}/g,
  decorate: (add, from, to, m) => { if (m[1]) add(to - 1 - m[1].length, to - 1, Decoration.mark({ class: 'cm-envname' })); else if (m[0] !== '\\\\') add(from, to, Decoration.mark({ class: 'cm-escaped' })) },
})
export const escaped = ViewPlugin.fromClass(class {
  marks: DecorationSet
  constructor(v: EditorView) { this.marks = escapes.createDeco(v) }
  update(u: ViewUpdate) { this.marks = escapes.updateDeco(u, this.marks) }
}, { decorations: (p) => p.marks })

/** Headings and the columns of a table. */
const heads = new MatchDecorator({
  regexp: /(\\(?:part|chapter|(?:sub){0,2}section|(?:sub)?paragraph)\*?\{)([^{}]*)\}|(?<!\\)&/g,
  decorate: (add, from, to, m) => {
    if (!m[1]) { add(from, to, Decoration.mark({ class: 'cm-quiet' })); return }
    add(from, from + m[1].length, Decoration.mark({ class: 'cm-quiet' }))
    if (m[2]) add(from + m[1].length, to - 1, Decoration.mark({ class: 'cm-heading' }))
    add(to - 1, to, Decoration.mark({ class: 'cm-quiet' }))
  },
})
const headings = ViewPlugin.fromClass(class {
  marks: DecorationSet
  constructor(v: EditorView) { this.marks = heads.createDeco(v) }
  update(u: ViewUpdate) { this.marks = heads.updateDeco(u, this.marks) }
}, { decorations: (p) => p.marks })

/** The paragraph someone writes in. It is shown here, and in the new interface in the PDF too. */
interface Here { place: Place; start: number; text: DecorationSet; numbers: RangeSet<GutterMarker> }
const HERE = Decoration.line({ class: 'cm-here' }), HERE_TOO = new (class extends GutterMarker { elementClass = 'cm-here' })()
const placed = (s: EditorState, old?: Here): Here => {
  const { doc } = s, at = doc.lineAt(s.selection.main.head).number
  let start = old?.start ?? 0
  // \begin{document} moves only with a change of the text.
  if (!old) for (let n = 1, l = doc.iterLines(); n <= doc.lines && !l.next().done; n++) if (l.value.startsWith('\\begin{document}')) { start = n; break }
  const place = placeAt((n) => doc.line(n).text, doc.lines, at, start), from = Array.from({ length: place.to - place.from + 1 }, (_, i) => doc.line(place.from + i).from)
  return { place, start, text: Decoration.set(from.map((x) => HERE.range(x))), numbers: RangeSet.of(from.map((x) => HERE_TOO.range(x))) }
}
const here = StateField.define<Here>({
  create: (s) => placed(s),
  update: (old, tr) => (tr.docChanged ? placed(tr.state) : tr.selection ? placed(tr.state, old) : old),
  provide: (f) => [EditorView.decorations.from(f, (x) => x.text), gutterLineClass.from(f, (x) => x.numbers)],
})

/** The rest of a long line starts below its first letter, not at the edge. */
const hang = ViewPlugin.fromClass(class {
  marks: DecorationSet
  constructor(v: EditorView) { this.marks = this.make(v) }
  update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged) this.marks = this.make(u.view) }
  make(v: EditorView) {
    const out = []
    for (const { from, to } of v.visibleRanges) for (let at = from; at <= to;) {
      const line = v.state.doc.lineAt(at), n = Math.min(24, /^\s*/.exec(line.text)![0].replace(/\t/g, '    ').length)
      if (n && line.length > n) out.push(Decoration.line({ attributes: { style: `text-indent:-${n}ch;padding-left:calc(${n}ch + var(--code-pad))` } }).range(line.from))
      at = line.to + 1
    }
    return Decoration.set(out, true)
  }
}, { decorations: (p) => p.marks })

/** Environments and commands whose braces run over several lines can be folded away. */
const folds = foldService.of((state, start, end) => {
  const text = state.sliceDoc(start, end).replace(/(^|[^\\])%.*$/, '$1'), env = /\\begin\{([^}]*)\}(?!.*\\end\{\1\})/.exec(text)
  const limit = Math.min(state.doc.lines, state.doc.lineAt(start).number + 3000)
  let depth = env ? 1 : (text.match(/(?<!\\)\{/g)?.length ?? 0) - (text.match(/(?<!\\)\}/g)?.length ?? 0)
  if (depth <= 0) return null
  for (let n = state.doc.lineAt(start).number + 1; n <= limit; n++) {
    const line = state.doc.line(n)
    if (env) depth += line.text.split(`\\begin{${env[1]}}`).length - line.text.split(`\\end{${env[1]}}`).length
    else depth += (line.text.match(/(?<!\\)\{/g)?.length ?? 0) - (line.text.match(/(?<!\\)\}/g)?.length ?? 0)
    if (depth <= 0) { const to = env ? state.doc.line(n - 1).to : line.from + line.text.search(/\S|$/); return to > end ? { from: end, to } : null }
  }
  return null
})

/** Places somebody has commented on. A click into one finds its comment. */
export interface Mark { id: string; from: number; to: number; on: boolean }
const setMarks = StateEffect.define<Mark[]>()
const marked = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (old, tr) => {
    const now = tr.effects.find((e) => e.is(setMarks))?.value as Mark[] | undefined
    return now ? Decoration.set(now.filter((m) => m.to <= tr.state.doc.length).map((m) => Decoration.mark({ class: m.on ? 'cm-comment cm-comment-on' : 'cm-comment', id: m.id }).range(m.from, m.to)), true) : old.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})
const marksAt = (s: EditorState, at: number) => { const out: string[] = []; s.field(marked).between(at, at, (_a, _b, d) => { out.push(d.spec.id) }); return out }

/** `span`: exactly this place, not only its line. */
export interface Jump { line: number; n: number; span?: [number, number]; spot?: Note['spot'] }
/** Where a note belongs now. The line may have changed since. */
const placeOf = (s: EditorState, line: number, spot: Note['spot']) => {
  const l = s.doc.line(Math.min(Math.max(1, line), s.doc.lines)), at = !spot ? -1 : l.text.startsWith(spot.text, spot.at) ? spot.at : l.text.indexOf(spot.text)
  return at < 0 ? { from: l.from, to: l.to, exact: false } : { from: l.from + at, to: l.from + at + spot!.text.length, exact: true }
}
export interface CodeApi {
  focus: () => void; undo: () => void;
  /** What is selected, without spaces around it. Nothing if that is nothing. */
  picked: () => { text: string; from: number; to: number } | null;
  redo: () => void; search: () => void; line: () => number
  /** Puts text around the selection */
  wrap: (before: string, after: string) => void
  /** Types a snippet; ${name} marks the places to fill in */
  insert: (text: string) => void
  /** Goes to something the grammar check found. */
  reveal: (h: Hit) => void
  /**
   * Lets `plan` work out changes for the text and makes them as one step that can be undone; cursor and place on screen stay.
   * `lines`: first and last line of each selection. The answer is false, and nothing happens, when the text changed in the meantime.
   */
  tidy: (plan: (text: string, lines: [number, number][]) => Promise<TextChange[] | null>) => Promise<boolean>
}

const surround = (before: string, after: string) => (v: EditorView) => {
  v.dispatch(v.state.changeByRange((r) => ({
    changes: [{ from: r.from, insert: before }, { from: r.to, insert: after }],
    range: EditorSelection.range(r.anchor + before.length, r.head + before.length),
  })))
  v.focus()
  return true
}

/** What stays of a file's writing area while another file is open: its text with all steps to undo, and the place on screen. */
export interface Trace {
  state?: { doc: string }
  scroll?: StateEffect<unknown>
  /** The text was exchanged on purpose, so that can be undone. Changes from another tab can not. */
  replaced?: boolean
}
/** Code for pictures that were just stored: on lines of their own, or bare for a place inside a figure. `pack` is where this text needs the line for the package. */
export interface Placed { figures: string[]; bare: string[]; pack: number | null }
const outside = Annotation.define<boolean>()
/** Either macOS or LanguageTool looks at the spelling, never both. */
const speller = new Compartment(), system = EditorView.contentAttributes.of({ spellcheck: 'true' })
/** Brings a writing area to the text that is stored, touching only what differs. */
const follow = (state: EditorState, value: string, trace: Trace) => {
  const changes = textChanges(state.doc.toString(), value.replace(/\r\n?/g, '\n')), own = trace.replaced
  trace.replaced = false
  return changes.length ? state.update({ changes, annotations: [outside.of(true), own ? isolateHistory.of('full') : Transaction.addToHistory.of(false)] }) : null
}

export default function CodeArea({ value, name, trace, notes, jump, label, api, around, grammar, look: dress, marks, onChange, onCompile, onPictures, onPlace, onMark, onComment, hidden }: {
  /** The table of sources lies above it. The text and its steps to undo stay. */
  hidden?: boolean
  value: string; name: string; trace: Trace; notes: Note[]; jump: Jump | null; label: string; api: Ref<CodeApi>; around: () => Around
  /** Without it, macOS checks the spelling. */
  grammar: Check | null
  /** What it looks like at the moment; the letters are measured again when that changes. */
  look: string
  /** Tells which lines the cursor is in. */
  onPlace: (p: Place) => void
  onChange: (v: string) => void; onCompile: () => void
  marks: Mark[]
  /** Tells whose place the cursor is in now. */
  onMark: (ids: string[]) => void; onComment: () => void
  /** Stores pictures in the project and says what to write for them. */
  onPictures: (files: File[]) => Promise<Placed | null>
}) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const act = useRef({ onChange, onCompile, onPictures, onPlace, onMark, onComment, around })
  act.current = { onChange, onCompile, onPictures, onPlace, onMark, onComment, around }
  const check = useRef(grammar)
  if (grammar) check.current = grammar
  /** Where pictures wait to be written. Typing in the meantime moves these places along. */
  const spots = useRef(new Set<{ at: number }>())

  useEffect(() => {
    const lang = StreamLanguage.define(stex)
    const extra: Extension[] = /\.(tex|sty|cls|bib|tikz)$/i.test(name) ? [lang, lang.data.of({ autocomplete: completion(() => act.current.around()) }), folds, escaped, headings] : []
    const take = (v: EditorView, files: File[], at: number) => {
      const spot = { at }
      spots.current.add(spot)
      void act.current.onPictures(files).then((got) => { if (got && view.current === v) write(v, got, spot.at) }).finally(() => spots.current.delete(spot))
    }
    const write = (v: EditorView, got: Placed, from: number) => {
      let at = from
      if (got.pack !== null) { const insert = '\n\\usepackage{graphicx}'; v.dispatch({ changes: { from: got.pack, insert } }); if (at >= got.pack) at += insert.length }
      const spot = spotFor(v.state.doc.toString(), at), line = v.state.doc.lineAt(spot.at)
      if (spot.bare) snippet(got.bare.join('\n'))(v, null, spot.at, spot.at)
      else {
        const blank = (n: number) => n < 1 || n > v.state.doc.lines || !v.state.doc.line(n).text.trim(), code = got.figures.join('\n').replace(/\n$/, '')
        if (spot.before) snippet(`${code}\n`)(v, null, line.from, line.from)
        else if (!line.text.trim()) snippet(`${blank(line.number - 1) ? '' : '\n'}${code}${blank(line.number + 1) ? '' : '\n'}`)(v, null, line.from, line.to)
        else snippet(`\n${code}`)(v, null, line.to, line.to)
      }
      v.focus()
    }
    if (/\.tex$/i.test(name)) extra.push(EditorView.domEventHandlers({
      paste: (e, v) => { const files = picturesIn(e.clipboardData, true); if (!files.length) return false; e.preventDefault(); take(v, files, v.state.selection.main.head); return true },
      drop: (e, v) => { const files = picturesIn(e.dataTransfer, false); if (!files.length) return false; e.preventDefault(); take(v, files, v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.selection.main.head); return true },
    }))
    const compile = () => { act.current.onCompile(); return true }
    const config = {
        extensions: [
          Prec.highest(keymap.of([
            // Only while suggestions are open. Otherwise Tab goes to the next place of a snippet, or on in the window.
            { key: 'Tab', run: (v) => completionStatus(v.state) === 'active' && (acceptCompletion(v) || true) }, { key: 'Mod-b', run: surround('\\textbf{', '}') }, { key: 'Mod-i', run: surround('\\textit{', '}') }, { key: 'Mod-s', run: compile }, { key: 'Mod-Enter', run: compile }, { key: 'Mod-Shift-m', run: () => { act.current.onComment(); return true } }])),
          basicSetup, EditorView.lineWrapping, /\.tex$/i.test(name) ? here : [], marked, extra, hang, look, syntaxHighlighting(colors),
          EditorView.contentAttributes.of({ 'aria-label': label }), speller.of(grammar ? checker(() => check.current!) : system),
          EditorView.updateListener.of((u) => { if (u.docChanged) for (const s of spots.current) s.at = u.changes.mapPos(s.at); if (u.docChanged && u.transactions.some((x) => x.docChanged && !x.annotation(outside))) { const was = u.startState.doc.toString(), now = u.state.doc.toString(), changes: TextChange[] = []; u.changes.iterChanges((from, to, _a, _b, insert) => changes.push({ from, to, insert: insert.toString() })); tell(was, now, changes); act.current.onChange(now) } if (u.selectionSet && !u.docChanged) act.current.onMark(marksAt(u.state, u.state.selection.main.head)); const p = u.state.field(here, false)?.place, q = u.startState.field(here, false)?.place; if (p && (p.from !== q?.from || p.to !== q.to)) act.current.onPlace(p) }),
        ],
    }
    const old = trace.state && EditorState.fromJSON(trace.state, config, { history: historyField }), next = old && follow(old, value, trace)
    const v = new EditorView({ parent: host.current!, state: next?.state ?? old ?? EditorState.create({ doc: value, ...config }), scrollTo: next ? undefined : trace.scroll })
    trace.replaced = false
    view.current = v
    act.current.onPlace(v.state.field(here, false)?.place ?? { from: 0, to: 0 })
    // After a click on the pages or in the file list nothing takes a pasted picture. It then goes to where the cursor was last.
    const paste = (e: ClipboardEvent) => {
      const files = picturesIn(e.clipboardData, true)
      if (!files.length || (e.target as Element | null)?.closest?.('input, textarea, [contenteditable]') || document.querySelector('dialog[open]')) return
      e.preventDefault()
      take(v, files, v.state.selection.main.head)
    }
    if (/\.tex$/i.test(name)) document.addEventListener('paste', paste)
    return () => {
      document.removeEventListener('paste', paste)
      trace.state = v.state.toJSON({ history: historyField })
      trace.scroll = v.scrollSnapshot()
      v.destroy()
      view.current = null
    }
    // A different file gets a new component through its key.
  }, [])

  // The stored text can change without typing here: through an upload or in another tab.
  useLayoutEffect(() => {
    const v = view.current, next = v && follow(v.state, value, trace)
    if (next) v.dispatch(next)
  }, [value])

  useImperativeHandle(api, () => ({
    focus: () => view.current!.focus(),
    picked: () => { const { doc, selection: { main: { from, to } } } = view.current!.state, all = doc.toString(), s = all.slice(from, to), a = from + s.length - s.trimStart().length; return s.trim() ? { text: all, from: a, to: a + s.trim().length } : null },
    undo: () => { undo(view.current!); view.current!.focus() },
    redo: () => { redo(view.current!); view.current!.focus() },
    search: () => { openSearchPanel(view.current!) },
    line: () => { const s = view.current!.state; return s.doc.lineAt(s.selection.main.head).number },
    wrap: (before, after) => { const v = view.current!; surround(before, after)(v); if (/^\\(cite|ref)\{$/.test(before)) startCompletion(v) },
    reveal: (h) => openHit(view.current!, h),
    insert: (text) => { const v = view.current!, { from, to } = v.state.selection.main; snippet(text)(v, null, from, to); v.focus() },
    tidy: async (plan) => {
      const v = view.current!, { doc, selection } = v.state
      const list = await plan(doc.toString(), selection.ranges.filter((r) => !r.empty).map((r) => { const a = doc.lineAt(r.from), b = doc.lineAt(r.to); return [a.number, b.from === r.to ? b.number - 1 : b.number] }))
      if (!list?.length) return true
      if (view.current !== v || v.state.doc !== doc || v.composing) return false
      const changes = v.state.changes(list), now = v.state.selection
      v.dispatch({
        changes, selection: EditorSelection.create(now.ranges.map((r) => EditorSelection.range(changes.mapPos(r.anchor, 1), changes.mapPos(r.head, 1))), now.mainIndex),
        effects: v.scrollSnapshot().map(changes) ?? [], annotations: isolateHistory.of('full'),
      })
      return true
    },
  }), [])

  useEffect(() => {
    const v = view.current
    if (!v) return
    v.dispatch(setDiagnostics(v.state, notes.filter((n) => n.line >= 1 && n.line <= v.state.doc.lines).map((n) => {
      const { from, to, exact } = placeOf(v.state, n.line, n.spot)
      return { from, to, markClass: exact && n.error ? 'cm-wrong' : undefined, severity: n.error ? 'error' as const : 'warning' as const, message: n.msg }
    })))
  }, [notes])

  useEffect(() => { void document.fonts.ready.then(() => view.current?.requestMeasure()) }, [dress, hidden])

  const checked = useRef(!!grammar)
  useEffect(() => {
    const v = view.current
    if (!v) return
    if (checked.current === !!grammar) { if (grammar) recheck(v); return }
    checked.current = !!grammar
    v.dispatch({ effects: speller.reconfigure(grammar ? checker(() => check.current!) : system) })
  }, [grammar])

  // Before the jump, which asks for them.
  useEffect(() => { const v = view.current; if (v) v.dispatch({ effects: setMarks.of(marks) }) }, [marks])

  useEffect(() => {
    const v = view.current
    if (!v || !jump) return
    // Only the cursor goes there: selecting a sign would light up all others like it, too.
    const { from } = placeOf(v.state, jump.line, jump.spot), at = jump.span ? Math.min(jump.span[0], v.state.doc.length) : from
    v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    v.focus()
  }, [jump])

  return <div className="code" hidden={hidden} ref={host} />
}
