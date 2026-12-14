import type * as T from 'three'
import { altitude, worldReady } from '../land'
import { groundBatch } from './groundBatch'
import { terrainPatch, exteriorTile } from './perimeter'
import { distantRoots } from './treeline'
import { channelGeometry } from './water/channel'

function pack(g: T.BufferGeometry, transfer: Transferable[]) {
  g.computeBoundingSphere()
  const { center, radius } = g.boundingSphere!
  // Each terrain patch references the same index lattice. Never detach it.
  const index = g.index!.array.slice()
  transfer.push(index.buffer)
  const attributes = Object.entries(g.attributes).map(([name, a]) => {
    transfer.push(a.array.buffer)
    return [name, a.array, a.itemSize] as const
  })
  return { index, attributes, center: center.toArray(), radius }
}
export type Packed = ReturnType<typeof pack>
export type FinishedTile = { id: number; land: Packed; water?: Packed; brush?: Packed | null; crowns?: ReturnType<typeof distantRoots> }

self.onmessage = async ({ data: { id, x, z, size, brush } }) => {
  if (worldReady) await worldReady
  const tile = terrainPatch(x, z, size)
  const water = channelGeometry(tile, altitude)
  const transfer: Transferable[] = []
  const result: FinishedTile = {
    id, land: pack(tile, transfer), water: water && pack(water, transfer),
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
