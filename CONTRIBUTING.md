# Contributing

Thank you for helping. Questions, mistakes and ideas are welcome as an issue, in English or German.

**Report a mistake:** say what you did, what you expected and what happened, with your system and its version. A small made-up document that shows the problem helps most. Please do not attach private documents.

**Change something:**

1. Build and test it as described in the [README](README.md#build-it-yourself). [docs/how-it-works.md](docs/how-it-works.md) explains the parts.
2. Keep a change small, and say why it is needed.
3. Before you open a pull request, run the tests named there. GitHub runs the same on Linux and Windows, and on a Mac for every version. `src-tauri/install.check.mjs` installs and removes programs, so leave that one to GitHub.
4. Always test with “Blattwerk Test” (`npm run dist:test`) and `BLATTWERK_HOME=/some/empty/folder`, never with your own documents. The normal app does not know this switch.
5. Texts in the app exist in English and German (`src/i18n.ts`). Please add both.

**Other people's work:** no logos, pictures, texts or code from other products. The sandbox of the page stays on everywhere, also in tests. A new library, font or program needs a licence that fits, a line in [THIRD-PARTY.md](THIRD-PARTY.md) and its licence text in `src-tauri/licenses/`. Downloads need a fixed version and a checksum.

By contributing you agree that your contribution is under the [MIT License](LICENSE).

**A new version:** change `version` in `package.json`, add it to [CHANGELOG.md](CHANGELOG.md), update the file name in both READMEs and push a tag such as `v1.0.1`. GitHub builds and tests it for all systems and prepares a draft of the release with checksums; someone has to publish it by hand.
