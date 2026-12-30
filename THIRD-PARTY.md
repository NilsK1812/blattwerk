# Software and fonts by others, and where their source code is

Blattwerk's own code is under the MIT License (`LICENSE`). Everything listed here keeps its own licence. The app starts the programs as separate programs and does not change them. The full licence texts are in `src-tauri/licenses/`, and in the app under Help, Licenses.

## In this repository

| Part | Licence | Source |
| --- | --- | --- |
| `src-tauri/support/fontenc.sty`, a changed version of LaTeX's file of the same name | LaTeX Project Public License 1.3c or later, not MIT | Original: <https://ctan.org/pkg/latex-base> (`ltoutenc.dtx`) |
| `src-tauri/support/microtype-xetex.def`, a changed version of the file of the same name in microtype | LaTeX Project Public License 1.3c or later, not MIT | Original: <https://ctan.org/pkg/microtype> (`microtype.dtx`) |
| `src-tauri/licenses/`, licence texts | The texts belong to their authors and are kept word for word | Named in each file |

`src-tauri/packages/English.nsh` and `German.nsh` hold the words of Tauri's installer (MIT or Apache 2.0). No other program, font or package is in the repository. The build downloads them and compares them with fixed checksums.

## In the finished app, on every system

| Part | Licence | Source code |
| --- | --- | --- |
| Tectonic 0.17.0; on Windows with one file name changed, see `tools/fetch.mjs` | MIT; the part that writes the PDF (xdvipdfmx) is under the GNU GPL 2 or later; its libraries have licences of their own | <https://github.com/tectonic-typesetting/tectonic/tree/tectonic%400.17.0> |
| Rust packages in Tectonic and tex-fmt, among them `option-ext` 0.2.0 and `colored` 2.2.0 (MPL 2.0) | Listed in `Tectonic.txt` and `tex-fmt.txt` | `https://static.crates.io/crates/NAME/NAME-VERSION.crate` |
| Tauri and the other Rust packages the app is made of, among them `cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext` and `selectors` (MPL 2.0) | Listed in `src-tauri/licenses/Rust packages.txt` | Same place |
| tex-fmt 0.6.0 | MIT | <https://github.com/WGUNDERWOOD/tex-fmt/tree/v0.6.0> |
| biber 2.17 | Artistic License 2.0 | <https://github.com/plk/biber/tree/v2.17> |
| Perl 5.32 and its modules, in biber (for Windows from Strawberry Perl) | Artistic License 1.0 or GNU GPL 1 or later | <https://www.cpan.org/src/5.0/>, modules: <https://metacpan.org> |
| Text::BibTeX 0.88 with btparse, in biber | Like Perl; btparse GNU LGPL 2 or later | <https://metacpan.org/dist/Text-BibTeX> |
| GDBM 1.22, in biber for the Mac | GNU GPL 3 or later | <https://ftp.gnu.org/gnu/gdbm/> |
| GNU libiconv, in biber for the Mac and Windows, and libintl (gettext), only for the Mac | GNU LGPL 2.1 or later | <https://ftp.gnu.org/gnu/libiconv/>, <https://ftp.gnu.org/gnu/gettext/> |
| OpenSSL 3.0.1, libxml2, libxslt, ICU 67, zlib, liblzma, Expat, SQLite, in biber for the Mac; Linux and Windows have some of them in other versions, see below | Apache 2.0, MIT, MIT, ICU, zlib, public domain, MIT, public domain | <https://github.com/openssl/openssl>, <https://gitlab.gnome.org/GNOME>, <https://github.com/unicode-org/icu>, <https://zlib.net>, <https://tukaani.org/xz/>, <https://github.com/libexpat/libexpat>, <https://sqlite.org> |
| 276 LaTeX packages and fonts from TeX Live 2022, unchanged | Mostly LPPL; also GPL, LGPL, OFL, GUST Font License and others. `LaTeX packages.txt` names every package with its files and licence | <https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2022/>, <https://ctan.org> |
| Interface: React, CodeMirror, KaTeX, PDF.js, JSZip (used under MIT), mammoth, marked and others | MIT, BSD, Apache 2.0, ISC, PSF, zlib | Listed with version in `Blattwerk interface.txt`, <https://www.npmjs.com> |
| Fonts in the interface: Computer Modern Unicode, Instrument Sans, Commit Mono | SIL Open Font License 1.1 | Same place |
| Fonts and decoders that come with KaTeX and PDF.js: KaTeX fonts, Foxit fonts, OpenJPEG, JBIG2 from PDFium, qcms | MIT, BSD, BSD, BSD, MIT | Same place |
| Liberation Sans, for PDFs that do not bring their fonts along, in PDF.js | GNU GPL 2 with an exception for documents that use the font; the GPL 2 stands in `biber.txt` | <https://github.com/liberationfonts/liberation-1.7-fonts> |
| Symbols: Phosphor Icons and Material Symbols | MIT and Apache 2.0 | <https://github.com/phosphor-icons/react>, <https://github.com/google/material-design-icons> |

## Only in the packages for Linux and Windows

The licence texts are in `Linux and Windows.txt`.

| Part | Licence | Source code |
| --- | --- | --- |
| OpenSSL 0.9.8o (Linux) and 1.1.1g (Windows), in biber | OpenSSL and SSLeay licences | <https://github.com/openssl/openssl> |
| libgcc, libstdc++ and winpthreads, in biber for Windows; parts of libgcc and of the MinGW-w64 runtime in `wall.exe` | GNU GPL 3 with the GCC Runtime Library Exception; MIT and BSD | <https://gcc.gnu.org>, <https://github.com/mingw-w64/mingw-w64> |
| musl, in Tectonic and tex-fmt for Linux | MIT | <https://musl.libc.org> |
| `vcruntime140.dll` for Windows, taken unchanged from the Java package of Eclipse Temurin | Microsoft's terms for files that may be passed on with a program | Not open source |
| Installer for Windows, made with NSIS 3.13 and the plugin `nsis_tauri_utils` 0.6.1 | zlib and others; MIT or Apache 2.0 | <https://sourceforge.net/projects/nsis/>, <https://github.com/tauri-apps/nsis-tauri-utils> |
| Small program in the installer that gets WebView2 from Microsoft where it is missing; the page runs in WebView2, which belongs to Windows | Microsoft's terms for files that may be passed on with a program | Not open source |

The programs `wall` and the stand-in for biber are Blattwerk's own (`src-tauri/wall/`, MIT).

## Only downloaded when you set up the grammar check

These are not part of the app and not in its releases. They come straight from their publishers.

| Part | Licence | Source code |
| --- | --- | --- |
| LanguageTool 6.8 and its libraries | GNU LGPL 2.1 or later; libraries listed in `LanguageTool.txt` | <https://github.com/languagetool-org/languagetool/tree/v6.8> |
| Eclipse Temurin 21 (Java) | GNU GPL 2 with Classpath Exception | <https://github.com/adoptium/jdk21u> |

## If you pass the app on

Keep the folder `licenses` in the app. Parts under the GNU GPL and LGPL give everyone who gets the app a right to the source code of those parts, so keep these links working or offer copies of the sources yourself.
