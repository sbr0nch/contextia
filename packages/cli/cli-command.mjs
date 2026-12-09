// The command that the process-level checks run: dist/cli.js under the Node running the check,
// or, when CONTEXTIA_BIN names a file, that standalone binary (build-binary.mjs), so the same
// checks cover both ways the CLI ships.
//
//   CONTEXTIA_BIN=packages/cli/dist-bin/contextia-linux-x64 node scripts/docs-commands.mjs
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const BIN = process.env.CONTEXTIA_BIN ? resolve(process.env.CONTEXTIA_BIN) : ''
if (BIN && !existsSync(BIN)) throw new Error(`CONTEXTIA_BIN names ${BIN}, which does not exist`)
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'dist/cli.js')

/** What is being tested, for the report header. */
export const cliLabel = BIN || SCRIPT

/** [file, args] for spawn or execFile. */
export function cliCommand(args) {
  return BIN ? [BIN, args] : [process.execPath, [SCRIPT, ...args]]
}
