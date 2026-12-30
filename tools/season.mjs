// Plays many careers without a player and prints where the money went.
//   node tools/season.mjs [seeds] [days]
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { runnerImport } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const { run } = (await runnerImport(join(root, 'tools/season.ts'))).module
const read = async (name) => gunzipSync(await readFile(join(root, `public/worldsim/${name}.bin`)))
console.dir(await run(read, Number(process.argv[2] ?? 12), Number(process.argv[3] ?? 90)), { depth: 6 })
