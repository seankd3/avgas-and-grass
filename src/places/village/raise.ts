import * as T from 'three'
import type { Street } from '../../clearings'
import { localPoint } from '../../land'
import type { Flue } from '../buildings'
import { Yard, type Pieces } from '../yard'
import { buoy, gillnetter, skiff } from './boats'
import { buildLot, services } from './build'
import { wornGround } from './dressing'
import { buildHarbor, type Harbor } from './harbor'
import { buildFence, buildPoles, buildWalk } from './ground'
import { Path } from './path'
import type { Land } from './site'
import type { Village } from './plan'
import type { Solid } from '../solid'

/** The ground under a street, sampled on a square lattice. */
export type Patch = { x: number; z: number; cell: number; side: number; heights: Float32Array }
/** A boat at its mooring: its height is the water's. */
export type Afloat = { x: number; y: number; z: number; heading: number; seed: number; kind: 'gillnetter' | 'skiff'; tied?: boolean }
export type Order = { id: number; street: Street; patch: Patch; afloat?: Afloat[]; harbor?: Harbor }
type Bare = { attributes: Record<string, { array: T.TypedArray; size: number; normalized: boolean }>; index?: Uint16Array | Uint32Array }
type Packed = { boxes?: Pieces['boxes']; merged?: Bare; panes?: Bare }
/** Joinery of a few neighbouring lots, drawn only near them. */
export type Cluster = { x: number; z: number; radius: number; pieces: Packed }
export type Raised = { id: number; shell: Packed; marks?: Bare; pools?: Bare; clusters: Cluster[]; loose: Solid[]; smoke: Flue[]; buffers: ArrayBuffer[] }

/** Lots lie on even ground. A harbour steps down to its beach, and what is laid on it must follow. */
const patchCell = 2.5, beachCell = 1
const spot = (...at: number[]) => at.map(n => Math.round(n * 20)).join()
export function patchOf({ center, radius, harbor }: Street & { harbor?: Harbor }): Patch {
  const cell = harbor ? beachCell : patchCell, side = Math.ceil(2 * (radius + 12) / cell) + 1
  const reach = (side - 1) * cell / 2
  return { x: center.x - reach, z: center.z - reach, cell, side, heights: new Float32Array(side * side) }
}
export function landOn({ x, z, cell, side, heights }: Patch): Land {
  return {
    ground(px, pz) {
      const u = Math.max(0, Math.min(side - 1.001, (px - x) / cell)), v = Math.max(0, Math.min(side - 1.001, (pz - z) / cell))
      const a = Math.floor(u), b = Math.floor(v), s = u - a, t = v - b, i = b * side + a
      return (heights[i] * (1 - s) + heights[i + 1] * s) * (1 - t) + (heights[i + side] * (1 - s) + heights[i + side + 1] * s) * t
    },
    // Only the planner asks, and the plan is made.
    wet: () => false,
  }
}

/** Build a street's meshes from its plan. Everything is authored about the street's centre. */
export function raise({ id, street, patch, afloat = [], harbor }: Order): Raised {
  const land = landOn(patch), { center } = street, buffers: ArrayBuffer[] = []
  const village: Village = { ...street, road: new Path(street.road) }
  const frame = { x: center.x, y: land.ground(center.x, center.z), z: center.z, cos: 1, sin: 0, type: 'village', width: 0, length: 0 }
  const shell = new Yard(frame, []), smoke: Flue[] = []
  // Walls ship with the plan. What only leans on them is met once the street stands.
  const met: Solid[] = [], walls = new Set(street.solids.map(([x, y, z]) => spot(x, y, z)))
  const groups = new Map<string, { yard: Yard; points: { x: number; z: number }[] }>()
  const near = (points: readonly { x: number; z: number }[]) => {
    const mid = points.reduce((m, p) => ({ x: m.x + p.x / points.length, z: m.z + p.z / points.length }), { x: 0, z: 0 })
    const key = Math.floor((mid.x - center.x) / 90) + ',' + Math.floor((mid.z - center.z) / 90)
    let g = groups.get(key)
    if (!g) groups.set(key, g = { yard: new Yard(frame, met), points: [] })
    g.points.push(...points)
    return g.yard
  }
  for (const lot of village.lots) buildLot(shell, near(lot.outline), smoke, village, lot, land)
  // Long walks are cut so that each length is drawn with the lots beside it.
  for (const walk of village.walks) {
    const n = walk.nodes.length, run = 24
    for (let i = 0; i < n - 1; i += run)
      buildWalk(near(walk.nodes.slice(i, i + run + 1)), { ...walk, nodes: walk.nodes.slice(i, i + run + 1), posts: walk.posts.slice(2 * i, 2 * (i + run) + (i + run >= n - 1 ? 2 : 0)) })
  }
  // From the air a street is its walks. Plain decks lie just under the planks.
  for (const { nodes, width } of village.walks)
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1], b = nodes[i], run = Math.hypot(b.x - a.x, b.z - a.z), rise = b.top - a.top
      const bay = shell.stand((a.x + b.x) / 2, (a.top + b.top) / 2, (a.z + b.z) / 2, Math.atan2(a.x - b.x, b.z - a.z))
      bay.box(0x8a7965, 0, -0.1, 0, width - 0.06, 0.03, Math.hypot(run, rise)).rotation.x = Math.atan2(-rise, run)
      shell.adopt(bay, land.ground)
    }
  for (const fence of village.fences) buildFence(near(fence.posts), fence, land)
  for (const boat of afloat) {
    const yard = shell.stand(boat.x, boat.y - (boat.kind === 'skiff' ? 0.1 : 0.55), boat.z, boat.heading), ahead = boat.kind === 'skiff' ? 5 : 9
    const joinery = near(harbor ? [boat] : village.lots.reduce((best, l) => Math.hypot(l.outline[0].x - boat.x, l.outline[0].z - boat.z) < Math.hypot(best.outline[0].x - boat.x, best.outline[0].z - boat.z) ? l : best).outline)
    const fine = yard.stand(boat.x, yard.s.y, boat.z, boat.heading)
    if (boat.kind === 'skiff') skiff(yard, fine, boat.seed)
    else gillnetter(yard, fine, boat.seed)
    shell.adopt(yard, land.ground)
    joinery.adopt(fine, land.ground)
    if (boat.tied) continue
    const mark = shell.stand(boat.x + ahead * Math.cos(boat.heading), boat.y, boat.z + ahead * Math.sin(boat.heading), 0)
    buoy(mark)
    shell.adopt(mark, land.ground)
  }
  if (harbor) {
    // Nothing of it ships with the plan, so all its walls are met here.
    const whole = new Yard(frame, met).stand(harbor.x, 0, harbor.z, harbor.heading), fine = near([harbor]), detail = fine.stand(harbor.x, 0, harbor.z, harbor.heading), flues: Flue[] = []
    buildHarbor(whole, detail, flues, harbor, land)
    for (const [u, y, v] of flues) {
      const p = localPoint(whole.s, u, v)
      smoke.push([p.x - center.x, y - frame.y, p.z - center.z])
    }
    // Its own marks are laid already, on the wharf or the land.
    shell.adopt(whole, () => 0)
    fine.adopt(detail, () => 0)
  }
  wornGround(shell, village, land)
  if (village.poles.length) buildPoles(shell, near(village.poles), village.poles, services(village))

  const pack = (geo: T.BufferGeometry): Bare => {
    const out: Bare = { attributes: {} }
    for (const [name, a] of Object.entries(geo.attributes) as [string, T.BufferAttribute][]) {
      out.attributes[name] = { array: a.array as T.TypedArray, size: a.itemSize, normalized: a.normalized }
      buffers.push(a.array.buffer as ArrayBuffer)
    }
    if (geo.index) {
      out.index = geo.index.array as Uint16Array | Uint32Array
      buffers.push(out.index.buffer as ArrayBuffer)
    }
    return out
  }
  const wrap = ({ boxes, merged, panes }: Pieces): Packed => {
    if (boxes) buffers.push(boxes.matrices.buffer as ArrayBuffer, boxes.colors.buffer as ArrayBuffer)
    return { boxes, merged: merged && pack(merged), panes: panes && pack(panes) }
  }
  // All marks lie in one draw with the street.
  const marks = [...groups.values()].reduce((all, g) => (all.takeMarks(g.yard), all), shell).marks((x, z) => land.ground(x + center.x, z + center.z) - frame.y)
  return {
    id, smoke, buffers, loose: met.filter(o => !walls.has(spot(o.x, o.y, o.z))),
    marks: marks.ground && pack(marks.ground),
    pools: marks.pools && pack(marks.pools),
    shell: wrap(shell.pieces()),
    clusters: [...groups.values()].map(({ yard, points }) => {
      const x = points.reduce((s, p) => s + p.x, 0) / points.length, z = points.reduce((s, p) => s + p.z, 0) / points.length
      return { x, z, radius: Math.max(...points.map(p => Math.hypot(p.x - x, p.z - z))), pieces: wrap(yard.pieces()) }
    }),
  }
}

export function unpack(bare: Bare) {
  const geo = new T.BufferGeometry()
  for (const [name, { array, size, normalized }] of Object.entries(bare.attributes))
    geo.setAttribute(name, new T.BufferAttribute(array, size, normalized))
  if (bare.index) geo.setIndex(new T.BufferAttribute(bare.index, 1))
  return geo
}
export const open = ({ boxes, merged, panes }: Packed): Pieces => ({ boxes, merged: merged && unpack(merged), panes: panes && unpack(panes) })
