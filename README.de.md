# Blattwerk

*English: [README.md](README.md)*

Ein Arbeitsplatz für LaTeX auf dem Mac: alle Projekte in einer Liste, ein Editor und daneben das fertige PDF. Alles liegt in normalen Ordnern auf deinem Computer. Es gibt kein Konto und keinen Server.

![Der Editor mit einem erfundenen Beispieltext und dem PDF dazu](docs/editor-de.png)

![Die Liste der Projekte](docs/projects-de.png)

Blattwerk ist ein unabhängiges Projekt. Es gehört nicht zu Overleaf, wird nicht von Overleaf unterstützt und steht in keiner Verbindung dazu.

## Was die App kann

- **Echte PDFs** mit LaTeX (Tectonic) und Literaturverzeichnis (biber). Du musst kein LaTeX installieren. Viele gängige Pakete sind dabei.
- **Eine schnelle Vorschau** beim Schreiben und Springen zwischen einer Stelle im Text und derselben Stelle im PDF.
- **Fehler in einfachen Worten**, auf Deutsch oder Englisch, mit einem Klick zur Zeile.
- **Eigene Ordner**: Projekte liegen in `~/Documents/Blattwerk` (im Finder: Dokumente/Blattwerk) oder wo du willst. Andere Programme können dieselben Dateien öffnen.
- **Frühere Versionen** jedes Projekts zum Vergleichen und Zurückholen.
- **Vorschläge** für Befehle, Labels und Quellen, Suche in allen Dateien, Wörter zählen, Code formatieren.
- **Quellen per DOI oder ISBN** und eine Bibliothek, die alle Projekte nutzen können.
- **Rechtschreib- und Grammatikprüfung** für Deutsch und Englisch mit LanguageTool, auf deinem Computer. Sie wird nur eingerichtet, wenn du das willst.
- Import und Export als .zip, ein Backup von allem, hell und dunkel, Deutsch und Englisch.

## Installieren

Du brauchst einen Mac mit Apple-Chip (M1 oder neuer) und macOS 13 oder neuer. Getestet ist die App nur mit macOS 27.

1. Lade die `.dmg`-Datei von der Seite „Releases“ dieses Repositorys.
2. Öffne sie und ziehe Blattwerk auf „Programme“.
3. Folge beim ersten Mal dem nächsten Abschnitt.

Willst du sichergehen, dass die Datei unverändert angekommen ist, öffne das Terminal, tippe `shasum -a 256 ` (mit Leerzeichen am Ende), ziehe die `.dmg`-Datei ins Fenster und drücke die Eingabetaste. Das Ergebnis muss mit dem in `SHA256SUMS.txt` auf derselben Release-Seite übereinstimmen.

### Das erste Öffnen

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

Du brauchst einen Mac mit Apple-Chip, [Node.js](https://nodejs.org) 22.12 oder neuer (getestet mit 26), Internet und etwa 3 GB freien Platz. Im Terminal, im Ordner dieses Repositorys:

```sh
npm ci
npm run dist
```

Beim ersten Mal dauert es einige Minuten, weil LaTeX und seine Pakete geladen und mit festen Prüfsummen verglichen werden. Danach liegt die App in `release/mac-arm64/`, und die Datei zum Weitergeben ist `release/Blattwerk-1.0.0-arm64.dmg`.

Testen:

```sh
npm --prefix electron run check
npm --prefix electron run check:app
```

Die zweite Zeile startet die fertige App mit einem leeren Test-Ordner und erstellt ein echtes PDF mit Literaturverzeichnis. Deine eigenen Dokumente werden nicht angefasst.

Es gibt auch eine Fassung für den Browser, mit der schnellen Vorschau, aber ohne echtes LaTeX: `npm ci`, `npm run build`, dann den Ordner `dist` mit einem beliebigen Webserver ausliefern, zum Beispiel `npx serve dist`.

Wie alles im Inneren funktioniert, steht auf Englisch in [docs/how-it-works.md](docs/how-it-works.md).

## Datenschutz

Blattwerk hat kein Konto, keine Statistik, keine Werbung und keine automatischen Updates. Deine Texte verlassen deinen Computer nie. Ins Internet geht die App nur dafür:

| Wann | Wohin | Was gesendet wird |
| --- | --- | --- |
| **Von selbst:** Ein Dokument braucht ein LaTeX-Paket, das noch nicht in der App ist. Jede Datei wird nur einmal geladen. | Paketserver des Tectonic-Projekts (`relay.fullyjustified.net` und die Server, auf die er verweist) | Welche Paketdateien gebraucht werden |
| Du klickst auf das Einrichten der Grammatikprüfung | `repo1.maven.org` (Maven Central) und `github.com` (Java von Adoptium) | Nur die Anfrage nach den Dateien |
| Du suchst eine DOI oder ISBN | `api.crossref.org` und `api.datacite.org` oder `services.dnb.de` (Deutsche Nationalbibliothek) und `openlibrary.org` | Nur die Nummer |

Wie bei jeder Verbindung sehen diese Server deine Internetadresse. Links, die du anklickst, öffnen sich in deinem Browser. Die Browser-Fassung baut selbst keine Verbindungen auf.

Liegt dein Projektordner in iCloud oder einer anderen Cloud, behandelt dieser Dienst deine Dateien wie gewohnt.

## Grenzen

- Bisher nur für Macs mit Apple-Chip. Linux und Windows sind vorbereitet, aber es gibt dafür noch keine Programme und Tests.
- Nicht von Apple beglaubigt, siehe oben.
- Kein gleichzeitiges Arbeiten mehrerer Personen und kein eigener Abgleich zwischen Geräten.
- Die Pakete sind die von TeX Live 2022. Ein Dokument, das neuere braucht, geht eventuell nicht.
- Pakete, die andere Programme starten, etwa `minted`, gehen nicht. Das ist Absicht: Dokumente können keine Programme starten und deine anderen Dateien nicht lesen.
- Die schnelle Vorschau ist kein vollständiges LaTeX. Zeilen und Seiten können anders umbrechen; es zählt das PDF.
- Die Grammatikprüfung braucht etwa 210 MB auf der Festplatte und bei langen Texten während der Arbeit bis zu etwa 570 MB Arbeitsspeicher.

## Lizenz

Der eigene Code von Blattwerk steht unter der [MIT-Lizenz](LICENSE). Eine Datei, `electron/support/fontenc.sty`, ist eine geänderte Datei von LaTeX und steht unter der LaTeX Project Public License. Die Programme, Schriften und Pakete in der fertigen App haben eigene Lizenzen, einige davon GNU GPL und LGPL: [THIRD-PARTY.md](THIRD-PARTY.md) nennt sie und ihren Quellcode.

[Mitmachen](CONTRIBUTING.md) · [Sicherheit](SECURITY.md) · [Änderungen](CHANGELOG.md) (auf Englisch)
