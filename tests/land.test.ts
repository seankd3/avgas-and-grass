import { townGap } from '../src/clearings'
import { expect, it } from 'vitest'
import { altitude, bank, barren, falls, ice, localPoint, strips, surveyLimit, worldBounds } from '../src/land'
import { ecology, farHeight, freshwaterKind, inland, region, Region, runoff, signedInland, wayGap, coverWidth, surveyStep, surveyWidth, towns } from '../src/worldsim'
import { placesFrom } from '../src/career/places'
import { awayLayout, homeLayout } from '../src/career/office'
import { createTerrainFields } from '../src/env/fields'
import survey from '../src/survey.json'
import { sampleSurface } from '../src/surface'
import { exteriorTile, terrainPatch } from '../src/env/perimeter'
import { patch, row } from '../src/env/patch'
import { plant } from '../src/env/plant'
import { distantRoots } from '../src/env/treeline'
import { channelGeometry } from '../src/env/water/channel'
import { Plane, neutral } from '../src/flight'
import { lake, stream } from './spots'

const data = region!
const n = surveyWidth
const at = (x: number, z: number) => Math.round((z + surveyLimit) / surveyStep) * n + Math.round((x + surveyLimit) / surveyStep)

it('gives every field the stories know a level bed on ground that suits it', () => {
  const ports = strips.slice(10)
  expect(strips.slice(0, 10).map(s => s.name)).toEqual(['Spruce Creek', 'Otter Bar', 'Tamarack', 'Copper Jack', 'Loon Lake',
    'Split Tail', 'Blue Tongue', 'Needle Pass', 'Cape Seal', 'Last Light'])
  // Towns bring fields of their own.
  for (const s of ports) expect(towns.some(t => t.name === s.name), s.name).toBe(true)
  expect(strips[0]).toMatchObject({ x: 0, z: -190, heading: 0 })
  const places = placesFrom(strips)
  for (const [i, s] of strips.entries()) {
    const layout = i ? awayLayout(places[i]) : homeLayout(places[i])
    const points = [layout.fuel, ...Array.from({ length: 12 }, (_, k) => layout.pad(k))]
    if (!i) points.push((layout as ReturnType<typeof homeLayout>).office)
    for (const across of [-s.width / 2, 0, s.width / 2])
      for (let k = -10; k <= 10; k++) points.push(localPoint(s, across, s.length * k / 20))
    for (const p of points) {
      expect(altitude(p.x, p.z), s.name).toBeCloseTo(s.y, 4)
      expect(inland(p.x, p.z), s.name).toBe(0)
    }
    expect(Math.max(Math.abs(s.x), Math.abs(s.z))).toBeLessThan(surveyLimit)
  }
  const named = (name: string) => strips.find(s => s.name === name)!
  expect(ice(named('Blue Tongue').x, named('Blue Tongue').z)).toBeGreaterThan(0.9)
  expect(named('Needle Pass').y).toBeGreaterThan(500)
  expect(bank(named('Cape Seal').x, named('Cape Seal').z)).toBeLessThan(600)
})

it('leaves a clear way in to every field', () => {
  for (const s of strips)
    for (const end of s.oneWay ? [1] : [-1, 1])
      for (let d = 0; d < 1400; d += 20) {
        const { x, z } = localPoint(s, 0, end * (s.length / 2 + d))
        if (altitude(x, z) > s.y + 2 + 0.075 * d) throw Error(`${s.name} is blocked ${d} m out`)
      }
})

it('never lets water stand higher downstream', () => {
  const { head, water } = data
  for (const area of [500, 3000, 20000]) {
    let { x, z } = stream(area)
    let level = Infinity
    for (let k = 0; k < 6000; k++) {
      const code = water[at(x, z)]
      if (code === 255 || Math.max(Math.abs(x), Math.abs(z)) > surveyLimit - 100) break
      if (code) {
        // The head is stored in decimetres. Confluences may share one.
        expect(head[at(x, z)]).toBeLessThanOrEqual(level + 8)
        level = Math.min(level, head[at(x, z)])
      }
      const way = runoff(x, z, true)!
      x += surveyStep * Math.cos(way.angle)
      z += surveyStep * Math.sin(way.angle)
    }
    expect(level).toBeLessThan(Infinity)
  }
})

it('holds every lake in by its banks', () => {
  const { head, water } = data, last = n - 1
  const still = (i: number) => water[i] > 0 && water[i] <= 220
  let banks = 0, spilling = 0
  for (let r = 1; r < last; r++) for (let c = 1; c < last; c++) {
    const i = r * n + c
    if (!still(i)) continue
    for (const j of [i - 1, i + 1, i - n, i + n]) {
      if (water[j]) continue
      banks++
      // Heights are in decimetres. An outlet may step down a little.
      if (head[j] < head[i] - 20) spilling++
    }
  }
  expect(banks).toBeGreaterThan(1000)
  expect(spilling / banks).toBeLessThan(0.005)
})

it('beds its roads into the hill, keeps them bare and bridges the streams they meet', () => {
  let bed = 0, steep = 0
  for (let z = -surveyLimit; z < surveyLimit; z += 20)
    for (let x = -surveyLimit; x < surveyLimit; x += 20) {
      if (wayGap(x, z) > -0.5 || inland(x, z) || bank(x, z) < 10) continue
      bed++
      if (!barren(x, z)) throw Error(`Plants on the road at ${x}, ${z}`)
      if (sampleSurface(x, z).kind !== 'gravel') throw Error(`Soft road at ${x}, ${z}`)
      if (Math.hypot(altitude(x + 5, z) - altitude(x - 5, z), altitude(x, z + 5) - altitude(x, z - 5)) / 10 > 0.4) steep++
    }
  expect(bed).toBeGreaterThan(100)
  expect(steep).toBeLessThan(0.12 * bed)
  expect(survey.bridges.length).toBeGreaterThan(2)
  for (const b of survey.bridges) {
    // A deck is straight, so its middle strays a little from a bend in the road.
    expect(wayGap(b.x, b.z)).toBeLessThan(0.6)
    let wet = false
    for (let k = -b.span / 2; k <= b.span / 2; k += 2)
      wet ||= signedInland(b.x + k * Math.sin(b.heading), b.z - k * Math.cos(b.heading)) > 0
    expect(wet).toBe(true)
  }
})

it('holds plants, soil and ice in range, and all of them somewhere', () => {
  const peaks: Record<string, number> = {}, ages = new Set<number>()
  for (let z = -surveyLimit; z <= surveyLimit; z += 200)
    for (let x = -surveyLimit; x <= surveyLimit; x += 200) {
      const { burnAge, ...fields } = ecology(x, z)!
      ages.add(burnAge)
      for (const [name, value] of Object.entries(fields)) {
        if (!(value >= 0 && value <= 1)) throw Error(name + ' out of range')
        peaks[name] = Math.max(peaks[name] ?? 0, value)
      }
    }
  expect(Object.keys(peaks)).toHaveLength(16)
  expect(Math.min(...Object.values(peaks))).toBeGreaterThan(0.01)
  // This coast is too wet to burn. 255 stands for never.
  expect(Math.max(...ages)).toBe(255)
  expect(ecology(surveyLimit + 1, 0)).toBeUndefined()
})

it('floats an aircraft on a lake at the height the water is drawn', () => {
  const { x, z } = lake(1.8)
  const p = new Plane()
  p.x = x
  p.z = z
  const level = altitude(x, z) + inland(x, z)
  const u = Math.floor(x / 4) * 4, v = Math.floor(z / 4) * 4
  const tile = patch(u, v, 64), water = channelGeometry(tile, altitude)!
  expect(water.attributes.position.getY(0)).toBeCloseTo(level, 1)
  water.dispose()
  tile.dispose()
  p.y = p.clearance + level
  p.ground = false
  for (let t = 0; t < 1; t += 1 / 120) p.tick(neutral)
  expect(p.crash).toBe('')
  expect(p.ground).toBe(true)
  expect(p.y).toBeLessThan(p.clearance + level)
})

it('finds fresh water from its index at every seam and never wraps around an edge', () => {
  let checked = 0
  for (let z = -surveyLimit; z <= surveyLimit; z += 160)
    for (let x = -surveyLimit; x <= surveyLimit; x += 160) {
      const code = data.water[at(x, z)]
      if (!code || code === 255) continue
      if (!data.hasFreshwater(x - 64, z - 64, 32, 0) && !data.hasFreshwater(x - 16, z - 16, 32, 0)) throw Error(`Missing water at ${x}, ${z}`)
      checked++
    }
  expect(checked).toBeGreaterThan(50)
  expect(data.hasFreshwater(surveyLimit + 1000, 0, 128, 0)).toBe(false)
  const made = new Region(0, 0, 'chart'), alone = new Region(0, 0, 'chart')
  made.water[5 * n] = made.water[5 * n + 1] = made.water[5 * n - 1] = alone.water[5 * n - 1] = 235
  const x = surveyLimit - 2, z = -surveyLimit + 4 * surveyStep + 5
  expect(signedInland(x, z, made)).toBeCloseTo(signedInland(x, z, alone), 6)
  expect(made.habitat.byteLength).toBe(0)
})

it('hands the terrain its plants, gravel, snow and ice without shifting them', () => {
  const { cover, relief, dispose } = createTerrainFields()!
  let disposed = 0
  for (const texture of [cover.value, relief.value]) texture.addEventListener('dispose', () => disposed++)
  expect(cover.value.image.width).toBe(coverWidth)
  expect(relief.value.image.width).toBe(surveyWidth)
  const layer = 4 * coverWidth * coverWidth, bytes = cover.value.image.data as Uint8Array
  const h = bytes.subarray(0, layer), s = bytes.subarray(layer, 2 * layer)
  const peak = Array(8).fill(0)
  for (let j = 0; j < coverWidth; j += 22)
    for (let i = 0; i < coverWidth; i += 22) {
      const k = 4 * (j * coverWidth + i), x = i * 20 - surveyLimit, z = j * 20 - surveyLimit
      const site = ecology(x, z)!
      // Towns are drained. Everywhere else the wet ground is as surveyed.
      const drained = townGap(x, z) < 24 && h[k + 1] / 255 < site.moisture
      if (townGap(x, z) < 0 && h[k + 1] > 105) throw Error(`Bog under a town at ${x}, ${z}`)
      if ((!drained && Math.abs(h[k + 1] / 255 - site.moisture) > 0.002) || Math.abs(s[k + 2] / 255 - site.scree) > 0.002 ||
        Math.abs(s[k + 1] / 255 - data.glacier[j * coverWidth + i] / 255) > 0.002) throw Error(`Misaligned at ${x}, ${z}`)
      for (let c = 0; c < 4; c++) {
        peak[c] = Math.max(peak[c], h[k + c])
        peak[c + 4] = Math.max(peak[c + 4], s[k + c])
      }
    }
  // The last is burnt ground, which a wet coast may lack.
  expect(Math.min(...peak.slice(0, 7))).toBeGreaterThan(60)
  // The roads lie in the third, as the game reads them from the survey.
  const w = bytes.subarray(2 * layer), n = coverWidth * coverWidth
  for (let i = 0; i < n; i += 97) if (w[4 * i] !== data.ways![i] || w[4 * i + 1] !== data.ways![n + i]) throw Error(`Misplaced road at ${i}`)
  dispose()
  expect(disposed).toBe(2)
})

it('runs on past the close survey without a cliff, across the whole of the map', () => {
  expect(worldBounds.maxX - worldBounds.minX).toBe(206000)
  expect(worldBounds.maxZ - worldBounds.minZ).toBe(302000)
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, -1], [0, 1]])
    for (let t = -21000; t <= 21000; t += 240) {
      const x = surveyLimit * dx + t * dz, z = surveyLimit * dz + t * dx
      const inside = altitude(x - dx * 0.01, z - dz * 0.01), outside = altitude(x + dx * 0.01, z + dz * 0.01)
      if (!(Math.abs(inside - outside) < 0.5)) throw Error(`Step of ${outside - inside} m at ${x}, ${z}`)
    }
  let land = 0, sea = 0, top = 0
  for (let z = worldBounds.minZ; z < worldBounds.maxZ; z += 3000)
    for (let x = worldBounds.minX; x < worldBounds.maxX; x += 3000) {
      const y = altitude(x, z)
      if (!Number.isFinite(y) || (Math.abs(y) > 1 && y > 0 !== bank(x, z) > 0)) throw Error(`Invalid shore at ${x}, ${z}`)
      y > 0 ? land++ : sea++
      top = Math.max(top, farHeight(x, z))
    }
  expect(land).toBeGreaterThan(2000)
  expect(sea).toBeGreaterThan(1000)
  expect(top).toBeGreaterThan(2500)
})

it('shades distant forest into the ground without planting trees out there', () => {
  const s = surveyLimit
  expect(exteriorTile(s - 496, 5120, 1024)).toBe(false)
  expect(exteriorTile(s + 528, 5120, 1024)).toBe(true)
  expect(barren(s + 1100, 5440)).toBe(true)
  expect(distantRoots(s + 528, 5120).roots.length).toBe(0)
  expect(plant(Math.ceil((s + 500) / 192) + 1, 26)).toHaveLength(0)
  let wooded = 0
  for (const [x, z] of [[24576, 0], [-28672, 0], [0, -28672], [24576, -28672], [-28672, -28672]]) {
    const { biome } = terrainPatch(x, z, 4096).attributes
    for (let k = 0; k < row * row; k++) if (biome.getZ(k) > 0.3) wooded++
  }
  expect(wooded).toBeGreaterThan(10)
})

it('hangs every waterfall between two reaches of the same stream', () => {
  for (const f of falls) expect(['stream', 'lake']).toContain(freshwaterKind(f.x, f.z) ?? (bank(f.x, f.z) < 0 ? 'lake' : 'none'))
})
