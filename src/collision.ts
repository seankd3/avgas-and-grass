import R from '@dimforge/rapier3d-compat'
import type { Obstacle, Obstacles } from './world'
import { covers, type Solid } from './places/solid'
import * as T from 'three'
import { chord, leadingZ, span } from './airframe/planform'
import { anchors } from './player/anchors'

// The rendered height is vertical. Rotate a leaning solid about its midpoint and
// use the full sloping length so both ends lie on the instance axis. A turned
// one stands upright on its true sides, not on its bounds.
function pose(o: Solid, center: T.Vector3, rotation: T.Quaternion, half: { x: number; y: number; z: number }) {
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

export function obstacleCollider(o: Solid, narrow = false, originX = 0, originZ = 0) {
  const center = new T.Vector3(), rotation = new T.Quaternion(), half = new T.Vector3()
  pose(o, center, rotation, half)
  // Walking and workshop physics use the trunk rather than the crown.
  const tree = narrow && !o.turned && o.w === o.d && o.w < 4.5 && o.h > 4
  const desc = tree
    ? R.ColliderDesc.cylinder(half.y, Math.min(o.w / 2, 0.14 + o.h * 0.011))
    : R.ColliderDesc.cuboid(half.x, half.y, half.z)
  return desc.setTranslation(center.x - originX, center.y, center.z - originZ).setRotation(rotation)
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
  for (const list of [obstacles, extra])
    for (const o of list)
      for (let i = Math.floor((o.x - o.w / 2 - 1) / cell); i <= Math.floor((o.x + o.w / 2 + 1) / cell); i++)
        for (let j = Math.floor((o.z - o.d / 2 - 1) / cell); j <= Math.floor((o.z + o.d / 2 + 1) / cell); j++) {
          const id = key(i, j)
          if (!grid.has(id)) grid.set(id, [])
          grid.get(id)!.push(o)
        }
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

export async function collisions(obstacles: Obstacles, extra: readonly Obstacle[] = [], broken?: { has(x: number, z: number): boolean }) {
  await R.init()
  const world = new R.World({ x: 0, y: 0, z: 0 })
  // The forest's own stems carry the prototype they are drawn from; a mast or a pole does not.
  const stems = new Map<number, Obstacle>()
  for (const o of obstacles) {
    const c = world.createCollider(obstacleCollider(o))
    if ('id' in o) stems.set(c.handle, o)
  }
  // A broken tree is out of the way.
  const upright = (c: R.Collider) => {
    const o = stems.get(c.handle)
    return !o || !broken?.has(o.x, o.z)
  }
  for (const o of extra) world.createCollider(obstacleCollider(o))
  world.step()
  const person = new R.Ball(0.31),
    wing = new R.Cuboid(span + 0.02, 0.12, chord / 2),
    half = new R.Cuboid(span / 2 + 0.01, 0.12, chord / 2),
    cabin = new R.Cuboid(0.55, 0.65, 2.14),
    obstacleBox = new R.Cuboid(0.5, 0.5, 0.5)
  const rotation = new T.Quaternion(),
    point = new T.Vector3()
  const center = new T.Vector3()
  const identity = new T.Quaternion()
  // What the pilot has built in the field (src/build): a short list, checked directly.
  let built: readonly Obstacle[] = []
  const inBuilt = (pos: T.Vector3, q: T.Quaternion, shape: R.Shape, builds = built) =>
    builds.some((o) => {
      if (Math.abs(o.x - pos.x) > o.w / 2 + 12 || Math.abs(o.z - pos.z) > o.d / 2 + 12) return false
      pose(o, center, rotation, obstacleBox.halfExtents)
      return shape.intersectsShape(pos, q, obstacleBox, center, rotation)
    })
  /** The streamed stems a shape is in, until `visit` says stop. The obstacle handed over is reused. */
  const inStems = (pos: T.Vector3, q: T.Quaternion, shape: R.Shape, visit: (o: Obstacle) => boolean) =>
    !!obstacles.nearby?.(pos, (o) => {
      if (broken?.has(o.x, o.z)) return false
      pose(o, center, rotation, obstacleBox.halfExtents)
      return shape.intersectsShape(pos, q, obstacleBox, center, rotation) && visit(o)
    }, true)
  const inFirm = (pos: T.Vector3, q: T.Quaternion, shape: R.Shape) =>
    !!obstacles.firm?.(pos, (o) => {
      pose(o, center, rotation, obstacleBox.halfExtents)
      return shape.intersectsShape(pos, q, obstacleBox, center, rotation)
    })
  const stop = () => true
  function overlaps(pos: T.Vector3, q: T.Quaternion, shape: R.Shape, builds = built) {
    return (
      !!world.intersectionWithShape(pos, q, shape, undefined, undefined, undefined, undefined, upright) ||
      inBuilt(pos, q, shape, builds) ||
      inFirm(pos, q, shape) ||
      inStems(pos, q, shape, stop)
    )
  }
  return {
    dispose() {
      world.free()
    },
    /** Replace the field's builds, each a box at its own angle, for the airplane. */
    setBuilt(list: readonly Obstacle[]) {
      built = list
    },
    /** Something of the land or its places here. Builds are met part by part, through `standing`. */
    blocked(pos: T.Vector3) {
      return overlaps(pos, identity, person, none)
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
        if (overlaps(point.set((side * span) / 2, 1.1, leadingZ + chord / 2).applyQuaternion(q).add(position), q, half))
          return side < 0 ? 'left' : 'right'
      return undefined
    },
    /**
     * The stoutest standing tree that part of the airplane is in and how far up it is met, or nothing
     * if anything else solid is there too. Only for the moment of a strike.
     */
    trunk(position: T.Vector3, q: T.Quaternion, what: 'cabin' | 'left' | 'right'): { tree: Obstacle; height: number } | undefined {
      const at = what === 'cabin' ? point.copy(position) : point.set(((what === 'left' ? -1 : 1) * span) / 2, 1.1, leadingZ + chord / 2).applyQuaternion(q).add(position)
      const shape = what === 'cabin' ? cabin : half
      if (inBuilt(at, q, shape)) return
      let tree: Obstacle | undefined, solid = false
      const meet = (o: Obstacle | undefined) => {
        if (!o) solid = true
        else if (!tree || o.h > tree.h) tree = { ...o }
        return solid
      }
      world.intersectionsWithShape(at, q, shape, (c) => !meet(stems.get(c.handle)), undefined, undefined, undefined, undefined, upright)
      inStems(at, q, shape, meet)
      return solid || !tree ? undefined : { tree, height: at.y - tree.y }
    },
  }
}
