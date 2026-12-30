/** What the app tells about a real LaTeX run, and how it is put into words. */
import { here } from './i18n'
export type Kind =
  | 'undefined' | 'package' | 'offline' | 'missing' | 'picture' | 'ended' | 'noend' | 'open' | 'paragraph' | 'extra' | 'environment' | 'math' | 'brace' | 'alignment' | 'number' | 'item' | 'double'
  | 'defined' | 'clash' | 'option' | 'nobegin' | 'preamble' | 'linebreak' | 'source' | 'biber' | 'bst' | 'big' | 'time' | 'full' | 'start' | 'nowall' | 'nomain' | 'other'
  | 'ref' | 'cite' | 'label' | 'letter' | 'noshell' | 'dead' | 'outside' | 'font'
export interface TexNote { file: string; line: number; kind: Kind; arg?: string; raw: string; error: boolean; spot?: Spot }
/** What exactly is wrong in the line: where it begins there, and its letters. */
export interface Spot { at: number; text: string }
export interface Step { step: 'prepare' | 'tex' | 'sources' | 'pdf' | 'download'; name?: string }
/** Where the text of each page comes from. Per page a flat list: file, line, left, right, height on the page (in points). */
export interface Sync { files: string[]; pages: number[][] }
export interface Built { pdf: Uint8Array; sync: Sync; main: string; fresh: boolean; /** Made in spite of mistakes in the text. */ wrong: boolean; /** There is an older one without mistakes. */ good: boolean }
export interface Compiled { state: 'done' | 'failed' | 'cancelled'; notes: TexNote[]; built?: Built }

const said: Record<Kind, [string, string]> = {
  undefined: ['LaTeX does not know the command %1. Is it misspelled, or is a \\usepackage missing at the top?', 'LaTeX kennt den Befehl %1 nicht. Ist er falsch geschrieben, oder fehlt oben ein \\usepackage?'],
  package: ['The package %1 does not exist in the collection. Check the spelling.', 'Das Paket %1 gibt es in der Sammlung nicht. Prüfe die Schreibweise.'],
  offline: ['%1 is not on this Mac yet and has to be downloaded once, but there is no connection. Connect to the internet and create the PDF again.', '%1 ist noch nicht auf diesem Mac und muss einmal geladen werden, aber es gibt keine Verbindung. Verbinde dich mit dem Internet und erstelle das PDF noch einmal.'],
  missing: ['The file %1 is not in this project. Check the name, also upper and lower case.', 'Die Datei %1 gibt es in diesem Projekt nicht. Prüfe den Namen, auch Groß- und Kleinschreibung.'],
  picture: ['The picture %1 can’t be used. Is it in the project, is the name right, and is it a PNG, JPG or PDF?', 'Das Bild %1 lässt sich nicht verwenden. Liegt es im Projekt, stimmt der Name, und ist es ein PNG, JPG oder PDF?'],
  ended: ['%1 do not belong together. Every \\begin needs its own \\end.', '%1 gehören nicht zusammen. Zu jedem \\begin gehört das passende \\end.'],
  noend: ['The end is missing: the last line has to be \\end{document}.', 'Der Schluss fehlt: Die letzte Zeile muss \\end{document} sein.'],
  open: ['A curly bracket after %1 is never closed. A } is missing.', 'Eine geschweifte Klammer nach %1 wird nie geschlossen. Es fehlt eine }.'],
  paragraph: ['The curly bracket after %1 is still open when the paragraph ends. A } is missing.', 'Die geschweifte Klammer nach %1 ist am Ende des Absatzes noch offen. Es fehlt eine }.'],
  extra: ['There is one closing bracket } too many, or its opening one is missing.', 'Hier steht eine schließende Klammer } zu viel, oder die öffnende fehlt.'],
  environment: ['LaTeX does not know the environment %1. Is it misspelled, or is a \\usepackage missing at the top?', 'LaTeX kennt die Umgebung %1 nicht. Ist sie falsch geschrieben, oder fehlt oben ein \\usepackage?'],
  math: ['A $ is missing here. Formulas stand between two $. Write _ or ^ in normal text as \\_ or \\^{}.', 'Hier fehlt ein $. Formeln stehen zwischen zwei $. Schreibe _ oder ^ im normalen Text als \\_ oder \\^{}.'],
  brace: ['A curly bracket is missing here: { or }.', 'Hier fehlt eine geschweifte Klammer: { oder }.'],
  alignment: ['There is an & too many here, or it is outside of a table. Write \\& for the sign itself.', 'Hier steht ein & zu viel oder außerhalb einer Tabelle. Für das Zeichen selbst schreibe \\&.'],
  number: ['LaTeX expects a number with a unit here, for example 2cm.', 'LaTeX erwartet hier eine Zahl mit Einheit, zum Beispiel 2cm.'],
  item: ['There is text in a list before the first \\item.', 'In einer Liste steht Text vor dem ersten \\item.'],
  double: ['Two raised or lowered parts follow each other. Put them into brackets, like x^{a^b}.', 'Zwei Hoch- oder Tiefstellungen folgen direkt aufeinander. Setze Klammern, etwa x^{a^b}.'],
  defined: ['%1 exists already. Choose another name or use \\renewcommand.', '%1 gibt es schon. Nimm einen anderen Namen oder \\renewcommand.'],
  clash: ['The package %1 is loaded twice with different options. Remove one of the two lines.', 'Das Paket %1 wird zweimal mit verschiedenen Optionen geladen. Entferne eine der beiden Zeilen.'],
  option: ['The option %1 is not known here.', 'Die Option %1 ist hier nicht bekannt.'],
  nobegin: ['There is text before \\begin{document}, or this line is missing.', 'Vor \\begin{document} steht Text, oder diese Zeile fehlt.'],
  preamble: ['This command only works before \\begin{document}.', 'Dieser Befehl geht nur vor \\begin{document}.'],
  linebreak: ['There is a \\\\ without a line before it. Delete it or use an empty line.', 'Hier steht ein \\\\ ohne Zeile davor. Lösche es oder nimm eine leere Zeile.'],
  source: ['There is a mistake in this source, often a missing comma or bracket in the line before.', 'In dieser Quelle steckt ein Fehler, oft fehlt in der Zeile davor ein Komma oder eine Klammer.'],
  biber: ['The bibliography could not be created.', 'Das Literaturverzeichnis ließ sich nicht erstellen.'],
  bst: ['The bibliography style %1 does not exist.', 'Den Literaturstil %1 gibt es nicht.'],
  big: ['The document asks for more than LaTeX can hold. Often a command calls itself again and again.', 'Das Dokument verlangt mehr, als LaTeX fassen kann. Oft ruft ein Befehl sich immer wieder selbst auf.'],
  time: ['LaTeX did not finish and was stopped. Often a command calls itself again and again.', 'LaTeX wurde nicht fertig und deshalb angehalten. Oft ruft ein Befehl sich immer wieder selbst auf.'],
  full: ['There is too little space left on this Mac to create a PDF. About 600 MB should be free.', 'Auf diesem Mac ist zu wenig Platz frei, um ein PDF zu erstellen. Etwa 600 MB sollten frei sein.'],
  start: ['The LaTeX program inside Blattwerk could not be started. Install Blattwerk again.', 'Das LaTeX-Programm in Blattwerk ließ sich nicht starten. Installiere Blattwerk noch einmal.'],
  nowall: ['Nothing was created, because this computer can’t shield LaTeX from your other files and you did not want to go on without that. Blattwerk asks again after its next start.', 'Es wurde nichts erstellt, weil dieser Computer LaTeX nicht von deinen anderen Dateien abschotten kann und du ohne diesen Schutz nicht weitermachen wolltest. Nach dem nächsten Start fragt Blattwerk wieder.'],
  nomain: ['This project has no .tex file to start from.', 'In diesem Projekt gibt es keine .tex-Datei, mit der es losgehen kann.'],
  other: ['LaTeX reports: %1', 'LaTeX meldet: %1'],
  ref: ['There is no \\label{%1}, so ?? appears in the text.', 'Es gibt kein \\label{%1}, deshalb steht ?? im Text.'],
  cite: ['The source %1 was not found in the .bib file or the library.', 'Die Quelle %1 steht weder in der .bib-Datei noch in der Bibliothek.'],
  label: ['The label %1 exists more than once.', 'Das Label %1 gibt es mehrmals.'],
  letter: ['The font has no sign for %1, so it is missing in the PDF.', 'Die Schrift hat kein Zeichen für %1, deshalb fehlt es im PDF.'],
  noshell: ['The document wanted to start another program. Blattwerk never allows that; packages such as minted do not work.', 'Das Dokument wollte ein anderes Programm starten. Das erlaubt Blattwerk nie; Pakete wie minted gehen deshalb nicht.'],
  outside: ['The document wanted to write a file outside of its own folder. Blattwerk never allows that.', 'Das Dokument wollte eine Datei außerhalb seines eigenen Ordners schreiben. Das erlaubt Blattwerk nie.'],
  font: ['The font “%1” does not work here. The text uses Latin Modern instead.', 'Die Schrift „%1“ geht hier nicht. Der Text steht stattdessen in Latin Modern.'],
  dead: ['LaTeX stopped without a reason. Create the PDF once more.', 'LaTeX hat ohne Angabe von Gründen aufgehört. Erstelle das PDF noch einmal.'],
}
export const explain = (n: TexNote, german: boolean) => here(said[n.kind][german ? 1 : 0]).replace('%1', () => n.arg || '…')

export function progress(s: Step, german: boolean) {
  const say = (en: string, de: string) => (german ? de : en)
  if (s.step === 'prepare') return say('Getting LaTeX ready. This is only slow the first time.', 'LaTeX wird vorbereitet. Das dauert nur beim ersten Mal.')
  if (s.step === 'download') return say(`Downloading ${s.name} from the package collection…`, `${s.name} wird aus der Paketsammlung geladen…`)
  if (s.step === 'sources') return say('Creating the bibliography…', 'Das Literaturverzeichnis wird erstellt…')
  return s.step === 'pdf' ? say('Writing the PDF…', 'Das PDF wird geschrieben…') : say('Typesetting the text…', 'Der Text wird gesetzt…')
}
