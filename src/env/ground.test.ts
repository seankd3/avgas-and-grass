// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { altitude, approach, apron, bank, localPoint, stripDistance, strips } from '../land'
import { inland, loadRegion } from '../worldsim'
import { camp } from '../places/destinations'
import { supplies } from '../places/settlements'
import { Yard } from '../places/yard'
import { clearFootprint } from './alpine/footprint'
import { groundModels } from './boughs'
import { capacity, groundPlots } from './flora/cover'
import { shadeField } from './shade'
import { sunlight } from './weather'
import { plotSize } from './stands'
import { groundBatch } from './groundBatch'
import { groundRelief } from './tundra'

it('casts shadows across plot seams and clears the reused slot after travelling', () => {
  const tree = { x: -2, z: 12, h: 14, width: 6 }
  const field = shadeField(
    () => {},
    (i, j) => (i === -1 && !j ? [tree] : []),
  )
  const pos = new T.Vector3()
  field.update(pos)
  const texels = field.texture.image.data!
  const width = field.texture.image.width
  const shade = () => texels[10 * width + 2]
  expect(shade()).toBeLessThan(128)
  field.update(pos.set(plotSize * 8, 0, 0))
  expect(shade()).toBe(255)
  field.update(pos.set(0, 0, 0))
  expect(shade()).toBeLessThan(128)
  field.texture.dispose()
})

it('limits the length of a low-sun tree stamp without raising the terrain light', () => {
  const saved = sunlight.clone()
  const tree = { x: 6, z: 12, h: 8, width: 5 }
  const field = shadeField(() => {}, (x, z) => x === 0 && z === 0 ? [tree] : [])
  try {
    sunlight.set(-1, .059, 0).normalize()
    field.update(new T.Vector3())
    const { data, width } = field.texture.image
    // At 1.5 m per pixel, the 8 m tree casts about 50 m of shade, not 136 m.
    expect(data![8 * width + 20]).toBeLessThan(255)
    expect(data![8 * width + 60]).toBe(255)
    expect(sunlight.y).toBeCloseTo(.059, 3)
  } finally {
    sunlight.copy(saved)
    field.texture.dispose()
  }
})

it('keeps rocks, scrub and woody debris deterministic and off the landing roll', () => {
  for (const [x, z] of [
    [384, -1152],
    [-64, -256],
    [0, -2560],
  ]) {
    const g = groundBatch(x, z, 128)!
    const p = g.getAttribute('position')
    expect(p.count).toBeGreaterThan(20)
    expect(groundBatch(x, z, 128)!.getAttribute('position').array).toEqual(p.array)
    for (let i = 0; i < p.count; i++) {
      if (strips.some((s) => stripDistance(s, p.getX(i), p.getZ(i)) < 0))
        throw Error('obstructed strip')
    }
    g.dispose()
  }
})

it('filters grit and litter independently, with no tilt in the distant mip', () => {
  const map = groundRelief()
  const { data, width, height, depth } = map.image
  if (!data) throw Error('Missing ground texture')
  expect(depth).toBe(2)
  expect(data.byteLength).toBeLessThanOrEqual(8 * 1024 * 1024)
  expect(map.generateMipmaps).toBe(true)
  expect(map.minFilter).toBe(T.LinearMipmapLinearFilter)
  expect([map.wrapS, map.wrapT]).toEqual([T.RepeatWrapping, T.RepeatWrapping])
  const count = width * height
  const layers = [0, 1].map((layer) => {
    let dx = 0, dz = 0, relief = 0, tint = 0
    for (let i = layer * count * 4; i < (layer + 1) * count * 4; i += 4) {
      dx += data[i] - 127.5
      dz += data[i + 1] - 127.5
      relief += (data[i] - 127.5) ** 2 + (data[i + 1] - 127.5) ** 2
      tint += data[i + 3]
    }
    expect(Math.abs(dx / count)).toBeLessThan(1)
    expect(Math.abs(dz / count)).toBeLessThan(1)
    return { relief, tint }
  })
  const [litter, gravel] = layers
  expect(litter.relief).toBeGreaterThan(0)
  expect(gravel.relief).toBeGreaterThan(litter.relief)
  expect(litter.tint).toBeGreaterThan(gravel.tint)
  map.dispose()
})

describe('surveyed ground props', () => {
  beforeAll(async () => {
    await loadRegion(async (row, col) => gunzipSync(await readFile(`public/worldsim/${row}-${col}.bin`)))
  })

  it('protects the entire prop radius at the sides and ends of the Needle Pass approach', () => {
    const strip = strips.find(s => s.name === 'Needle Pass')!
    for (const [across, along] of [[63, -400], [0, -strip.length / 2 - 441]]) {
      const { x, z } = localPoint(strip, across, along)
      expect(clearFootprint(x, z, 0.5)).toBe(true)
      expect(clearFootprint(x, z, 2)).toBe(false)
    }
  })

  it('leaves room for the Loon Lake pier beyond the approach', () => {
    const lodge = strips.find(s => s.type === 'lodge')!
    const { x, z } = localPoint(lodge, 100, 24)
    expect(clearFootprint(x, z, 0.5)).toBe(true)
    expect(clearFootprint(x, z, 2)).toBe(false)
  })

  it('excludes the collision footprints of every settlement, including the Tamarack store', () => {
    for (const s of strips) {
      const shell = new Yard(s, [])
      camp(shell, new Yard(s, shell.obstacles), [])
      expect(shell.obstacles.length).toBeGreaterThan(0)
      for (const o of shell.obstacles)
        for (const x of [o.x - o.w / 2, o.x + o.w / 2])
          for (const z of [o.z - o.d / 2, o.z + o.d / 2])
            if (clearFootprint(x, z, 0)) throw Error(`unprotected ${s.name} yard at ${x}, ${z}`)
    }
  })

  it('keeps riverbank turf and rocks clear of shoreline supply docks', () => {
    const otter = strips.find(s => s.type === 'outpost')!
    const shell = new Yard(otter, [])
    camp(shell, new Yard(otter, shell.obstacles), [])
    const deck = shell.obstacles.filter(o => Math.abs(o.h - 0.37) < 0.01)
    expect(deck.length).toBeGreaterThan(0)
    const minX = Math.min(...deck.map(o => o.x - o.w / 2))
    const maxX = Math.max(...deck.map(o => o.x + o.w / 2))
    const minZ = Math.min(...deck.map(o => o.z - o.d / 2))
    const maxZ = Math.max(...deck.map(o => o.z + o.d / 2))
    const left = Math.floor(minX / 128) * 128
    const top = Math.floor(minZ / 128) * 128
    for (let gx = left; gx <= maxX; gx += 128)
      for (let gz = top; gz <= maxZ; gz += 128) {
        const g = groundBatch(gx, gz, 128)
        if (!g) continue
        const p = g.getAttribute('position')
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
          if (x >= minX && x <= maxX && z >= minZ && z <= maxZ)
            expect(y, `turf/rock inside Otter Bar dock at (${x.toFixed(2)}, ${z.toFixed(2)})`).toBeLessThan(deck[0].y)
        }
        g.dispose()
      }
  })

  it('keeps brush cards and close-range flora clear of Tamarack supply shelters', () => {
    const village = strips.find(s => s.type === 'village')!
    const shell = new Yard(village, [])
    supplies(shell, new Yard(village, shell.obstacles))
    expect(shell.obstacles.length).toBeGreaterThan(0)
    const minX = Math.min(...shell.obstacles.map(o => o.x - o.w / 2))
    const maxX = Math.max(...shell.obstacles.map(o => o.x + o.w / 2))
    const minZ = Math.min(...shell.obstacles.map(o => o.z - o.d / 2))
    const maxZ = Math.max(...shell.obstacles.map(o => o.z + o.d / 2))
    const inside = (x: number, z: number) =>
      shell.obstacles.some(o => Math.abs(x - o.x) <= o.w / 2 && Math.abs(z - o.z) <= o.d / 2)
    // 1. Check groundBatch brush cards & props across every plot covering Tamarack supply shelters.
    for (let gx = Math.floor(minX / 128) * 128; gx <= maxX; gx += 128)
      for (let gz = Math.floor(minZ / 128) * 128; gz <= maxZ; gz += 128) {
        const g = groundBatch(gx, gz, 128)
        if (!g) continue
        const p = g.getAttribute('position')
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), z = p.getZ(i)
          expect(inside(x, z), `groundBatch vertex inside Tamarack shelter at (${x.toFixed(2)}, ${z.toFixed(2)})`).toBe(false)
        }
        g.dispose()
      }
    // 2. Check close-range groundPlots flora (grass, shrubs, fallen logs, river brush) around each shelter.
    const { cover, log } = groundModels()
    const material = new T.MeshBasicMaterial()
    const batch = (geometry: T.BufferGeometry) => new T.InstancedMesh(geometry, material, capacity)
    const plants = cover.map(batch)
    const logs = batch(log), alder = batch(cover[0]), willow = batch(cover[0])
    const meshes = [...plants, logs, alder, willow]
    const scatter = groundPlots(altitude, plants, logs, alder, willow)
    const mat = new T.Matrix4(), v = new T.Vector3()
    for (const o of shell.obstacles) {
      for (const m of meshes) m.count = 0
      scatter(new T.Vector3(o.x, altitude(o.x, o.z) + 1.7, o.z))
      for (const m of meshes) {
        const p = m.geometry.getAttribute('position')
        for (let i = 0; i < m.count; i++) {
          m.getMatrixAt(i, mat)
          for (let j = 0; j < p.count; j++) {
            v.fromBufferAttribute(p, j).applyMatrix4(mat)
            expect(inside(v.x, v.z), `close-range flora vertex inside Tamarack shelter at (${v.x.toFixed(2)}, ${v.z.toFixed(2)})`).toBe(false)
          }
        }
      }
    }
    material.dispose()
    for (const g of [...cover, log]) g.dispose()
  })

  function fineMeshY(x: number, z: number) {
    const x0 = Math.floor(x / 2) * 2, z0 = Math.floor(z / 2) * 2
    const u = (x - x0) / 2, v = (z - z0) / 2
    const h00 = altitude(x0, z0), h11 = altitude(x0 + 2, z0 + 2)
    return u <= v
      ? h00 + (altitude(x0, z0 + 2) - h00) * v + (h11 - altitude(x0, z0 + 2)) * u
      : h00 + (altitude(x0 + 2, z0) - h00) * u + (h11 - altitude(x0 + 2, z0)) * v
  }

  it.each([
    ['Loon Lake', -11008, -4736],
    ['Split Tail', -8448, 3712],
    ['West Braids', -8960, 3072],
  ] as const)('seats both log ends on the finest terrain mesh and winds every cap outward at %s', (_, left, top) => {
    const g = groundBatch(left, top, 128)!
    const p = g.getAttribute('position'), index = g.index!.array
    const point = (i: number) => new T.Vector3().fromBufferAttribute(p, i)
    let trunks = 0
    for (let k = 0; k < index.length; k += 3) {
      // Five side quads join interleaved rings, followed by two cap fans.
      const a = index[k]
      if (index[k + 1] !== a + 2 || index[k + 2] !== a + 1 ||
          index[k + 24] !== a + 8 || index[k + 25] !== a) continue
      const rings = [0, 1].map(end => [0, 2, 4, 6, 8].map(j => point(a + end + j)))
      const centers = rings.map(ring => ring.reduce((sum, p) => sum.add(p), new T.Vector3()).multiplyScalar(0.2))
      const axis = centers[1].sub(centers[0]).setY(0)
      // Branches and roots may project upward. Free trunks start at 3 m.
      if (axis.length() >= 2.99) {
        trunks++
        for (const ring of rings) {
          const gaps = ring.map(v => v.y - fineMeshY(v.x, v.z))
          expect(Math.min(...gaps), `floating log at vertex ${a}`).toBeLessThan(0)
          expect(Math.max(...gaps), `buried log at vertex ${a}`).toBeGreaterThan(0)
        }
      }
      axis.normalize()
      for (let j = k + 30; j < k + 48; j += 3) {
        const face = new T.Triangle(point(index[j]), point(index[j + 1]), point(index[j + 2]))
        const sign = (index[j] - a) % 2 ? 1 : -1
        expect(sign * face.getNormal(new T.Vector3()).dot(axis)).toBeGreaterThan(0.99)
      }
      k += 45
    }
    expect(trunks).toBeGreaterThan(0)
    g.dispose()
  })

  function check(left: number, top: number, minFeet = 100) {
    const g = groundBatch(left, top, 128)!
    const p = g.getAttribute('position'), uv = g.getAttribute('uv'), color = g.getAttribute('color')
    const index = g.index!.array
    expect(p.count).toBeLessThan(65536)
    expect(index.length / 3).toBeLessThanOrEqual(32000)
    const light = (i: number) => color.getX(i) + color.getY(i) + color.getZ(i)
    let feet = 0, relief = 0, snow = 0, drift = 0
    function dry(x: number, z: number) {
      if (bank(x, z) <= 0 || inland(x, z) > 0) throw Error(`wet footprint at ${x}, ${z}`)
      if (approach(x, z) || apron(x, z) < 4 || strips.some(s => stripDistance(s, x, z) < 8))
        throw Error(`obstructed landing area at ${x}, ${z}`)
    }
    for (let i = 0; i < p.count; i++) {
      if (uv.getX(i) > 0) continue // atlas brush cards
      const x = p.getX(i), z = p.getZ(i)
      dry(x, z)
      const height = p.getY(i) - altitude(x, z)
      relief = Math.max(relief, height)
      if (height > 3 && color.getZ(i) > 0.36) snow++
    }
    // Walk triangles, including odd-sided lids. Test interiors as well as
    // the emitted vertices so long trunks cannot bridge a narrow creek.
    for (let k = 0; k < index.length; k += 3) {
      const a = index[k], b = index[k + 1], c = index[k + 2]
      if (uv.getX(a) > 0) continue
      dry((p.getX(a) + p.getX(b) + p.getX(c)) / 3, (p.getZ(a) + p.getZ(b) + p.getZ(c)) / 3)
      // The tapered logs interleave their two end rings. Count pale
      // timbers beyond the ordinary 8 m wash line on the older gravel.
      if (b === a + 2 && c === a + 1 && color.getX(a) > 0.3 && bank(p.getX(a), p.getZ(a)) > 12 &&
          Math.hypot(p.getX(a) - p.getX(c), p.getZ(a) - p.getZ(c)) > 3) drift++
      // Only the buried quads have an occluded first edge. Compare the
      // pair so a shadowed joint or a sun-facing cobble cannot mask a foot.
      const d = index[k + 5]
      if (b !== a + 1 || c !== a + 2 || index[k + 3] !== a || index[k + 4] !== c || d !== a + 3 ||
          light(a) + light(b) >= 0.35 * (light(c) + light(d))) continue
      for (const i of [a, b]) {
        const x = p.getX(i), z = p.getZ(i)
        if (p.getY(i) >= altitude(x, z) - 0.05) throw Error(`floating skirt at ${x}, ${z}`)
        feet++
      }
    }
    expect(feet).toBeGreaterThan(minFeet)
    g.dispose()
    return { relief, snow, drift }
  }

  it('keeps the Tamarack store and Needle Pass approach clear while preserving the cliff', () => {
    check(384, 8576)
    const cliff = check(3072, -9856)
    expect(cliff.relief).toBeGreaterThan(6)
    expect(cliff.snow).toBeGreaterThan(0)
  })

  it('grounds the complete rock and driftwood batches on surveyed slopes, bars and coasts', () => {
    check(10752, -7040)
    check(-11392, -8192)
    check(-11040, -4700) // Loon Lake
    check(-14592, 15744) // Cape Seal
    // Only 2 m at either edge of the ramp plot lie outside the approach.
    // Check those remaining feet and the full plot alongside it.
    check(-64, -256, 20)
    check(64, -256)
    check(-8832, 3456) // Split Tail strip
    check(-8448, 3328) // braid with wet satellite cobbles before footprint checks
    expect(check(-8448, 3712).drift).toBeGreaterThan(0)
  }, 15000)
})
