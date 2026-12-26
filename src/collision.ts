import R from '@dimforge/rapier3d-compat'
import type { Obstacle, Obstacles } from './world'
import type { Solid } from './places/solid'
import * as T from 'three'
import { chord, leadingZ, span } from './airframe/planform'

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
  function overlaps(pos: T.Vector3, q: T.Quaternion, shape: R.Shape) {
    return (
      !!world.intersectionWithShape(pos, q, shape) ||
      built.some((o) => {
        if (Math.abs(o.x - pos.x) > o.w / 2 + 12 || Math.abs(o.z - pos.z) > o.d / 2 + 12) return false
        pose(o, center, rotation, obstacleBox.halfExtents)
        return shape.intersectsShape(pos, q, obstacleBox, center, rotation)
      }) ||
      !!obstacles.nearby?.(pos, (o) => {
        pose(o, center, rotation, obstacleBox.halfExtents)
        return shape.intersectsShape(pos, q, obstacleBox, center, rotation)
      }, true)
    )
  }
  return {
    dispose() {
      world.free()
    },
    /** Replace the field's builds, each a box at its own angle. */
    setBuilt(list: readonly Obstacle[]) {
      built = list
    },
    blocked(pos: T.Vector3) {
      return overlaps(pos, identity, person)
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
