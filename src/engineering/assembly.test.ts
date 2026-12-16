import { describe, expect, test } from 'vitest'
import {
  addNode, type Assembly, blueprint, cabinBlueprint, cargoWinchBlueprint, cloneAssembly, compileAssembly, connect,
  extractNode, findNode, hardpoint, nodePorts, packSubAssembly, pillowBlock, quatFromAxisAngle, setPose, shaft,
  snapNode, subAssemblyNode, unpackSubAssembly, wheelAssemblyBlueprint,
} from './index'

/** A main-gear leg: a 4130 axle on a hardpoint, with the whole wheel assembly mounted on it. */
function gearLeg(): Assembly {
  return blueprint('gear leg')
    .part('fitting', hardpoint({ widthMm: 80, thicknessMm: 8, holeMm: 9.525, material: 'steel-4130' }), [0, -0.004, -0.2])
    .part('axle', shaft({ diameterMm: 20, lengthM: 0.4, material: 'steel-4130' }), [0, 0, 0], quatFromAxisAngle([0, 1, 0], -Math.PI / 2))
    .join('axle.end-a', 'fitting.mount', 'fixed')
    .sub('wheel', wheelAssemblyBlueprint(), [0, 0, 0.05], quatFromAxisAngle([0, 1, 0], -Math.PI / 2))
    .snap('wheel.bore-outer', 'axle.mid', 'concentric')
    .join('wheel.bore-outer', 'axle.mid', 'hinge')
    .join('wheel.bore-inner', 'axle.mid', 'hinge')
    .assembly
}

const props = (a: Assembly) => {
  const c = compileAssembly(a)
  return { mass: c.massKg, cg: c.cg, inertia: c.inertia }
}
const expectSame = (a: ReturnType<typeof props>, b: ReturnType<typeof props>) => {
  expect(b.mass).toBeCloseTo(a.mass, 12)
  b.cg.forEach((v, i) => expect(v).toBeCloseTo(a.cg[i], 12))
  b.inertia.forEach((v, i) => expect(v).toBeCloseTo(a.inertia[i], 10))
}

describe('a part and an assembly are the same thing', () => {
  test('the wheel is a recursive sub-assembly with real parts and joints', () => {
    const wheel = wheelAssemblyBlueprint()
    const c = compileAssembly(wheel)
    expect(c.issues).toEqual([])
    expect(c.parts.map((p) => p.spec.type).sort()).toEqual(['ball-bearing', 'ball-bearing', 'rim-half', 'rim-half', 'tire'])
    expect(c.hardware).toHaveLength(6)
    const sum = c.parts.reduce((s, p) => s + p.massKg, 0) + c.hardware.reduce((s, h) => s + h.massKg, 0)
    expect(c.massKg).toBeCloseTo(sum, 12)
    // Symmetric about its centre: the bolt circle and the two halves balance.
    c.cg.forEach((v) => expect(Math.abs(v)).toBeLessThan(1e-9))
    // It offers ports like any part.
    expect(nodePorts(subAssemblyNode('w', wheel)).map((p) => [p.id, p.kind])).toEqual([
      ['bore-outer', 'bearing'], ['bore-inner', 'bearing'], ['tread', 'face'],
    ])
  })

  test('mounted on an axle, the wheel resolves through its exposed ports and fits', () => {
    const leg = gearLeg()
    const c = compileAssembly(leg)
    expect(c.issues).toEqual([])
    const hinges = c.connections.filter((x) => x.behavior === 'hinge').map((x) => `${x.a.part}.${x.a.port}`).sort()
    expect(hinges).toEqual(['wheel/bearing-inner.bore', 'wheel/bearing-outer.bore'])
    expect(c.byPath.get('wheel/tire')).toBeDefined()
  })

  test('mass, CG and inertia do not change when the wheel is unpacked or packed again', () => {
    const leg = gearLeg()
    const before = props(leg)
    const flat = unpackSubAssembly(leg, 'wheel')
    expect(flat.nodes.some((n) => n.kind === 'assembly')).toBe(false)
    expect(compileAssembly(flat).issues).toEqual([])
    expectSame(before, props(flat))
    const repacked = packSubAssembly(flat, ['rim-outer', 'rim-inner', 'tire', 'bearing-outer', 'bearing-inner'], 'wheel2')
    expectSame(before, props(repacked))
    expect(compileAssembly(repacked).issues).toEqual([])
    // Packing a module with an origin moves nothing either.
    const offset = packSubAssembly(flat, ['axle', 'fitting'], 'strut', { origin: { position: [1, 2, 3], quaternion: quatFromAxisAngle([0, 0, 1], 0.7) } })
    expectSame(before, props(offset))
  })

  test('dismantle the wheel and reuse its bearing in another machine', () => {
    const flat = unpackSubAssembly(gearLeg(), 'wheel')
    const { assembly: withoutBearing, node: bearing, connections } = extractNode(flat, 'bearing-outer')
    expect(connections.length).toBeGreaterThan(0)
    expect(withoutBearing.connections.some((c) => c.a.node === 'bearing-outer' || c.b.node === 'bearing-outer')).toBe(false)
    expect(compileAssembly(withoutBearing).massKg).toBeCloseTo(compileAssembly(flat).massKg - (bearing.kind === 'part' ? bearing.part.massKg : 0), 12)

    // An idler: the same 6204 bearing on a 20 mm shaft, held by a pillow block.
    const idler = blueprint('idler')
      .part('shaft', shaft({ diameterMm: 20, lengthM: 0.2, material: 'steel-4130' }))
      .part('block', pillowBlock({ boreMm: 20 }), [0.08, 0, 0])
      .snap('block.bore', 'shaft.end-a', 'concentric')
      .join('block.bore', 'shaft.end-a', 'hinge')
    let reused = addNode(idler.assembly, { ...bearing, id: 'reused-bearing', pose: { position: [0.05, 0.1, 0], quaternion: [0, 0, 0, 1] } })
    const snapped = snapNode(reused, { node: 'reused-bearing', port: 'bore' }, { node: 'shaft', port: 'end-b' }, 'concentric', { axialOffsetM: 0 })
    expect(snapped.ok).toBe(true)
    reused = setPose(reused, 'reused-bearing', snapped.pose)
    reused = connect(reused, { a: { node: 'reused-bearing', port: 'bore' }, b: { node: 'shaft', port: 'end-b' }, behavior: 'hinge' })
    const c = compileAssembly(reused)
    expect(c.issues).toEqual([])
    expect(c.byPath.get('reused-bearing')?.spec).toBe(bearing.kind === 'part' ? bearing.part : undefined)
  })

  test('the same edits move a battery from the winch into the cabin', () => {
    const winch = cargoWinchBlueprint()
    const cabin = cabinBlueprint()
    const { assembly: winchLeft, node } = extractNode(winch, 'battery')
    const cabinPlus = addNode(cabin, { ...node, id: 'spare-battery' })
    expect(compileAssembly(winchLeft).massKg + compileAssembly(cabinPlus).massKg).toBeCloseTo(
      compileAssembly(winch).massKg + compileAssembly(cabin).massKg,
      9,
    )
    expect(findNode(cabinPlus, 'spare-battery')?.kind).toBe('part')
  })

  test('cloning gives an independent document', () => {
    const a = gearLeg()
    const b = cloneAssembly(a, 'copy')
    expect(b).not.toBe(a)
    expect(b.nodes[0]).not.toBe(a.nodes[0])
    expectSame(props(a), props(b))
    ;(b.nodes[0].pose.position as number[])[0] = 99
    expect(a.nodes[0].pose.position[0]).not.toBe(99)
  })

  test('edits refuse invalid documents', () => {
    const leg = gearLeg()
    expect(() => addNode(leg, { ...leg.nodes[0] })).toThrow(/already exists/)
    expect(() => blueprint('x').part('a/b', shaft({ diameterMm: 10, lengthM: 0.1, material: 'steel-4130' }))).toThrow(/contain no/)
    const b = blueprint('bad').part('s', shaft({ diameterMm: 10, lengthM: 0.1, material: 'steel-4130' })).part('t', shaft({ diameterMm: 10, lengthM: 0.1, material: 'steel-4130' }))
    expect(() => b.join('s.end-a', 't.end-a', 'gear')).toThrow(/cannot join shaft to shaft/)
    expect(() => b.join('s.end-a', 't.end-a', 'fastened')).toThrow(/bolt hardware|cannot join/)
    expect(() => b.join('s.nope', 't.end-a', 'fixed')).toThrow(/no port/)
  })
})
