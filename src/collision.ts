import type { Obstacle, Obstacles } from './world'
import { covers, type Solid } from './places/solid'
import * as T from 'three'
import { chord, leadingZ, span } from './airframe/planform'
import { anchors } from './player/anchors'

// The rendered height is vertical. Rotate a leaning solid about its midpoint and
// use the full sloping length so both ends lie on the instance axis. A turned
// one stands upright on its true sides, not on its bounds.
export function pose(o: Solid, center: T.Vector3, rotation: T.Quaternion, half: { x: number; y: number; z: number }) {
  const dx = o.lean?.x ?? 0, dz = o.lean?.z ?? 0
  center.set(o.x + dx / 2, o.y + o.h / 2, o.z + dz / 2)
  half.x = (o.turned ?? o).w / 2
  half.y = o.h / 2
  half.z = (o.turned ?? o).d / 2
  if (dx || dz) {
    const length = Math.hypot(dx, o.h, dz)
    rotation.set(dz, 0, -dx, length + o.h).normalize()
    half.y = length / 2
  } else if (o.turned) rotation.set(0, -Math.sin(o.turned.heading / 2), 0, Math.cos(o.turned.heading / 2))
  else rotation.identity()
}

const none: readonly Obstacle[] = []

/** One solid board, panel or door of something the pilot built. */
export type Part = { half: readonly [number, number, number]; position: T.Vector3; quaternion: T.Quaternion }
/** What stands in an animal's way, sight and reach. */
export type Standing = ReturnType<typeof standing>
const cell = 16
const heights = [0.3, 0.8, 1.3]
const treelike = (o: Solid) => !o.turned && o.w === o.d && o.w < 4.5 && o.h > 4

/**
 * Everything solid, as animals and other walkers meet it: buildings, trees, the parked airplane
 * and each part of what the pilot has built, open doorways included.
 */
export function standing(obstacles: Obstacles = [], extra: readonly Obstacle[] = [], plane?: T.Object3D, broken?: { has(x: number, z: number): boolean }) {
  const grid = new Map<number, Obstacle[]>()
  const key = (i: number, j: number) => i * 65536 + j
  const insert = (o: Obstacle) => {
    for (let i = Math.floor((o.x - o.w / 2 - 1) / cell); i <= Math.floor((o.x + o.w / 2 + 1) / cell); i++)
      for (let j = Math.floor((o.z - o.d / 2 - 1) / cell); j <= Math.floor((o.z + o.d / 2 + 1) / cell); j++) {
        const id = key(i, j)
        let bucket = grid.get(id)
        if (!bucket) grid.set(id, (bucket = []))
        bucket.push(o)
      }
  }
  let indexedObstacles = 0
  const sync = () => {
    while (indexedObstacles < obstacles.length) insert(obstacles[indexedObstacles++])
  }
  sync()
  for (const o of extra) insert(o)
  let parts: readonly Part[] = []
  const feet = new T.Vector3(), at = new T.Vector3(), local = new T.Vector3(), inverse = new T.Quaternion()
  let margin = 0
  // A step up is no wall, and neither is a roof overhead.
  const overlaps = (o: Solid) =>
    !broken?.has(o.x, o.z) && covers(o, feet.x, feet.z, margin) &&
    o.y < feet.y + 1.6 && o.y + o.h > feet.y + 0.15
  const inBox = (p: T.Vector3, half: readonly number[], x = 0, y = 0, z = 0) =>
    Math.abs(p.x - x) < half[0] + margin && Math.abs(p.z - z) < half[2] + margin && Math.abs(p.y - y) < half[1] + 0.1

  /** Whether a body `room` metres from its middle to its side can stand with its feet at `p`. */
  function clear(p: T.Vector3, room = 0.55) {
    sync()
    feet.copy(p)
    margin = room
    if (grid.get(key(Math.floor(p.x / cell), Math.floor(p.z / cell)))?.some(overlaps)) return false
    if (obstacles.nearby?.(feet, overlaps) || obstacles.firm?.(feet, overlaps)) return false
    for (const part of parts) {
      const reach = room + part.half[0] + part.half[1] + part.half[2]
      if (Math.abs(part.position.x - p.x) > reach || Math.abs(part.position.z - p.z) > reach) continue
      inverse.copy(part.quaternion).invert()
      for (const h of heights)
        if (inBox(local.copy(p).setY(p.y + h).sub(part.position).applyQuaternion(inverse), part.half)) return false
    }
    if (plane && plane.position.distanceToSquared(p) < 12 ** 2)
      for (const h of heights) {
        plane.worldToLocal(local.copy(p).setY(p.y + h))
        for (const { at, half } of anchors.hull) if (inBox(local, half, ...at)) return false
      }
    return true
  }

  const way = new T.Vector3(), start = new T.Vector3(), turned = new T.Vector3()
  // Where a line enters a box, 0..1 along it, or -1 when it misses.
  function enter(from: T.Vector3, along: T.Vector3, hx: number, hy: number, hz: number) {
    let near = 0, far = 1
    for (let k = 0; k < 3; k++) {
      const o = k ? (k > 1 ? from.z : from.y) : from.x, d = k ? (k > 1 ? along.z : along.y) : along.x,
        h = k ? (k > 1 ? hz : hy) : hx
      if (Math.abs(d) < 1e-9) {
        if (Math.abs(o) > h) return -1
        continue
      }
      const a = (-h - o) / d, b = (h - o) / d
      near = Math.max(near, Math.min(a, b))
      far = Math.min(far, Math.max(a, b))
      if (near > far) return -1
    }
    return near
  }
  let openness = 1, sample = 0, samples = 1, trunks = false
  // The same line as seen along the box's own sides.
  const face = (v: T.Vector3, cos: number, sin: number) => v.set(v.x * cos + v.z * sin, v.y, v.z * cos - v.x * sin)
  const cross = (o: Solid) => {
    if (broken?.has(o.x, o.z)) return false
    const { w, d } = o.turned ?? o
    at.set(start.x - o.x, start.y - o.y - o.h / 2, start.z - o.z)
    turned.copy(way)
    if (o.turned) {
      const cos = Math.cos(o.turned.heading), sin = Math.sin(o.turned.heading)
      face(at, cos, sin)
      face(turned, cos, sin)
    }
    const t = enter(at, turned, w / 2, o.h / 2, d / 2)
    // A long line meets the same thing in several samples. Count it in the nearest.
    if (t < 0 || Math.min(samples - 1, Math.floor(t * samples)) !== sample) return false
    if (!trunks && treelike(o)) openness *= 0.6
    else openness = 0
    return !openness
  }
  /**
   * How open the straight line between two points is: 0 behind anything solid, less than 1
   * through trees. With `reaching`, a trunk stops the line too.
   */
  function open(from: T.Vector3, to: T.Vector3, reaching = false) {
    sync()
    start.copy(from)
    way.subVectors(to, from)
    openness = 1
    trunks = reaching
    samples = Math.max(1, Math.ceil(Math.hypot(way.x, way.z) / 2))
    for (sample = 0; sample < samples; sample++) {
      const t = (sample + 0.5) / samples
      if (grid.get(key(Math.floor((start.x + way.x * t) / cell), Math.floor((start.z + way.z * t) / cell)))?.some(cross)) return 0
    }
    for (const near of [obstacles.nearby, obstacles.firm]) if (near) {
      samples = Math.max(1, Math.ceil(Math.hypot(way.x, way.z) / 12))
      for (sample = 0; sample < samples; sample++)
        if (near(feet.copy(start).addScaledVector(way, (sample + 0.5) / samples), cross)) return 0
    }
    for (const part of parts) {
      inverse.copy(part.quaternion).invert()
      local.subVectors(start, part.position).applyQuaternion(inverse)
      if (enter(local, turned.copy(way).applyQuaternion(inverse), ...part.half) >= 0) return 0
    }
    return openness
  }
  return {
    clear,
    open,
    /** Replace the solid parts of everything the pilot has built. */
    setParts(list: readonly Part[]) {
      parts = list
    },
  }
}

/**
 * The airplane against something solid. It is put back where it was and held there, unless it was
 * inside already, set down there or built around: then putting it back would hold it for good, and
 * it is left to drive out.
 */
export class Against {
  pressing = false
  private inside = false
  /** Whether what it touches this step may stop it. */
  stops(touching: boolean) {
    if (!touching) this.pressing = this.inside = false
    return touching && !this.inside
  }
  /** Once it has been put back, or has broken through. `still` says whether it touches even there. */
  settle(held: boolean, still: () => boolean) {
    if (held && !this.pressing) this.inside = still()
    this.pressing = held
  }
}

type BoxShape = { kind: 'box'; hx: number; hy: number; hz: number; radius: number }
type BallShape = { kind: 'ball'; radius: number }
type Shape = BoxShape | BallShape

type Entry = {
  o: Solid
  stem: boolean
  cx: number; cy: number; cz: number
  hx: number; hy: number; hz: number
  // Orthonormal local axes in world space (rows of R^T / columns of R)
  ax0: number; ax1: number; ax2: number
  ay0: number; ay1: number; ay2: number
  az0: number; az1: number; az2: number
  // World-space AABB half-extents for broadphase rejection
  ex: number; ey: number; ez: number
}

function makeEntry(o: Solid, stem: boolean, center: T.Vector3, rotation: T.Quaternion, half: T.Vector3): Entry {
  pose(o, center, rotation, half)
  const qx = rotation.x, qy = rotation.y, qz = rotation.z, qw = rotation.w
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz
  const xx = qx * x2, xy = qx * y2, xz = qx * z2
  const yy = qy * y2, yz = qy * z2, zz = qz * z2
  const wx = qw * x2, wy = qw * y2, wz = qw * z2
  const ax0 = 1 - (yy + zz), ax1 = xy + wz, ax2 = xz - wy
  const ay0 = xy - wz, ay1 = 1 - (xx + zz), ay2 = yz + wx
  const az0 = xz + wy, az1 = yz - wx, az2 = 1 - (xx + yy)
  const hx = half.x, hy = half.y, hz = half.z
  return {
    o, stem,
    cx: center.x, cy: center.y, cz: center.z,
    hx, hy, hz,
    ax0, ax1, ax2, ay0, ay1, ay2, az0, az1, az2,
    ex: Math.abs(ax0) * hx + Math.abs(ay0) * hy + Math.abs(az0) * hz,
    ey: Math.abs(ax1) * hx + Math.abs(ay1) * hy + Math.abs(az1) * hz,
    ez: Math.abs(ax2) * hx + Math.abs(ay2) * hy + Math.abs(az2) * hz,
  }
}

// Reusable query OBB basis to keep hot intersection checks allocation-free.
let bx0 = 1, bx1 = 0, bx2 = 0
let by0 = 0, by1 = 1, by2 = 0
let bz0 = 0, bz1 = 0, bz2 = 1
let qex = 0, qey = 0, qez = 0

function prepareQuery(q: T.Quaternion, shape: Shape) {
  if (shape.kind === 'ball') {
    qex = qey = qez = shape.radius
    return
  }
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz
  const xx = qx * x2, xy = qx * y2, xz = qx * z2
  const yy = qy * y2, yz = qy * z2, zz = qz * z2
  const wx = qw * x2, wy = qw * y2, wz = qw * z2
  bx0 = 1 - (yy + zz); bx1 = xy + wz; bx2 = xz - wy
  by0 = xy - wz; by1 = 1 - (xx + zz); by2 = yz + wx
  bz0 = xz + wy; bz1 = yz - wx; bz2 = 1 - (xx + yy)
  qex = Math.abs(bx0) * shape.hx + Math.abs(by0) * shape.hy + Math.abs(bz0) * shape.hz
  qey = Math.abs(bx1) * shape.hx + Math.abs(by1) * shape.hy + Math.abs(bz1) * shape.hz
  qez = Math.abs(bx2) * shape.hx + Math.abs(by2) * shape.hy + Math.abs(bz2) * shape.hz
}

// Exact Sphere-vs-OBB and 15-axis SAT OBB-vs-OBB (Ericson §4.4.1).
function intersectsEntry(pos: T.Vector3, shape: Shape, e: Entry) {
  const dx = pos.x - e.cx, dy = pos.y - e.cy, dz = pos.z - e.cz
  if (Math.abs(dx) > e.ex + qex || Math.abs(dy) > e.ey + qey || Math.abs(dz) > e.ez + qez) return false
  // Express translation t = pos - e.center in e's local frame (A).
  const t0 = dx * e.ax0 + dy * e.ax1 + dz * e.ax2
  const t1 = dx * e.ay0 + dy * e.ay1 + dz * e.ay2
  const t2 = dx * e.az0 + dy * e.az1 + dz * e.az2
  if (shape.kind === 'ball') {
    const cx = t0 < -e.hx ? -e.hx : t0 > e.hx ? e.hx : t0
    const cy = t1 < -e.hy ? -e.hy : t1 > e.hy ? e.hy : t1
    const cz = t2 < -e.hz ? -e.hz : t2 > e.hz ? e.hz : t2
    const vx = t0 - cx, vy = t1 - cy, vz = t2 - cz
    return vx * vx + vy * vy + vz * vz <= shape.radius * shape.radius
  }
  const a0 = e.hx, a1 = e.hy, a2 = e.hz
  const b0 = shape.hx, b1 = shape.hy, b2 = shape.hz
  // Rotation matrix R expressing query OBB (B) in obstacle OBB (A)'s frame: Rij = Ai . Bj
  const r00 = e.ax0 * bx0 + e.ax1 * bx1 + e.ax2 * bx2
  const r01 = e.ax0 * by0 + e.ax1 * by1 + e.ax2 * by2
  const r02 = e.ax0 * bz0 + e.ax1 * bz1 + e.ax2 * bz2
  const r10 = e.ay0 * bx0 + e.ay1 * bx1 + e.ay2 * bx2
  const r11 = e.ay0 * by0 + e.ay1 * by1 + e.ay2 * by2
  const r12 = e.ay0 * bz0 + e.ay1 * bz1 + e.ay2 * bz2
  const r20 = e.az0 * bx0 + e.az1 * bx1 + e.az2 * bx2
  const r21 = e.az0 * by0 + e.az1 * by1 + e.az2 * by2
  const r22 = e.az0 * bz0 + e.az1 * bz1 + e.az2 * bz2
  const eps = 1e-6
  const ar00 = Math.abs(r00) + eps, ar01 = Math.abs(r01) + eps, ar02 = Math.abs(r02) + eps
  const ar10 = Math.abs(r10) + eps, ar11 = Math.abs(r11) + eps, ar12 = Math.abs(r12) + eps
  const ar20 = Math.abs(r20) + eps, ar21 = Math.abs(r21) + eps, ar22 = Math.abs(r22) + eps

  // Test axes A0, A1, A2
  if (Math.abs(t0) > a0 + b0 * ar00 + b1 * ar01 + b2 * ar02) return false
  if (Math.abs(t1) > a1 + b0 * ar10 + b1 * ar11 + b2 * ar12) return false
  if (Math.abs(t2) > a2 + b0 * ar20 + b1 * ar21 + b2 * ar22) return false
  // Test axes B0, B1, B2
  if (Math.abs(t0 * r00 + t1 * r10 + t2 * r20) > a0 * ar00 + a1 * ar10 + a2 * ar20 + b0) return false
  if (Math.abs(t0 * r01 + t1 * r11 + t2 * r21) > a0 * ar01 + a1 * ar11 + a2 * ar21 + b1) return false
  if (Math.abs(t0 * r02 + t1 * r12 + t2 * r22) > a0 * ar02 + a1 * ar12 + a2 * ar22 + b2) return false
  // Test cross products Ai x Bj
  if (Math.abs(t2 * r10 - t1 * r20) > a1 * ar20 + a2 * ar10 + b1 * ar02 + b2 * ar01) return false
  if (Math.abs(t2 * r11 - t1 * r21) > a1 * ar21 + a2 * ar11 + b0 * ar02 + b2 * ar00) return false
  if (Math.abs(t2 * r12 - t1 * r22) > a1 * ar22 + a2 * ar12 + b0 * ar01 + b1 * ar00) return false
  if (Math.abs(t0 * r20 - t2 * r00) > a0 * ar20 + a2 * ar00 + b1 * ar12 + b2 * ar11) return false
  if (Math.abs(t0 * r21 - t2 * r01) > a0 * ar21 + a2 * ar01 + b0 * ar12 + b2 * ar10) return false
  if (Math.abs(t0 * r22 - t2 * r02) > a0 * ar22 + a2 * ar02 + b0 * ar11 + b1 * ar10) return false
  if (Math.abs(t1 * r00 - t0 * r10) > a0 * ar10 + a1 * ar00 + b1 * ar22 + b2 * ar21) return false
  if (Math.abs(t1 * r01 - t0 * r11) > a0 * ar11 + a1 * ar01 + b0 * ar22 + b2 * ar20) return false
  if (Math.abs(t1 * r02 - t0 * r12) > a0 * ar12 + a1 * ar02 + b0 * ar21 + b1 * ar20) return false
  return true
}

export async function collisions(obstacles: Obstacles, extra: readonly Obstacle[] = [], broken?: { has(x: number, z: number): boolean }) {
  const gridCell = 24
  const gridKey = (cx: number, cz: number) => cx * 65536 + cz
  const grid = new Map<number, Entry[]>()
  const large: Entry[] = []
  const center = new T.Vector3(), rotation = new T.Quaternion(), half = new T.Vector3()
  let indexedCount = 0

  function insert(o: Solid, allowStem: boolean) {
    const entry = makeEntry(o, allowStem && 'id' in o, center, rotation, half)
    if (entry.ex > gridCell || entry.ez > gridCell) {
      large.push(entry)
      return
    }
    const x0 = Math.floor((entry.cx - entry.ex) / gridCell), x1 = Math.floor((entry.cx + entry.ex) / gridCell)
    const z0 = Math.floor((entry.cz - entry.ez) / gridCell), z1 = Math.floor((entry.cz + entry.ez) / gridCell)
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const k = gridKey(cx, cz)
        let bucket = grid.get(k)
        if (!bucket) grid.set(k, (bucket = []))
        bucket.push(entry)
      }
  }
  function syncObstacles() {
    while (indexedCount < obstacles.length) insert(obstacles[indexedCount++], true)
  }
  syncObstacles()
  for (const o of extra) insert(o, false)

  const person: BallShape = { kind: 'ball', radius: 0.31 }
  const wing: BoxShape = { kind: 'box', hx: span + 0.02, hy: 0.12, hz: chord / 2, radius: Math.hypot(span + 0.02, 0.12, chord / 2) }
  const halfWing: BoxShape = { kind: 'box', hx: span / 2 + 0.01, hy: 0.12, hz: chord / 2, radius: Math.hypot(span / 2 + 0.01, 0.12, chord / 2) }
  const cabin: BoxShape = { kind: 'box', hx: 0.55, hy: 0.65, hz: 2.14, radius: Math.hypot(0.55, 0.65, 2.14) }
  const point = new T.Vector3()
  const identity = new T.Quaternion()
  let builtEntries: Entry[] = []

  function queryStatic(pos: T.Vector3, shape: Shape, visit: (entry: Entry) => boolean): boolean {
    syncObstacles()
    const x0 = Math.floor((pos.x - qex) / gridCell), x1 = Math.floor((pos.x + qex) / gridCell)
    const z0 = Math.floor((pos.z - qez) / gridCell), z1 = Math.floor((pos.z + qez) / gridCell)
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const bucket = grid.get(gridKey(cx, cz))
        if (!bucket) continue
        for (let i = 0; i < bucket.length; i++) {
          const e = bucket[i]
          if (e.stem && broken?.has(e.o.x, e.o.z)) continue
          if (intersectsEntry(pos, shape, e) && visit(e)) return true
        }
      }
    for (let i = 0; i < large.length; i++) {
      const e = large[i]
      if (e.stem && broken?.has(e.o.x, e.o.z)) continue
      if (intersectsEntry(pos, shape, e) && visit(e)) return true
    }
    return false
  }

  const inBuilt = (pos: T.Vector3, shape: Shape, builds = builtEntries) => {
    for (let i = 0; i < builds.length; i++) if (intersectsEntry(pos, shape, builds[i])) return true
    return false
  }
  const inStems = (pos: T.Vector3, shape: Shape, visit: (o: Obstacle) => boolean) =>
    !!obstacles.nearby?.(pos, (o) => {
      if (broken?.has(o.x, o.z)) return false
      return intersectsEntry(pos, shape, makeEntry(o, true, center, rotation, half)) && visit(o)
    }, true)
  const inFirm = (pos: T.Vector3, shape: Shape) =>
    !!obstacles.firm?.(pos, (o) => intersectsEntry(pos, shape, makeEntry(o, false, center, rotation, half)))
  const stop = () => true
  const noneBuilt: Entry[] = []
  function overlaps(pos: T.Vector3, q: T.Quaternion, shape: Shape, builds = builtEntries) {
    prepareQuery(q, shape)
    return (
      queryStatic(pos, shape, stop) ||
      inBuilt(pos, shape, builds) ||
      inFirm(pos, shape) ||
      inStems(pos, shape, stop)
    )
  }
  return {
    dispose() {
      grid.clear()
      large.length = 0
      builtEntries = []
    },
    /** Replace the field's builds, each a box at its own angle, for the airplane. */
    setBuilt(list: readonly Obstacle[]) {
      builtEntries = list.map((o) => makeEntry(o, false, center, rotation, half))
    },
    /** Something of the land or its places here. Builds are met part by part, through `standing`. */
    blocked(pos: T.Vector3) {
      return overlaps(pos, identity, person, noneBuilt)
    },
    hits(position: T.Vector3, q: T.Quaternion) {
      return (
        overlaps(position, q, cabin) ||
        overlaps(point.set(0, 1.1, leadingZ + chord / 2).applyQuaternion(q).add(position), q, wing)
      )
    },
    // Which part of the airplane is in something solid: the cabin, or a wing by its side.
    struck(position: T.Vector3, q: T.Quaternion): 'cabin' | 'left' | 'right' | undefined {
      if (overlaps(position, q, cabin)) return 'cabin'
      for (const side of [-1, 1])
        if (overlaps(point.set((side * span) / 2, 1.1, leadingZ + chord / 2).applyQuaternion(q).add(position), q, halfWing))
          return side < 0 ? 'left' : 'right'
      return undefined
    },
    /**
     * The stoutest standing tree that part of the airplane is in and how far up it is met, or nothing
     * if anything else solid is there too. Only for the moment of a strike.
     */
    trunk(position: T.Vector3, q: T.Quaternion, what: 'cabin' | 'left' | 'right'): { tree: Obstacle; height: number } | undefined {
      const at = what === 'cabin' ? point.copy(position) : point.set(((what === 'left' ? -1 : 1) * span) / 2, 1.1, leadingZ + chord / 2).applyQuaternion(q).add(position)
      const shape = what === 'cabin' ? cabin : halfWing
      prepareQuery(q, shape)
      if (inBuilt(at, shape)) return
      let tree: Obstacle | undefined, solid = false
      const meet = (o: Obstacle | undefined) => {
        if (!o) solid = true
        else if (!tree || o.h > tree.h) tree = { ...o }
        return solid
      }
      queryStatic(at, shape, (e) => meet(e.stem ? e.o : undefined))
      if (!solid) inStems(at, shape, meet)
      return solid || !tree ? undefined : { tree, height: at.y - tree.y }
    },
  }
}
