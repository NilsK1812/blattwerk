# Blattwerk

*Deutsch: [README.de.md](README.de.md)*

A LaTeX workspace for Mac, Linux and Windows: your projects in one list, an editor, and next to it the finished PDF. Everything stays in normal folders on your computer. There is no account and no server.

![The new interface: changes and states on the left, a made-up sample text, and its PDF](docs/git-en.png)

![All projects with their first page](docs/projects-en.png)

There are two interfaces, and you can switch between them in the settings at any time: “New” above and “Classic” here.

![The classic interface, dark](docs/editor-en.png)

Blattwerk is an independent project. It is not affiliated with, endorsed by or connected to Overleaf.

## What it can do

- **Real PDFs** with LaTeX (Tectonic) and bibliographies (biber). No separate LaTeX installation is needed. Many common packages are included.
- **A quick preview** while you type, and jumping between a place in the text and the same place in the PDF.
- **Mistakes in plain words**, in English or German, with a click to the line.
- **Your own folders**: projects lie in the folder `Blattwerk` in your documents, or wherever you choose. Other programs can open the same files.
- **Earlier versions** of each project, to compare and bring back.
- **Git**, only if you turn it on for a project: save states with a note, see and search all of them with their branches, get files back, upload to GitHub and get what is new. Begin branches, change between them, bring them together and delete them; a branch that is the only place of a state can not be deleted. Nothing is uploaded unless you click, and nothing is overwritten when both sides have changed. It uses the Git on your computer (2.31 or newer).
- **One search** for files, commands and text (⌘K or Ctrl+K) and an overview with the first page of every project, both in the new interface.
- **Comments** on places in the text, for yourself. They stay in the project and never appear in the PDF.
- **Suggestions** for commands, labels and sources, search in all files, word count, code formatting.
- **Sources by DOI or ISBN**, and a library that all projects can use. The library and .bib files can be read, checked and edited as a table or as text. Collections put the library in order, and each project chooses which of them it wants suggestions from. Before you pass a project on, the app says which sources are only in your library.
- **Sources from Zotero** (7 or newer) on the same computer: single ones or a whole collection, and later only what has changed. You decide about every change, your own ones stay, and nothing is ever changed in Zotero. It needs no account, no key and no internet.
- **A grammar and spelling check** for German and English with LanguageTool, on your computer. It is set up only if you want it.
- Import from .zip, Word and Markdown, export as .zip, a backup of everything, two interfaces, light and dark, German and English.

## Install

Everything is on the Releases page of this repository.

| Your computer | File |
| --- | --- |
| Mac with Apple Silicon (M1 or newer), macOS 13 or newer; only tested with macOS 27 | `Blattwerk_1.1.0_aarch64.dmg` |
| Ubuntu 22.04 or newer, Debian 12 or newer, 64-bit Intel or AMD | `Blattwerk_1.1.0_amd64.deb` |
| Windows 10 or 11, 64-bit Intel or AMD | `Blattwerk_1.1.0_x64-setup.exe` |

The versions for Linux and Windows are new. A release is only put together after GitHub has installed, used and removed them by itself on Ubuntu 22.04, Ubuntu 24.04 and Windows Server 2022. They have not been used on many real computers yet, so please report what does not work.

If you want to be sure that a file arrived unchanged, compare its checksum with the one in `SHA256SUMS.txt` on the same page:

- Mac: open Terminal, type `shasum -a 256 ` (with a space at the end), drag the file into the window and press Return.
- Linux: `sha256sum` and the name of the file.
- Windows: in PowerShell, `Get-FileHash` and the name of the file.

### Mac

1. Open the `.dmg` file and drag Blattwerk onto Applications.
2. The first time, follow the section [Opening it the first time on a Mac](#opening-it-the-first-time-on-a-mac).

### Linux

For Ubuntu, Debian and their relatives, in the folder with the file:

```sh
sudo apt install ./Blattwerk_1.1.0_amd64.deb
```

Blattwerk is then in the list of your apps. `sudo apt remove blattwerk` takes it away again.

### Windows

1. Open the file `Blattwerk_1.1.0_x64-setup.exe`. It installs Blattwerk only for you and needs no administrator.
2. **The app is not signed**, because that needs a paid certificate. So Windows does not know who made it, and SmartScreen shows “Windows protected your PC”. Only go on if you trust this source and the checksum is right: click **More info**, then **Run anyway**.

You do not have to switch off SmartScreen, and you should not. If the button is missing, or Smart App Control of Windows 11 blocks the file, your computer does not allow unsigned programs; then Blattwerk can not be used there.

To remove it: **Settings → Apps → Installed apps → Blattwerk → Uninstall**.

### What stays when you remove it

Your projects always stay, on every system. Settings, earlier versions, your library of sources and the grammar check stay too. On Windows the uninstaller has a box to delete them as well; it is empty until you tick it, and it asks once more, because they can not be brought back. Elsewhere, if you do not need them any more, delete these folders by hand:

| | Settings and earlier versions | What the app can load or make again |
| --- | --- | --- |
| Mac | `~/Library/Application Support/local.blattwerk.editor` | `~/Library/Caches/local.blattwerk.editor` |
| Linux | `~/.config/local.blattwerk.editor` | `~/.cache/local.blattwerk.editor` |
| Windows | `%APPDATA%\local.blattwerk.editor` | `%LOCALAPPDATA%\local.blattwerk.editor` |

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

You need [Node.js](https://nodejs.org) 22.12 or newer (tested with 26), [Rust](https://rustup.rs) (tested with 1.101), internet and about 5 GB of free space. Each system builds its own packages: a Mac with Apple Silicon and the command line tools of Xcode; Linux with `gcc`, `libwebkit2gtk-4.1-dev`, `bubblewrap` and `xdg-dbus-proxy`; or Windows with the C++ build tools of Visual Studio and the `gcc` of [MinGW-w64](https://www.mingw-w64.org) in the path. In a terminal, in the folder of this repository:

```sh
npm ci
npm run dist
```

The first time takes a few minutes, because LaTeX and its packages are downloaded and compared with fixed checksums. Afterwards the files to pass on are in `src-tauri/target/release/bundle/`.

To test it:

```sh
npm run check
(cd src-tauri && cargo test)
npm run dist:test
node src-tauri/check.mjs
```

`cargo test` also tries to break out of the protection around LaTeX. The last two lines build a second app, “Blattwerk Test”, that only runs with a test folder, and use it like a person would; on Linux and Windows, add the path of the installed program at the end. Your own documents are not touched.

There is also a version for the browser, with the quick preview but without real LaTeX: `npm ci`, `npm run build`, then serve the folder `dist` with any static web server, for example `npx serve dist`.

How everything works inside is in [docs/how-it-works.md](docs/how-it-works.md).

## Privacy

Blattwerk has no account, no statistics, no advertising and no automatic updates. Your texts never leave your computer, except when you upload a project with Git yourself. The app goes online only for these things:

| When | Where | What is sent |
| --- | --- | --- |
| **By itself:** a document needs a LaTeX package that is not in the app yet. Each file is loaded only once. | The package server of the Tectonic project (`relay.fullyjustified.net` and the servers it points to) | Which package files are needed |
| You click to set up the grammar check | `repo1.maven.org` (Maven Central) and `github.com` (Java by Adoptium) | Nothing but the request for the files |
| You click to upload, to get new states or to look for branches with Git, or to delete a branch whose states are nowhere else on your computer | The address you have entered for this project, for example `github.com` | Uploading: the saved states with their files, notes, names and e-mail addresses. Before the first time the app shows you all of that, and before the first upload of a branch its name. Everything else: only the request |
| You look up a DOI or ISBN | `api.crossref.org` and `api.datacite.org`, or `services.dnb.de` (German National Library) and `openlibrary.org` | Only the number |

Zotero is not in this list: Blattwerk only asks the Zotero that is running on your computer, and only when you click.

As with every connection, these servers see your internet address. Links that you click open in your browser. The browser version makes no connections of its own.

If your project folder is in iCloud, OneDrive or another cloud, that service handles your files as usual.

## Limits

- Only for Macs with Apple Silicon and for Linux and Windows with a 64-bit Intel or AMD processor.
- Not notarized by Apple and not signed for Windows, see above.
- On Linux and Windows misspelled words are only marked after you have set up the grammar check. The Mac has a spelling check of its own.
- The protection around LaTeX is built differently on each system. What it holds back, and where it has gaps, is in [SECURITY.md](SECURITY.md).
- No working together at the same time and no sync of its own.
- With Git: branches on GitHub are not renamed or deleted, and there are no pull requests, no submodules and no Git LFS. Files over 100 MB are left out, because GitHub does not take them. If a project lies in a larger Git folder, states can be saved but not uploaded, and its branch is only shown. The app does not store passwords; it uses the sign-in of the Git on your computer.
- The packages are those of TeX Live 2022. A document that needs newer ones may not work.
- Packages that start other programs, such as `minted`, do not work. This is on purpose: documents can not start programs or read your other files.
- The quick preview is not a full LaTeX. Line and page breaks can differ; only the PDF counts.
- The grammar check needs about 210 MB on the disk and, with long texts, up to about 570 MB of memory while it works.

## Licence

Blattwerk's own code is under the [MIT License](LICENSE). One file, `src-tauri/support/fontenc.sty`, is a changed file of LaTeX and is under the LaTeX Project Public License. The programs, fonts and packages in the finished app have licences of their own, some of them GNU GPL and LGPL: [THIRD-PARTY.md](THIRD-PARTY.md) names them and their source code.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changes](CHANGELOG.md)
