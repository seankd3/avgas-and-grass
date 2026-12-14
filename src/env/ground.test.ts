import * as T from 'three'
import { expect, it } from 'vitest'
import { stripDistance, strips } from '../land'
import { shadeField } from './shade'
import { plotSize } from './stands'
import { groundBatch } from './groundBatch'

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
