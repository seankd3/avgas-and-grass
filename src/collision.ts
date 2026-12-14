import R from '@dimforge/rapier3d-compat'
import type { Obstacle } from './world'
import * as T from 'three'

export async function collisions(obstacles: Obstacle[]) {
  await R.init()
  const world = new R.World({ x: 0, y: 0, z: 0 })
  for (const o of obstacles)
    world.createCollider(
      R.ColliderDesc.cuboid(o.w / 2, o.h / 2, o.d / 2).setTranslation(o.x, o.y + o.h / 2, o.z),
    )
  world.step()
  const person = new R.Ball(0.31),
    wing = new R.Cuboid(5.6, 0.12, 0.81),
    cabin = new R.Cuboid(0.55, 0.65, 2.14)
  const rotation = new T.Quaternion(),
    point = new T.Vector3()
  return {
    dispose() {
      world.free()
    },
    blocked(pos: T.Vector3) {
      return !!world.intersectionWithShape(pos, rotation, person)
    },
    hits(position: T.Vector3, q: T.Quaternion) {
      return (
        !!world.intersectionWithShape(position, q, cabin) ||
        !!world.intersectionWithShape(point.set(0, 1, 0).applyQuaternion(q).add(position), q, wing)
      )
    },
  }
}
