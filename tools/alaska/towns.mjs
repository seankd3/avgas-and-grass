// Lay out the towns the simulation settled near home. Run it after field.py.
//
//   node tools/alaska/towns.mjs [--maps folder]
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { runnerImport } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
process.chdir(root)
const { module } = await runnerImport(join(root, 'tools/alaska/towns.ts'))
const at = process.argv.indexOf('--maps')
await module.settle(at < 0 ? undefined : process.argv[at + 1])
