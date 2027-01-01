import { brokenStems } from '../trees/broken'
import R from '@dimforge/rapier3d-compat'
import { obstacleCollider } from '../collision'
import * as T from 'three'
import { altitude } from '../land'
import { baseline, type Season } from '../wilderness/seasons'
import { contact } from '../wilderness/water'
import type { Obstacle } from '../world'
import { buoy, carry } from './afloat'
import { anchors } from './anchors'
import { slide } from './slide'

// The physical world on foot: a Rapier kinematic character capsule, the terrain under it as a
// heightfield that follows the player, trees and buildings, the aircraft as a moving hull, and
// loose items as dynamic bodies. Each `physics()` owns its own Rapier world and frees it in dispose.
export type Surface = 'terrain' | 'obstacle' | 'plane' | 'item'
export type RayHit = { point: T.Vector3; normal: T.Vector3; distance: number; what: Surface; item?: string; solid?: string }

export const body = {
  radius: 0.3,
  standing: 1.78, // capsule height
  crouching: 1.16,
  eye: 0.12, // eye below the top of the capsule
}
const chunk = { size: 64, cells: 32, recenter: 14, snap: 8, reach: 110 } // reach: obstacles loaded around the patch, for shots

const turnover = 24 // obstacles that come into reach and leave it in one step
const wading = 60 // m from a floatplane that the water is no bar to reaching it
export async function physics(obstacles: Obstacle[], plane: T.Object3D, readSeason: () => Season = () => baseline, floating: () => boolean = () => false) {
  await R.init()
  const world = new R.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = 1 / 120
  const tags = new Map<number, { what: Surface; item?: string; solid?: string }>()
  const tag = (c: R.Collider, what: Surface, item?: string, solid?: string) => {
    tags.set(c.handle, { what, item, solid })
    return c
  }

  // Index static obstacles in a 64 m grid once so recentering terrain never
  // scans the entire world obstacle list on climbOut or walking steps.
  const gridCell = 64
  const gridKey = (cx: number, cz: number) => cx * 65536 + cz
  const grid = new Map<number, Obstacle[]>()
  const largeObstacles: Obstacle[] = []
  for (const o of obstacles) {
    if (o.w > 20 || o.d > 20) {
      largeObstacles.push(o)
      continue
    }
    const k = gridKey(Math.floor(o.x / gridCell), Math.floor(o.z / gridCell))
    let bucket = grid.get(k)
    if (!bucket) {
      bucket = []
      grid.set(k, bucket)
    }
    bucket.push(o)
  }

  // Trees and buildings near the player only, reloaded with the terrain patch: the open world has far
  // too many to register at once. Trees come in as broad boxes sized for the aircraft's canopy
  // strikes; on foot only the trunk matters, so tall narrow square obstacles become trunk cylinders.
  // Walking on keeps the ones still in reach. The rest come and go a few
  // at a time, nearest first, since a step after thousands change together takes a third of a second.
  const nearby = new Map<Obstacle, R.Collider>()
  let coming: Obstacle[] = [], leaving: Obstacle[] = []
  const away = (o: Obstacle, x: number, z: number) => Math.max(Math.abs(o.x - x) - o.w / 2, Math.abs(o.z - z) - o.d / 2)
  function drop(o: Obstacle) {
    const c = nearby.get(o)!
    tags.delete(c.handle)
    world.removeCollider(c, false)
    nearby.delete(o)
  }
  function addObstacle(o: Obstacle) {
    nearby.set(o, tag(world.createCollider(obstacleCollider(o, true)), 'obstacle'))
  }
  function obstaclesAround(x: number, z: number) {
    leaving = []
    for (const o of nearby.keys()) {
      if (brokenStems.has(o.x, o.z)) drop(o)
      else if (away(o, x, z) > chunk.reach) leaving.push(o)
    }
    coming = []
    const want = (o: Obstacle) => {
      if (!nearby.has(o) && away(o, x, z) <= chunk.reach && !brokenStems.has(o.x, o.z)) coming.push(o)
    }
    const pad = chunk.reach + 10
    const x0 = Math.floor((x - pad) / gridCell),
      x1 = Math.floor((x + pad) / gridCell)
    const z0 = Math.floor((z - pad) / gridCell),
      z1 = Math.floor((z + pad) / gridCell)
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const bucket = grid.get(gridKey(cx, cz))
        if (!bucket) continue
        bucket.forEach(want)
      }
    }
    largeObstacles.forEach(want)
    coming.sort((a, b) => away(b, x, z) - away(a, x, z))
    // The ground itself is only laid this far out, so nothing beyond it can be walked into.
    while (coming.length && away(coming[coming.length - 1], x, z) < chunk.size / 2) addObstacle(coming.pop()!)
  }

  // The aircraft hull, moved to the model's pose every step.
  const hull = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased())
  for (const b of anchors.hull)
    tag(world.createCollider(R.ColliderDesc.cuboid(...b.half).setTranslation(...b.at), hull), 'plane')
  for (const r of anchors.rods) {
    const a = new T.Vector3(...r.a),
      b = new T.Vector3(...r.b)
    const mid = a.clone().add(b).multiplyScalar(0.5),
      dir = b.clone().sub(a)
    const q = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.clone().normalize())
    tag(
      world.createCollider(R.ColliderDesc.capsule(dir.length() / 2, r.r).setTranslation(mid.x, mid.y, mid.z).setRotation(q), hull),
      'plane',
    )
  }
  const hullPos = new T.Vector3(),
    hullQuat = new T.Quaternion()
  // The float hulls are solid only while they are fitted.
  const hulls = anchors.floats.map((b) => tag(world.createCollider(R.ColliderDesc.cuboid(...b.half).setTranslation(...b.at), hull), 'plane'))
  function syncPlane(teleport = false) {
    const fitted = floating()
    if (hulls[0].isEnabled() !== fitted) for (const c of hulls) c.setEnabled(fitted)
    plane.updateWorldMatrix(true, false)
    plane.getWorldPosition(hullPos)
    plane.getWorldQuaternion(hullQuat)
    if (teleport) {
      hull.setTranslation(hullPos, true)
      hull.setRotation(hullQuat, true)
    } else {
      hull.setNextKinematicTranslation(hullPos)
      hull.setNextKinematicRotation(hullQuat)
    }
  }
  syncPlane(true)

  // Terrain: a heightfield sampled from altitude() around the player, rebuilt as they walk.
  let ground: R.Collider | undefined
  const center = new T.Vector2(Infinity, Infinity)
  let season = readSeason()
  const floorAt = (x: number, z: number) => season.frozenLakes ? contact(x, z, season).bed : altitude(x, z)
  function terrainAround(x: number, z: number) {
    if (season === readSeason() && Math.hypot(x - center.x, z - center.y) < chunk.recenter) return false
    season = readSeason()
    center.set(Math.round(x / chunk.snap) * chunk.snap, Math.round(z / chunk.snap) * chunk.snap)
    const n = chunk.cells,
      size = chunk.size
    const heights = new Float32Array((n + 1) * (n + 1))
    for (let col = 0; col <= n; col++)
      for (let row = 0; row <= n; row++)
        heights[row + col * (n + 1)] = floorAt(center.x - size / 2 + (col * size) / n, center.y - size / 2 + (row * size) / n)
    if (ground) {
      tags.delete(ground.handle)
      world.removeCollider(ground, false)
    }
    obstaclesAround(center.x, center.y)
    ground = tag(
      world.createCollider(
        R.ColliderDesc.heightfield(n, n, heights, { x: size, y: 1, z: size })
          .setTranslation(center.x, 0, center.y)
          .setFriction(0.9),
      ),
      'terrain',
    )
    // Loose items outside the new patch would fall through, so they freeze until it comes back.
    for (const item of items.values()) {
      const t = item.body.translation()
      const inside = Math.abs(t.x - center.x) < size / 2 - 1 && Math.abs(t.z - center.y) < size / 2 - 1
      const type = inside ? R.RigidBodyType.Dynamic : R.RigidBodyType.Fixed
      if (item.body.bodyType() !== type) item.body.setBodyType(type, true)
    }
    return true
  }

  // The player.
  const capsule = (height: number) => height / 2 - body.radius
  const person = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased())
  const collider = world.createCollider(R.ColliderDesc.capsule(capsule(body.standing), body.radius).setFriction(0), person)
  let height = body.standing
  const feet = new T.Vector3()
  const controller = world.createCharacterController(0.02)
  controller.setUp({ x: 0, y: 1, z: 0 })
  controller.setMaxSlopeClimbAngle((44 * Math.PI) / 180)
  controller.setMinSlopeSlideAngle((52 * Math.PI) / 180)
  controller.enableAutostep(0.4, 0.15, false)
  controller.enableSnapToGround(0.35)
  controller.setApplyImpulsesToDynamicBodies(true)
  controller.setCharacterMass(85)
  /** Whether a pilot this tall has room to stand with the feet here, whatever loose things lie about. */
  function clear(at: T.Vector3, tall: number) {
    shape.halfHeight = capsule(tall)
    const c = centerOf(at, tall)
    c.y += 0.03
    return !world.intersectionWithShape(c, zeroQuat, shape, undefined, undefined, collider, undefined, (hit) => tags.get(hit.handle)?.what !== 'item')
  }
  /** A short step toward the nearest free spot for a pilot something has closed on, the way (x, z) by choice. */
  function wayOut(x: number, z: number, free: (x: number, z: number) => boolean) {
    const heading = Math.atan2(z, x)
    for (let far = 0.05; far < 0.45; far += 0.05) for (let i = 0; i < 16; i++) {
      const a = heading + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8), c = Math.cos(a), s = Math.sin(a)
      if (free(c * far, s * far)) return [c * 0.03, s * 0.03] as const
    }
  }
  const centerOf = (f: T.Vector3, h = height) => ({ x: f.x, y: f.y + h / 2, z: f.z })
  function place(f: T.Vector3) {
    feet.copy(f)
    terrainAround(feet.x, feet.z)
    feet.y = Math.max(feet.y, floorAt(f.x, f.z))
    // Teleport: also replace the kinematic target, or the next step drags the capsule back.
    person.setTranslation(centerOf(feet), true)
    person.setNextKinematicTranslation(centerOf(feet))
  }

  // Loose items.
  type Item = { body: R.RigidBody; collider: R.Collider; half: readonly [number, number, number]; displaces: number; wet: boolean; synced: boolean }
  const items = new Map<string, Item>()

  const out = new T.Vector3(),
    nextPos = new T.Vector3(),
    probePos = new T.Vector3(),
    rayMarch = new T.Vector3()
  const rayScratch = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 })
  const zeroQuat = { x: 0, y: 0, z: 0, w: 1 }
  let stalls = 0
  const shape = new R.Capsule(0, body.radius)
  // Pre-build the initial heightfield and obstacle colliders around the aircraft
  // during startup so the first climbOut never stalls building Rapier colliders.
  terrainAround(hullPos.x, hullPos.z)
  while (coming.length) addObstacle(coming.pop()!)
  warmUp()
  // What the pilot has built (src/build): fixed boxes, replaced as a set whenever the field changes.
  let built: R.Collider[] = []
  return {
    feet,
    place,
    syncPlane,
    solids(list: readonly { id?: string; half: readonly [number, number, number]; position: T.Vector3; quaternion: T.Quaternion }[]) {
      for (const c of built) {
        tags.delete(c.handle)
        world.removeCollider(c, false)
      }
      built = list.map((s) =>
        tag(
          world.createCollider(
            R.ColliderDesc.cuboid(s.half[0], s.half[1], s.half[2])
              .setTranslation(s.position.x, s.position.y, s.position.z)
              .setRotation({ x: s.quaternion.x, y: s.quaternion.y, z: s.quaternion.z, w: s.quaternion.w }),
          ),
          'obstacle',
          undefined,
          s.id,
        ),
      )
    },
    get height() {
      return height
    },
    // Moves the capsule by the desired displacement, sliding along walls and stepping up small
    // ledges. Returns the actual displacement and whether the feet are on the ground.
    move(desired: T.Vector3) {
      terrainAround(feet.x, feet.z)
      controller.computeColliderMovement(collider, desired, R.QueryFilterFlags.EXCLUDE_SENSORS)
      const m = controller.computedMovement()
      out.set(m.x, m.y, m.z)
      // Rapier's controller can wedge itself on a contact it is already touching and refuse every
      // direction. If it stalls while the spot asked for is genuinely free, take the step anyway;
      // a real wall still blocks because its spot is not free.
      const want = Math.hypot(desired.x, desired.z)
      if (want > 1e-4 && Math.hypot(m.x, m.z) < want * 0.1) {
        if (++stalls >= 3) {
          // Failing that, along the wall, or a hair back out of what it has been pressed into.
          const free = (x: number, z: number) => clear(probePos.set(feet.x + x, feet.y, feet.z + z), height)
          const step = free(desired.x, desired.z) ? [desired.x, desired.z] as const
            : slide(desired.x, desired.z, free) ?? slide(-desired.x, -desired.z, free) ?? wayOut(desired.x, desired.z, free)
          if (step) {
            out.set(step[0], Math.max(0, m.y), step[1])
            stalls = 2 // and again next step, if it is still wedged
          }
        }
      } else stalls = 0
      nextPos.copy(feet).add(out)
      // Deep water stops walking in, while frozen lake shorelines remain crossable in both
      // directions and a pilot caught by a thaw or flood floats at chest depth and can swim out.
      const deepWater = (w: ReturnType<typeof contact>) => !w.ice && w.top - w.bed > 0.21
      const blockedByWater = (w: ReturnType<typeof contact>, x: number, z: number) => {
        if (w.ice) return false
        // The pilot wades, or swims, out to a floatplane lying off the shore.
        if (floating() && Math.hypot(x - hullPos.x, z - hullPos.z) < wading) return false
        if (deepWater(w)) return true
        return w.bed < 0.1
      }
      const nextWater = contact(nextPos.x, nextPos.z, season)
      let activeWater = nextWater
      if (blockedByWater(nextWater, nextPos.x, nextPos.z)) {
        const curWater = contact(feet.x, feet.z, season)
        const curDepth = Math.max(0, curWater.top - curWater.bed)
        const nextDepth = Math.max(0, nextWater.top - nextWater.bed)
        // Already in deep open water (e.g. ice thawed underfoot): allow swimming in any
        // horizontal direction so flat lakebeds never trap the pilot. In the shallow shore
        // margin, allow stepping only toward shallower/higher ground.
        const escaping =
          deepWater(curWater) ||
          (blockedByWater(curWater, feet.x, feet.z) &&
            (nextDepth < curDepth - 1e-4 || (nextDepth <= curDepth + 1e-4 && nextWater.bed > curWater.bed + 1e-4)))
        if (!escaping) {
          nextPos.x = feet.x
          nextPos.z = feet.z
          out.x = out.z = 0
          activeWater = curWater
        }
      }
      // Never sink below the terrain, and keep a pilot caught in deep open water buoyant
      // with their head cleanly above the water surface (standing or crouched) while swimming back to shore.
      const swimFloor = deepWater(activeWater) ? activeWater.top - (height - body.eye - 0.5) : -Infinity
      const floor = Math.max(floorAt(nextPos.x, nextPos.z), swimFloor)
      let grounded = controller.computedGrounded()
      if (nextPos.y < floor) {
        out.y += floor - nextPos.y
        nextPos.y = floor
        grounded = true
      }
      feet.copy(nextPos)
      person.setNextKinematicTranslation(centerOf(feet))
      return { moved: out, grounded }
    },
    // Changes the capsule height, keeping the feet in place. Standing up fails under a wing.
    resize(target: number) {
      if (Math.abs(target - height) < 1e-3) return true
      if (target > height) {
        shape.halfHeight = capsule(target)
        const c = centerOf(feet, target)
        c.y += 0.02
        const blocked = world.intersectionWithShape(c, { x: 0, y: 0, z: 0, w: 1 }, shape, undefined, undefined, collider)
        if (blocked && tags.get(blocked.handle)?.what !== 'item') return false
      }
      height = target
      collider.setHalfHeight(capsule(height))
      person.setTranslation(centerOf(feet), true)
      return true
    },
    step(dt?: number) {
      if (dt) world.timestep = dt
      for (const item of items.values()) {
        // Outside the loaded ground a body is held still, but a river carries it on.
        if (!item.body.isDynamic()) {
          if (carry(item.body, item.half, item.displaces, season, world.timestep)) item.synced = false
        } else if (item.wet || !item.body.isSleeping()) {
          item.wet = buoy(item.body, item.half, item.displaces, season, world.timestep)
        }
      }
      for (let i = 0; i < turnover; i++) {
        if (coming.length) addObstacle(coming.pop()!)
        if (leaving.length) drop(leaving.pop()!)
      }
      world.step()
    },
    clear,
    // What the capsule overlaps right now, for diagnosing a stuck player.
    touching() {
      const found: string[] = []
      shape.halfHeight = capsule(height)
      world.intersectionsWithShape(centerOf(feet), { x: 0, y: 0, z: 0, w: 1 }, shape, (c) => {
        const t = tags.get(c.handle)
        found.push(t ? t.what + (t.item ? ':' + t.item : '') : 'untagged')
        return true
      }, undefined, undefined, collider)
      return found
    },
    addItem,
    removeItem,
    itemPose(id: string, pos: T.Vector3, quat: T.Quaternion) {
      const item = items.get(id)
      if (!item) return false
      const sleeping = item.body.isSleeping()
      if (sleeping && item.synced) return false
      const t = item.body.translation(),
        r = item.body.rotation()
      pos.set(t.x, t.y, t.z)
      quat.set(r.x, r.y, r.z, r.w)
      item.synced = sleeping
      return true
    },
    push(id: string, impulse: T.Vector3, at: T.Vector3) {
      const item = items.get(id)
      if (item && item.body.bodyType() === R.RigidBodyType.Dynamic) {
        item.synced = false
        item.body.applyImpulseAtPoint(impulse, at, true)
      }
    },
    // Casts a ray against everything except the player. Past the sampled terrain patch the
    // ground is found by marching altitude().
    ray(origin: T.Vector3, dir: T.Vector3, max: number, skipPlane = false): RayHit | null {
      rayScratch.origin.x = origin.x
      rayScratch.origin.y = origin.y
      rayScratch.origin.z = origin.z
      rayScratch.dir.x = dir.x
      rayScratch.dir.y = dir.y
      rayScratch.dir.z = dir.z
      const hit = world.castRayAndGetNormal(
        rayScratch,
        max,
        true,
        undefined,
        undefined,
        collider,
        undefined,
        skipPlane ? (c) => tags.get(c.handle)?.what !== 'plane' : undefined,
      )
      let best: RayHit | null = null
      if (hit) {
        const t = tags.get(hit.collider.handle) ?? { what: 'obstacle' as const }
        best = {
          point: origin.clone().addScaledVector(dir, hit.timeOfImpact),
          normal: new T.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
          distance: hit.timeOfImpact,
          what: t.what,
          item: t.item,
          solid: t.solid,
        }
      }
      const limit = best ? best.distance : max
      const p = rayMarch
      for (let d = 0.5; d < limit; d += 0.5) {
        p.copy(origin).addScaledVector(dir, d)
        if (p.y > altitude(p.x, p.z)) continue
        // Refine between the last two samples.
        let lo = d - 0.5,
          hi = d
        for (let i = 0; i < 8; i++) {
          const mid = (lo + hi) / 2
          p.copy(origin).addScaledVector(dir, mid)
          if (p.y > altitude(p.x, p.z)) lo = mid
          else hi = mid
        }
        p.copy(origin).addScaledVector(dir, hi)
        const e = 0.25
        const normal = new T.Vector3(
          altitude(p.x - e, p.z) - altitude(p.x + e, p.z),
          2 * e,
          altitude(p.x, p.z - e) - altitude(p.x, p.z + e),
        ).normalize()
        if (!best || hi < best.distance - 0.05) best = { point: p.clone(), normal, distance: hi, what: 'terrain' }
        break
      }
      return best
    },
    dispose() {
      world.free()
    },
  }
  // `displaces`: the water its solid bulk pushes aside, m³; a sealed box's is the whole of it.
  function addItem(id: string, half: [number, number, number], mass: number, pos: T.Vector3, quat: T.Quaternion, velocity?: T.Vector3, spin?: T.Vector3, displaces = 8 * half[0] * half[1] * half[2]) {
    removeItem(id)
    const rb = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation(quat)
        .setLinvel(velocity?.x ?? 0, velocity?.y ?? 0, velocity?.z ?? 0)
        .setAngvel(spin ?? { x: 0, y: 0, z: 0 })
        .setCcdEnabled(true)
        .setLinearDamping(0.05)
        .setAngularDamping(0.6),
    )
    const volume = 8 * half[0] * half[1] * half[2]
    const c = world.createCollider(
      R.ColliderDesc.cuboid(...half)
        .setDensity(mass / volume)
        .setFriction(0.85)
        .setRestitution(0.08),
      rb,
    )
    tag(c, 'item', id)
    items.set(id, { body: rb, collider: c, half, displaces, wet: false, synced: false })
    const inside = Math.abs(pos.x - center.x) < chunk.size / 2 - 1 && Math.abs(pos.z - center.y) < chunk.size / 2 - 1
    if (!inside) rb.setBodyType(R.RigidBodyType.Fixed, false)
  }
  // The browser compiles each part of the engine the first time it runs. Take a few steps of a walk and drop two boxes
  // while loading, so that the first step out of the airplane, with the kit settling beside it, has little left to compile.
  function warmUp() {
    const { x, y: z } = center, y = floorAt(x, z), turned = new T.Quaternion(0.2, 0.1, 0.1, 1).normalize(), fall = new T.Vector3(0, -6, 0)
    person.setTranslation({ x: x + 3, y: y + height / 2 + 0.05, z }, true)
    // The lower one has a corner in the ground, near enough for the walker to shove.
    for (const n of [1, 2]) addItem('warm-up ' + n, [0.2, 0.2, 0.2], 8, new T.Vector3(x + 3.5, y + 0.4 * n - 0.1, z), turned, fall)
    for (let i = 0; i < 12; i++) {
      controller.computeColliderMovement(collider, { x: 0.05, y: -0.05, z: 0 }, R.QueryFilterFlags.EXCLUDE_SENSORS)
      world.step()
    }
    for (const n of [1, 2]) removeItem('warm-up ' + n)
    person.setTranslation({ x: 0, y: 0, z: 0 }, true)
    world.step()
  }
  function removeItem(id: string) {
    const item = items.get(id)
    if (!item) return
    tags.delete(item.collider.handle)
    world.removeRigidBody(item.body)
    items.delete(id)
  }
}
export type Physics = Awaited<ReturnType<typeof physics>>
