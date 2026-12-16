import { describe, expect, test } from 'vitest'
import {
  addNode, type Assembly, battery, blueprint, cabinBlueprint, cargoWinchBlueprint, cloneAssembly, compileAssembly, connect,
  createMachineRuntime, electricHeater, extractNode, findNode, hardpoint, nodePorts, packSubAssembly, pillowBlock, pose,
  type Probe, quatFromAxisAngle, rotate, setPose, shaft, transformPoint,
  snapNode, subAssemblyNode, unpackSubAssembly, wheelAssemblyBlueprint, wireRunMassKg,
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
    const { assembly: winchLeft, node, connections } = extractNode(winch, 'battery')
    const cabinPlus = addNode(cabin, { ...node, id: 'spare-battery' })
    // The battery's cables come off with it: their copper is no longer in either machine.
    const cables = connections.reduce((s, c) => s + (c.wire ? wireRunMassKg(c.wire.awg, c.wire.lengthM) : 0), 0)
    expect(cables).toBeGreaterThan(0.9)
    expect(compileAssembly(winchLeft).massKg + compileAssembly(cabinPlus).massKg + cables).toBeCloseTo(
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

  test("a sub-assembly's ports are where its parts put them, however deep", () => {
    const wheel = wheelAssemblyBlueprint()
    const ports = nodePorts(subAssemblyNode('w', wheel, pose([5, 6, 7], quatFromAxisAngle([0, 0, 1], 1))))
    const at = (id: string) => ports.find((p) => p.id === id)!
    // In the node's own frame (as a part's ports are): the bearing bores sit 62.5 mm either side.
    at('bore-outer').position.forEach((v, i) => expect(v).toBeCloseTo([0.0625, 0, 0][i], 12))
    at('bore-inner').position.forEach((v, i) => expect(v).toBeCloseTo([-0.0625, 0, 0][i], 12))
    // Both bores turn about the wheel's axle (local X).
    for (const id of ['bore-outer', 'bore-inner']) expect(Math.abs(at(id).normal[0])).toBeCloseTo(1, 12)
    // One level further down, through the wheel's own pose inside a hub.
    const tilt = pose([0.1, 0.2, 0.3], quatFromAxisAngle([0, 1, 0], 0.4))
    const hub = blueprint('hub').sub('wheel', wheel, tilt.position, tilt.quaternion).expose('axle-bore', 'wheel.bore-outer').assembly
    const [deep] = nodePorts(subAssemblyNode('hub', hub))
    transformPoint(tilt, [0.0625, 0, 0]).forEach((v, i) => expect(deep.position[i]).toBeCloseTo(v, 12))
    rotate(tilt.quaternion, [1, 0, 0]).forEach((v, i) => expect(deep.normal[i]).toBeCloseTo(v, 12))
  })

  test('packing never aliases two inner ports onto one exposed port', () => {
    // "a" is a sub-assembly exposing its heater b's terminals as "b.in"/"b.out"; beside it sits a
    // second heater whose id is "a.b". Both names flatten to "a.b.in".
    const inner = blueprint('inner').part('b', electricHeater({ ohms: 2, nominalV: 12 })).expose('b.in', 'b.in').expose('b.out', 'b.out').assembly
    let asm = blueprint('two heaters')
      .part('bat', battery({ chemistry: 'lead-acid', nominalV: 12, capacityAh: 70 }), [0, 0, 1])
      .sub('a', inner, [1, 0, 0])
      .part('a.b', electricHeater({ ohms: 2, nominalV: 12 }), [2, 0, 0]).assembly
    for (const [node, inPort, outPort] of [['a', 'b.in', 'b.out'], ['a.b', 'in', 'out']]) {
      asm = connect(asm, { a: { node: 'bat', port: 'pos' }, b: { node, port: inPort }, behavior: 'wire', wire: { awg: 10, lengthM: 1 } })
      asm = connect(asm, { a: { node, port: outPort }, b: { node: 'bat', port: 'neg' }, behavior: 'wire', wire: { awg: 10, lengthM: 1 } })
    }
    const packed = packSubAssembly(asm, ['a', 'a.b'], 'sub')
    const sub = findNode(packed, 'sub')!
    const ids = sub.kind === 'assembly' ? sub.assembly.ports.map((p) => p.id) : []
    expect(new Set(ids).size).toBe(4)
    const fed = compileAssembly(packed).connections.filter((c) => c.a.part === 'bat').map((c) => `${c.b.part}.${c.b.port}`)
    expect(fed.sort()).toEqual(['sub/a.b.in', 'sub/a/b.in'])
    // Both heaters still run, each on its own circuit.
    const rt = createMachineRuntime(packed, { maxSubstepS: 0.1 })
    rt.step(0.1)
    for (const path of ['sub/a/b', 'sub/a.b']) expect((rt.probe(path) as Probe).powerW!).toBeGreaterThan(50)
    expectSame(props(asm), props(packed))
  })
})
