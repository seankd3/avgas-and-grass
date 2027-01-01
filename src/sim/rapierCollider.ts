import R from '@dimforge/rapier3d-compat'
import * as T from 'three'
import { pose } from '../collision'
import type { Solid } from '../places/solid'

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
