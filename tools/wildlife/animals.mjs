// Sculpts the animals in src/wildlife (caribou.ts and the rest) and writes public/wildlife/animals.bin.
//   node tools/wildlife/animals.mjs
// Run it again whenever a sculpture, its paint or the way skins are drawn changes. It takes a few
// minutes, and the same sculptures always give the same bytes.
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { runnerImport } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const { run } = (await runnerImport(join(root, 'tools/wildlife/animals.ts'))).module
const bytes = gzipSync(run(console.log), { level: 9 })
await writeFile(join(root, 'public/wildlife/animals.bin'), bytes)
console.log(`${bytes.length} bytes`)
