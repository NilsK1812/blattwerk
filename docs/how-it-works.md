# How Blattwerk works

Details for people who want to change something. What the app can do and how to install it is in the [README](../README.md).

## The app on each system

One code runs on all three systems. `electron/wall.ts` says which one it is (`MAC`, `WIN`), and words that differ are in `ELSEWHERE` in `src/i18n.ts`. Paths and names below are those of the Mac; the others use:

| | Mac | Linux | Windows |
| --- | --- | --- | --- |
| Projects | `~/Documents/Blattwerk` | the same, in the folder the system uses for documents | `Documents\Blattwerk`, also inside OneDrive |
| Settings, versions | `~/Library/Application Support/Blattwerk` | `~/.config/Blattwerk` | `%APPDATA%\Blattwerk` |
| Working copies, packages | `~/Library/Caches/Blattwerk` | `~/.cache/Blattwerk` | `%LOCALAPPDATA%\Blattwerk` |
| Grammar check | with the settings | with the settings | with the working copies |
| Copying when moving | `ditto` | `cp -a` | Node's own copy, file by file |
| Trash | Trash | `gio trash` | Recycle Bin |
| Wall | `sandbox-exec` | `wall`, from `electron/wall/linux.c` | `wall.exe`, from `electron/wall/windows.c` |

- **The wall on Linux** closes files with Landlock and the internet, other programs' memory and ways around it with seccomp, then becomes the program. It needs no user namespaces, which newer versions of Ubuntu keep from most programs. **On Windows** it starts the program in an AppContainer that may only use the named paths, watches it as a debugger, so that no other program ever runs, and ends everything with a job object. In both cases the wall ends when the app does, also when that one crashes.
- LaTeX starts biber through a stand-in in `path/`, which takes away the internet first. On the Mac a rule in the profile does the same.
- `wall --check` tries whether the wall holds, once per start, before the first program runs. If not, `guarded()` asks the person; without a yes nothing runs. Whatever goes wrong while the wall goes up ends with code 125, before the program has started.
- The sandbox of Chromium is never switched off. The AppImage would do that by itself where the system does not allow it; `main.ts` then explains that and ends.
- Names that Windows can not hold (`nul`, `a:b`, a point at the end) are changed there when a file is made or imported. Files that another program keeps locked are tried again for a moment.

## Files and functions

- Projects are normal folders with real files in `~/Documents/Blattwerk`. Folders put there by hand show up as projects.
- Projects can also lie anywhere else: “Change…” when creating or importing, “Open folder…” for a folder that is there already, “Move project…”, and another folder for new projects in the settings. Only `~/Documents/Blattwerk` is searched for new folders; everywhere else only the chosen folders are read. Outside of the folder for new projects a new title does not rename the folder.
- Where projects lie is in `projects.json`, next to their tags. Earlier versions belong to the project, not to the path. A project whose folder is missing stays in the list as not available. One that was taken out of the list is remembered (the last 500), so that opening the folder again brings back tags and versions.
- Moving copies everything with `ditto` into a hidden folder at the new place, compares every file by SHA-256, renames the copy and only then puts the original in the Trash. An unfinished copy is removed when the move is stopped, or at the next start.
- Folders are chosen only in the window of macOS, which the main process opens. The page gets a key for the folder and its path to show, and can not name a folder itself. System folders, the whole home folder, whole drives and folders inside each other are refused (`electron/where.ts`).
- Files that are only in iCloud are downloaded in the background. Until then they are not shown as empty, not taken for deleted and not written over.
- Tags, archive state, library and settings are in `~/Library/Application Support/Blattwerk`.
- Files are written next to their place and then swapped in one step, so a crash never leaves half a file. A file that another program changed is never overwritten without asking. Deleted files and projects go to the macOS Trash.
- Links inside project folders, hidden folders and files over 200 MB are left alone and not shown.
- If macOS does not let the app into the Documents folder: `tccutil reset SystemPolicyDocumentsFolder local.blattwerk.app`, then start it again and allow access.
- Working copies for LaTeX, packages and the last PDFs are in `~/Library/Caches/Blattwerk`. The app fills that folder again if it is missing.
- Earlier versions are in `~/Library/Application Support/Blattwerk/History`, one folder per project: `versions` has one small file per version, `blobs` the packed contents, each only once. While someone writes, a version is kept every five minutes and when the window closes. Automatic ones get fewer with time (all of the last day, one per hour of the last week, one per day before) and may use 200 MB per project and 1 GB together; ones with a name are never removed by the app. Files over 50 MB are left out, and nothing automatic is kept with less than 500 MB of free space.
- Only three things use the internet: missing LaTeX packages, setting up the grammar check (after a click) and looking up a DOI or ISBN. The last one runs in the main process (`electron/lookup.ts`), only after a click, only to Crossref, DataCite, the German National Library and Open Library, and sends only the number.
- “Format code” (Shift+Cmd+I) uses tex-fmt 0.6.0. It is downloaded, checked and packed like Tectonic (`electron/tools/tools.json`), runs in the main process (`electron/format.ts`) behind its own wall and only gets text over its standard input: no files, no internet. `src/latex/format.ts` hides code blocks, `\verb`, comments and brackets without a partner before that, takes only spaces and line ends from the answer, one gap at a time and only where LaTeX reads the same, and compares the whole text again. With line breaks off, no line is ever split, also not before `\begin` or `\item`. `.bib` files are never broken into more lines. Files with a bracket or environment that is not closed, or with a changed meaning of spaces or `%`, are left alone with a reason. Indentation, line breaks and formatting on Cmd+S are kept with the layout of the editor. Before each change the state goes into the version history (`why: format`).
- The grammar check is LanguageTool 6.8 on a small Java 21 (Eclipse Temurin) and is not part of the app. “Set up grammar check” downloads both (106 MB) from Maven Central and GitHub, only over https. Addresses, versions, sizes and SHA-256 are fixed in `electron/grammar/parts.json`; one wrong file and nothing is installed. It goes to `~/Library/Application Support/Blattwerk/Grammar`, and removing it in the settings deletes that folder.
- `electron/grammar.ts` runs it only while a .tex file is open: no port, texts go in over standard input and come back over standard output. The wall leaves it nothing but its own folder and the system's libraries. All paths it gets are relative, because Java does not understand every letter in them on every system. It ends with the project, after two minutes without a new text, and when its input closes, so also when Blattwerk crashes. It may use 512 MB for its data. When that is not enough, it goes on with one language at a time, and a text that is still too much is left out instead of being tried again.
- LanguageTool never frees a language by itself. `Bridge.java` therefore loads each one with classes of its own (`Tool.java`) and drops them together. Only languages that make up more than a tenth of the document stay, at most two; others are loaded for a moment.
- `src/latex/prose.ts` takes the running text out of the LaTeX code and remembers where each letter stands. Formulas, commands and citations become stand-ins, and findings that touch one are dropped. `src/checker.ts` checks changed paragraphs 0.7 seconds after the last key and draws the underlines, `src/Grammar.tsx` is the list and the settings. While it is on, the spelling check of macOS is off for that file. Linux and Windows have no other spelling check, because Chromium would load its dictionaries from Google there.
- To update LanguageTool or Java, change the versions in `parts.json` and run `node electron/tools/grammar.mjs <folder of a JDK 21>`. It compares with the checksums of the publishers, collects the licences and compiles `electron/grammar/*.java`. For another system add its Java to `parts.json`.
- For tests, `BLATTWERK_HOME=/some/folder` makes the app use that folder instead of the home folder.
- Also for tests, only together with `BLATTWERK_HOME`: `BLATTWERK_HISTORY_MS` keeps versions more often, `BLATTWERK_OFFLINE=1` uses no internet, `BLATTWERK_GRAMMAR_BAD=<part of a file name>` pretends that the checksum of this part of the grammar check is wrong, `BLATTWERK_GRAMMAR_MB` changes the 512 MB, `BLATTWERK_FORMAT_MS` holds back the text for tex-fmt (more than 2500 runs into the time limit), and the file `pick.json` in that folder (`{"folder": "/some/folder", "big": true}`) answers the window for choosing a folder. `BLATTWERK_NO_WALL=1` pretends that there is no wall; `"open": true` in `pick.json` then agrees to go on. `BLATTWERK_TRASH=/some/folder` takes the place of the Trash.
- `npm --prefix electron run check` first tries to break out of the wall: a small program (`electron/wall/probe.c`) takes the place of LaTeX, biber, tex-fmt and Java, and the app's own code starts it. Then it checks formatting and the text for the grammar check with small samples, and opening, moving, missing folders and iCloud files with folders for temporary files.
- `npm --prefix electron run check:app` uses the packed app like a person: a new project, a PDF with a bibliography without internet, a mistake, stopping, formatting, versions, moving, a crash, a document that wants to get out, and the grammar check (`electron/tools/app.check.mjs`). If something fails, a picture and the messages are in `release/check`. `check:install` does the same with an installed package and removes it again; it only runs on computers that are thrown away.
- The code is in `electron/`: `main.ts` (window, menu, permissions), `disk.ts` (files), `where.ts` (which folders are allowed), `history.ts` (earlier versions), `lookup.ts` (DOI and ISBN), `format.ts` (tex-fmt), `grammar.ts` (LanguageTool), `tex.ts` and `texlog.ts` (LaTeX), `preload.ts` (the only connection to the page). It has its own `package.json` with Electron and the packager; `npm run dist` installs them by itself.

### LaTeX

- `npm run dist` runs `electron/tools/fetch.mjs`. It downloads Tectonic, biber and tex-fmt in the versions fixed in `electron/tools/tools.json`, compares them with their SHA-256 and puts them into `electron/vendor/<system>/`. On Linux and Windows it also builds the wall there, with `gcc`. Then it typesets the samples in `electron/tools/samples.mjs` once, so that all packages they need are in `electron/vendor/packages/`, and compares these with `electron/tools/packages.sha256`. The first time this takes some minutes and needs internet.
- biber has to be 2.17: the package collection of Tectonic 0.17.0 has biblatex 3.17, and other versions of biber refuse its files. When Tectonic is updated, check this again.
- Packages that are not in the app are downloaded once when a document needs them.
- Documents run with `--untrusted` and behind the wall: they can not start programs, read personal files or write outside of their own output folder.
- `electron/support/` keeps text in Unicode when a document asks for the old encoding T1. Without it, Tectonic would set "ß" as "SS" and lose quotation marks and the euro sign.
- All licences are in `electron/licenses/` and in the app under Help, Licenses. `electron/tools/licenses.mjs` collects them again after an update. `THIRD-PARTY.md` says where the source code of each part is and goes into the app too; keep its versions in step.
- For another processor or system: add its programs to `tools.json`, its Java to `parts.json`, its part to `electron-builder.yml`, an entry to the list in `.github/workflows/build.yml` and, for a new system, a wall.

## Preview and browser version

- Suggestions in the text come from `src/complete.ts`, the word count from `src/latex/words.ts` and pasted pictures from `src/pictures.ts`; all three work in the browser too. Earlier versions and the search by DOI or ISBN need the app.
- The quick preview sets the document on real pages: paper size, margins, type sizes, line spacing, page numbers and footnotes follow the document class and packages such as geometry, setspace, babel and fancyhdr. It is not a full LaTeX compiler: unknown commands are skipped and listed under "Notes" (the page icon next to "Recompile"), and line and page breaks can differ slightly from a real LaTeX run.
- In the browser, "Download PDF" opens the print window, where you choose "Save as PDF"; the pages come out as shown in the preview. The app saves the PDF made by LaTeX.
- In the browser, projects live only in the browser that made them. The account menu has "Export backup (.zip)" and "Import backup (.zip)" for all projects, tags and the library. An import only adds; it never overwrites what is already there.
- In the browser, several tabs can be open at once. Each one shows what the others save, and edits to the same file are merged.
