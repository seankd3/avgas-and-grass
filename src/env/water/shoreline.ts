import { altitude } from '../../land'
import { region, signedInland } from '../../worldsim'
import { cells, row } from '../patch'

export function hasRaisedFreshwater(x: number, z: number, size: number, spacing: number) {
  return !!region && spacing <= 32 && region.hasFreshwater(x, z, size, spacing <= 8 ? 0 : 14)
}

export function raisedFreshwaterDepth(x: number, z: number, spacing: number) {
  const depth = signedInland(x, z)
  // Suppress sub-pixel runoff as the terrain grid coarsens. A lone
  // wet vertex on a distant LOD otherwise flashes like a wide lake.
  return spacing <= 8 || depth > 1.4 ? depth : -2
}

// Use the same signed bed and raised freshwater classification as channelGeometry.
// Skirts often cross sea level on entirely dry tiles, and bank alone misses grading near airfields.
export function mixedShore(position: ArrayLike<number>, size: number) {
  if (size < 128) return false
  const wet = position[1] <= 0
  for (let i = 1; i < row * row; i++)
    if ((position[i * 3 + 1] <= 0) !== wet) return true
  if (wet) return false
  const spacing = size / cells
  if (!hasRaisedFreshwater(position[0], position[2], size, spacing)) return false
  const fresh = raisedFreshwaterDepth(position[0], position[2], spacing) > 0
  for (let i = 1; i < row * row; i++)
    if ((raisedFreshwaterDepth(position[i * 3], position[i * 3 + 2], spacing) > 0) !== fresh) return true
  return false
}

// Raised freshwater follows the sloping bed, unlike sea-level water at y = 0.
// Track all perimeter vertices so a finer tile can stitch onto a coarser
// neighbor's linear edge (and coarse depth threshold across the 128 m / 256 m
// transition) without T-junction height jumps.
export type RaisedEdgeVertex = {
  ix: number
  iz: number
  v: number
  y0: number
  d0: number
}

export function raisedWaterEdges(
  x: number,
  z: number,
  size: number,
  position: Float32Array,
  flow: Float32Array,
  lane: Float32Array,
): RaisedEdgeVertex[] | null {
  const spacing = size / cells
  if (!hasRaisedFreshwater(x, z, size, spacing)) return null
  const edges: RaisedEdgeVertex[] = []
  const count = position.length / 3
  for (let v = 0; v < count; v++) {
    if (flow[v * 4 + 3] < 0) continue
    const y = position[v * 3 + 1]
    if (y === 0 && (lane[v * 2] !== 2 || lane[v * 2 + 1] !== 0)) continue
    const ix = Math.round((position[v * 3] - x) / spacing)
    const iz = Math.round((position[v * 3 + 2] - z) / spacing)
    if (ix === 0 || ix === cells || iz === 0 || iz === cells)
      edges.push({ ix, iz, v, y0: y, d0: flow[v * 4 + 2] })
  }
  return edges.length ? edges : null
}

function edgeCoord(x: number, z: number, size: number, spacing: number, side: 0 | 1 | 2 | 3, k: number) {
  if (side === 0) return [x, z + k * spacing] as const
  if (side === 1) return [x + size, z + k * spacing] as const
  if (side === 2) return [x + k * spacing, z] as const
  return [x + k * spacing, z + size] as const
}

function coarseTouchesWater(
  x: number,
  z: number,
  size: number,
  spacing: number,
  side: 0 | 1 | 2 | 3,
  k: number,
  step: number,
  coarseSpacing: number,
  dC: number,
) {
  if (dC > 0) return true
  if (k >= step) {
    const [xp, zp] = edgeCoord(x, z, size, spacing, side, k - step)
    if (raisedFreshwaterDepth(xp, zp, coarseSpacing) > 0) return true
  }
  if (k + step <= cells) {
    const [xn, zn] = edgeCoord(x, z, size, spacing, side, k + step)
    if (raisedFreshwaterDepth(xn, zn, coarseSpacing) > 0) return true
  }
  return false
}

export function applyRaisedStitch(
  edges: RaisedEdgeVertex[],
  x: number,
  z: number,
  size: number,
  sW: number,
  sE: number,
  sN: number,
  sS: number,
  position: Float32Array,
  flow: Float32Array,
) {
  const spacing = size / cells
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i]
    const onX = e.ix === 0 || e.ix === cells
    const onZ = e.iz === 0 || e.iz === cells
    if (onX && onZ) {
      const sideX: 0 | 1 = e.ix === 0 ? 0 : 1
      const sideZ: 2 | 3 = e.iz === 0 ? 2 : 3
      const stepX = sideX === 0 ? sW : sE
      const stepZ = sideZ === 2 ? sN : sS
      const step = Math.max(stepX, stepZ)
      const coarseSpacing = spacing * step
      if (step > 1 && spacing <= 8 && coarseSpacing > 8) {
        const px = x + e.ix * spacing, pz = z + e.iz * spacing
        const dC = raisedFreshwaterDepth(px, pz, coarseSpacing)
        if (
          dC !== e.d0 &&
          ((stepX > 1 && coarseTouchesWater(x, z, size, spacing, sideX, e.iz, stepX, spacing * stepX, dC)) ||
            (stepZ > 1 && coarseTouchesWater(x, z, size, spacing, sideZ, e.ix, stepZ, spacing * stepZ, dC)))
        ) {
          position[e.v * 3 + 1] = Math.fround(Math.fround(altitude(px, pz)) + dC)
          flow[e.v * 4 + 2] = dC
          continue
        }
      }
      position[e.v * 3 + 1] = e.y0
      flow[e.v * 4 + 2] = e.d0
      continue
    }
    const side: 0 | 1 | 2 | 3 = e.ix === 0 ? 0 : e.ix === cells ? 1 : e.iz === 0 ? 2 : 3
    const k = onX ? e.iz : e.ix
    const step = side === 0 ? sW : side === 1 ? sE : side === 2 ? sN : sS
    if (step <= 1) {
      position[e.v * 3 + 1] = e.y0
      flow[e.v * 4 + 2] = e.d0
      continue
    }
    const coarseSpacing = spacing * step
    if (k % step === 0) {
      if (spacing <= 8 && coarseSpacing > 8) {
        const [px, pz] = edgeCoord(x, z, size, spacing, side, k)
        const dC = raisedFreshwaterDepth(px, pz, coarseSpacing)
        if (dC !== e.d0 && coarseTouchesWater(x, z, size, spacing, side, k, step, coarseSpacing, dC)) {
          position[e.v * 3 + 1] = Math.fround(Math.fround(altitude(px, pz)) + dC)
          flow[e.v * 4 + 2] = dC
          continue
        }
      }
      position[e.v * 3 + 1] = e.y0
      flow[e.v * 4 + 2] = e.d0
      continue
    }
    const k0 = k - (k % step)
    const k1 = k0 + step
    const [x0, z0] = edgeCoord(x, z, size, spacing, side, k0)
    const [x1, z1] = edgeCoord(x, z, size, spacing, side, k1)
    const d0 = raisedFreshwaterDepth(x0, z0, coarseSpacing)
    const d1 = raisedFreshwaterDepth(x1, z1, coarseSpacing)
    if (d0 <= 0 && d1 <= 0) {
      position[e.v * 3 + 1] = e.y0
      flow[e.v * 4 + 2] = e.d0
      continue
    }
    const y0 = Math.fround(Math.fround(altitude(x0, z0)) + d0)
    const y1 = Math.fround(Math.fround(altitude(x1, z1)) + d1)
    const u = (k - k0) / step
    position[e.v * 3 + 1] = y0 + (y1 - y0) * u
    flow[e.v * 4 + 2] = Math.fround(d0) + (Math.fround(d1) - Math.fround(d0)) * u
  }
}

// Cell pitch is size/16. Bound its apparent width by extending the normal
// split range, with a single extra level at the narrow meltwater forks.
export const shoreRange = 1.7

export function refineShore(size: number, distance: number, height: number, split: boolean, fork: boolean) {
  const range = fork && size === 128 ? 1250 : size * shoreRange
  return size >= 128 && Math.max(distance, height * .5) < range * (split ? 1.14 : 1)
}
