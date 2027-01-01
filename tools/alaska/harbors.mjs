// Lay out the harbours of the ports. Run it after towns.mjs.
//
//   node tools/alaska/harbors.mjs
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { runnerImport } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
process.chdir(root)
const { module } = await runnerImport(join(root, 'tools/alaska/harbors.ts'))
await module.harbors()
