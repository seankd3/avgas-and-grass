// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, apron, bank, stripDistance, strips } from '../land'
import { inland, loadRegion } from '../worldsim'
import { shadeField } from './shade'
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

it('grounds the complete rock and driftwood batches on surveyed slopes, bars and coasts', async () => {
  await loadRegion(async (row, col) => gunzipSync(await readFile(`public/worldsim/${row}-${col}.bin`)))
  function check(left: number, top: number) {
    const g = groundBatch(left, top, 128)!
    const p = g.getAttribute('position'), uv = g.getAttribute('uv'), color = g.getAttribute('color')
    const index = g.index!.array
    expect(p.count).toBeLessThan(65536)
    expect(index.length / 3).toBeLessThanOrEqual(32000)
    const light = (i: number) => color.getX(i) + color.getY(i) + color.getZ(i)
    let feet = 0, relief = 0, snow = 0, drift = 0
    function dry(x: number, z: number) {
      if (bank(x, z) <= 0 || inland(x, z) > 0) throw Error(`wet footprint at ${x}, ${z}`)
      if (apron(x, z) < 4 || strips.some(s => stripDistance(s, x, z) < 8))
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
    expect(feet).toBeGreaterThan(100)
    g.dispose()
    return { relief, snow, drift }
  }

  check(10752, -7040)
  check(-11392, -8192)
  check(-11040, -4700) // Loon Lake
  check(-14592, 15744) // Cape Seal
  check(-64, -256) // Spruce Creek ramp
  check(-8832, 3456) // Split Tail strip
  check(-8448, 3328) // braid with wet satellite cobbles before footprint checks
  expect(check(-8448, 3712).drift).toBeGreaterThan(0)
  const cliff = check(3072, -9856)
  expect(cliff.relief).toBeGreaterThan(6)
  expect(cliff.snow).toBeGreaterThan(0)
}, 15000)
