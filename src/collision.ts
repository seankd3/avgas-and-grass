import R from '@dimforge/rapier3d-compat'
import type { Obstacle, Obstacles } from './world'
import * as T from 'three'
import { chord, leadingZ, span } from './airframe/planform'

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
  const standing = (c: R.Collider) => {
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
  const inBuilt = (pos: T.Vector3, q: T.Quaternion, shape: R.Shape) =>
    built.some((o) => {
      if (Math.abs(o.x - pos.x) > o.w / 2 + 12 || Math.abs(o.z - pos.z) > o.d / 2 + 12) return false
      obstacleBox.halfExtents.x = o.w / 2
      obstacleBox.halfExtents.y = o.h / 2
      obstacleBox.halfExtents.z = o.d / 2
      return shape.intersectsShape(pos, q, obstacleBox, center.set(o.x, o.y + o.h / 2, o.z), identity)
    })
  /** The streamed stems a shape is in, until `visit` says stop. The obstacle handed over is reused. */
  const inStems = (pos: T.Vector3, q: T.Quaternion, shape: R.Shape, visit: (o: Obstacle) => boolean) =>
    !!obstacles.nearby?.(pos, (o) => {
      if (broken?.has(o.x, o.z)) return false
      obstacleBox.halfExtents.x = o.w / 2
      obstacleBox.halfExtents.y = pose(o, center, rotation)
      obstacleBox.halfExtents.z = o.d / 2
      return shape.intersectsShape(pos, q, obstacleBox, center, rotation) && visit(o)
    }, true)
  const stop = () => true
  function overlaps(pos: T.Vector3, q: T.Quaternion, shape: R.Shape) {
    return (
      !!world.intersectionWithShape(pos, q, shape, undefined, undefined, undefined, undefined, standing) ||
      inBuilt(pos, q, shape) ||
      inStems(pos, q, shape, stop)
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
      world.intersectionsWithShape(at, q, shape, (c) => !meet(stems.get(c.handle)), undefined, undefined, undefined, undefined, standing)
      inStems(at, q, shape, meet)
      return solid || !tree ? undefined : { tree, height: at.y - tree.y }
    },
  }
}
