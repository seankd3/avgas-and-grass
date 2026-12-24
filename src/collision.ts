import R from '@dimforge/rapier3d-compat'
import type { Obstacle, Obstacles } from './world'
import * as T from 'three'
import { chord, leadingZ, span } from './airframe/planform'
import { anchors } from './player/anchors'

// The rendered height is vertical. Rotate the solid about its midpoint and
// use the full sloping length so both ends lie on the instance axis.
function pose(o: Obstacle, center: T.Vector3, rotation: T.Quaternion) {
  const dx = o.lean?.x ?? 0, dz = o.lean?.z ?? 0
  center.set(o.x + dx / 2, o.y + o.h / 2, o.z + dz / 2)
  if (!dx && !dz) {
    rotation.identity()
    return o.h / 2
  }
  const length = Math.hypot(dx, o.h, dz)
  rotation.set(dz, 0, -dx, length + o.h).normalize()
  return length / 2
}

export function obstacleCollider(o: Obstacle, narrow = false, originX = 0, originZ = 0) {
  const center = new T.Vector3(), rotation = new T.Quaternion()
  const half = pose(o, center, rotation)
  // Walking and workshop physics use the trunk rather than the crown.
  const tree = narrow && o.w === o.d && o.w < 4.5 && o.h > 4
  const desc = tree
    ? R.ColliderDesc.cylinder(half, Math.min(o.w / 2, 0.14 + o.h * 0.011))
    : R.ColliderDesc.cuboid(o.w / 2, half, o.d / 2)
  return desc.setTranslation(center.x - originX, center.y, center.z - originZ).setRotation(rotation)
}

const none: readonly Obstacle[] = []

/** One solid board, panel or door of something the pilot built. */
export type Part = { half: readonly [number, number, number]; position: T.Vector3; quaternion: T.Quaternion }
/** What stands in an animal's way, sight and reach. */
export type Standing = ReturnType<typeof standing>
const cell = 16
const heights = [0.3, 0.8, 1.3]
const treelike = (o: Obstacle) => o.w === o.d && o.w < 4.5 && o.h > 4

/**
 * Everything solid, as animals and other walkers meet it: buildings, trees, the parked airplane
 * and each part of what the pilot has built, open doorways included.
 */
export function standing(obstacles: Obstacles = [], extra: readonly Obstacle[] = [], plane?: T.Object3D) {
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
  const overlaps = (o: Obstacle) =>
    Math.abs(o.x - feet.x) < o.w / 2 + margin && Math.abs(o.z - feet.z) < o.d / 2 + margin &&
    o.y < feet.y + 1.6 && o.y + o.h > feet.y + 0.15
  const inBox = (p: T.Vector3, half: readonly number[], x = 0, y = 0, z = 0) =>
    Math.abs(p.x - x) < half[0] + margin && Math.abs(p.z - z) < half[2] + margin && Math.abs(p.y - y) < half[1] + 0.1

  /** Whether a body `room` metres from its middle to its side can stand with its feet at `p`. */
  function clear(p: T.Vector3, room = 0.55) {
    feet.copy(p)
    margin = room
    if (grid.get(key(Math.floor(p.x / cell), Math.floor(p.z / cell)))?.some(overlaps)) return false
    if (obstacles.nearby?.(feet, overlaps)) return false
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
  const cross = (o: Obstacle) => {
    const t = enter(at.set(start.x - o.x, start.y - o.y - o.h / 2, start.z - o.z), way, o.w / 2, o.h / 2, o.d / 2)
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
    if (obstacles.nearby) {
      samples = Math.max(1, Math.ceil(Math.hypot(way.x, way.z) / 12))
      for (sample = 0; sample < samples; sample++)
        if (obstacles.nearby(feet.copy(start).addScaledVector(way, (sample + 0.5) / samples), cross)) return 0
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

export async function collisions(obstacles: Obstacles, extra: readonly Obstacle[] = []) {
  await R.init()
  const world = new R.World({ x: 0, y: 0, z: 0 })
  for (const o of obstacles) world.createCollider(obstacleCollider(o))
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
  function overlaps(pos: T.Vector3, q: T.Quaternion, shape: R.Shape, builds = built) {
    return (
      !!world.intersectionWithShape(pos, q, shape) ||
      builds.some((o) => {
        if (Math.abs(o.x - pos.x) > o.w / 2 + 12 || Math.abs(o.z - pos.z) > o.d / 2 + 12) return false
        obstacleBox.halfExtents.x = o.w / 2
        obstacleBox.halfExtents.y = o.h / 2
        obstacleBox.halfExtents.z = o.d / 2
        return shape.intersectsShape(pos, q, obstacleBox, center.set(o.x, o.y + o.h / 2, o.z), identity)
      }) ||
      !!obstacles.nearby?.(pos, (o) => {
        obstacleBox.halfExtents.x = o.w / 2
        obstacleBox.halfExtents.y = pose(o, center, rotation)
        obstacleBox.halfExtents.z = o.d / 2
        return shape.intersectsShape(pos, q, obstacleBox, center, rotation)
      }, true)
    )
  }
  return {
    dispose() {
      world.free()
    },
    /** Replace the field's builds as axis-aligned solids, for the airplane. */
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
  }
}
