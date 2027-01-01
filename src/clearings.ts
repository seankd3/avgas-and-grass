import { noise, smooth } from './noise'
import harbors from './places/harbors.json'
import survey from './survey.json'
import { towns } from './worldsim'
import type { Point } from './places/solid'
import type { Village } from './places/village'

/** One street of a town, laid out by tools/alaska/towns.ts and shipped with the land. */
export type Street = Omit<Village, 'road'> & {
  road: Point[]
  /** What stands in the way of a walker or a wing: x, y, z, width, height, depth, and the heading of a turned one. */
  solids: number[][]
}
export type Town = Point & { name: string; kind: string; people: number; streets: Street[] }

type Shape = { outline?: readonly Point[]; a?: Point; b?: Point; half: number }
const cell = 32, reach = 24

/** Distance to an outline, negative inside it. Outlines are convex. */
export function around(outline: readonly Point[], x: number, z: number) {
  let near = Infinity, turn = 0, inside = true
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length]
    near = Math.min(near, along(a, b, x, z))
    const side = Math.sign((b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x))
    if (side && turn && side !== turn) inside = false
    turn ||= side
  }
  return inside ? -near : near
}
function along(a: Point, b: Point, x: number, z: number) {
  const dx = b.x - a.x, dz = b.z - a.z
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(a.x + dx * t - x, a.z + dz * t - z)
}

// The street keeps clear ground to the front of its lots, a walk to its edge.
const verge = 4.8
export function clearOf(streets: readonly (Pick<Street, 'road' | 'lots'> & { walks: readonly { nodes: readonly Point[]; width: number }[] })[], yards: readonly (readonly Point[])[] = []) {
  const grid = new Map<number, Shape[]>()
  const key = (i: number, j: number) => i * 65536 + j
  const add = (shape: Shape) => {
    const points = shape.outline ?? [shape.a!, shape.b!], pad = reach + shape.half
    const xs = points.map(p => p.x), zs = points.map(p => p.z)
    for (let i = Math.floor((Math.min(...xs) - pad) / cell); i <= Math.floor((Math.max(...xs) + pad) / cell); i++)
      for (let j = Math.floor((Math.min(...zs) - pad) / cell); j <= Math.floor((Math.max(...zs) + pad) / cell); j++) {
        const id = key(i, j)
        if (!grid.has(id)) grid.set(id, [])
        grid.get(id)!.push(shape)
      }
  }
  const line = (points: readonly Point[], half: number) => {
    for (let i = 1; i < points.length; i++) add({ a: points[i - 1], b: points[i], half })
  }
  for (const { road, lots, walks } of streets) {
    line(road, verge)
    for (const w of walks) line(w.nodes, w.width / 2 + 0.6)
    for (const l of lots) add({ outline: l.outline, half: 0 })
  }
  for (const outline of yards) add({ outline, half: 0 })
  return (x: number, z: number) => {
    let gap = Infinity
    for (const s of grid.get(key(Math.floor(x / cell), Math.floor(z / cell))) ?? [])
      gap = Math.min(gap, s.outline ? around(s.outline, x, z) : along(s.a!, s.b!, x, z) - s.half)
    return gap < reach ? gap : Infinity
  }
}

type Field = { type: string; x: number; z: number; degrees: number; length: number; width: number }
/** Gravel beside a strip where airplanes stand. Metres are across the strip from its middle, and along it. */
export type Pad = { side: number; inner: number; outer: number; road: number; way: number; planes: number }
// A road ends at the edge of its strip. The airplanes stand beside it, toward the middle of the field.
const roads = survey.roads.map(([x, z]) => ({ x, z }))
const crowds: Record<string, number> = { port: 4, 'river town': 3, 'arctic village': 3, 'gold camp': 1 }
export function padOf(s: Field): Pad | undefined {
  const inner = s.width / 2 + 3, outer = inner + 32
  if (s.type === 'village') return { side: 1, inner, outer, road: -14, way: -1, planes: 3 }
  const planes = crowds[s.type]
  if (!planes) return
  const a = (s.degrees * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a)
  for (const p of roads) {
    const u = (p.x - s.x) * cos + (p.z - s.z) * sin, v = (p.z - s.z) * cos - (p.x - s.x) * sin
    if (Math.abs(u) < s.width / 2 + 9 && Math.abs(v) < s.length / 2) return { side: Math.sign(u), inner, outer, road: v, way: v > 0 ? -1 : 1, planes }
  }
  return { side: 1, inner, outer, road: -14, way: -1, planes }
}
/** How far a pad runs along its strip, from its road to the end of the row. */
export const padEnds = ({ road, way, planes }: Pad) => [road - way * 6, road + way * (28 + 13.2 * planes)]

/** A plot of bare ground: middle, then size, in the frame of its strip. */
type Plot = readonly [number, number, number, number]
const corners = ([u, v, w, d]: Plot) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({ x: u + (i * w) / 2, z: v + (j * d) / 2 }))
/** Ground that wheels keep bare at a field, in its frame: the airplane park, and the yard of a mine. */
export function drivenPlots(s: Field) {
  const pad = padOf(s), plots: Plot[] = s.type === 'mine' ? [[-39, -3, 46, 106]] : []
  if (pad) {
    const [from, to] = padEnds(pad)
    plots.push([pad.side * (pad.inner + pad.outer - 4) / 2, (from + to) / 2, pad.outer - pad.inner + 8, Math.abs(to - from)])
  }
  return plots.map(corners)
}
/** Metres that wheels have strayed out past the edge of such a plot, here more and there less. */
export const strayed = (x: number, z: number) => 11 * smooth(0.15, 0.9, 0.7 * noise(x / 19, z / 19) + 0.3 * noise(x / 6.1, z / 6.1))

/** Ground trodden bare about each hand-laid camp. */
const trodden: Record<string, readonly Plot[]> = {
  outpost: [[-28, -3, 9, 11]],
  village: [
    [-40, 0, 5.5, 218], ...Array.from({ length: 10 }, (_, i) => [-48.5, i * 21 - 97, 16, 14.5] as const),
    [-29.5, 0, 17, 20], [-29.5, -29, 17, 17], [-29.5, -68, 18, 28], [-29.5, 63, 18, 13], [-28, 13.5, 15, 13],
  ],
  lodge: [[-34, 0, 21, 28], ...[-36, -21, 21, 36].map(v => [Math.abs(v) > 30 ? -40 : -34, v, 14, 11] as const), [-26, 0, 5, 76]],
  homestead: [[-34, 1, 19, 38]],
}
/** The corners of every trodden yard, or of every plot that wheels keep bare. */
export function yards(driven: boolean): Point[][] {
  return ([...survey.strips, ...survey.outposts] as Field[]).flatMap(s => {
    const a = (s.degrees * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a)
    return (driven ? drivenPlots(s) : (trodden[s.type] ?? []).map(corners))
      .map(plot => plot.map(({ x, z }) => ({ x: s.x + x * cos - z * sin, z: s.z + x * sin + z * cos })))
  })
}

/** The road and the trodden yard of each harbour. Its frame is that of places/village/harbor.ts. */
const waterfronts = harbors.map(({ x, z, heading, road }) => {
  const cos = Math.cos(heading), sin = Math.sin(heading)
  return {
    road: Array.from({ length: road.length / 2 }, (_, i) => ({ x: road[2 * i], z: road[2 * i + 1] })),
    yard: [[-45, -51], [-15, -51], [-6, -36], [-6, 38], [-13, 51], [-45, 51]].map(([u, v]) => ({ x: x + u * cos - v * sin, z: z + u * sin + v * cos })),
  }
})

/** Whoever built a bridge felled what stood about it and about the ramps at its ends. */
const spans = survey.bridges.map(({ x, z, span, half, heading }) => ({
  nodes: [-1, 1].map(k => ({ x: x - k * (span / 2 + 14) * Math.sin(heading), z: z + k * (span / 2 + 14) * Math.cos(heading) })), width: 2 * half + 7,
}))

let known: readonly Town[] | undefined, gap: (x: number, z: number) => number, bare: (x: number, z: number) => number, driven: (x: number, z: number) => number
/** Metres from ground a town has cleared, negative on it. Infinite beyond 24 m. */
export function townGap(x: number, z: number) {
  if (!towns.length) return Infinity
  if (known !== towns) {
    known = towns
    gap = clearOf(towns.flatMap(t => t.streets))
    bare = clearOf([...waterfronts.map(h => ({ road: h.road, lots: [], walks: [] })), { road: [], lots: [], walks: spans }], [...yards(false), ...waterfronts.map(h => h.yard)])
    driven = clearOf([], yards(true))
  }
  const plot = driven(x, z), yard = Math.min(bare(x, z), plot === Infinity ? plot : plot - strayed(x, z))
  // Grass creeps in over the edge of a yard here and there, and boots wear it back elsewhere.
  return Math.min(gap(x, z), yard === Infinity ? yard : yard + 3 * (noise(x / 2.7, z / 2.7) - 0.5))
}
