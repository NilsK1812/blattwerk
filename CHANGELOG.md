# Changes

## Unreleased

- A mistake in the text no longer keeps you from getting a PDF: LaTeX goes on where it can. The app says clearly that the PDF contains mistakes, also before saving it, and keeps the last one without any
- A click on a mistake leads to the exact place and marks it, also in the .bib file when the mistake shows up in the bibliography
- Suggestions have a new look, and Tab takes one as well as Enter
- A `main.tex` that is only a chapter is no longer taken for the whole document: LaTeX starts with the file that has the `\documentclass`
- Spaced-out text with microtype (`\lsstyle`, `\textls`) no longer stops LaTeX
- The list of files shows folders that open and close, so that pictures no longer fill it

## 1.1.0

- Comments: select text, press ⇧⌘M (Ctrl+Shift+M) and write one. A panel shows all of them; they can be edited, resolved, deleted and brought back. They stay at their places while you write, go with the project into Git and the backup, and never appear in the PDF. A .zip file only takes them along if you want that. One you have not saved yet is there again after a restart; until then it stays on this computer only
- Git: a window with all states of all branches, with their lines, a search for notes, names and files, and a mark for what is on GitHub. It only shows states, and one click opens one
- Git: branches. Begin one, change between them, rename, bring them together and delete them, and get one that is only on GitHub. Going to another one needs everything saved, and Blattwerk offers to do that. A branch that is the only place of a state can not be deleted, and nothing is deleted on GitHub. Comments you have begun wait in their branch
- Git: when only upper and lower case of a file name has changed on GitHub and you have states of your own, the new state no longer holds the file under both names
- Git: Blattwerk decides like Git whether a file is unchanged, also with mixed ends of lines, very large files and other encodings. Getting what is new no longer asks about such files without need
- Git: a file can take the place of a folder of the same name, and the other way round, when saving a state and when getting what is new
- Sources: a .bib file opens as a table that can be sorted and searched. It shows what is there twice, incomplete or not cited. Editing a source only touches the value that was changed; comments, order and unknown fields stay. New ones can be added by hand or by DOI or ISBN. The text view is one click away
- Sources from Zotero on the same computer, single ones or a whole collection, with a preview of everything that has changed there since. Nothing is overwritten without your choice, and only details of the source come along: no files, notes, abstracts or tags
- Library: the same table as for a .bib file, with search, sorting, editing, pasting and Zotero. When a source is already there, you see both and choose. Deleting names the projects that need the source and can be undone
- Library: a project gets what it really cites, also through commands of your own. Before a .zip file or an upload, Blattwerk says which sources are only in the library and offers to take them into the project
- Library: collections. Create, rename and delete them and sort sources in; a source can be in several and is stored once. Whatever you add goes into a collection you choose. A project uses the whole library, some collections or none. That only changes the suggestions, never the PDF, and one hint names cited sources from other collections. A collection can be copied into the .bib file of a project. The names never leave this computer, except in your own backup. Without a collection everything stays as it was
- An abbreviation (@string) that has another value in the library no longer changes other sources
- A look of its own in both interfaces, light and dark: graphite with black or white buttons, and the blue of the leaf as the only accent, with a new symbol. In the dark, the code of the classic interface is dark, too. Pages without a use, such as “Shared with you”, are gone
- Small windows: closing a state no longer closes the Git window behind it
- New interface: selected text can be seen in the paragraph of the cursor, too
- Windows and Linux: the menu bar of the classic interface follows the theme chosen in Blattwerk
- Windows and Linux: the menu of the new interface has Cut, Copy and Paste

## 1.0.0

The first version, for Mac (Apple Silicon), Linux (.deb) and Windows 10 and 11.

**Writing**

- An editor with the finished PDF next to it, and a quick preview while you type
- Real PDFs with LaTeX (Tectonic 0.17.0) and bibliographies (biber 2.17), without a LaTeX installation of your own
- Mistakes in plain words, and jumping between a place in the text and the same place in the PDF
- Suggestions, search in all files, word count and tidy code (tex-fmt 0.6.0)
- Sources by DOI or ISBN, and a library for all projects
- A grammar and spelling check for German and English with LanguageTool 6.8, on your computer and only if you set it up

**Your projects**

- Normal folders with normal files, wherever you want them; there is no account and no server
- Earlier versions of each project, to compare and bring back
- Git for each project, only if you turn it on: save states with a note, get files back, upload to GitHub and get what is new. If both sides have changed a text, you see both and decide. It needs Git 2.31 or newer on the computer
- Import from .zip, Word and Markdown, export as .zip and PDF, and a backup of everything

**Two interfaces**

- “Classic”, and “New” with one search for files, commands and text (⌘K or Ctrl+K) and an overview that shows the first page of every project
- German and English, light and dark, with the keys and words that are usual on each system

**Protection**

- LaTeX, biber, tex-fmt and LanguageTool run behind a wall on every system: they can not read your other files or start programs. Where a computer can not hold it, the app asks before anything runs
- A folder from someone else can not start programs through Git
- Nothing is written over without asking, and a crash never leaves half a file

What does not work yet is under [Limits](README.md#limits) in the README. The app is not signed; how to open it all the same is described there as well.
