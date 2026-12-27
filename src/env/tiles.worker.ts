import type * as T from 'three'
import { altitude, worldReady } from '../land'
import { trailsReady } from '../wildlife/trails'
import { crestIndices } from './alpine/crest'
import { groundBatch } from './groundBatch'
import { serve } from './lanes'
import { terrainPatch, exteriorTile } from './perimeter'
import { tileGroves } from './treeline'
import { mixedShore } from './water/shoreline'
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
export type FinishedTile = { id: number; failed?: boolean; shoreline?: boolean; land?: Packed; water?: Packed; brush?: Packed | null; crowns?: ReturnType<typeof tileGroves> }

type TileRequest = { id: number; x: number; z: number; size: number; brush?: boolean; crowns?: boolean; crownsOnly?: boolean; brushOnly?: boolean }
serve(async ({ x, z, size, brush, crowns, crownsOnly, brushOnly }: TileRequest) => {
  if (worldReady) await Promise.all([worldReady, trailsReady])
  if (crownsOnly) {
    const generated = tileGroves(x, z)
    return { result: { crowns: generated }, transfer: [generated.roots.buffer, generated.trees.buffer] }
  }
  if (brushOnly) {
    const transfer: Transferable[] = [], geometry = groundBatch(x, z, size)
    return { result: { brush: geometry ? pack(geometry, transfer) : null }, transfer }
  }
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
  const result: Omit<FinishedTile, 'id'> = {
    shoreline: !!water && mixedShore(tile.getAttribute('position').array, size),
    land: pack(tile, transfer, { index: flipped ?? null }),
    water: water ? pack(water, transfer, { bounds: true }) : undefined,
  }
  if (brush) {
    const geometry = groundBatch(x, z, size)
    result.brush = geometry ? pack(geometry, transfer) : null
  }
  if (crowns && size === 2048 && !exteriorTile(x, z, size)) {
    result.crowns = tileGroves(x, z)
    transfer.push(result.crowns.roots.buffer, result.crowns.trees.buffer)
  }
  return { result, transfer }
})
