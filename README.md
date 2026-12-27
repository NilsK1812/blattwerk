# Blattwerk

*Deutsch: [README.de.md](README.de.md)*

A LaTeX workspace for the Mac: your projects in one list, an editor, and next to it the finished PDF. Everything stays in normal folders on your computer. There is no account and no server.

![The editor with a made-up sample text and its PDF](docs/editor-en.png)

![The list of projects](docs/projects-en.png)

Blattwerk is an independent project. It is not affiliated with, endorsed by or connected to Overleaf.

## What it can do

- **Real PDFs** with LaTeX (Tectonic) and bibliographies (biber). No separate LaTeX installation is needed. Many common packages are included.
- **A quick preview** while you type, and jumping between a place in the text and the same place in the PDF.
- **Mistakes in plain words**, in English or German, with a click to the line.
- **Your own folders**: projects lie in `~/Documents/Blattwerk` or wherever you choose. Other programs can open the same files.
- **Earlier versions** of each project, to compare and bring back.
- **Suggestions** for commands, labels and sources, search in all files, word count, code formatting.
- **Sources by DOI or ISBN**, and a library that all projects can use.
- **A grammar and spelling check** for German and English with LanguageTool, on your computer. It is set up only if you want it.
- Import and export as .zip, a backup of everything, light and dark, German and English.

## Install

You need a Mac with Apple Silicon (M1 or newer) and macOS 13 or newer. It has only been tested with macOS 27.

1. Download the `.dmg` file from the Releases page of this repository.
2. Open it and drag Blattwerk onto Applications.
3. The first time, follow the next section.

If you want to be sure that the file arrived unchanged, open Terminal, type `shasum -a 256 ` (with a space at the end), drag the `.dmg` file into the window and press Return. The result has to be the one in `SHA256SUMS.txt` on the same Releases page.

### Opening it the first time

**Blattwerk is not notarized by Apple.** That needs a paid Apple developer account. So Apple has not checked the app for malware, and macOS blocks it at first when it was downloaded. Only open it if you trust this source. You can also [build it yourself](#build-it-yourself); on the Mac where you build it, it opens without this step.

1. Double-click Blattwerk in Applications. macOS says that it could not verify the app. Click **Done**, not “Move to Trash”.
2. Open **System Settings → Privacy & Security** and scroll down to **Security**.
3. Next to the message about Blattwerk click **Open Anyway**. The button is there for about an hour after step 1.
4. Confirm, and enter your password.

This allows only Blattwerk; all protection for other apps stays on. You do not have to switch off Gatekeeper, and you should not. A new version may need these steps again. On a Mac managed by a company or school, the button can be missing.

Up to macOS 14, Control-click the app and choose **Open** instead.

If macOS says that the app **is damaged**, do not work around it: delete it, download it again and compare the checksum.

Apple's own description: [Open a Mac app from an unknown developer](https://support.apple.com/guide/mac-help/mh40616/mac).

## Build it yourself

You need a Mac with Apple Silicon, [Node.js](https://nodejs.org) 22.12 or newer (tested with 26), internet and about 3 GB of free space. In Terminal, in the folder of this repository:

```sh
npm ci
npm run dist
```

The first time takes a few minutes, because LaTeX and its packages are downloaded and compared with fixed checksums. Afterwards the app is in `release/mac-arm64/` and the file to pass on is `release/Blattwerk-1.0.0-arm64.dmg`.

To test it:

```sh
npm --prefix electron run check
npm --prefix electron run check:app
```

The second line starts the finished app with an empty test folder and makes a real PDF with a bibliography. Your own documents are not touched.

There is also a version for the browser, with the quick preview but without real LaTeX: `npm ci`, `npm run build`, then serve the folder `dist` with any static web server, for example `npx serve dist`.

How everything works inside is in [docs/how-it-works.md](docs/how-it-works.md).

## Privacy

Blattwerk has no account, no statistics, no advertising and no automatic updates. Your texts never leave your computer. The app goes online only for these things:

| When | Where | What is sent |
| --- | --- | --- |
| **By itself:** a document needs a LaTeX package that is not in the app yet. Each file is loaded only once. | The package server of the Tectonic project (`relay.fullyjustified.net` and the servers it points to) | Which package files are needed |
| You click to set up the grammar check | `repo1.maven.org` (Maven Central) and `github.com` (Java by Adoptium) | Nothing but the request for the files |
| You look up a DOI or ISBN | `api.crossref.org` and `api.datacite.org`, or `services.dnb.de` (German National Library) and `openlibrary.org` | Only the number |

As with every connection, these servers see your internet address. Links that you click open in your browser. The browser version makes no connections of its own.

If your project folder is in iCloud or another cloud, that service handles your files as usual.

## Limits

- Only for Macs with Apple Silicon so far. Linux and Windows are prepared for, but there are no programs and tests for them yet.
- Not notarized by Apple, see above.
- No working together at the same time and no sync of its own.
- The packages are those of TeX Live 2022. A document that needs newer ones may not work.
- Packages that start other programs, such as `minted`, do not work. This is on purpose: documents can not start programs or read your other files.
- The quick preview is not a full LaTeX. Line and page breaks can differ; only the PDF counts.
- The grammar check needs about 210 MB on the disk and, with long texts, up to about 570 MB of memory while it works.

## Licence

Blattwerk's own code is under the [MIT License](LICENSE). One file, `electron/support/fontenc.sty`, is a changed file of LaTeX and is under the LaTeX Project Public License. The programs, fonts and packages in the finished app have licences of their own, some of them GNU GPL and LGPL: [THIRD-PARTY.md](THIRD-PARTY.md) names them and their source code.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changes](CHANGELOG.md)
