// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { altitude, approach, bank, stakedStrip, stripDistance, strips, tidalLake } from '../land'
import { freshwaterKind, inland, loadRegion } from '../worldsim'
import { terrainPatch } from '../env/perimeter'
import { channelGeometry } from '../env/water/channel'
import { plant, size } from '../env/plant'
import { collisions } from '../collision'
import { siding } from '../places/materials'
import { Plane, neutral } from '../flight'
import { body, physics } from '../player/body'
import { createEffects } from '../fx'
import { drop as waterDrop } from '../fx/particles'
import { Atmosphere } from '../weather/atmosphere'
import type { Obstacle } from '../world'
import { discoveryNear, generateSites, siteClearing } from './sites'
import { wilderness } from './wrecks'
import { baseline, seasonModifiers } from './seasons'
import { contact } from './water'

function validate() {
  const sites = generateSites()
  expect(sites).toEqual(generateSites())
  expect(sites.map((s) => s.kind)).toEqual(['woods', 'lake', 'survey', 'bank'])
  for (const s of sites) {
    expect(altitude(s.x, s.z)).toBe(s.y)
    expect(approach(s.x, s.z)).toBe(false)
    expect(s.salvageParts.length).toBeGreaterThan(1)
    for (const field of strips) expect(stripDistance(field, s.x, s.z)).toBeGreaterThan(500 + s.radius)
    if (s.kind === 'lake') {
      const depth = Math.max(-s.y, inland(s.x, s.z))
      expect(depth).toBeGreaterThan(1.8)
      expect(depth).toBeLessThan(3.5)
    } else {
      expect(s.y).toBeGreaterThan(0)
      expect(inland(s.x, s.z)).toBe(0)
      expect(bank(s.x, s.z)).toBeGreaterThan(0)
    }
    for (let x = -3; x <= 3; x++)
      for (let z = -3; z <= 3; z++) {
        const u = s.x + x,
          v = s.z + z,
          h = altitude(u, v)
        expect(Math.hypot(altitude(u + 1, v) - h, altitude(u, v + 1) - h)).toBeLessThan(0.5)
      }
  }
}

it('keeps the analytic valley playable when survey tiles are disabled', () => {
  validate()
  const lake = generateSites()[1]
  expect(contact(lake.x, lake.z, seasonModifiers('winter'))).toMatchObject({ bed: 0, top: 0, ice: true })
})

describe('surveyed valley', () => {
  beforeAll(async () => {
    await loadRegion(async (r, c) => gunzipSync(await readFile('public/worldsim/' + r + '-' + c + '.bin')))
  })
  it('samples the shipped terrain, leaving room for the overgrown strip and spruce clearing', () => {
    validate()
    const sites = generateSites()
    console.table(sites.map(({ kind, x, y, z }) => ({ kind, x, y, z, depth: inland(x, z) })))
    expect(freshwaterKind(sites[1].x, sites[1].z)).toBe('lake')
    for (const s of [sites[0], sites[2]]) {
      const stems = plant(Math.floor(s.x / size), Math.floor(s.z / size))
      expect(stems.some((t) => siteClearing(t.x, t.z))).toBe(false)
      expect(stems.length).toBeGreaterThan(0)
    }
  })

  it('uses a common level for rendered water, winter tyres and summer immersion', () => {
    const { x, z, y } = generateSites()[1]
    let season = seasonModifiers('winter')
    const plane = new Plane(() => season)
    const level = y + inland(x, z)
    plane.place(x, z, 0)
    for (let i = 0; i < 360; i++) plane.tick(neutral)
    expect(plane.ground).toBe(true)
    expect(plane.crash).toBe('')
    expect(plane.y - plane.clearance).toBeCloseTo(level, 1)
    for (const wheel of plane.wheelContacts) {
      expect(wheel.water).toBe(0)
      expect(wheel.surface?.kind).toBe('ice')
      expect(wheel.surface?.grip).toBeLessThan(0.15)
      expect(wheel.surface?.roughness).toBeLessThan(0.05)
    }
    season = baseline
    plane.tick(neutral)
    expect(plane.wheelContacts.every((w) => w.water > 1.2)).toBe(true)
    expect(contact(x, z, seasonModifiers('spring-breakup')).top).toBeCloseTo(level)
    // Refreezing after thawing must settle onto ice cleanly rather than catapulting the aircraft.
    for (let i = 0; i < 359; i++) plane.tick(neutral)
    season = seasonModifiers('winter')
    let peakVy = 0
    let peakAgl = 0
    for (let i = 0; i < 360; i++) {
      plane.tick(neutral)
      peakVy = Math.max(peakVy, plane.vy)
      peakAgl = Math.max(peakAgl, plane.y - plane.clearance - level)
    }
    expect(peakVy).toBeLessThan(1.5)
    expect(peakAgl).toBeLessThan(1.5)
    expect(plane.ground).toBe(true)
  })

  it('discovers the sunken floatplane from walkable autumn shore, lets a thawed pilot escape, crosses winter lake shores, and keeps wheel FX on ice', async () => {
    const sites = generateSites()
    const lake = sites[1]
    expect(lake.vantage).toBeDefined()
    const shore = lake.vantage!
    const shoreWater = contact(shore.x, shore.z, baseline)
    expect(shoreWater.top - shoreWater.bed).toBeLessThanOrEqual(0.05)
    expect(discoveryNear(sites, [], shore, baseline)?.found).toBe(lake)
    // In winter the ice is walkable, so discovery strictly uses the 12 m / 65 m site distances.
    const winterSeason = seasonModifiers('winter')
    expect(discoveryNear(sites, [], shore, winterSeason)?.found).toBeUndefined()
    expect(discoveryNear(sites, [], { x: lake.x + 80, z: lake.z }, winterSeason)).toBeUndefined()

    // Spring must not raise a +0.85 m water ring around tidal Loon Lake's dry bank,
    // while flowing headwater creeks keep river classification and full spring flood response.
    const spring = seasonModifiers('spring-breakup')
    expect(contact(-8920, -1174, spring).top).toBeLessThanOrEqual(0.05)
    expect(contact(-8920, -1172, spring).top - contact(-8920, -1172, spring).bed).toBe(0)
    for (const [cx, cz] of [
      [1344, -18014],
      [-7870, -16054],
    ]) {
      expect(tidalLake(cx, cz)).toBe(false)
      expect(contact(cx, cz, spring).top).toBeCloseTo(0.85, 2)
      expect(contact(cx, cz, winterSeason).ice).toBe(false)
    }

    // Thawing under a standing pilot over flat deep Loon Lake with gravity and 60 Hz Rapier
    // stepping must keep eyes cleanly above water and allow swimming in all four directions.
    let season = winterSeason
    const hull = new T.Group()
    hull.position.set(0, 100, 0)
    const phys = await physics([], hull, () => season)
    try {
      const stepGravity = (vx: number, vz: number, steps: number) => {
        let vy = 0
        const dt = 1 / 60
        for (let i = 0; i < steps; i++) {
          vy -= 9.81 * dt
          const r = phys.move(new T.Vector3(vx * dt, vy * dt, vz * dt))
          if (r.grounded && vy < 0) vy = 0
          phys.step(dt)
        }
      }
      phys.place(new T.Vector3(-8920, 0, -4650))
      season = baseline
      stepGravity(0, 0, 120)
      const eyes = phys.feet.y + phys.height - body.eye
      expect(eyes).toBeGreaterThan(0.35)
      for (const [dx, dz] of [
        [2.5, 0],
        [-2.5, 0],
        [0, 2.5],
        [0, -2.5],
      ]) {
        const sx = phys.feet.x, sz = phys.feet.z
        stepGravity(dx, dz, 30)
        expect(Math.hypot(phys.feet.x - sx, phys.feet.z - sz)).toBeGreaterThan(0.5)
        expect(phys.feet.y + phys.height - body.eye).toBeGreaterThan(0.35)
      }
      // Crouched pilot thawed over deep lake must also keep eyes cleanly above water.
      expect(phys.resize(body.crouching)).toBe(true)
      stepGravity(0, 0, 120)
      expect(phys.feet.y + phys.height - body.eye).toBeGreaterThan(0.35)
      expect(phys.resize(body.standing)).toBe(true)

      // Exposed autumn low-water gravel around cutbank must remain walkable.
      season = seasonModifiers('autumn', true)
      phys.place(new T.Vector3(-77, altitude(-77, 6160), 6160))
      stepGravity(-2.5, 0, 120)
      expect(phys.feet.x).toBeLessThan(-80)

      // Winter Loon Lake shore crossing around x=-8920 (z=-1170 dry -> z=-1180 ice and back).
      season = winterSeason
      phys.place(new T.Vector3(-8920, altitude(-8920, -1165), -1165))
      const south = new T.Vector3(0, 0, -0.15)
      for (let i = 0; i < 140; i++) phys.move(south)
      expect(phys.feet.z).toBeLessThan(-1178)
      const north = new T.Vector3(0, 0, 0.15)
      for (let i = 0; i < 140; i++) phys.move(north)
      expect(phys.feet.z).toBeGreaterThan(-1168)
    } finally {
      phys.dispose()
    }

    // Wheel FX on winter Loon Lake must not emit water drops, and elevated lake tracks sit on ice.
    const scene = new T.Scene(), root = new T.Group(), air = new Atmosphere()
    const left = new T.Object3D(), right = new T.Object3D()
    left.name = 'Left axle'
    right.name = 'Right axle'
    left.position.set(-1, -1, 0)
    right.position.set(1, -1, 0)
    root.add(left, right)
    scene.add(root)
    const fx = createEffects(scene, root, air)
    const winter = seasonModifiers('winter')
    const p = new Plane(() => winter)
    p.place(-8920, -4650, 0)
    p.vx = 0; p.vz = -10
    for (let i = 0; i < 20; i++) p.tick(neutral)
    root.position.set(p.x, p.y, p.z)
    root.updateMatrixWorld(true)
    fx.update(1 / 60, p, { rpm: 1200, running: true }, false, false)
    expect(p.wheelContacts[0].surface?.kind).toBe('ice')
    expect(p.wheelContacts[0].water).toBe(0)
    // Inspect the actual instanced particle pools on scene.children (non-vacuous).
    const pools = scene.children.filter(
      (c): c is T.Mesh => c instanceof T.Mesh && c.geometry instanceof T.InstancedBufferGeometry && !!c.geometry.attributes.shape,
    )
    expect(pools.length).toBeGreaterThan(0)
    let waterDrops = 0
    for (const m of pools) {
      const g = m.geometry as T.InstancedBufferGeometry
      const shape = g.attributes.shape as T.InterleavedBufferAttribute
      for (let i = 0; i < g.instanceCount; i++) {
        if (Math.abs(shape.getZ(i) - waterDrop) < 0.01) waterDrops++
      }
    }
    expect(waterDrops).toBe(0)
    // On the elevated frozen lake (~749.4 m over 746 m bed), ice contact elevation sits at lake surface.
    expect(contact(lake.x, lake.z, winter).bed).toBeCloseTo(lake.y + inland(lake.x, lake.z), 2)
    fx.dispose()
  })

  it('streams floodable triangles and marks the high lake as ice-capable', () => {
    for (const s of generateSites().filter((s) => s.kind === 'lake' || s.kind === 'bank')) {
      const tile = terrainPatch(Math.floor(s.x / 32) * 32, Math.floor(s.z / 32) * 32, 32)
      const water = channelGeometry(tile, altitude)!
      const { position, flow, response } = water.attributes
      let samples = 0
      for (let i = 0; i < position.count; i++) {
        if (flow.getW(i) < 0 || Math.hypot(position.getX(i) - s.x, position.getZ(i) - s.z) > 3) continue
        expect(response.getX(i)).toBe(s.kind === 'lake' ? -1 : 1)
        if (s.kind === 'bank' && flow.getZ(i) < 0) expect(flow.getZ(i) + 0.85).toBeGreaterThan(0)
        samples++
      }
      expect(samples).toBeGreaterThan(1)
      water.dispose()
      tile.dispose()
    }
  })

  it('batches the sites, registers solid props, culls by distance and releases only owned resources', async () => {
    const scene = new T.Scene(),
      obstacles: Obstacle[] = []
    const material = siding(),
      trim = new T.MeshStandardMaterial()
    const shared = vi.spyOn(material, 'dispose')
    const batch = wilderness(scene, obstacles, { material, trim })
    const dispose = vi.fn()
    const counts: Record<string, number> = {}
    const collision = await collisions(obstacles)
    try {
      for (const s of batch.sites) {
        const root = scene.getObjectByName(s.name)!
        const eye = root.position.clone()
        batch.update(eye)
        expect(root.visible).toBe(true)
        counts[s.kind] = root.children.length
        expect(root.children.length).toBeGreaterThan(0)
        expect(root.children.length).toBeLessThanOrEqual(2)
        for (const mesh of root.children as T.Mesh[]) {
          expect([material, trim]).toContain(mesh.material)
          expect(Array.isArray(mesh.material)).toBe(false)
          mesh.geometry.addEventListener('dispose', dispose)
        }
        const bounds = new T.Box3().setFromObject(root, true)
        if (s.kind === 'lake') expect(bounds.max.y).toBeLessThan(contact(s.x, s.z).top)
        if (s.kind === 'bank')
          expect(bounds.max.y).toBeLessThan(contact(s.x, s.z, seasonModifiers('spring-breakup')).top)
        const o = obstacles.find((o) => Math.hypot(o.x - s.x, o.z - s.z) < s.radius)!
        expect(collision.blocked(new T.Vector3(o.x, o.y + o.h / 2, o.z))).toBe(true)
      }
      console.log('Site draws', counts)
      batch.update(new T.Vector3(0, 5000, 0))
      expect(scene.children.every((root) => !root.visible)).toBe(true)
      batch.dispose()
      batch.dispose()
      expect(dispose).toHaveBeenCalledTimes(Object.values(counts).reduce((a, b) => a + b, 0))
      expect(scene.children).toHaveLength(0)
      expect(obstacles).toHaveLength(0)
      expect(shared).not.toHaveBeenCalled()
    } finally {
      collision.dispose()
      batch.dispose()
      material.dispose()
      trim.dispose()
    }
  })

  it('ignores user-staked strips when validating wilderness site footprints', () => {
    const first = generateSites()[0]
    const staked = stakedStrip('Field Clearing', 'grass', first.x + 80, first.z, 220, 20, first.y, 0)
    strips.push(staked)
    try {
      expect(() => generateSites()).not.toThrow()
    } finally {
      const idx = strips.indexOf(staked)
      if (idx >= 0) strips.splice(idx, 1)
    }
  })
})
