# Blattwerk

*English: [README.md](README.md)*

Ein Arbeitsplatz für LaTeX auf Mac, Linux und Windows: alle Projekte in einer Liste, ein Editor und daneben das fertige PDF. Alles liegt in normalen Ordnern auf deinem Computer. Es gibt kein Konto und keinen Server.

![Die neue Oberfläche: links Änderungen und Stände, ein erfundener Beispieltext und das PDF dazu](docs/git-de.png)

![Alle Projekte mit ihrer ersten Seite](docs/projects-de.png)

Es gibt zwei Oberflächen, und du kannst in den Einstellungen jederzeit wechseln: oben „Neu“, hier „Klassisch“.

![Die klassische Oberfläche, dunkel](docs/editor-de.png)

Blattwerk ist ein unabhängiges Projekt. Es gehört nicht zu Overleaf, wird nicht von Overleaf unterstützt und steht in keiner Verbindung dazu.

## Was die App kann

- **Echte PDFs** mit LaTeX (Tectonic) und Literaturverzeichnis (biber). Du musst kein LaTeX installieren. Viele gängige Pakete sind dabei.
- **Eine schnelle Vorschau** beim Schreiben und Springen zwischen einer Stelle im Text und derselben Stelle im PDF.
- **Fehler in einfachen Worten**, auf Deutsch oder Englisch, mit einem Klick zur Zeile.
- **Eigene Ordner**: Projekte liegen im Ordner `Blattwerk` in deinen Dokumenten oder wo du willst. Andere Programme können dieselben Dateien öffnen.
- **Frühere Versionen** jedes Projekts zum Vergleichen und Zurückholen.
- **Git**, nur wenn du es für ein Projekt einschaltest: Stände mit Notiz sichern, alle mit ihren Zweigen sehen und durchsuchen, Dateien zurückholen, zu GitHub hochladen und Neues holen. Du kannst Zweige anlegen, wechseln, zusammenführen und löschen; ein Zweig, der als einziger einen Stand enthält, lässt sich nicht löschen. Hochgeladen wird nur, wenn du klickst, und nichts wird überschrieben, wenn sich beide Seiten geändert haben. Dafür nutzt die App das Git auf deinem Computer (ab 2.31).
- **Eine Suche** für Dateien, Befehle und Text (⌘K oder Strg+K) und eine Übersicht mit der ersten Seite jedes Projekts, beides in der neuen Oberfläche.
- **Kommentare** an Stellen im Text, für dich selbst. Sie bleiben im Projekt und stehen nie im PDF.
- **Vorschläge** für Befehle, Labels und Quellen, Suche in allen Dateien, Wörter zählen, Code formatieren.
- **Quellen per DOI oder ISBN** und eine Bibliothek, die alle Projekte nutzen können. Die Bibliothek und .bib-Dateien kannst du als Tabelle oder als Text lesen, prüfen und bearbeiten. Mit Sammlungen ordnest du die Bibliothek, und jedes Projekt wählt, aus welchen es Vorschläge bekommt. Bevor du ein Projekt weitergibst, sagt dir die App, welche Quellen nur in deiner Bibliothek liegen.
- **Quellen aus Zotero** (ab Version 7) auf demselben Computer: einzelne oder eine ganze Sammlung, und später nur, was sich geändert hat. Du entscheidest über jede Änderung, deine eigenen bleiben, und in Zotero wird nie etwas geändert. Dafür brauchst du kein Konto, keinen Schlüssel und kein Internet.
- **Rechtschreib- und Grammatikprüfung** für Deutsch und Englisch mit LanguageTool, auf deinem Computer. Sie wird nur eingerichtet, wenn du das willst.
- Import aus .zip, Word und Markdown, Export als .zip, ein Backup von allem, zwei Oberflächen, hell und dunkel, Deutsch und Englisch.

## Installieren

Alles liegt auf der Seite „Releases“ dieses Repositorys.

| Dein Computer | Datei |
| --- | --- |
| Mac mit Apple-Chip (M1 oder neuer), macOS 13 oder neuer; getestet nur mit macOS 27 | `Blattwerk_1.0.0_aarch64.dmg` |
| Ubuntu ab 22.04, Debian ab 12, 64 Bit mit Intel oder AMD | `Blattwerk_1.0.0_amd64.deb` |
| Windows 10 oder 11, 64 Bit mit Intel oder AMD | `Blattwerk_1.0.0_x64-setup.exe` |

Die Fassungen für Linux und Windows sind neu. Ein Release entsteht erst, nachdem GitHub sie auf Ubuntu 22.04, Ubuntu 24.04 und Windows Server 2022 selbst installiert, benutzt und entfernt hat. Auf vielen echten Computern liefen sie noch nicht; melde bitte, was nicht geht.

Willst du sichergehen, dass eine Datei unverändert angekommen ist, vergleiche ihre Prüfsumme mit der in `SHA256SUMS.txt` auf derselben Seite:

- Mac: Öffne das Terminal, tippe `shasum -a 256 ` (mit Leerzeichen am Ende), ziehe die Datei ins Fenster und drücke die Eingabetaste.
- Linux: `sha256sum` und der Name der Datei.
- Windows: in der PowerShell `Get-FileHash` und der Name der Datei.

### Mac

1. Öffne die `.dmg`-Datei und ziehe Blattwerk auf „Programme“.
2. Folge beim ersten Mal dem Abschnitt [Das erste Öffnen auf dem Mac](#das-erste-öffnen-auf-dem-mac).

### Linux

Für Ubuntu, Debian und Verwandte, im Ordner mit der Datei:

```sh
sudo apt install ./Blattwerk_1.0.0_amd64.deb
```

Danach steht Blattwerk in der Liste deiner Programme. `sudo apt remove blattwerk` entfernt es wieder.

### Windows

1. Öffne die Datei `Blattwerk_1.0.0_x64-setup.exe`. Sie installiert Blattwerk nur für dich und braucht keine Adminrechte.
2. **Die App ist nicht signiert**, denn dafür bräuchte es ein bezahltes Zertifikat. Windows weiß also nicht, von wem sie stammt, und SmartScreen meldet „Der Computer wurde durch Windows geschützt“. Mach nur weiter, wenn du dieser Quelle vertraust und die Prüfsumme stimmt: Klicke auf **Weitere Informationen**, dann auf **Trotzdem ausführen**.

Du musst SmartScreen nicht abschalten und solltest es auch nicht. Fehlt der Knopf, oder blockiert die „Intelligente App-Steuerung“ von Windows 11 die Datei, erlaubt dein Computer keine unsignierten Programme; dann lässt sich Blattwerk dort nicht nutzen.

Entfernen: **Einstellungen → Apps → Installierte Apps → Blattwerk → Deinstallieren**.

### Was beim Entfernen bleibt

Deine Projekte bleiben immer, auf jedem System. Auch Einstellungen, frühere Versionen, deine Bibliothek mit Quellen und die Grammatikprüfung bleiben. Unter Windows kannst du beim Deinstallieren ankreuzen, dass sie mit gelöscht werden; das Kästchen ist zuerst leer, und es wird noch einmal nachgefragt, denn sie lassen sich nicht zurückholen. Brauchst du sie sonst nicht mehr, lösche diese Ordner von Hand:

| | Einstellungen und frühere Versionen | Was die App neu laden oder erstellen kann |
| --- | --- | --- |
| Mac | `~/Library/Application Support/local.blattwerk.editor` | `~/Library/Caches/local.blattwerk.editor` |
| Linux | `~/.config/local.blattwerk.editor` | `~/.cache/local.blattwerk.editor` |
| Windows | `%APPDATA%\local.blattwerk.editor` | `%LOCALAPPDATA%\local.blattwerk.editor` |

### Das erste Öffnen auf dem Mac

**Blattwerk ist nicht von Apple beglaubigt.** Dafür bräuchte es ein bezahltes Entwicklerkonto bei Apple. Apple hat die App also nicht auf Schadsoftware geprüft, und macOS blockiert sie nach dem Herunterladen zunächst. Öffne sie nur, wenn du dieser Quelle vertraust. Du kannst sie auch [selbst bauen](#selber-bauen); auf dem Mac, auf dem du sie baust, öffnet sie sich ohne diesen Schritt.

1. Doppelklicke Blattwerk in „Programme“. macOS meldet, dass es die App nicht überprüfen konnte. Klicke auf **Fertig**, nicht auf „In den Papierkorb legen“.
2. Öffne **Systemeinstellungen → Datenschutz & Sicherheit** und scrolle nach unten zu **Sicherheit**.
3. Klicke neben der Meldung zu Blattwerk auf **Dennoch öffnen**. Der Knopf ist nach Schritt 1 etwa eine Stunde lang da.
4. Bestätige und gib dein Passwort ein.

Das erlaubt nur Blattwerk; der Schutz für alle anderen Apps bleibt an. Du musst Gatekeeper nicht abschalten und solltest es auch nicht. Nach einer neuen Version können die Schritte noch einmal nötig sein. Auf einem Mac, den eine Firma oder Schule verwaltet, kann der Knopf fehlen.

Bis macOS 14 geht es anders: Klicke die App mit gedrückter Ctrl-Taste an und wähle **Öffnen**.

Meldet macOS, die App **sei beschädigt**, umgehe das nicht: Lösche sie, lade sie neu und vergleiche die Prüfsumme.

Apples eigene Beschreibung: [Mac-App eines unbekannten Entwicklers öffnen](https://support.apple.com/de-de/guide/mac-help/mh40616/mac).

## Selber bauen

Du brauchst [Node.js](https://nodejs.org) 22.12 oder neuer (getestet mit 26), [Rust](https://rustup.rs) (getestet mit 1.101), Internet und etwa 5 GB freien Platz. Jedes System baut seine eigenen Pakete: ein Mac mit Apple-Chip und den Kommandozeilen-Werkzeugen von Xcode; Linux mit `gcc`, `libwebkit2gtk-4.1-dev`, `bubblewrap` und `xdg-dbus-proxy`; oder Windows mit den C++-Build-Tools von Visual Studio und dem `gcc` von [MinGW-w64](https://www.mingw-w64.org) im Pfad. Im Terminal, im Ordner dieses Repositorys:

```sh
npm ci
npm run dist
```

Beim ersten Mal dauert es einige Minuten, weil LaTeX und seine Pakete geladen und mit festen Prüfsummen verglichen werden. Danach liegen die Dateien zum Weitergeben in `src-tauri/target/release/bundle/`.

Testen:

```sh
npm run check
(cd src-tauri && cargo test)
npm run dist:test
node src-tauri/check.mjs
```

`cargo test` versucht auch, aus dem Schutz um LaTeX auszubrechen. Die letzten beiden Zeilen bauen eine zweite App, „Blattwerk Test“, die nur mit einem Test-Ordner läuft, und benutzen sie wie ein Mensch; unter Linux und Windows gehört der Pfad des installierten Programms ans Ende. Deine eigenen Dokumente werden nicht angefasst.

Es gibt auch eine Fassung für den Browser, mit der schnellen Vorschau, aber ohne echtes LaTeX: `npm ci`, `npm run build`, dann den Ordner `dist` mit einem beliebigen Webserver ausliefern, zum Beispiel `npx serve dist`.

Wie alles im Inneren funktioniert, steht auf Englisch in [docs/how-it-works.md](docs/how-it-works.md).

## Datenschutz

Blattwerk hat kein Konto, keine Statistik, keine Werbung und keine automatischen Updates. Deine Texte verlassen deinen Computer nie, außer du lädst ein Projekt selbst mit Git hoch. Ins Internet geht die App nur dafür:

| Wann | Wohin | Was gesendet wird |
| --- | --- | --- |
| **Von selbst:** Ein Dokument braucht ein LaTeX-Paket, das noch nicht in der App ist. Jede Datei wird nur einmal geladen. | Paketserver des Tectonic-Projekts (`relay.fullyjustified.net` und die Server, auf die er verweist) | Welche Paketdateien gebraucht werden |
| Du klickst auf das Einrichten der Grammatikprüfung | `repo1.maven.org` (Maven Central) und `github.com` (Java von Adoptium) | Nur die Anfrage nach den Dateien |
| Du klickst mit Git auf Hochladen, auf Holen oder auf die Suche nach Zweigen, oder du löschst einen Zweig, dessen Stände sonst nirgends auf deinem Computer liegen | Die Adresse, die du für dieses Projekt eingetragen hast, zum Beispiel `github.com` | Beim Hochladen: die gesicherten Stände mit Dateien, Notizen, Namen und E-Mail-Adressen. Vor dem ersten Mal zeigt dir die App das alles, vor dem ersten Hochladen eines Zweigs seinen Namen. Sonst: nur die Anfrage |
| Du suchst eine DOI oder ISBN | `api.crossref.org` und `api.datacite.org` oder `services.dnb.de` (Deutsche Nationalbibliothek) und `openlibrary.org` | Nur die Nummer |

Zotero steht nicht in dieser Liste: Blattwerk fragt nur das Zotero, das auf deinem Computer läuft, und nur, wenn du klickst.

Wie bei jeder Verbindung sehen diese Server deine Internetadresse. Links, die du anklickst, öffnen sich in deinem Browser. Die Browser-Fassung baut selbst keine Verbindungen auf.

Liegt dein Projektordner in iCloud, OneDrive oder einer anderen Cloud, behandelt dieser Dienst deine Dateien wie gewohnt.

## Grenzen

- Nur für Macs mit Apple-Chip und für Linux und Windows mit einem 64-Bit-Prozessor von Intel oder AMD.
- Nicht von Apple beglaubigt und für Windows nicht signiert, siehe oben.
- Unter Linux und Windows werden falsch geschriebene Wörter erst markiert, wenn du die Grammatikprüfung eingerichtet hast. Der Mac hat eine eigene Rechtschreibprüfung.
- Der Schutz um LaTeX ist auf jedem System anders gebaut. Was er abhält und wo er Lücken hat, steht auf Englisch in [SECURITY.md](SECURITY.md).
- Kein gleichzeitiges Arbeiten mehrerer Personen und kein eigener Abgleich zwischen Geräten.
- Mit Git: Zweige auf GitHub werden nicht umbenannt oder gelöscht, und es gibt keine Pull Requests, keine Submodule und kein Git LFS. Dateien über 100 MB bleiben draußen, weil GitHub sie nicht annimmt. Liegt ein Projekt in einem größeren Git-Ordner, lassen sich Stände sichern, aber nicht hochladen, und sein Zweig wird nur angezeigt. Die App speichert keine Passwörter; sie nutzt die Anmeldung vom Git auf deinem Computer.
- Die Pakete sind die von TeX Live 2022. Ein Dokument, das neuere braucht, geht eventuell nicht.
- Pakete, die andere Programme starten, etwa `minted`, gehen nicht. Das ist Absicht: Dokumente können keine Programme starten und deine anderen Dateien nicht lesen.
- Die schnelle Vorschau ist kein vollständiges LaTeX. Zeilen und Seiten können anders umbrechen; es zählt das PDF.
- Die Grammatikprüfung braucht etwa 210 MB auf der Festplatte und bei langen Texten während der Arbeit bis zu etwa 570 MB Arbeitsspeicher.

## Lizenz

Der eigene Code von Blattwerk steht unter der [MIT-Lizenz](LICENSE). Eine Datei, `src-tauri/support/fontenc.sty`, ist eine geänderte Datei von LaTeX und steht unter der LaTeX Project Public License. Die Programme, Schriften und Pakete in der fertigen App haben eigene Lizenzen, einige davon GNU GPL und LGPL: [THIRD-PARTY.md](THIRD-PARTY.md) nennt sie und ihren Quellcode.

[Mitmachen](CONTRIBUTING.md) · [Sicherheit](SECURITY.md) · [Änderungen](CHANGELOG.md) (auf Englisch)
