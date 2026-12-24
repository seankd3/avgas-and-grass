import * as T from 'three'
import type { Plane } from '../flight'
import { altitude } from '../land'
import { moored, ringNames, rings } from '../sim/mooring'
import { contact } from '../wilderness/water'
import { anchors } from './anchors'

// The tie-down ropes and wheel chocks as the pilot handles and sees them. The airplane owns what is
// set (plane.moorings); this drives the stakes, draws the ropes and says what a hand would do next.
const ringAt = rings.map(([forward, up, right]) => new T.Vector3(right, up, -forward))
// Where each stake goes from its ring, right and aft of the airplane: outboard and ahead of the
// wings, behind the tail, so the three pull against one another.
const lay = [[-0.5, -0.45], [0.5, -0.45], [0, 0.7]] as const
const segments = 8,
  sides = 5,
  radius = 0.006

export function moorings(scene: T.Object3D, root: T.Object3D, plane: Plane) {
  const group = new T.Group()
  group.name = 'moorings'
  scene.add(group)
  const nylon = new T.MeshStandardMaterial({ color: 0xb9ad8d, roughness: 0.95 }),
    steel = new T.MeshStandardMaterial({ color: 0x6d6a64, roughness: 0.55, metalness: 0.7 }),
    paint = new T.MeshStandardMaterial({ color: 0xc39a2e, roughness: 0.85 })
  const stakeShape = new T.CylinderGeometry(0.011, 0.006, 0.3, 8).translate(0, -0.08, 0)
  // One chock pair's half: a wedge with its face to the tyre.
  const wedge = new T.ExtrudeGeometry(new T.Shape([new T.Vector2(0, 0), new T.Vector2(0.19, 0), new T.Vector2(0.04, 0.12), new T.Vector2(0, 0.12)]), {
    depth: 0.2,
    bevelEnabled: false,
  }).translate(0, 0, -0.1)
  const index: number[] = []
  for (let i = 0; i < segments; i++)
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j,
        b = i * sides + ((j + 1) % sides)
      index.push(a, a + sides, b, b, a + sides, b + sides)
    }
  const ropes = rings.map(() => {
    const line = new T.BufferGeometry()
    line.setAttribute('position', new T.BufferAttribute(new Float32Array((segments + 1) * sides * 3), 3).setUsage(T.DynamicDrawUsage))
    line.setAttribute('normal', new T.BufferAttribute(new Float32Array((segments + 1) * sides * 3), 3).setUsage(T.DynamicDrawUsage))
    line.setIndex(index)
    const rope = new T.Mesh(line, nylon),
      stake = new T.Mesh(stakeShape, steel)
    rope.frustumCulled = false
    rope.castShadow = stake.castShadow = true
    rope.visible = stake.visible = false
    group.add(rope, stake)
    return { rope, stake, line, drawn: new T.Vector3(Infinity, 0, 0) }
  })
  const chocks = anchors.wheels.map(() => {
    const pair = new T.Group()
    for (const turn of [0, Math.PI]) {
      const half = new T.Mesh(wedge, paint)
      half.rotation.y = turn - Math.PI / 2
      half.castShadow = half.receiveShadow = true
      pair.add(half)
    }
    pair.visible = false
    group.add(pair)
    return pair
  })
  const ring = new T.Vector3(),
    stakePoint = new T.Vector3(),
    dir = new T.Vector3(),
    across = new T.Vector3(),
    over = new T.Vector3(),
    normal = new T.Vector3(),
    point = new T.Vector3(),
    up = new T.Vector3(0, 1, 0)
  // A slack rope hangs in a shallow curve: a span d of a rope L long sags √(3/8 · d · (L − d)).
  function draw(line: T.BufferGeometry, length: number) {
    const position = line.attributes.position as T.BufferAttribute,
      normals = line.attributes.normal as T.BufferAttribute
    dir.copy(stakePoint).sub(ring)
    const span = dir.length() || 1
    const sag = Math.sqrt(0.375 * span * Math.max(0, length - span))
    dir.divideScalar(span)
    across.crossVectors(dir, up)
    if (across.lengthSq() < 1e-6) across.set(1, 0, 0)
    across.normalize()
    over.crossVectors(across, dir)
    for (let i = 0; i <= segments; i++) {
      const t = i / segments
      point.lerpVectors(ring, stakePoint, t)
      point.y = Math.max(point.y - 4 * sag * t * (1 - t), Math.min(point.y, floor(point.x, point.z) + radius))
      for (let j = 0; j < sides; j++) {
        const a = (j / sides) * 2 * Math.PI
        normal.copy(across).multiplyScalar(Math.cos(a)).addScaledVector(over, Math.sin(a))
        const k = i * sides + j
        normals.setXYZ(k, normal.x, normal.y, normal.z)
        position.setXYZ(k, point.x + normal.x * radius, point.y + normal.y * radius, point.z + normal.z * radius)
      }
    }
    position.needsUpdate = normals.needsUpdate = true
  }
  // The ground, or a lake's ice.
  function floor(x: number, z: number) {
    const c = contact(x, z, plane.season)
    return c.ice ? c.bed : altitude(x, z)
  }
  const ringWorld = (i: number, out: T.Vector3) => root.localToWorld(out.copy(ringAt[i]))
  const wheelWorld = (i: number, out: T.Vector3) => root.localToWorld(out.set(...anchors.wheels[i]))
  return {
    ring: ringWorld,
    rope: (i: number) => plane.moorings.ropes[i],
    /** Set, whether still under its wheel or ridden over and lying there until picked up. */
    chock: (i: number) => plane.moorings.chocks[i],
    any: () => moored(plane.moorings),
    /** Tie a rope to a new stake, or cast it off. Returns why not, if not. */
    tie(i: number): true | string {
      const m = plane.moorings
      if (m.ropes[i]) {
        m.ropes[i] = null
        return true
      }
      root.updateWorldMatrix(true, false)
      ringWorld(i, ring)
      stakePoint.set(ringAt[i].x + lay[i][0], ringAt[i].y, ringAt[i].z + lay[i][1])
      root.localToWorld(stakePoint)
      const ground = contact(stakePoint.x, stakePoint.z, plane.season)
      if (!ground.ice && ground.top > ground.bed) return 'A stake won’t hold in water'
      stakePoint.y = floor(stakePoint.x, stakePoint.z) + 0.03
      // Snugged up by hand, with a finger of slack.
      m.ropes[i] = { x: stakePoint.x, y: stakePoint.y, z: stakePoint.z, length: ring.distanceTo(stakePoint) * 1.01 }
      return true
    },
    block(i: number) {
      const m = plane.moorings
      if (m.chocks[i]) m.chocks[i] = null
      else {
        root.updateWorldMatrix(true, false)
        wheelWorld(i, point)
        m.chocks[i] = { x: point.x, z: point.z }
      }
    },
    names: ringNames,
    update() {
      const m = plane.moorings
      if (!moored(m) && !group.visible) return
      group.visible = moored(m)
      root.updateWorldMatrix(true, false)
      ropes.forEach(({ rope, stake, line, drawn }, i) => {
        const r = m.ropes[i]
        const shown = rope.visible
        rope.visible = stake.visible = !!r
        if (!r) return
        stakePoint.set(r.x, r.y, r.z)
        ringWorld(i, ring)
        if (shown && drawn.distanceToSquared(ring) < 1e-6 && stake.position.equals(stakePoint)) return
        drawn.copy(ring)
        stake.position.copy(stakePoint)
        draw(line, r.length)
      })
      chocks.forEach((pair, i) => {
        const c = m.chocks[i]
        const fresh = !pair.visible
        pair.visible = !!c
        if (!c || !(fresh || pair.position.x !== c.x || pair.position.z !== c.z)) return
        const r = plane.gear.radius
        pair.position.set(c.x, floor(c.x, c.z), c.z)
        // A 12 cm wedge meets the tyre this far ahead of and behind the axle.
        pair.children[0].position.z = Math.sqrt(r * r - (r - 0.12) ** 2) - 0.03
        pair.children[1].position.z = -pair.children[0].position.z
        pair.rotation.y = -plane.heading
      })
    },
    dispose() {
      group.removeFromParent()
      for (const r of ropes) r.line.dispose()
      stakeShape.dispose()
      wedge.dispose()
      for (const m of [nylon, steel, paint]) m.dispose()
    },
  }
}
