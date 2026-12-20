import type * as T from 'three'
import { altitude, worldReady } from '../land'
import { crestIndices } from './alpine/crest'
import { groundBatch } from './groundBatch'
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
export type FinishedTile = { id: number; shoreline?: boolean; land?: Packed; water?: Packed; brush?: Packed | null; crowns?: ReturnType<typeof tileGroves> }

export type TileRequest = { id: number; x: number; z: number; size: number } & (
  | { detail: 'brush' | 'crowns' }
  | { detail?: never; brush: boolean; crowns: boolean }
)

function packBrush(x: number, z: number, size: number, transfer: Transferable[]) {
  const geometry = groundBatch(x, z, size)
  return geometry ? pack(geometry, transfer, { bounds: true, index: geometry.index!.array }) : null
}

self.onmessage = async ({ data }: MessageEvent<TileRequest>) => {
  if (worldReady) await worldReady
  const { id, x, z, size } = data
  const transfer: Transferable[] = []
  if (data.detail) {
    if (data.detail === 'crowns') {
      const crowns = tileGroves(x, z)
      self.postMessage({ id, crowns }, { transfer: [crowns.roots.buffer, crowns.trees.buffer] })
    } else {
      self.postMessage({ id, brush: packBrush(x, z, size, transfer) }, { transfer })
    }
    return
  }
  const tile = terrainPatch(x, z, size)
  const water = channelGeometry(tile, altitude)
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
    shoreline: !!water && mixedShore(tile.getAttribute('position').array, size),
    land: pack(tile, transfer, { index: flipped ?? null }),
    water: water ? pack(water, transfer, { bounds: true }) : undefined,
  }
  if (data.brush) result.brush = packBrush(x, z, size, transfer)
  if (data.crowns && size === 2048 && !exteriorTile(x, z, size)) {
    result.crowns = tileGroves(x, z)
    transfer.push(result.crowns.roots.buffer, result.crowns.trees.buffer)
  }
  self.postMessage(result, { transfer })
}
