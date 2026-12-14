import R from '@dimforge/rapier3d-compat'
import type { Obstacles } from './world'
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
    cabin = new R.Cuboid(0.55, 0.65, 2.14)
  const rotation = new T.Quaternion(),
    point = new T.Vector3()
  const center = new T.Vector3()
  function overlaps(pos: T.Vector3, q: T.Quaternion, shape: R.Shape) {
    return (
      !!world.intersectionWithShape(pos, q, shape) ||
      !!obstacles.nearby?.(pos, (o) =>
        shape.intersectsShape(
          pos,
          q,
          new R.Cuboid(o.w / 2, o.h / 2, o.d / 2),
          center.set(o.x, o.y + o.h / 2, o.z),
          rotation,
        ),
      )
    )
  }
  return {
    dispose() {
      world.free()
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
  }
}
