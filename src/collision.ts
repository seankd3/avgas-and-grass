import R from '@dimforge/rapier3d-compat'
import type { Obstacle, Obstacles } from './world'
import * as T from 'three'
import { chord, leadingZ, span } from './airframe/planform'

export async function collisions(obstacles: Obstacles) {
  await R.init()
  const world = new R.World({ x: 0, y: 0, z: 0 })
  for (const o of obstacles)
    world.createCollider(
      R.ColliderDesc.cuboid(o.w / 2, o.h / 2, o.d / 2).setTranslation(o.x, o.y + o.h / 2, o.z),
    )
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
        obstacleBox.halfExtents.x = o.w / 2
        obstacleBox.halfExtents.y = o.h / 2
        obstacleBox.halfExtents.z = o.d / 2
        return shape.intersectsShape(pos, q, obstacleBox, center.set(o.x, o.y + o.h / 2, o.z), identity)
      }) ||
      !!obstacles.nearby?.(pos, (o) => {
        obstacleBox.halfExtents.x = o.w / 2
        obstacleBox.halfExtents.y = o.h / 2
        obstacleBox.halfExtents.z = o.d / 2
        return shape.intersectsShape(
          pos,
          q,
          obstacleBox,
          center.set(o.x, o.y + o.h / 2, o.z),
          rotation,
        )
      })
    )
  }
  return {
    dispose() {
      world.free()
    },
    /** Replace the field's builds as axis-aligned solids. */
    setBuilt(list: readonly Obstacle[]) {
      built = list
    },
    blocked(pos: T.Vector3) {
      return overlaps(pos, rotation, person)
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
