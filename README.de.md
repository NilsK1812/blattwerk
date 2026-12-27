# Blattwerk

*English: [README.md](README.md)*

Ein Arbeitsplatz für LaTeX auf Mac, Linux und Windows: alle Projekte in einer Liste, ein Editor und daneben das fertige PDF. Alles liegt in normalen Ordnern auf deinem Computer. Es gibt kein Konto und keinen Server.

![Der Editor mit einem erfundenen Beispieltext und dem PDF dazu](docs/editor-de.png)

![Die Liste der Projekte](docs/projects-de.png)

Blattwerk ist ein unabhängiges Projekt. Es gehört nicht zu Overleaf, wird nicht von Overleaf unterstützt und steht in keiner Verbindung dazu.

## Was die App kann

- **Echte PDFs** mit LaTeX (Tectonic) und Literaturverzeichnis (biber). Du musst kein LaTeX installieren. Viele gängige Pakete sind dabei.
- **Eine schnelle Vorschau** beim Schreiben und Springen zwischen einer Stelle im Text und derselben Stelle im PDF.
- **Fehler in einfachen Worten**, auf Deutsch oder Englisch, mit einem Klick zur Zeile.
- **Eigene Ordner**: Projekte liegen im Ordner `Blattwerk` in deinen Dokumenten oder wo du willst. Andere Programme können dieselben Dateien öffnen.
- **Frühere Versionen** jedes Projekts zum Vergleichen und Zurückholen.
- **Vorschläge** für Befehle, Labels und Quellen, Suche in allen Dateien, Wörter zählen, Code formatieren.
- **Quellen per DOI oder ISBN** und eine Bibliothek, die alle Projekte nutzen können.
- **Rechtschreib- und Grammatikprüfung** für Deutsch und Englisch mit LanguageTool, auf deinem Computer. Sie wird nur eingerichtet, wenn du das willst.
- Import und Export als .zip, ein Backup von allem, hell und dunkel, Deutsch und Englisch.

## Installieren

Alles liegt auf der Seite „Releases“ dieses Repositorys.

| Dein Computer | Datei |
| --- | --- |
| Mac mit Apple-Chip (M1 oder neuer), macOS 13 oder neuer; getestet nur mit macOS 27 | `Blattwerk-1.0.0-arm64.dmg` |
| Ubuntu ab 22.04, Debian ab 12, 64 Bit mit Intel oder AMD | `blattwerk_1.0.0_amd64.deb` |
| Andere Linux-Systeme mit so einem Prozessor, Linux 5.13 oder neuer | `Blattwerk-1.0.0.AppImage` |
| Windows 10 oder 11, 64 Bit mit Intel oder AMD | `Blattwerk-1.0.0-x64-setup.exe` |

Die Fassungen für Linux und Windows sind neu. Ein Release entsteht erst, nachdem GitHub sie auf Ubuntu 22.04, Ubuntu 24.04 und Windows Server 2022 selbst installiert, benutzt und entfernt hat. Auf vielen echten Computern liefen sie noch nicht; melde bitte, was nicht geht.

Willst du sichergehen, dass eine Datei unverändert angekommen ist, vergleiche ihre Prüfsumme mit der in `SHA256SUMS.txt` auf derselben Seite:

- Mac: Öffne das Terminal, tippe `shasum -a 256 ` (mit Leerzeichen am Ende), ziehe die Datei ins Fenster und drücke die Eingabetaste.
- Linux: `sha256sum` und der Name der Datei.
- Windows: in der PowerShell `Get-FileHash` und der Name der Datei.

### Mac

1. Öffne die `.dmg`-Datei und ziehe Blattwerk auf „Programme“.
2. Folge beim ersten Mal dem Abschnitt [Das erste Öffnen auf dem Mac](#das-erste-öffnen-auf-dem-mac).

### Linux

**Mit dem .deb-Paket** (Ubuntu, Debian und Verwandte), im Ordner mit der Datei:

```sh
sudo apt install ./blattwerk_1.0.0_amd64.deb
```

Danach steht Blattwerk in der Liste deiner Programme. `sudo apt remove blattwerk` entfernt es wieder.

**Mit dem AppImage:** Erlaube das Ausführen (Rechtsklick, Eigenschaften, oder `chmod +x Blattwerk-1.0.0.AppImage`) und öffne es. Es braucht die C-Bibliothek glibc 2.35 oder neuer; unter Fedora und Verwandten braucht das Literaturverzeichnis außerdem die Pakete `libxcrypt-compat` und `libnsl`. Ab Ubuntu 24.04 nimm stattdessen das .deb-Paket: Diese Versionen lassen nur richtig installierte Programme ihren Sandkasten aufbauen. Blattwerk sagt das dann und startet nicht; ohne den Sandkasten läuft es nie.

### Windows

1. Öffne die Datei `Blattwerk-1.0.0-x64-setup.exe`. Sie installiert Blattwerk nur für dich und braucht keine Adminrechte.
2. **Die App ist nicht signiert**, denn dafür bräuchte es ein bezahltes Zertifikat. Windows weiß also nicht, von wem sie stammt, und SmartScreen meldet „Der Computer wurde durch Windows geschützt“. Mach nur weiter, wenn du dieser Quelle vertraust und die Prüfsumme stimmt: Klicke auf **Weitere Informationen**, dann auf **Trotzdem ausführen**.

Du musst SmartScreen nicht abschalten und solltest es auch nicht. Fehlt der Knopf, oder blockiert die „Intelligente App-Steuerung“ von Windows 11 die Datei, erlaubt dein Computer keine unsignierten Programme; dann lässt sich Blattwerk dort nicht nutzen.

Entfernen: **Einstellungen → Apps → Installierte Apps → Blattwerk → Deinstallieren**.

### Was beim Entfernen bleibt

Deine Projekte bleiben immer, auf jedem System. Auch Einstellungen, frühere Versionen und die Grammatikprüfung bleiben. Brauchst du sie nicht mehr, lösche diese Ordner von Hand:

| | Einstellungen und frühere Versionen | Was die App neu laden oder erstellen kann |
| --- | --- | --- |
| Mac | `~/Library/Application Support/Blattwerk` | `~/Library/Caches/Blattwerk` |
| Linux | `~/.config/Blattwerk` | `~/.cache/Blattwerk` |
| Windows | `%APPDATA%\Blattwerk` | `%LOCALAPPDATA%\Blattwerk` |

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

Du brauchst [Node.js](https://nodejs.org) 22.12 oder neuer (getestet mit 26), Internet und etwa 3 GB freien Platz. Jedes System baut seine eigenen Pakete: ein Mac mit Apple-Chip, Linux mit `gcc` oder Windows mit dem `gcc` von [MinGW-w64](https://www.mingw-w64.org) im Pfad. Im Terminal, im Ordner dieses Repositorys:

```sh
npm ci
npm run dist
```

Beim ersten Mal dauert es einige Minuten, weil LaTeX und seine Pakete geladen und mit festen Prüfsummen verglichen werden. Danach liegen die Dateien zum Weitergeben in `release/`.

Testen:

```sh
npm --prefix electron run check
npm --prefix electron run check:app
```

Die erste Zeile versucht auch, aus dem Schutz um LaTeX auszubrechen. Die zweite startet die fertige App mit einem leeren Test-Ordner und benutzt sie wie ein Mensch; unter Linux und Windows gehören ` -- ` und der Pfad des Programms ans Ende. Deine eigenen Dokumente werden nicht angefasst.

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

Liegt dein Projektordner in iCloud, OneDrive oder einer anderen Cloud, behandelt dieser Dienst deine Dateien wie gewohnt.

## Grenzen

- Nur für Macs mit Apple-Chip und für Linux und Windows mit einem 64-Bit-Prozessor von Intel oder AMD.
- Nicht von Apple beglaubigt und für Windows nicht signiert, siehe oben.
- Unter Linux und Windows werden falsch geschriebene Wörter erst markiert, wenn du die Grammatikprüfung eingerichtet hast. Der Mac hat eine eigene Rechtschreibprüfung.
- Der Schutz um LaTeX ist auf jedem System anders gebaut. Was er abhält und wo er Lücken hat, steht auf Englisch in [SECURITY.md](SECURITY.md).
- Kein gleichzeitiges Arbeiten mehrerer Personen und kein eigener Abgleich zwischen Geräten.
- Die Pakete sind die von TeX Live 2022. Ein Dokument, das neuere braucht, geht eventuell nicht.
- Pakete, die andere Programme starten, etwa `minted`, gehen nicht. Das ist Absicht: Dokumente können keine Programme starten und deine anderen Dateien nicht lesen.
- Die schnelle Vorschau ist kein vollständiges LaTeX. Zeilen und Seiten können anders umbrechen; es zählt das PDF.
- Die Grammatikprüfung braucht etwa 210 MB auf der Festplatte und bei langen Texten während der Arbeit bis zu etwa 570 MB Arbeitsspeicher.

## Lizenz

Der eigene Code von Blattwerk steht unter der [MIT-Lizenz](LICENSE). Eine Datei, `electron/support/fontenc.sty`, ist eine geänderte Datei von LaTeX und steht unter der LaTeX Project Public License. Die Programme, Schriften und Pakete in der fertigen App haben eigene Lizenzen, einige davon GNU GPL und LGPL: [THIRD-PARTY.md](THIRD-PARTY.md) nennt sie und ihren Quellcode.

[Mitmachen](CONTRIBUTING.md) · [Sicherheit](SECURITY.md) · [Änderungen](CHANGELOG.md) (auf Englisch)
