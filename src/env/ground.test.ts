import * as T from 'three'
import { expect, it } from 'vitest'
import { stripDistance, strips } from '../land'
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
