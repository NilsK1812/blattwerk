# Security

Only the newest version gets fixes.

**Please do not describe a security problem in a public issue.** Use **Security → Report a vulnerability** on the GitHub page of this repository; only the maintainers see that. If the button is missing, open an issue that only says you would like to report a security problem, without any details.

Helpful: the version, what an attacker could do, and a small made-up document or steps that show it.

What Blattwerk is meant to guarantee:

- A LaTeX document can not start programs, read other personal files or write outside of its own output folder.
- The grammar check has no internet and sees only its own folder.
- The window can not name files or folders by itself; it can only use projects that you have chosen.
- Every downloaded program is compared with a fixed checksum. LaTeX packages that are loaded later come over https from the Tectonic project.

A way around one of these is a security problem. That the app is not notarized by Apple is known and explained in the [README](README.md#opening-it-the-first-time).
