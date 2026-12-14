import type * as T from 'three'
import { altitude, worldReady } from '../land'
import { crestIndices } from './alpine/crest'
import { groundBatch } from './groundBatch'
import { terrainPatch, exteriorTile } from './perimeter'
import { distantRoots } from './treeline'
import { channelGeometry } from './water/channel'

function pack(
  g: T.BufferGeometry,
  transfer: Transferable[],
  options: { bounds?: boolean; index?: T.TypedArray | null } = {},
) {
  let center: number[] | undefined
  let radius = 0
  if (options.bounds) {
    g.computeBoundingSphere()
    center = g.boundingSphere!.center.toArray()
    radius = g.boundingSphere!.radius
  }
  let index: T.TypedArray | undefined
  if (options.index !== null) {
    index = options.index ?? (g.index!.array.slice() as T.TypedArray)
    transfer.push(index.buffer)
  }
  const attributes = Object.entries(g.attributes).map(([name, a]) => {
    transfer.push(a.array.buffer)
    return [name, a.array, a.itemSize] as const
  })
  return { index, attributes, center, radius }
}
export type Packed = ReturnType<typeof pack>
export type FinishedTile = { id: number; land: Packed; water?: Packed; brush?: Packed | null; crowns?: ReturnType<typeof distantRoots> }

self.onmessage = async ({ data: { id, x, z, size, brush } }) => {
  if (worldReady) await worldReady
  const tile = terrainPatch(x, z, size)
  const water = channelGeometry(tile, altitude)
  const transfer: Transferable[] = []
  // Flip crest diagonals in the worker and transfer the index buffer only when
  // modified; unmodified tiles share patchIndices on the main thread.
  const flipped =
    size <= 1024
      ? crestIndices(
          tile.getAttribute('position').array as Float32Array,
          tile.getAttribute('airfield').array as Float32Array,
          tile.getIndex()!.array as Uint16Array,
          size,
        )
      : null
  const result: FinishedTile = {
    id,
    land: pack(tile, transfer, { index: flipped ?? null }),
    water: water ? pack(water, transfer, { bounds: true }) : undefined,
  }
  if (brush) {
    const geometry = groundBatch(x, z, size)
    result.brush = geometry ? pack(geometry, transfer) : null
  }
  if (size === 1024 && !exteriorTile(x, z, size)) {
    result.crowns = distantRoots(x, z)
    transfer.push(result.crowns.roots.buffer, result.crowns.trees.buffer)
  }
  self.postMessage(result, { transfer })
}
