import { altitude, falls } from '../../land'
import { chartHasLake, freshwaterKind, hasFreshwater, landAt, shoreCover, shoreGap, signedInland, surveyStep, surveyWidth } from '../../worldsim'
import { cells, row } from '../patch'

export function hasRaisedFreshwater(x: number, z: number, size: number, spacing: number) {
  return spacing <= 32 ? hasFreshwater(x, z, size, spacing <= 8 ? 0 : 14) : chartHasLake(x, z, size)
}
/** Metres between the points of the coarsest tile. */
const coarsest = 256
/** Spacings of coarser neighbours that can still carry water. */
export const wetSteps = (spacing: number) => coarsest / spacing

/**
 * The fresh water of a place, or on dry ground the one a triangle from there can
 * reach, so that ice and level carry through to the shore. The same for tiles of
 * every size, which share their corners.
 */
export function waterBeside(x: number, z: number) {
  const here = freshwaterKind(x, z)
  if (here || !hasFreshwater(x - 16, z - 16, 32)) return here
  let found: ReturnType<typeof freshwaterKind>
  for (const r of [8, 16]) for (let j = -r; j <= r; j += r) for (let i = -r; i <= r; i += r) {
    const kind = freshwaterKind(x + i, z + j)
    if (kind === 'stream') return
    found ??= kind
  }
  return found
}

export function raisedFreshwaterDepth(x: number, z: number, spacing: number) {
  let depth = signedInland(x, z)
  // Beside a shallow lake a dry corner would pull the sheet under the bed long
  // before the shore. Hold it at the ground. The shader cuts the sheet there.
  if (depth < 0 && landAt(x, z) && waterBeside(x, z) === 'lake') depth = Math.max(depth, -0.002)
  if (spacing <= 8) return depth
  // The shore still shows in cells of 16 m, and the shader cuts the sheet along it.
  if (spacing <= 16 && landAt(x, z)) return freshwaterKind(x, z) === 'stream' ? Math.min(depth, -0.05) : depth
  // From farther off only lakes are sheets of water, and only their open parts.
  // Rivers narrower than these cells would break up. The ground wears their colour.
  // A thread of stream that the survey lays through a lake belongs to it.
  if (depth <= 0.3 || running(x, z) > 0.5) return -2
  // Coarse cells cannot follow a shore. Hold the sheet back from it by a
  // cell and leave the shallows to the ground, which draws them to the metre.
  // Ending just under the bed lets the sheet fade across the whole last cell.
  const near = landAt(x, z), d = (near ? 1 : 0.3) * spacing
  return signedInland(x - d, z) > 0 && signedInland(x + d, z) > 0 && signedInland(x, z - d) > 0 && signedInland(x, z + d) > 0 ? depth : near ? -0.05 : -2
}

const flowing = (code: number) => +(code > 0 && code < 255)

/**
 * The height at which a stream stands about a place, from the wet nodes alone.
 * Undefined where none is near.
 */
function streamTop(x: number, z: number) {
  const data = landAt(x, z)
  if (!data || freshwaterKind(x, z) !== 'stream') return
  const u = (x - data.left) / surveyStep, v = (z - data.top) / surveyStep
  const a = Math.min(surveyWidth - 2, Math.floor(u)), b = Math.min(surveyWidth - 2, Math.floor(v))
  let sum = 0, all = 0
  const add = (col: number, row: number, heft: number) => {
    const i = row * surveyWidth + col
    if (col < 0 || row < 0 || col >= surveyWidth || row >= surveyWidth || !flowing(data.water[i])) return
    sum += heft * data.head[i]
    all += heft
  }
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) add(a + i, b + j, (1 - Math.abs(u - a - i)) * (1 - Math.abs(v - b - j)))
  if (all < 0.02) {
    // On a dry node itself. Go by the water around it.
    const col = Math.round(u), row = Math.round(v)
    sum = all = 0
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) add(col + i, row + j, i && j ? 0.5 : 1)
  }
  return all ? 0.1 * sum / all : undefined
}

/** Under a waterfall only the falling sheet draws water (cascades.ts). The pool stays level up to the rock behind it. */
function poolTop(x: number, z: number) {
  for (const f of falls) {
    const dx = x - f.lip.x, dz = z - f.lip.z
    if (Math.abs(dx) + Math.abs(dz) > 120) continue
    const c = Math.cos(f.heading), s = Math.sin(f.heading), out = dz * c - dx * s
    if (out > -1.5 && out < f.reach + 12 && Math.abs(dx * c + dz * s) < f.width / 2 + 14 + 0.12 * f.rise) return f.y + 0.2
  }
  return Infinity
}

/**
 * Where the water stands over ground of a height, and how deep it is there. Rock that rises
 * out of a stream stands dry: the water keeps its level and ends on it, and never climbs it.
 */
export function waterOver(x: number, z: number, ground: number, depth: number): [top: number, depth: number] {
  const nodes = streamTop(x, z)
  // Down on the beach the sand is laid over the bed of the survey, and the stream runs over the sand.
  const level = Math.min(poolTop(x, z), nodes === undefined ? Infinity : Math.max(nodes, 0.05 + depth))
  return ground + depth <= level ? [ground + depth, depth] : [level, level - ground]
}

/**
 * How far inside its bank a place lies, in the smoothed cover of wet nodes that
 * signedInland cuts the shore from: above 0 on fresh water, below on land. Unlike
 * a depth it runs evenly through the shore, so that a triangle whose corners stand
 * on both sides still knows where between them the water ends.
 */
export function insideBank(x: number, z: number) {
  const data = landAt(x, z)
  if (!data) return 1
  const u = (x - data.left) / surveyStep, v = (z - data.top) / surveyStep
  const a = Math.floor(u), b = Math.floor(v)
  if (a < 1 || b < 1 || a > surveyWidth - 3 || b > surveyWidth - 3) return 1
  const share = (t: number, k: number) => {
    const d = Math.abs(t - k)
    return d < 1 ? (4 - 6 * d * d + 3 * d ** 3) / 6 : d < 2 ? (2 - d) ** 3 / 6 : 0
  }
  let cover = 0
  for (let j = -1; j <= 2; j++) for (let i = -1; i <= 2; i++) {
    const code = data.water[(b + j) * surveyWidth + a + i]
    if (code > 0 && code < 255) cover += share(u - a, i) * share(v - b, j)
  }
  return cover - shoreCover(x, z)
}

/**
 * How much of the water about a place runs, from 0 on a lake to 1 on a stream.
 * The survey lays threads of stream through still reaches, a node wide, and
 * drawn as they stand they would stripe the water.
 */
export function running(x: number, z: number) {
  let streams = 0, all = 0
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
    const kind = freshwaterKind(x + 14 * i, z + 14 * j)
    if (!kind) continue
    const near = 9 - i * i - j * j
    all += near
    if (kind === 'stream') streams += near
  }
  return all ? streams / all : 0
}

/** Width of the strip of wet stones and sand drawn beside fresh water. */
export const bankWidth = 9
/** Metres to fresh water on dry ground, for the vertices of that strip. */
export const bankGap = (x: number, z: number) => shoreGap(x, z) ?? 99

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
  t0: number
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
    if (y === 0 && lane[v * 2] < 999.5) continue
    const ix = Math.round((position[v * 3] - x) / spacing)
    const iz = Math.round((position[v * 3 + 2] - z) / spacing)
    if (ix === 0 || ix === cells || iz === 0 || iz === cells)
      edges.push({ ix, iz, v, y0: y, d0: flow[v * 4 + 2], t0: lane[v * 2] })
  }
  return edges.length ? edges : null
}

function edgeCoord(x: number, z: number, size: number, spacing: number, side: 0 | 1 | 2 | 3, k: number) {
  if (side === 0) return [x, z + k * spacing] as const
  if (side === 1) return [x + size, z + k * spacing] as const
  if (side === 2) return [x + k * spacing, z] as const
  return [x + k * spacing, z + size] as const
}

function coarseTouchesWater(px: number, pz: number, side: 0 | 1 | 2 | 3 | 4, coarseSpacing: number, dC: number) {
  if (dC > 0) return true
  if (side === 4) {
    return (
      raisedFreshwaterDepth(px - coarseSpacing, pz, coarseSpacing) > 0 ||
      raisedFreshwaterDepth(px + coarseSpacing, pz, coarseSpacing) > 0 ||
      raisedFreshwaterDepth(px, pz - coarseSpacing, coarseSpacing) > 0 ||
      raisedFreshwaterDepth(px, pz + coarseSpacing, coarseSpacing) > 0
    )
  }
  const dx = side >= 2 ? coarseSpacing : 0
  const dz = side < 2 ? coarseSpacing : 0
  return (
    raisedFreshwaterDepth(px - dx, pz - dz, coarseSpacing) > 0 ||
    raisedFreshwaterDepth(px + dx, pz + dz, coarseSpacing) > 0
  )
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
  lane: Float32Array,
  cNW = Math.max(sW, sN),
  cNE = Math.max(sE, sN),
  cSW = Math.max(sW, sS),
  cSE = Math.max(sE, sS),
) {
  const spacing = size / cells
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i]
    const onX = e.ix === 0 || e.ix === cells
    const onZ = e.iz === 0 || e.iz === cells
    if (onX && onZ) {
      const step =
        e.ix === 0 ? (e.iz === 0 ? cNW : cSW) : e.iz === 0 ? cNE : cSE
      const coarseSpacing = spacing * step
      if (step > 1 && spacing <= 8 && coarseSpacing > 8) {
        const px = x + e.ix * spacing, pz = z + e.iz * spacing
        const dC = raisedFreshwaterDepth(px, pz, coarseSpacing)
        if (dC !== e.d0 && coarseTouchesWater(px, pz, 4, coarseSpacing, dC)) {
          ;[position[e.v * 3 + 1], flow[e.v * 4 + 2]] = waterOver(px, pz, Math.fround(altitude(px, pz)), dC)
          lane[e.v * 2] = e.t0
          continue
        }
      }
      position[e.v * 3 + 1] = e.y0
      flow[e.v * 4 + 2] = e.d0
      lane[e.v * 2] = e.t0
      continue
    }
    const side: 0 | 1 | 2 | 3 = e.ix === 0 ? 0 : e.ix === cells ? 1 : e.iz === 0 ? 2 : 3
    const k = onX ? e.iz : e.ix
    const step = side === 0 ? sW : side === 1 ? sE : side === 2 ? sN : sS
    if (step <= 1) {
      position[e.v * 3 + 1] = e.y0
      flow[e.v * 4 + 2] = e.d0
      lane[e.v * 2] = e.t0
      continue
    }
    const coarseSpacing = spacing * step
    if (k % step === 0) {
      if (spacing <= 8 && coarseSpacing > 8) {
        const [px, pz] = edgeCoord(x, z, size, spacing, side, k)
        const dC = raisedFreshwaterDepth(px, pz, coarseSpacing)
        if (dC !== e.d0 && coarseTouchesWater(px, pz, side, coarseSpacing, dC)) {
          ;[position[e.v * 3 + 1], flow[e.v * 4 + 2]] = waterOver(px, pz, Math.fround(altitude(px, pz)), dC)
          lane[e.v * 2] = e.t0
          continue
        }
      }
      position[e.v * 3 + 1] = e.y0
      flow[e.v * 4 + 2] = e.d0
      lane[e.v * 2] = e.t0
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
      lane[e.v * 2] = e.t0
      continue
    }
    const [y0, s0] = waterOver(x0, z0, Math.fround(altitude(x0, z0)), d0).map(Math.fround)
    const [y1, s1] = waterOver(x1, z1, Math.fround(altitude(x1, z1)), d1).map(Math.fround)
    const t0 = Math.fround(1000 + running(x0, z0))
    const t1 = Math.fround(1000 + running(x1, z1))
    const u = (k - k0) / step
    position[e.v * 3 + 1] = y0 + (y1 - y0) * u
    flow[e.v * 4 + 2] = s0 + (s1 - s0) * u
    lane[e.v * 2] = t0 + (t1 - t0) * u
  }
}

// Cell pitch is size/16. Bound its apparent width by extending the normal
// split range, with a single extra level at the narrow meltwater forks.
export const shoreRange = 1.7

export function refineShore(size: number, distance: number, height: number, split: boolean) {
  const range = size * shoreRange
  return size >= 128 && Math.max(distance, height * .5) < range * (split ? 1.14 : 1)
}
