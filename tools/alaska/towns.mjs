// Lay out the towns the simulation settled. Run it after whole.py.
//
//   node tools/alaska/towns.mjs [--maps folder]
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { runnerImport } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
process.chdir(root)
// Runways from an earlier run would stand in the way of this one.
const sheet = JSON.parse(readFileSync('src/survey.json', 'utf8'))
writeFileSync('src/survey.json', JSON.stringify({ ...sheet, strips: sheet.strips.filter(s => s.type !== 'port'), outposts: [], roads: [] }, null, 1) + '\n')
const { module } = await runnerImport(join(root, 'tools/alaska/towns.ts'))
const at = process.argv.indexOf('--maps')
await module.settle(at < 0 ? undefined : process.argv[at + 1])
