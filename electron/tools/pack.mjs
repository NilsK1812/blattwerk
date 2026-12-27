// Packs the app for the system this runs on. A script of its own, because npm uses another shell on Windows.
import { build } from 'electron-builder'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

await build({ projectDir: fileURLToPath(new URL('../..', import.meta.url)), config: { electronVersion: JSON.parse(readFileSync(new URL('../node_modules/electron/package.json', import.meta.url), 'utf8')).version } })
