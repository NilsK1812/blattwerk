/** Suggestions while writing: commands, and what the whole project has to offer for the place the cursor is at. */
import { snippet, startCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import type { FileEntry } from './store'
import { german, fold, parseBib, plain, searchable, shortAuthor, year } from './latex/bib'
import { folderOf, labelsIn, ownIn, pathFrom } from './latex/project'

export interface Around { files: FileEntry[]; library: string; /** The keys of the library that are suggested, or null for all. */ only: Set<string> | null; name: string; root?: string; t: (s: string) => string }

// ---- Commands. `{}` is a place to fill in, <x> one with a suggestion, and what follows @ is the package a command needs.
const CORE = `section{} subsection{} subsubsection{} chapter{} textbf{} textit{} emph{} underline{} texttt{} footnote{} label{} ref{} eqref{}@amsmath cite{} url{}@hyperref input{} usepackage{} caption{} title{} author{} date{} bibliography{} setstretch{}@setspace geometry{}@geometry vspace{}
href{}{}@hyperref frac{}{} includegraphics[width=<0.8>\\textwidth]{}@graphicx maketitle tableofcontents item centering newpage today LaTeX vfill noindent autoref{}@hyperref cref{}@cleveref pageref{} parencite{}@biblatex textcite{}@biblatex footcite{}@biblatex printbibliography@biblatex addbibresource{}@biblatex include{}`
const MORE = `part{} paragraph{} subparagraph{} section*{} subsection*{} chapter*{} appendix documentclass{} graphicspath{{}}@graphicx hypersetup{}@hyperref listoffigures listoftables clearpage cleardoublepage pagebreak linebreak newline par smallskip medskip bigskip hspace{} hfill quad qquad
textsc{} textsf{} textrm{} textsl{} textup{} textmd{} textnormal{} textsuperscript{} textsubscript{} textcolor{}{}@xcolor colorbox{}{}@xcolor definecolor{}{}{}@xcolor sout{}@ulem enquote{}@csquotes mbox{} fbox{} parbox{}{} makebox[<width>]{} raisebox{}{} rule{}{} verb||
tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge bfseries itshape ttfamily sffamily rmfamily scshape raggedright raggedleft
footnotemark footnotetext{} marginpar{} thanks{} and index{} nocite{} autocite{}@biblatex citet{}@natbib citep{}@natbib citeauthor{} citeyear{} fullcite{}@biblatex bibliographystyle{} nameref{}@hyperref Cref{}@cleveref vref{}@varioref hyperref[<label>]{}@hyperref
hline cline{} toprule@booktabs midrule@booktabs bottomrule@booktabs cmidrule{}@booktabs multicolumn{}{}{} multirow{}{}{}@multirow newcolumntype{}{}@array arraystretch tabcolsep captionof{}{}@caption subcaption{}@subcaption captionsetup{}@caption resizebox{}{}{}@graphicx scalebox{}{}@graphicx rotatebox{}{}@graphicx includepdf[pages=<->]{}@pdfpages
newcommand{\\<name>}{} newcommand{\\<name>}[<1>]{} renewcommand{\\<name>}{} providecommand{\\<name>}{} newenvironment{}{}{} newtheorem{}{} DeclareMathOperator{\\<name>}{}@amsmath setlength{}{} addtolength{}{} setcounter{}{} addtocounter{}{} newcounter{} pagenumbering{} pagestyle{} thispagestyle{} addcontentsline{toc}{}{} setcounter{tocdepth}{} linewidth textwidth textheight columnwidth onehalfspacing@setspace doublespacing@setspace singlespacing@setspace selectlanguage{}@babel foreignlanguage{}{}@babel
ac{}@acronym acs{}@acronym acl{}@acronym acro{}{}@acronym gls{}@glossaries newacronym{}{}{}@glossaries SI{}{}@siunitx si{}@siunitx num{}@siunitx qty{}{}@siunitx unit{}@siunitx lstinputlisting{}@listings lstinline||@listings lstset{}@listings todo{}@todonotes blindtext@blindtext lipsum@lipsum usetikzlibrary{}@tikz node draw@tikz
sqrt{} sqrt[<n>]{} dfrac{}{}@amsmath tfrac{}{}@amsmath binom{}{}@amsmath sum_{}^{} prod_{}^{} int_{}^{} iint oint lim_{} limits infty partial nabla cdot cdots ldots vdots ddots dots times div pm mp leq geq neq approx equiv sim simeq cong propto ll gg in notin ni subset subseteq supset supseteq cup cap setminus emptyset forall exists nexists neg land lor to rightarrow leftarrow Rightarrow Leftarrow leftrightarrow Leftrightarrow implies iff mapsto uparrow downarrow
overline{} underbrace{}_{} overbrace{}^{} hat{} bar{} vec{} tilde{} dot{} ddot{} widehat{} widetilde{} text{}@amsmath mathrm{} mathbf{} mathit{} mathcal{} mathbb{}@amssymb mathfrak{}@amssymb mathsf{} boldsymbol{}@amsmath operatorname{}@amsmath left( right) left[ right] left\\{ right\\} langle rangle lvert@amsmath rvert@amsmath lVert@amsmath rVert@amsmath lfloor rfloor lceil rceil substack{}@amsmath tag{}@amsmath nonumber notag@amsmath
sin cos tan cot arcsin arccos arctan sinh cosh tanh log ln exp min max sup inf det dim ker gcd arg deg bmod pmod{}
alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega ell hbar Re Im aleph prime circ bullet star ast oplus otimes perp parallel angle triangle
textbackslash textasciitilde textasciicircum textbar textless textgreater textendash textemdash textellipsis dag ddag S P copyright pounds euro@eurosym degree@gensymb frametitle{} framesubtitle{} pause usetheme{} titlepage`
/** After these there is something to choose from, so the next list opens at once. */
const NEXT = /^(\w*cites?|\w*ref|input|include|includegraphics|includepdf|addbibresource|bibliography|usepackage)$/

const place = (s: string) => { let n = 0; return s.replace(/\{\}|<([^>]*)>/g, (all, name?: string) => (name === undefined ? `{\${${++n}}}` : `\${${name}}`)) }
/** What follows the cursor and belongs to the word being completed. */
const after = (v: EditorView, to: number) => v.state.sliceDoc(to, to + 1)
const command = (spec: string, boost = 0, detail?: string): Completion => {
  const [, body, pack] = /^(.+?)(?:@(\w+))?$/.exec(spec)!, name = /^[a-zA-Z@]+/.exec(body)![0], label = `\\${body.replace(/<([^>]*)>/g, '$1')}`, bare = body === name || !/[{<]/.test(body)
  const text = `\\${place(body)}`
  return {
    label: bare ? label : label.replace(/(\{\}|\[[^\]]*\]|[_^]\{\})+$/g, '') || label, detail: detail ?? pack, type: 'keyword', boost,
    apply: (v, c, from, to) => {
      // Braces that are already there are used, not doubled.
      if (bare || /[{[]/.test(after(v, to))) snippet(`\\${bare ? body.replace(/[{}]/g, '\\$&') : name + (body[name.length] === '*' ? '*' : '')}`)(v, c, from, to)
      else snippet(text)(v, c, from, to)
      if (NEXT.test(name)) startCompletion(v)
    },
  }
}
const list = (s: string) => s.split(/\s+/).filter(Boolean)
const once = (all: Completion[]) => { const seen = new Set<string>(); return all.filter((c) => { const k = c.label; if (seen.has(k)) return false; seen.add(k); return true }) }
const COMMANDS = once([...list(CORE).map((x) => command(x, 5)), ...list(MORE).map((x) => command(x))])

// ---- Environments
const environment = (name: string, body = '${}', head = '', detail?: string, boost = 0): Completion => ({
  label: `\\begin{${name}}`, type: 'class', detail, boost,
  apply: (v, c, from, to) => snippet(`\\begin{${name}}${head}\n\t${body}\n\\end{${name}}`)(v, c, from, to + (after(v, to) === '}' && /\{[^}]*$/.test(v.state.sliceDoc(from, to)) ? 1 : 0)),
})
const cells = '${a} & ${b} \\\\\\\\'
const ENVIRONMENTS = [
  environment('itemize', '\\item ${}', '', undefined, 5), environment('enumerate', '\\item ${}', '', undefined, 5), environment('description', '\\item[${term}] ${}'),
  environment('figure', '\\centering\n\t\\includegraphics[width=0.8\\textwidth]{${file}}\n\t\\caption{${text}}\n\t\\label{fig:${name}}', '[htbp]', undefined, 5),
  environment('table', `\\centering\n\t\\caption{\${text}}\n\t\\label{tab:\${name}}\n\t\\begin{tabular}{\${ll}}\n\t\t${cells}\n\t\\end{tabular}`, '[htbp]', undefined, 5),
  environment('tabular', cells, '{${ll}}'), environment('tabularx', cells, '{\\textwidth}{${lX}}', 'tabularx'), environment('longtable', cells, '{${ll}}', 'longtable'),
  ...list('equation center quote verbatim titlepage abstract').map((x) => environment(x)), ...list('equation* displaymath math array quotation verse flushleft flushright document landscape').map((x) => (x === 'array' ? environment(x, '${a} & ${b}', '{${cc}}') : environment(x))),
  ...list('align align* gather gather* multline multline* split cases aligned matrix pmatrix bmatrix vmatrix subequations').map((x) => environment(x, '${}', '', 'amsmath')),
  environment('minipage', '${}', '{${0.48}\\textwidth}'), environment('subfigure', '\\centering\n\t\\includegraphics[width=\\textwidth]{${file}}\n\t\\caption{${text}}', '{${0.48}\\textwidth}', 'subcaption'), environment('wrapfigure', '\\centering\n\t\\includegraphics[width=\\linewidth]{${file}}\n\t\\caption{${text}}', '{${r}}{${0.4}\\textwidth}', 'wrapfig'),
  environment('multicols', '${}', '{${2}}', 'multicol'), environment('lstlisting', '${}', '', 'listings'), environment('tikzpicture', '${}', '', 'tikz'), environment('proof', '${}', '', 'amsthm'), environment('acronym', '\\acro{${short}}{${long}}', '', 'acronym'),
  environment('spacing', '${}', '{${1.5}}', 'setspace'), environment('frame', '\\frametitle{${title}}\n\t${}', '', 'beamer'), environment('thebibliography', '\\bibitem{${key}} ${}', '{99}'), environment('appendices', '${}', '', 'appendix'),
]
const PACKAGES = list('acronym amsmath amssymb amsthm appendix array babel biblatex blindtext booktabs caption cleveref csquotes enumitem eurosym fancyhdr float fontenc geometry glossaries graphicx hyperref inputenc lipsum listings lmodern longtable mathtools microtype multicol multirow natbib pdfpages setspace siunitx subcaption tabularx tikz titlesec todonotes ulem url varioref wrapfig xcolor')
const CLASSES = list('article report book letter beamer scrartcl scrreprt scrbook scrlttr2 standalone')

// ---- What the project offers
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)
interface Offer { label: string; detail?: string; text: string }
const known = new WeakMap<FileEntry, Offer[]>()
let shelf: { library: string; offers: Offer[] } | null = null
const sources = (bib: string): Offer[] => parseBib(bib).map((e) => {
  const who = plain(shortAuthor(e)), title = plain(e.fields.title ?? ''), when = e.fields.year ?? e.fields.date ? year(e) : ''
  return { label: e.key, detail: [[who !== title ? who : '', when].filter(Boolean).join(', '), cut(title, 90)].filter(Boolean).join(' · '), text: searchable(`${e.key} ${plain(e.fields.author ?? e.fields.editor ?? '')} ${when} ${title}`) }
})
const cited = ({ files, library, only }: Around) => {
  if (shelf?.library !== library) shelf = { library, offers: sources(library) }
  return [...files.filter((f) => !f.data && /\.bib$/i.test(f.name)).flatMap((f) => { if (!known.has(f)) known.set(f, sources(f.content)); return known.get(f)! }), ...(only ? shelf.offers.filter((o) => only.has(o.label)) : shelf.offers)]
}
const marks = ({ files, t }: Around): Offer[] => files.flatMap((f) => labelsIn(f).map((l) => ({
  label: l.name, detail: [[l.kind && t(l.kind), cut(l.text, 60)].filter(Boolean).join(': '), f.name].filter(Boolean).join(' · '), text: searchable(`${l.name} ${l.kind && t(l.kind)} ${l.text} ${f.name}`),
})))
const paths = ({ files, root }: Around, want: RegExp, not = '', short?: RegExp): Offer[] => files.filter((f) => want.test(f.name) && f.name !== not && !/[{}%#\\]/.test(f.name))
  .map((f) => pathFrom(folderOf(root), f.name).replace(short ?? /$^/, '')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((label) => ({ label, text: searchable(label) }))

/** Every word typed so far has to appear somewhere, in any order. What starts with it comes first. */
function choose(all: Offer[], typed: string, from: number, c: CompletionContext, close: string): CompletionResult | null {
  const q = fold(typed).trim(), words = q.split(/\s+/).filter(Boolean), seen = new Set<string>()
  const hits = all.filter((o) => { if (seen.has(o.label)) return false; seen.add(o.label); return words.every((w) => o.text.includes(w)) })
  if (!hits.length || (hits.length === 1 && hits[0].label === typed && !c.explicit)) return null
  const rank = (o: Offer) => (!q ? 0 : fold(o.label).startsWith(q) || fold(german(o.label)).startsWith(q) ? 0 : words.every((w) => fold(o.label).includes(w)) ? 1 : 2)
  // The rest of a name the cursor stands in is replaced as well.
  const line = c.state.doc.lineAt(c.pos), tail = line.text.slice(c.pos - line.from), rest = /^[^\s,{}[\]]*(?=\s*[,}\]])/.exec(tail)?.[0] ?? '', end = close && !new RegExp(`^[^{}\\[\\]]*\\${close}`).test(tail) ? close : ''
  return { from, to: c.pos + rest.length, filter: false, options: hits.map((o, i) => ({ o, i })).sort((a, b) => rank(a.o) - rank(b.o) || a.i - b.i).map(({ o }) => ({ label: o.label, detail: o.detail, type: 'text', apply: o.label + end })) }
}

const PICTURE = /\.(png|jpe?g|pdf|eps)$/i
/** Which offers fit the command whose braces the cursor is in. */
function offers(name: string, a: Around): Offer[] | null {
  const plainList = (all: string[]) => all.map((label) => ({ label, text: label.toLowerCase() }))
  if (/cite/i.test(name) && !/^(Declare|AtEvery|AtNext|def|new|set)|style|reset/i.test(name) || name === 'nocite') return cited(a)
  if ((/ref$/i.test(name) && name !== 'href' && name !== 'hyperref') || /^[cC](page)?refrange$/.test(name)) return marks(a)
  switch (name) {
    case 'includegraphics': return paths(a, PICTURE)
    case 'includepdf': return paths(a, /\.pdf$/i)
    case 'input': return paths(a, /\.(tex|tikz)$/i, a.name, /\.tex$/)
    case 'include': case 'subfile': case 'subfileinclude': case 'includeonly': return paths(a, /\.tex$/, a.name, /\.tex$/).filter((o) => o.label !== pathFrom(folderOf(a.root), a.root ?? '').replace(/\.tex$/, ''))
    case 'lstinputlisting': case 'verbatiminput': return paths(a, /\.(?!png|jpe?g|pdf|eps|gif)\w+$/i)
    case 'addbibresource': return paths(a, /\.bib$/i)
    case 'bibliography': return paths(a, /\.bib$/i, '', /\.bib$/)
    case 'usepackage': case 'RequirePackage': return plainList(PACKAGES)
    case 'documentclass': return plainList(CLASSES)
  }
  return null
}

export const completion = (around: () => Around) => (c: CompletionContext): CompletionResult | null => {
  const text = c.state.sliceDoc(Math.max(0, c.pos - 1500), c.pos), a = around()
  if (/\\begin\s*\{[a-zA-Z*]*$/.test(text)) {
    const from = c.pos - /\\begin\s*\{[a-zA-Z*]*$/.exec(text)![0].length
    return { from, options: [...own(a, true), ...ENVIRONMENTS], validFor: /^\\begin\{[a-zA-Z*]*$/ }
  }
  const end = /\\end\s*\{([a-zA-Z*]*)$/.exec(text)
  if (end) {
    // The one that was opened last and is still open.
    const open: string[] = []
    for (const m of c.state.sliceDoc(0, c.pos - end[0].length).matchAll(/\\(begin|end)\s*\{([^}\n]*)\}/g)) if (m[1] === 'begin') open.push(m[2]); else { const i = open.lastIndexOf(m[2]); if (i >= 0) open.length = i }
    return open.length ? choose(open.reverse().map((label) => ({ label, text: label.toLowerCase() })), end[1], c.pos - end[1].length, c, '}') : null
  }
  const link = /\\hyperref\s*\[([^\]{}\n]*)$/.exec(text)
  if (link) return choose(marks(a), link[1], c.pos - link[1].length, c, ']')
  const inside = /\\([a-zA-Z]+)\*?((?:\s*\[(?:[^\][{}]|\{[^{}]*\})*\]|\s*\([^()]*\))*)\s*\{([^{}]*)$/.exec(text) ?? /\\([a-zA-Z]*cites)\*?((?:\s*\([^()]*\)|\s*\[[^\][]*\]|\s*\{[^{}]*\})*)\s*\{([^{}]*)$/i.exec(text)
  const found = inside && offers(inside[1], a)
  if (found) {
    const typed = /(?:^|,)\s*([^,]*)$/.exec(inside[3])![1]
    return choose(found, typed, c.pos - typed.length, c, '}')
  }
  const w = /(?<!\\)(?:\\\\)*(\\[a-zA-Z@]*)$/.exec(text)
  return w ? { from: c.pos - w[1].length, options: once([...own(a, false), ...COMMANDS, ...own(a, true), ...ENVIRONMENTS]), validFor: /^\\[a-zA-Z@]*$/ } : null
}

/** Commands and environments the project defines itself, with a place for each argument. */
function own(a: Around, env: boolean): Completion[] {
  const inside = /\.(sty|cls)$/i.test(a.name)
  return a.files.flatMap((f) => ownIn(f).filter((o) => o.env === env && (inside || !o.name.includes('@'))).map((o) => {
    const args = '{}'.repeat(o.args)
    return env ? environment(o.name, '${}', place(args), f.name, 10) : command(o.name + args, 10, f.name)
  }))
}
