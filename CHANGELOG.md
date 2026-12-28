# Changes

## Not released yet

- The app is now built with Tauri and Rust instead of Electron: much smaller, and it needs less memory
- Settings and earlier versions are in a folder of their own, `local.blattwerk.editor`; those of older test versions are neither used nor changed
- A file of the app that it does not understand is put aside instead of being written over
- A double click anywhere in the row of a project opens it
- PDFs with a bibliography are made faster: LaTeX gets its notes from the last time, and biber is unpacked when the app starts for the first time
- A second interface for the editor, "New" in the settings, with a search for projects, files, commands and text (⌘K or Ctrl+K) and an overview that shows the first page of every project; the classic one stays as it is
- In German a percentage has a narrow space before its sign, and on Windows and Linux the menus of the new interface show their keys
- Git for each project, only if you turn it on: save states with a note, look at them, get files back, upload to GitHub and get what is new; if both sides have changed a text, you see both and decide. It needs Git 2.31 or newer on the computer
- For Linux (.deb, x64) and Windows 10 and 11 (installer without administrator, x64), with the same functions as on the Mac
- A wall around LaTeX, biber, tex-fmt and LanguageTool on Linux (Landlock and seccomp) and Windows (AppContainer); without it the app asks before anything runs
- Folders, keys, menus and words as usual on each system; file names that every system can hold
- On every system biber can no longer use the internet while LaTeX loads packages, and LaTeX ends at once when the app crashes

## 1.0.0

First version.

- Project list, editor and preview, in English and German, light and dark
- Mac app for Apple Silicon with real PDFs (Tectonic 0.17.0) and bibliographies (biber 2.17)
- Projects as normal folders, in any place
- Earlier versions, backup, import and export as .zip
- Sources by DOI or ISBN, library, suggestions, word count, code formatting (tex-fmt 0.6.0)
- Grammar check with LanguageTool 6.8, set up on request
