# Blattwerk

*Deutsch: [README.de.md](README.de.md)*

A LaTeX workspace for Mac, Linux and Windows: your projects in one list, an editor, and next to it the finished PDF. Everything stays in normal folders on your computer. There is no account and no server.

![The editor with a made-up sample text and its PDF](docs/editor-en.png)

![The list of projects](docs/projects-en.png)

Blattwerk is an independent project. It is not affiliated with, endorsed by or connected to Overleaf.

## What it can do

- **Real PDFs** with LaTeX (Tectonic) and bibliographies (biber). No separate LaTeX installation is needed. Many common packages are included.
- **A quick preview** while you type, and jumping between a place in the text and the same place in the PDF.
- **Mistakes in plain words**, in English or German, with a click to the line.
- **Your own folders**: projects lie in the folder `Blattwerk` in your documents, or wherever you choose. Other programs can open the same files.
- **Earlier versions** of each project, to compare and bring back.
- **Suggestions** for commands, labels and sources, search in all files, word count, code formatting.
- **Sources by DOI or ISBN**, and a library that all projects can use.
- **A grammar and spelling check** for German and English with LanguageTool, on your computer. It is set up only if you want it.
- Import and export as .zip, a backup of everything, light and dark, German and English.

## Install

Everything is on the Releases page of this repository.

| Your computer | File |
| --- | --- |
| Mac with Apple Silicon (M1 or newer), macOS 13 or newer; only tested with macOS 27 | `Blattwerk-1.0.0-arm64.dmg` |
| Ubuntu 22.04 or newer, Debian 12 or newer, 64-bit Intel or AMD | `blattwerk_1.0.0_amd64.deb` |
| Other Linux systems with a processor like that, Linux 5.13 or newer | `Blattwerk-1.0.0.AppImage` |
| Windows 10 or 11, 64-bit Intel or AMD | `Blattwerk-1.0.0-x64-setup.exe` |

The versions for Linux and Windows are new. A release is only put together after GitHub has installed, used and removed them by itself on Ubuntu 22.04, Ubuntu 24.04 and Windows Server 2022. They have not been used on many real computers yet, so please report what does not work.

If you want to be sure that a file arrived unchanged, compare its checksum with the one in `SHA256SUMS.txt` on the same page:

- Mac: open Terminal, type `shasum -a 256 ` (with a space at the end), drag the file into the window and press Return.
- Linux: `sha256sum` and the name of the file.
- Windows: in PowerShell, `Get-FileHash` and the name of the file.

### Mac

1. Open the `.dmg` file and drag Blattwerk onto Applications.
2. The first time, follow the section [Opening it the first time on a Mac](#opening-it-the-first-time-on-a-mac).

### Linux

**With the .deb package** (Ubuntu, Debian and their relatives), in the folder with the file:

```sh
sudo apt install ./blattwerk_1.0.0_amd64.deb
```

Blattwerk is then in the list of your apps. `sudo apt remove blattwerk` takes it away again.

**With the AppImage:** allow it to run (right-click, Properties, or `chmod +x Blattwerk-1.0.0.AppImage`) and open it. It needs the C library glibc 2.35 or newer; on Fedora and its relatives, bibliographies also need the packages `libxcrypt-compat` and `libnsl`. On Ubuntu 24.04 and newer, use the .deb package instead: these versions only let programs build their sandbox that were installed properly. Blattwerk then says so and does not start; it never runs without the sandbox.

### Windows

1. Open the file `Blattwerk-1.0.0-x64-setup.exe`. It installs Blattwerk only for you and needs no administrator.
2. **The app is not signed**, because that needs a paid certificate. So Windows does not know who made it, and SmartScreen shows “Windows protected your PC”. Only go on if you trust this source and the checksum is right: click **More info**, then **Run anyway**.

You do not have to switch off SmartScreen, and you should not. If the button is missing, or Smart App Control of Windows 11 blocks the file, your computer does not allow unsigned programs; then Blattwerk can not be used there.

To remove it: **Settings → Apps → Installed apps → Blattwerk → Uninstall**.

### What stays when you remove it

Your projects always stay, on every system. Settings, earlier versions and the grammar check stay too. If you do not need them any more, delete these folders by hand:

| | Settings and earlier versions | What the app can load or make again |
| --- | --- | --- |
| Mac | `~/Library/Application Support/Blattwerk` | `~/Library/Caches/Blattwerk` |
| Linux | `~/.config/Blattwerk` | `~/.cache/Blattwerk` |
| Windows | `%APPDATA%\Blattwerk` | `%LOCALAPPDATA%\Blattwerk` |

### Opening it the first time on a Mac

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

You need [Node.js](https://nodejs.org) 22.12 or newer (tested with 26), internet and about 3 GB of free space. Each system builds its own packages: a Mac with Apple Silicon, Linux with `gcc`, or Windows with the `gcc` of [MinGW-w64](https://www.mingw-w64.org) in the path. In a terminal, in the folder of this repository:

```sh
npm ci
npm run dist
```

The first time takes a few minutes, because LaTeX and its packages are downloaded and compared with fixed checksums. Afterwards the files to pass on are in `release/`.

To test it:

```sh
npm --prefix electron run check
npm --prefix electron run check:app
```

The first line also tries to break out of the protection around LaTeX. The second one starts the finished app with an empty test folder and uses it like a person would; on Linux and Windows, add ` -- ` and the path of the program at its end. Your own documents are not touched.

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

If your project folder is in iCloud, OneDrive or another cloud, that service handles your files as usual.

## Limits

- Only for Macs with Apple Silicon and for Linux and Windows with a 64-bit Intel or AMD processor.
- Not notarized by Apple and not signed for Windows, see above.
- On Linux and Windows misspelled words are only marked after you have set up the grammar check. The Mac has a spelling check of its own.
- The protection around LaTeX is built differently on each system. What it holds back, and where it has gaps, is in [SECURITY.md](SECURITY.md).
- No working together at the same time and no sync of its own.
- The packages are those of TeX Live 2022. A document that needs newer ones may not work.
- Packages that start other programs, such as `minted`, do not work. This is on purpose: documents can not start programs or read your other files.
- The quick preview is not a full LaTeX. Line and page breaks can differ; only the PDF counts.
- The grammar check needs about 210 MB on the disk and, with long texts, up to about 570 MB of memory while it works.

## Licence

Blattwerk's own code is under the [MIT License](LICENSE). One file, `electron/support/fontenc.sty`, is a changed file of LaTeX and is under the LaTeX Project Public License. The programs, fonts and packages in the finished app have licences of their own, some of them GNU GPL and LGPL: [THIRD-PARTY.md](THIRD-PARTY.md) names them and their source code.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changes](CHANGELOG.md)
