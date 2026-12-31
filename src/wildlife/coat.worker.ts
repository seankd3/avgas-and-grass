import { packPart } from '../render/geometry'
import type { Part } from '../render/geometry'
import { flying, type Mammal } from './behavior'
import { designs } from './designs'
import { silhouette } from './distance'
import { type Bird, fowl, perched, plumage } from './flight'
import { unpack } from './pack'
import { comb, type Mesh } from './sculpt'

export type Grown = { species: Mammal; level: number; mesh: Mesh }
const send = (grown: Grown) => self.postMessage(grown, { transfer: Object.values(grown.mesh).flatMap((a) => (ArrayBuffer.isView(a) ? [a.buffer] : [])) })

// Birds are quick to build. The mammals were sculpted beforehand.
/** A bird in one of the ways it is seen: in the air near and far off, or down with its head up or feeding. */
export type Feathered = { bird: Bird; pose: 'near' | 'far' | 'up' | 'down'; shape: Part; motion: Float32Array }
function hatch(bird: Bird, pose: Feathered['pose'], { g, motion }: ReturnType<typeof plumage>) {
  const transfer: Transferable[] = [motion.buffer], shape = packPart(g, transfer)
  self.postMessage({ bird, pose, shape, motion } satisfies Feathered, { transfer })
}
for (const bird of [...flying, ...fowl]) hatch(bird, 'far', silhouette(bird))
for (const bird of fowl) for (const pose of ['up', 'down'] as const) hatch(bird, pose, perched(bird, pose === 'down'))
for (const bird of [...flying, ...fowl]) hatch(bird, 'near', plumage(bird))

const close = new Map<Mammal, Mesh>()
const ready = (async () => {
  const response = await fetch('/wildlife/animals.bin')
  if (!response.ok || !response.body) throw Error('Missing animals')
  const all = new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  for (const { name: species, level, mesh } of unpack<Mammal>(all)) {
    if (level) send({ species, level, mesh })
    else close.set(species, mesh)
  }
})()

/** One is near enough to see its hair. */
self.onmessage = async ({ data: species }: MessageEvent<Mammal>) => {
  await ready
  const mesh = close.get(species)
  if (!mesh) return
  close.delete(species)
  send({ species, level: 0, mesh: comb(mesh, designs[species].hair) })
}
