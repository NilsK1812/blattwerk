/** Runs a check and takes pictures of the screen meanwhile, about one a second and only when something has changed. Only for the computers of GitHub: people look at them afterwards.
 * Usage: node tools/pictures.mjs <folder> <program> [arguments]. It ends as the check does, also when there are no pictures. */
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [to, program, ...rest] = process.argv.slice(2), dir = resolve(to)
mkdirSync(dir, { recursive: true })
const check = spawn(program, rest, { stdio: 'inherit' })
let on = true
check.on('exit', (code) => { on = false; camera?.kill(); process.exitCode = code ?? 1 })
const camera = process.platform !== 'win32' ? null : spawn('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  for ($n = 1000; $true; $n++) {
    $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $p = New-Object Drawing.Bitmap $b.Width, $b.Height; $s = New-Object IO.MemoryStream
    [Drawing.Graphics]::FromImage($p).CopyFromScreen(0, 0, 0, 0, $p.Size); $p.Save($s, [Drawing.Imaging.ImageFormat]::Png); $now = [Convert]::ToBase64String($s.ToArray())
    if ($now -ne $last) { [IO.File]::WriteAllBytes((Join-Path $env:PICTURES ($n.ToString() + '.png')), $s.ToArray()); $last = $now }
    $p.Dispose(); Start-Sleep -Milliseconds 900
  }`], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PICTURES: dir } })
if (!camera) for (let n = 1000, last; on; n++, await new Promise((ok) => setTimeout(ok, 900))) {
  const { stdout: now } = spawnSync('import', ['-silent', '-window', 'root', '-strip', 'png:-'], { maxBuffer: 1e8 })
  if (now?.length && !last?.equals(now)) writeFileSync(join(dir, `${n}.png`), last = now)
}
