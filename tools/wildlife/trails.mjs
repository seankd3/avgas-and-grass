// Works out where animals wear trails into the land and writes public/wildlife/trails.bin.
//   node tools/wildlife/trails.mjs
// Run it again whenever the land changes: after tools/alaska has written public/worldsim, or when
// a strip, town or cabin in src/survey.json has moved. It takes a few minutes. The same land
// always gives the same bytes. src/wildlife/trails.test.ts fails when the trails no longer fit.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { runnerImport } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const { run } = (await runnerImport(join(root, 'tools/wildlife/trails.ts'))).module
const read = async (name) => gunzipSync(await readFile(join(root, `public/worldsim/${name}.bin`)))
const out = join(root, 'public/wildlife/trails.bin'), bytes = gzipSync(await run(read, console.log), { level: 9 })
await mkdir(dirname(out), { recursive: true })
await writeFile(out, bytes)
console.log(`${bytes.length} bytes`)
