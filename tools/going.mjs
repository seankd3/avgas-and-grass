// Prints how far N72AK rolls before it flies in every kind of snow and mud, and where it sticks.
//   node tools/going.mjs [ground name, or part of one]
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { build } from 'rolldown'

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = await mkdtemp(join(tmpdir(), 'going-'))
const surface = join(root, 'src/surface.ts')
try {
  await build({
    input: join(root, 'tests/softTable.ts'), output: { file: join(out, 'going.mjs'), codeSplitting: false }, platform: 'node', logLevel: 'warn',
    // The airplane rolls on whatever ground the table lays under it.
    plugins: [{
      name: 'laid',
      resolveId: (id, from) => id === './surface' && from?.endsWith('src/flight.ts') ? 'laid.ts' : undefined,
      load: (id) => id === 'laid.ts' ? `export * from ${JSON.stringify(surface)}\nimport { sampleSurface as real } from ${JSON.stringify(surface)}
        import { lay } from ${JSON.stringify(join(root, 'tests/laid.ts'))}\nexport const sampleSurface = (...a) => lay(real)(...a)` : undefined,
    }],
  })
  const { loadRegion, table } = await import(pathToFileURL(join(out, 'going.mjs')))
  await loadRegion(async (name) => gunzipSync(await readFile(join(root, `public/worldsim/${name}.bin`))), true)
  table(process.argv[2])
} finally {
  await rm(out, { recursive: true })
}
