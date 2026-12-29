import type { Data, FileEntry } from './store'

const doc = (cls: string, title: string, body: string, extra = '') => `\\documentclass{${cls}}
\\usepackage[utf8]{inputenc}
\\usepackage{amsmath}
\\usepackage{graphicx}
\\usepackage{booktabs}
${extra}
\\title{${title}}
\\author{Your name}
\\date{\\today}

\\begin{document}
\\maketitle

${body}
\\end{document}
`

export const blank = (title: string): FileEntry[] => [{
  name: 'main.tex',
  content: doc('article', title.replace(/\\/g, '/').replace(/([_&%#${}])/g, '\\$1').replace(/[~^]/g, '\\$&{}'), `\\section{Introduction}
Start writing here.
`),
}]

const sources: FileEntry = {
  name: 'references.bib',
  content: `@book{sample2024,
  author = {Example, Erika and Sample, Sam},
  title = {A Sample Book About Writing},
  publisher = {Sample Press},
  year = {2024}
}
`,
}

export const example = (): FileEntry[] => [
  {
    name: 'main.tex',
    content: doc('article', 'A short tour of LaTeX', `\\begin{abstract}
This example shows the building blocks you need most often. Change anything on the left and watch the page on the right follow.
\\end{abstract}

\\tableofcontents

\\section{Text}\\label{sec:text}
You can write \\textbf{bold}, \\emph{emphasised} and \\texttt{typewriter} text. An empty line starts a new paragraph.\\footnote{Footnotes collect at the end of the page.}

\\subsection{Lists}
\\begin{itemize}
  \\item A first point
  \\item A second point with a nested list
  \\begin{enumerate}
    \\item one
    \\item two
  \\end{enumerate}
\\end{itemize}

\\section{Mathematics}
Inline formulas such as $e^{i\\pi} + 1 = 0$ sit in the text. Numbered ones can be referenced, like \\eqref{eq:gauss}:
\\begin{equation}\\label{eq:gauss}
  \\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}
\\end{equation}

\\section{Tables and references}
Table~\\ref{tab:fruit} is a small example, and Section~\\ref{sec:text} covers text.

\\begin{table}[h]
  \\centering
  \\caption{Fruit in the basket}\\label{tab:fruit}
  \\begin{tabular}{lcr}
    \\toprule
    Fruit & Colour & Count \\\\
    \\midrule
    Apple & red & 4 \\\\
    Pear & green & 12 \\\\
    \\bottomrule
  \\end{tabular}
\\end{table}

Sources live in a separate file and are cited by key \\cite{sample2024}.

\\bibliographystyle{plain}
\\bibliography{references}
`),
  },
  sources,
]

const letter = (): FileEntry[] => [{
  name: 'main.tex',
  content: `\\documentclass{letter}
\\signature{Your name}
\\address{Your street 1 \\\\ 12345 Your town}

\\begin{document}
\\begin{letter}{Recipient \\\\ Their street 2 \\\\ 54321 Their town}
\\opening{Dear reader,}

this is a short sample letter. Replace the text with your own.

\\closing{Kind regards,}
\\end{letter}
\\end{document}
`,
}]

const thesis = (): FileEntry[] => [
  {
    name: 'main.tex',
    content: doc('report', 'Title of your thesis', `\\tableofcontents

\\input{chapters/introduction}
\\input{chapters/method}

\\bibliographystyle{plain}
\\bibliography{references}
`),
  },
  {
    name: 'chapters/introduction.tex',
    content: `\\chapter{Introduction}
What is this about, and why does it matter? See also \\cite{sample2024}.

\\section{Research question}
State the question in one sentence.
`,
  },
  {
    name: 'chapters/method.tex',
    content: `\\chapter{Method}
Describe how you went about it.
`,
  },
  sources,
]

const cv = (): FileEntry[] => [{
  name: 'main.tex',
  content: `\\documentclass{article}
\\begin{document}
\\begin{center}
  {\\LARGE \\textbf{Your name}}\\\\
  name@example.com
\\end{center}

\\section*{Experience}
\\textbf{Sample role} \\hfill 2022 -- today\\\\
\\emph{Sample company}
\\begin{itemize}
  \\item One thing you achieved
  \\item Another thing you achieved
\\end{itemize}

\\section*{Education}
\\textbf{Sample degree} \\hfill 2018 -- 2022\\\\
\\emph{Sample university}

\\section*{Skills}
Writing, planning, typesetting
\\end{document}
`,
}]

const homework = (): FileEntry[] => [{
  name: 'main.tex',
  content: doc('article', 'Problem set 1', `\\begin{exercise}
Show that the sum of the first $n$ odd numbers is $n^2$.
\\end{exercise}

\\begin{proof}
By induction. For $n = 1$ the sum is $1$. If it holds for $n$, then
\\begin{align}
  \\sum_{k=1}^{n+1} (2k-1) &= n^2 + (2n+1) \\\\
  &= (n+1)^2 .
\\end{align}
\\end{proof}
`, '\\usepackage{amsthm}\n\\newtheorem{exercise}{Exercise}\n'),
}]

export const templates: { id: string; title: string; about: string; files: () => FileEntry[] }[] = [
  { id: 'article', title: 'Article', about: 'A title and a first section', files: () => blank('Untitled article') },
  { id: 'example', title: 'Example project', about: 'Lists, formulas, tables and sources', files: example },
  { id: 'thesis', title: 'Thesis', about: 'Chapters in separate files', files: thesis },
  { id: 'letter', title: 'Letter', about: 'Address, greeting and signature', files: letter },
  { id: 'cv', title: 'CV', about: 'One page about you', files: cv },
  { id: 'homework', title: 'Problem set', about: 'Exercises and proofs', files: homework },
]

const DAY = 864e5
/** The first projects of an empty browser: title and age in days. Nothing that is already stored is touched. */
const starters: [string, number][] = [
  ['Expose_Example_Topic_Research_Question', 61],
  ['Case_Study_One_Example', 213],
  ['Practical_Report_Example_Project', 274],
  ['Tour_of_LaTeX', 304],
  ['Reflection_on_Questions_from_an_Example_Course', 305],
  ['Example_Assignment_Semester_2', 420],
  ['Thesis_Example', 700],
  ['Notes', 730],
]

export function seed(): Data {
  const now = Date.now()
  return {
    projects: starters.map(([title, days], i) => ({
      id: `start-${i + 1}`,
      title,
      created: now - days * DAY,
      modified: now - days * DAY,
      tags: [],
      files: title === 'Tour_of_LaTeX' ? example() : title === 'Thesis_Example' ? thesis() : [{
        name: 'main.tex',
        content: doc('article', title.replace(/_/g, ' '), `% Paste your own text here, or import a project as a .zip file.
\\section{Introduction}
This is sample text. Replace it with your own.
`),
      }],
    })),
    tags: [],
    library: '',
    collections: [],
  }
}
