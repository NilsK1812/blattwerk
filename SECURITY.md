# Security

Only the newest version gets fixes.

**Please do not describe a security problem in a public issue.** Use **Security → Report a vulnerability** on the GitHub page of this repository; only the maintainers see that. If the button is missing, open an issue that only says you would like to report a security problem, without any details.

Helpful: the version, what an attacker could do, and a small made-up document or steps that show it.

What Blattwerk is meant to guarantee:

- A LaTeX document can not start programs, read other personal files or write outside of its own output folder.
- The grammar check has no internet and sees only its own folder.
- The window can not name files or folders by itself; it can only use projects that you have chosen.
- A project folder from someone else can not start a program through Git: before each call its settings are read, and one that is not known to be harmless ends it, with its name. Hooks, filters and other programs named in the folder never run, and only https and ssh are allowed. Passwords are neither stored nor shown.
- Every downloaded program is compared with a fixed checksum. LaTeX packages that are loaded later come over https from the Tectonic project.
- The window itself always runs in the sandbox of the system's browser: WebKit on the Mac, WebView2 on Windows, WebKitGTK with bubblewrap on Linux. Where Linux does not allow it, or someone switches it off, the app says so and does not start.
- If a computer can not hold the wall described below, nothing runs behind your back: the app explains it and asks first, each time it is started.

A way around one of these is a security problem. That the app is not notarized by Apple and not signed for Windows is known and explained in the [README](README.md#install).

## The wall on each system

LaTeX, biber, tex-fmt and LanguageTool each run behind a wall. They get their own folders, may start no other programs (only LaTeX may start biber), and only LaTeX may use the internet, to load missing packages. The tests called `nothing_gets_out` in `src-tauri/src` try to break out in every one of these ways, on every system, before anything is released.

| | Built with | Known gaps |
| --- | --- | --- |
| Mac | `sandbox-exec` of macOS | While LaTeX is allowed to load packages, it could also reach other addresses, among them your own network. |
| Linux | Landlock and seccomp, see `src-tauri/wall/linux.c`. No administrator and no user namespaces are needed. Works from Linux 5.13 with Landlock switched on. | The same with the internet. A program can ask whether a file whose path it already knows exists, how large it is and when it was changed; it can not read it or list folders. Libraries of the system in `/lib` and `/usr/lib` can be read. |
| Windows | AppContainer and a job object, see `src-tauri/wall/windows.c`. Works from Windows 10. | The same with the internet, but not your own computer or network. Windows lets every container read its own folders, `C:\Windows` and `C:\Program Files`, and everything else that is open to “all application packages”. Fonts that are installed only for you can not be used by LaTeX. The app adds lines to the permissions of its own program and cache folders. |

If you agree to go on without the wall, none of this protects you, and a document can do what you can do. Then only open documents that you trust completely.
