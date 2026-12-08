// Render every tape in this folder to docs/media (GIF and MP4).
//
//   npm run build --workspace @sbr0nch/contextia   # the tapes run packages/cli/dist
//   node docs/tapes/render.mjs                     # or: node docs/tapes/render.mjs scan
//
// Needs vhs (go install github.com/charmbracelet/vhs@latest), ttyd and ffmpeg on PATH.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const only = process.argv.slice(2)
const tapes = readdirSync(here)
  .filter((f) => f.endsWith('.tape') && f !== 'setup.tape')
  .filter((f) => only.length === 0 || only.includes(f.replace(/\.tape$/, '')))

for (const t of tapes) {
  console.log(`contextia: rendering ${t}`)
  execFileSync('vhs', [join('docs/tapes', t)], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] })
}
console.log('contextia: written to docs/media')
