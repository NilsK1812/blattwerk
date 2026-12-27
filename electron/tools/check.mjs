// Runs all checks that need no packed app, also when one of them fails, so that one run shows everything that is wrong.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

for (const name of ['wall', 'format', 'places', 'prose']) {
  const { status, signal } = spawnSync(process.execPath, [fileURLToPath(new URL(`${name}.check.mjs`, import.meta.url))], { stdio: 'inherit' })
  if (status !== 0) { console.error(`FAILED: ${name} (${signal ?? status})`); process.exitCode = 1 }
}
