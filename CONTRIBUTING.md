# Contributing

Thank you for helping. Questions, mistakes and ideas are welcome as an issue, in English or German.

**Report a mistake:** say what you did, what you expected and what happened, with your macOS version. A small made-up document that shows the problem helps most. Please do not attach private documents.

**Change something:**

1. Build and test it as described in the [README](README.md#build-it-yourself). [docs/how-it-works.md](docs/how-it-works.md) explains the parts.
2. Keep a change small, and say why it is needed.
3. Before you open a pull request, run `npm run dist`, `npm --prefix electron run check` and `npm --prefix electron run check:app`. GitHub runs the same.
4. Always test with `BLATTWERK_HOME=/some/empty/folder`, never with your own documents.
5. Texts in the app exist in English and German (`src/i18n.ts`). Please add both.

**Other people's work:** no logos, pictures, texts or code from other products. A new library, font or program needs a licence that fits, a line in [THIRD-PARTY.md](THIRD-PARTY.md) and its licence text in `electron/licenses/`. Downloads need a fixed version and a checksum.

By contributing you agree that your contribution is under the [MIT License](LICENSE).

**A new version:** change `version` in `package.json`, add it to [CHANGELOG.md](CHANGELOG.md), update the file name in both READMEs and push a tag such as `v1.0.1`. GitHub builds it and prepares a draft of the release; someone has to publish it by hand.
