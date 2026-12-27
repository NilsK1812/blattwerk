# Software and fonts by others, and where their source code is

Blattwerk's own code is under the MIT License (`LICENSE`). Everything listed here keeps its own licence. The app starts the programs as separate programs and does not change them. The full licence texts are in `electron/licenses/`, and in the app under Help, Licenses.

## In this repository

| Part | Licence | Source |
| --- | --- | --- |
| `electron/support/fontenc.sty`, a changed version of LaTeX's file of the same name | LaTeX Project Public License 1.3c or later, not MIT | Original: <https://ctan.org/pkg/latex-base> (`ltoutenc.dtx`) |
| `electron/licenses/`, licence texts | The texts belong to their authors and are kept word for word | Named in each file |

No other program, font or package is in the repository. The build downloads them and compares them with fixed checksums.

## In the finished app

| Part | Licence | Source code |
| --- | --- | --- |
| Electron 45.8.2 with Chromium, Node.js and FFmpeg | MIT, BSD, LGPL 2.1 (FFmpeg) and others: `LICENSE.electron.txt` and `LICENSES.chromium.html` in the app's folder `Contents/Resources` | <https://github.com/electron/electron/tree/v45.8.2>, its file `DEPS` names the exact Chromium and FFmpeg |
| Tectonic 0.17.0 | MIT; the part that writes the PDF (xdvipdfmx) is under the GNU GPL 2 or later; its libraries have licences of their own | <https://github.com/tectonic-typesetting/tectonic/tree/tectonic%400.17.0> |
| Rust packages in Tectonic and tex-fmt, among them `option-ext` 0.2.0 and `colored` 2.2.0 (MPL 2.0) | Listed in `Tectonic.txt` and `tex-fmt.txt` | `https://static.crates.io/crates/NAME/NAME-VERSION.crate` |
| tex-fmt 0.6.0 | MIT | <https://github.com/WGUNDERWOOD/tex-fmt/tree/v0.6.0> |
| biber 2.17 | Artistic License 2.0 | <https://github.com/plk/biber/tree/v2.17> |
| Perl 5.32 and its modules, in biber | Artistic License 1.0 or GNU GPL 1 or later | <https://www.cpan.org/src/5.0/>, modules: <https://metacpan.org> |
| Text::BibTeX 0.88 with btparse, in biber | Like Perl; btparse GNU LGPL 2 or later | <https://metacpan.org/dist/Text-BibTeX> |
| GDBM 1.22, in biber | GNU GPL 3 or later | <https://ftp.gnu.org/gnu/gdbm/> |
| GNU libiconv and libintl (gettext), in biber | GNU LGPL 2.1 or later | <https://ftp.gnu.org/gnu/libiconv/>, <https://ftp.gnu.org/gnu/gettext/> |
| OpenSSL 3.0.1, libxml2, libxslt, ICU 67, zlib, liblzma, Expat, SQLite, in biber | Apache 2.0, MIT, MIT, ICU, zlib, public domain, MIT, public domain | <https://github.com/openssl/openssl>, <https://gitlab.gnome.org/GNOME>, <https://github.com/unicode-org/icu>, <https://zlib.net>, <https://tukaani.org/xz/>, <https://github.com/libexpat/libexpat>, <https://sqlite.org> |
| 276 LaTeX packages and fonts from TeX Live 2022, unchanged | Mostly LPPL; also GPL, LGPL, OFL, GUST Font License and others. `LaTeX packages.txt` names every package with its files and licence | <https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2022/>, <https://ctan.org> |
| Interface: React, CodeMirror, KaTeX, PDF.js, JSZip (used under MIT), mammoth, marked and others | MIT, BSD, Apache 2.0, ISC, PSF, zlib | Listed with version in `Blattwerk interface.txt`, <https://www.npmjs.com> |
| Fonts in the interface: Noto Sans, Noto Sans Mono, DM Mono, Computer Modern Unicode | SIL Open Font License 1.1 | Same place |
| Symbols: Phosphor Icons and Material Symbols | MIT and Apache 2.0 | <https://github.com/phosphor-icons/react>, <https://github.com/google/material-design-icons> |

## Only downloaded when you set up the grammar check

These are not part of the app and not in its releases. They come straight from their publishers.

| Part | Licence | Source code |
| --- | --- | --- |
| LanguageTool 6.8 and its libraries | GNU LGPL 2.1 or later; libraries listed in `LanguageTool.txt` | <https://github.com/languagetool-org/languagetool/tree/v6.8> |
| Eclipse Temurin 21 (Java) | GNU GPL 2 with Classpath Exception | <https://github.com/adoptium/jdk21u> |

## If you pass the app on

Keep the folder `licenses` in the app. Parts under the GNU GPL and LGPL give everyone who gets the app a right to the source code of those parts, so keep these links working or offer copies of the sources yourself.
