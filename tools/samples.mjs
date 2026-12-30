/** Small documents that use everything the app should be able to set without internet. Typesetting them collects the files. */
const doc = (cls, pre, body, opt = '') => `\\documentclass[${opt}]{${cls}}\n${pre}\n\\begin{document}\n${body}\n\\end{document}\n`
const use = (list) => list.map((p) => { const [, opt, name] = /^(?:\[(.*)\])?(.+)$/.exec(p); return `\\usepackage${opt ? `[${opt}]` : ''}{${name}}` }).join('\n')

const GERMAN = ['[T1]fontenc', '[utf8]inputenc', '[ngerman]babel', '[autostyle=true]csquotes']
const COMMON = [
  'amsmath', 'amssymb', 'amsthm', 'mathtools', 'graphicx', 'booktabs', 'array', 'tabularx', 'longtable', 'multirow', 'makecell', 'xcolor', 'colortbl', 'geometry', 'setspace',
  'caption', 'subcaption', 'float', 'enumitem', 'listings', 'verbatim', 'fancyvrb', 'url', 'microtype', 'textcomp', 'eurosym', 'siunitx', 'pdfpages', 'pdflscape', 'rotating', 'wrapfig', 'placeins', 'icomma',
  'lastpage', 'ragged2e', 'xspace', 'ifthen', 'calc', 'etoolbox', 'blindtext', 'lipsum', 'multicol', 'afterpage', 'chngcntr', 'nameref', 'todonotes', 'footmisc', 'tocbibind', 'adjustbox', 'threeparttable', 'tcolorbox', 'soul', 'algorithm', 'algpseudocode', 'printonlyused|acronym',
].map((p) => p.replace(/^(.*)\|/, '[$1]'))
const LATE = ['hyperref', 'bookmark', '[nameinlink]cleveref']
const BODY = String.raw`\title{Titel}\author{Name}\date{\today}\maketitle\tableofcontents\listoffigures\listoftables
\section{Text}\label{s} Größe, Maß, \enquote{Zitat}, 20\,\%, \texteuro, \textbf{fett}, \textit{kursiv}, \textsc{Klein}, \texttt{Schreibmaschine}, \textsf{ohne}, \textls{gesperrt}, \pageref{s}, \cref{s}, \footnote{Fuß}
\begin{acronym}\acro{KI}{Künstliche Intelligenz}\end{acronym}\ac{KI}
\begin{align}a^2+b^2&=\sum_{i=1}^{n}\sqrt{\frac{x_i}{\mathbb{R}}}\int\mathcal{A}\mathfrak{B}\boldsymbol{\alpha}\end{align}
\begin{theorem}Satz\end{theorem}\begin{proof}Beweis\end{proof}
\begin{table}[H]\caption{T}\begin{tabularx}{\textwidth}{lX}\toprule a&b\\\midrule\multirow{2}{*}{c}&\SI{5}{\kilo\metre}\\&\num{1234.5}\\\bottomrule\end{tabularx}\end{table}
\begin{figure}[H]\fbox{x}\caption{F}\end{figure}\begin{lstlisting}[language=Python]
print("x")
\end{lstlisting}
\begin{lstlisting}[language=Java]
int x;
\end{lstlisting}
\begin{lstlisting}[language=SQL]
SELECT 1
\end{lstlisting}
\begin{lstlisting}[language=HTML]
<b>
\end{lstlisting}
\todo{x}\begin{tcolorbox}Kasten\end{tcolorbox}\begin{algorithm}\begin{algorithmic}\State x\end{algorithmic}\end{algorithm}\blindtext`
const THEOREM = '\\newtheorem{theorem}{Satz}\\lstset{basicstyle=\\ttfamily\\small,breaklines=true}'
const TIKZ = ['arrows', 'arrows.meta', 'positioning', 'calc', 'fit', 'backgrounds', 'matrix', 'trees', 'mindmap', 'automata', 'chains', 'shadows', 'shapes', 'shapes.geometric', 'shapes.misc', 'shapes.multipart', 'shapes.symbols', 'shapes.arrows', 'shapes.callouts', 'shapes.gates.logic.US', 'decorations', 'decorations.pathreplacing', 'decorations.pathmorphing', 'decorations.markings', 'decorations.text', 'patterns', 'plotmarks', 'intersections', 'through', 'quotes', 'angles', 'babel', 'graphs', 'er', 'topaths', 'spy', 'fadings', 'shadings', 'petri', 'calendar', 'folding', 'scopes', 'svg.path', '3d', 'perspective']
const SIZES = [5, 6, 7, 8, 9, 10, 10.95, 12, 14.4, 17.28, 20.74, 24.88]
/** Every letter shape at every size, because each one is a file of its own. */
const fonts = (enc, families, shapes) => families.flatMap((f) => SIZES.flatMap((s) => shapes.map(([series, shape]) => `{\\fontencoding{${enc}}\\fontfamily{${f}}\\fontseries{${series}}\\fontshape{${shape}}\\fontsize{${s}}{${s}}\\selectfont Ag }`))).join('\n')
const SHAPES = [['m', 'n'], ['m', 'it'], ['m', 'sl'], ['m', 'sc'], ['bx', 'n'], ['bx', 'it'], ['bx', 'sl']]
const MATH = SIZES.map((s) => `{\\fontsize{${s}}{${s}}\\selectfont $a\\sum\\infty\\mathbf{x}\\mathrm{x}\\mathbb{R}\\leqslant\\mathcal{A}\\mathsf{x}\\mathit{x}\\mathtt{x}\\mathfrak{A}\\boldsymbol{\\alpha\\nabla}$ \\texteuro\\textbullet{\\bfseries\\texteuro\\textbullet}{\\itshape\\texteuro}{\\sffamily\\texteuro}{\\ttfamily\\texteuro}}`).join('\n')
const BIB = String.raw`\begin{filecontents}[overwrite]{q.bib}
@book{a, author={Müller, Jörg}, title={Größe}, publisher={Verlag}, year={2020}}
@online{b, author={{Amt}}, title={Netz}, url={https://example.org}, urldate={2024-01-02}, date={2024}}
\end{filecontents}`
const STYLES = ['apa', 'numeric', 'numeric-comp', 'authoryear', 'authoryear-comp', 'authoryear-icomp', 'authoryear-ibid', 'alphabetic', 'authortitle', 'authortitle-ibid', 'verbose', 'verbose-ibid', 'verbose-trad1', 'ieee', 'chicago-authordate', 'chicago-notes', 'mla', 'nature', 'iso-authoryear', 'iso-numeric', 'ext-authoryear']

export const samples = {
  ...Object.fromEntries([['article', '10pt'], ['report', '11pt'], ['book', '12pt'], ['scrartcl', '11pt'], ['scrreprt', '12pt'], ['scrbook', '10pt']].map(([c, size]) => [c, doc(c, `${use([...GERMAN, ...COMMON, ...LATE])}\n${THEOREM}`, BODY, `${size},a4paper`)])),
  plain: doc('article', use(['[ngerman]babel', 'fontspec', ...COMMON, 'fancyhdr', 'titlesec', 'titletoc', 'parskip', 'epigraph', ...LATE]) + `\n${THEOREM}\n\\pagestyle{fancy}`, BODY.replace('\\enquote{Zitat}', 'x'), 'a4paper,titlepage,twoside'),
  english: doc('article', use(['[T1]fontenc', 'lmodern', '[ngerman,main=english]babel', 'csquotes', 'glossaries', '[automark]scrlayer-scrpage', 'hyperref']), '\\enquote{a}\\blinddocument', '12pt').replace('\\begin{document}', '\\usepackage{blindtext}\\begin{document}'),
  extras: doc('scrartcl', use([...GERMAN, 'lmodern', 'amsmath', 'bm', 'cancel', 'physics', 'gensymb', 'nicefrac', '[version=4]mhchem', 'tocloft', 'nomencl', 'csvsimple', 'pgfplotstable', 'dcolumn', 'changepage', 'xltabular', 'diagbox', 'xurl', 'relsize', 'comment', '[normalem]ulem', 'fancybox', 'framed', 'mdframed', 'hyphenat', 'fontawesome5', 'lettrine', 'xparse', 'tabto', 'pifont', 'marvosym', 'wasysym', 'dsfont', 'cite', 'eso-pic', 'transparent', 'pdfcomment', 'datetime2', 'lineno', 'textpos', 'varwidth', 'abstract', 'authblk', 'numprint', 'tabu', 'standalone', 'import', 'subfiles', 'hyperref', 'hypcap']).replace("\\usepackage{abstract}\n", ''),
    '\\faIcon{home}\\ding{51}\\ce{H2O}$\\bm{x}\\cancel{y}\\mathds{1}\\dv{x}{y}$\\begin{mdframed}a\\end{mdframed}\\begin{framed}b\\end{framed}\\uline{c}\\Smiley'),
  natbib: doc('article', use(['natbib', 'hyperref']), 'x\\cite{a}\\bibliographystyle{plainnat}\\bibliography{n}').replace('\\documentclass', '\\begin{filecontents}[overwrite]{n.bib}\n@book{a,author={A},title={T},year={2020},publisher={P}}\n\\end{filecontents}\n\\documentclass'),
  ...Object.fromEntries(['plain', 'abbrv', 'alpha', 'unsrt', 'apalike', 'abbrvnat', 'unsrtnat', 'IEEEtran'].map((s) => [`bst-${s}`, doc('article', /nat$/.test(s) ? use(['natbib']) : '', `x\\cite{a}\\bibliographystyle{${s}}\\bibliography{n}`).replace('\\documentclass', '\\begin{filecontents}[overwrite]{n.bib}\n@book{a,author={A},title={T},year={2020},publisher={P}}\n\\end{filecontents}\n\\documentclass')])),
  letter: doc('letter', use(['[ngerman]babel']), '\\address{a}\\signature{b}\\begin{letter}{c}\\opening{d}e\\closing{f}\\end{letter}'),
  scrlttr2: doc('scrlttr2', use(['[ngerman]babel', '[T1]fontenc']), '\\setkomavar{subject}{x}\\begin{letter}{c}\\opening{d}e\\closing{f}\\end{letter}'),
  beamer: doc('beamer', `${use(['[ngerman]babel', '[T1]fontenc'])}\n\\usetheme{Madrid}`, '\\title{T}\\author{A}\\frame{\\titlepage}\\begin{frame}{F}\\begin{itemize}\\item a\\end{itemize}\\begin{block}{B}x $a$\\end{block}\\end{frame}'),
  ...Object.fromEntries(['default', 'Berlin', 'Warsaw', 'Singapore', 'CambridgeUS', 'metropolis'].map((s) => [`beamer-${s}`, doc('beamer', `\\usetheme{${s}}`, '\\title{T}\\frame{\\titlepage}\\begin{frame}{F}\\begin{enumerate}\\item a\\end{enumerate}\\end{frame}')])),
  tikz: doc('article', `${use(['[T1]fontenc', '[ngerman]babel', 'tikz', 'pgfplots', 'tikz-cd', 'forest', 'pgfgantt', 'circuitikz'])}\n\\pgfplotsset{compat=newest}\\usepgfplotslibrary{groupplots,fillbetween,statistics,dateplot,polar}\n${TIKZ.map((l) => `\\usetikzlibrary{${l}}`).join('')}`,
    '\\begin{tikzpicture}\\begin{axis}[ybar]\\addplot coordinates{(1,2)(2,3)};\\end{axis}\\end{tikzpicture}\\begin{tikzpicture}\\begin{semilogyaxis}\\addplot coordinates{(1,2)(2,30)};\\end{semilogyaxis}\\end{tikzpicture}\\begin{tikzpicture}\\begin{axis}\\addplot3[surf]{x*y};\\end{axis}\\end{tikzpicture}\\begin{tikzpicture}\\pie{1}\\end{tikzpicture}\\begin{tikzcd}A\\arrow[r]&B\\end{tikzcd}\\begin{forest}[a[b][c]]\\end{forest}').replace('\\usetikzlibrary{arrows}', '\\usepackage{pgf-pie}\\usetikzlibrary{arrows}'),
  'fonts-cm': doc('article', use(['[T1]fontenc', 'textcomp', 'amssymb', 'amsmath']), fonts('T1', ['cmr'], SHAPES) + fonts('T1', ['cmss', 'cmtt'], [['m', 'n'], ['m', 'sl'], ['bx', 'n'], ['m', 'it']]) + MATH),
  'fonts-lm': doc('article', use(['[T1]fontenc', 'lmodern', 'textcomp', 'amssymb', 'amsmath']), fonts('T1', ['lmr'], SHAPES) + fonts('T1', ['lmss', 'lmtt'], [['m', 'n'], ['m', 'sl'], ['bx', 'n'], ['m', 'it']]) + MATH),
  'fonts-tu': doc('article', use(['amssymb', 'amsmath']), fonts('TU', ['lmr'], SHAPES) + fonts('TU', ['lmss', 'lmtt'], [['m', 'n'], ['m', 'sl'], ['bx', 'n'], ['m', 'it']]) + MATH),
  'fonts-ot': doc('article', use(['[OT1]fontenc', 'amssymb', 'amsmath']), fonts('OT1', ['cmr'], SHAPES) + fonts('OT1', ['cmss', 'cmtt'], [['m', 'n'], ['bx', 'n'], ['m', 'it']])),
  ...Object.fromEntries([['times', ['mathptmx']], ['newtx', ['newtxtext', 'newtxmath']], ['helvet', ['[scaled]helvet', 'courier']], ['palatino', ['mathpazo']], ['courier', ['courier', 'inconsolata']], ['libertinus', ['libertinus']]].map(([n, p]) => [`font-${n}`, doc('article', use(['[T1]fontenc', ...p]), `A \\textbf{B} \\textit{C} \\textsc{D} \\textbf{\\textit{E}} \\textsf{F \\textbf{G} \\textit{H}} \\texttt{I \\textbf{J}} $a\\sum_{i}\\int\\alpha$ ${n === 'helvet' ? '\\renewcommand\\familydefault{\\sfdefault}\\normalfont A' : ''}`)])),
  ...Object.fromEntries(STYLES.map((s) => [`cite-${s}`, doc('article', `${use(s === 'apa' ? GERMAN : ['[main=ngerman,english,american,british]babel', 'csquotes', 'xstring'])}\n\\usepackage[backend=biber,style=${s}]{biblatex}\\addbibresource{q.bib}\\usepackage{hyperref}`, '\\parencite{a}\\footcite{b}\\textcite{a}\\printbibliography').replace('\\documentclass', `${BIB}\n\\documentclass`)])),
  'cite-apa-english': doc('article', `${use(['[american]babel', 'csquotes'])}\n\\usepackage[backend=biber,style=apa]{biblatex}\\addbibresource{q.bib}`, '\\parencite{a}\\footcite{b}\\printbibliography').replace('\\documentclass', `${BIB}\n\\documentclass`),
}
