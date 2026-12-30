// Sculpts the animals in src/wildlife (caribou.ts and the rest) and writes public/wildlife/animals.bin,
// then the dog in src/dog/sculpture.ts, whose skin ships with the code as src/dog/skin.json.
//   node tools/wildlife/animals.mjs        both
//   node tools/wildlife/animals.mjs dog    the dog alone
// Run it again whenever a sculpture, its paint or the way skins are drawn changes. It takes a few
// minutes, and the same sculptures always give the same bytes.
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { runnerImport } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const { wild, dog } = (await runnerImport(join(root, 'tools/wildlife/animals.ts'))).module
if (process.argv[2] !== 'dog') {
  const bytes = gzipSync(wild(console.log), { level: 9 })
  await writeFile(join(root, 'public/wildlife/animals.bin'), bytes)
  console.log(`${bytes.length} bytes`)
}
const skin = Buffer.from(dog()).toString('base64')
await writeFile(join(root, 'src/dog/skin.json'), JSON.stringify({ skin }) + '\n')
console.log(`dog ${skin.length} bytes`)
