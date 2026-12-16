import { it, expect } from 'vitest'
import * as E from '../engineering'
import { presets } from './design'
import { fillHoles, pattern } from './pattern'

it('repeats selected geometry with independent internal joints and no links back to the source', () => {
  const a = presets['Bolted plates']()
  const { next, selection } = pattern(a, ['plate-a', 'plate-b'], {
    axis: 0,
    mode: 'row',
    step: -0.3,
    copies: 2,
  })
  expect(selection).toHaveLength(4)
  expect(next.connections).toHaveLength(3)
  expect(
    next.connections.slice(1).every((c) => selection.includes(c.a.node) && selection.includes(c.b.node)),
  ).toBe(true)
  expect(next.nodes[4].pose.position[0]).toBeCloseTo(-0.6)
  expect(E.compileAssembly(next).massKg).toBeCloseTo(E.compileAssembly(a).massKg * 3)
  expect(() => pattern(a, ['plate-a'], { axis: 0, mode: 'row', step: 0, copies: 5 })).toThrow()
  expect(() => pattern(a, ['plate-a'], { axis: 1, mode: 'row', step: 2, copies: 1e6 })).toThrow()
})
it('counts parts inside a packed module before making copies', () => {
  const a = E.addNode(E.emptyAssembly('Carrier'), E.subAssemblyNode('pair', presets['Bolted plates']()))
  expect(() => pattern(a, ['pair'], { axis: 0, mode: 'row', step: 1, copies: 150 })).toThrow(/300/)
})
it('reflects the placement and angle of a real part across an offset plane', () => {
  const a = E.blueprint('sill').part(
    'rail',
    E.lumber({ widthMm: 35, depthMm: 72, lengthM: 2 }),
    [1, 2, 3],
    E.quatFromAxisAngle([0, 1, 0], 0.2),
  ).assembly
  const { next } = pattern(a, ['rail'], { axis: 2, mode: 'mirror', plane: 1 })
  expect(next.nodes[1].pose.position).toEqual([1, 2, -1])
  expect(E.rotate(next.nodes[1].pose.quaternion, [1, 0, 0])[2]).toBeCloseTo(Math.sin(0.2))
  expect(() => pattern(a, ['rail'], { axis: 2, mode: 'mirror', plane: 3 })).toThrow()
})
it('fills only empty, coaxial holes within grip using the existing bolt settings', () => {
  const part = E.sheetPlate({
    widthM: 0.15,
    heightM: 0.08,
    thicknessMm: 4,
    material: 'al-6061-t6',
    holeMm: 8.5,
  })
  const a = E.blueprint('stack')
    .part('lower', part)
    .part('upper', part, [0, 0.004, 0])
    .bolt('lower.hole-1', 'upper.hole-1', E.hexBolt({ diameterMm: 8, lengthMm: 25, torqueNm: 12 })).assembly
  const link = a.connections[0]
  const next = fillHoles(a, link)
  expect(next.connections).toHaveLength(4)
  expect(next.connections.every((c) => c.fastener?.bolt.fastener?.torqueNm === 12)).toBe(true)
  expect(E.compileAssembly(next).issues.filter((i) => i.severity === 'error')).toEqual([])
  expect(fillHoles(next, link)).toBe(next)
  for (const pos of [
    [0.004, 0.004, 0],
    [0, 0.008, 0],
    [0, 0, 0],
  ] as E.Vec3[]) {
    const moved = E.setPose(a, 'upper', E.pose(pos))
    expect(fillHoles(moved, link)).toBe(moved)
  }
})
