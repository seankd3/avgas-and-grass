// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { altitude, approach, bank, stripDistance, strips } from '../land'
import { freshwaterKind, inland, loadRegion } from '../worldsim'
import { terrainPatch } from '../env/perimeter'
import { channelGeometry } from '../env/water/channel'
import { plant, size } from '../env/plant'
import { collisions } from '../collision'
import { siding } from '../places/materials'
import { Plane, neutral } from '../flight'
import type { Obstacle } from '../world'
import { generateSites, siteClearing } from './sites'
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
})
