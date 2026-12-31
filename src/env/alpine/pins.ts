import { cells, count, edgeNodes, row } from '../patch'

// Two tiles that meet at different detail share an edge but not its points. Each fine edge is laid
// along the coarse one beside it, so the land has no gap to look into and no skirt stands in the open.

export type Placed = { x: number; z: number; size: number }
/** The mesh of a tile: its points, and the way the land faces at each. */
export type Mesh = { position: ArrayLike<number>; normal: ArrayLike<number> }
export type Beside = Mesh & Placed & {
  /** As fine as this tile. Neither edge is the truer, so both go halfway. */
  equal: boolean
}
/** The step across each side, west, east, north and south. */
export const sides = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const

const place = new Float64Array(3), facing = new Float64Array(3)
/**
 * Lays the edges of a tile on those beside it, one or none to a side in the order of `sides`.
 * `own` is the tile as it was made. Writes the outcome to `out`, with how far any point fell,
 * and returns the longest move.
 */
export function pin(at: Placed, own: Mesh, beside: readonly (Beside | undefined)[], out: { position: Float32Array; normal: Float32Array; drop?: number }) {
  out.position.set(own.position)
  out.normal.set(own.normal)
  let most = 0, drop = 0
  const step = at.size / cells
  for (let side = 0; side < 4; side++) {
    const other = beside[side]
    if (!other) continue
    const [ax] = sides[side], far = ax ? ax > 0 : sides[side][1] > 0
    const pitch = other.size / cells, from = ax ? (at.z - other.z) / pitch : (at.x - other.x) / pitch
    // Along a side as fine as its own the corners belong to all four tiles that meet there.
    for (let k = other.equal ? 1 : 0; k <= cells - (other.equal ? 1 : 0); k++) {
      const node = ax ? k * row + (far ? cells : 0) : (far ? cells : 0) * row + k
      const f = Math.max(0, Math.min(cells, from + (k * step) / pitch)), a = Math.min(cells - 1, Math.floor(f)), t = f - a
      const node0 = ax ? a * row + (far ? 0 : cells) : (far ? 0 : cells) * row + a, node1 = node0 + (ax ? row : 1)
      let length = 0
      for (let c = 0; c < 3; c++) {
        place[c] = other.position[3 * node0 + c] * (1 - t) + other.position[3 * node1 + c] * t
        facing[c] = other.normal[3 * node0 + c] * (1 - t) + other.normal[3 * node1 + c] * t
        if (other.equal) {
          place[c] = (place[c] + own.position[3 * node + c]) / 2
          facing[c] += own.normal[3 * node + c]
        }
        length += facing[c] ** 2
      }
      length = Math.sqrt(length) || 1
      drop = Math.max(drop, own.position[3 * node + 1] - place[1])
      for (let c = 0; c < 3; c++) {
        most = Math.max(most, Math.abs(place[c] - own.position[3 * node + c]))
        out.position[3 * node + c] = place[c]
        out.normal[3 * node + c] = facing[c] / length
      }
    }
  }
  out.drop = drop
  // The skirt still hangs as far below its edge as it did.
  for (let k = row * row; k < count; k++) {
    const node = edgeNodes[k - row * row]
    for (let c = 0; c < 3; c++) {
      out.position[3 * k + c] = own.position[3 * k + c] + out.position[3 * node + c] - own.position[3 * node + c]
      out.normal[3 * k + c] = out.normal[3 * node + c]
    }
  }
  return most
}
