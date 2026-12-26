import { region } from './worldsim'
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
function around(outline: readonly Point[], x: number, z: number) {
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
export function clearOf(streets: readonly Street[]) {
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
  return (x: number, z: number) => {
    let gap = Infinity
    for (const s of grid.get(key(Math.floor(x / cell), Math.floor(z / cell))) ?? [])
      gap = Math.min(gap, s.outline ? around(s.outline, x, z) : along(s.a!, s.b!, x, z) - s.half)
    return gap < reach ? gap : Infinity
  }
}

let known: readonly Town[] | undefined, gap: (x: number, z: number) => number
/** Metres from ground a town has cleared, negative on it. Infinite beyond 24 m. */
export function townGap(x: number, z: number) {
  const towns = region?.towns
  if (!towns?.length) return Infinity
  if (known !== towns) {
    known = towns
    gap = clearOf(towns.flatMap(t => t.streets))
  }
  return gap(x, z)
}
