import { expect, it, beforeAll } from 'vitest'
import R from '@dimforge/rapier3d-compat'
import * as E from '../engineering'
import { join, pullTest } from './joins'
import { presets, stock, resize } from './design'
import { cluster } from './dock'
import { Trial } from './trial'
beforeAll(async () => {
  await R.init()
})
it('stocks buildable parts and reloadable drawings', () => {
  for (const t of E.partTypes()) expect(stock(t).type).toBe(t)
  for (const make of Object.values(presets)) {
    const a = make()
    expect(E.compileAssembly(a).issues.filter((i) => i.severity === 'error')).toEqual([])
    expect(E.serializeAssembly(E.deserializeAssembly(E.serializeAssembly(a)))).toBe(E.serializeAssembly(a))
  }
})
for (const [site, key] of [
  ['runway', 'Lifter'],
  ['air', 'Survey glider'],
  ['runway', 'Trail buggy'],
  ['water', 'Lake skimmer'],
] as const)
  it('runs ' + key + ' on ' + site, () => {
    const m = E.createMachineRuntime(presets[key]())
    const run = new Trial(m, site)
    for (let i = 0; i < 1200; i++) {
      run.tick({ power: true, steer: 0, pitch: 0, brake: false })
    }
    expect(key === 'Lifter' ? run.body.worldCom().y : run.distance).toBeGreaterThan(5)
    run.dispose()
  })

it('reuses one kit three times without overwriting a single fastener', () => {
  let a = E.emptyAssembly('Three wheels')
  for (let i = 0; i < 3; i++)
    a = E.unpackSubAssembly(E.addNode(a, E.subAssemblyNode('wheel-1', E.wheelAssemblyBlueprint())), 'wheel-1')
  expect(new Set(a.connections.map((c) => c.id)).size).toBe(a.connections.length)
  expect(E.deserializeAssembly(E.serializeAssembly(a)).connections).toHaveLength(33)
})
it('refuses a driven wheel off its shaft', () => {
  const a = presets['Trail buggy']()
  const p = a.nodes.find((n) => n.id === 'rear-right')!.pose
  const moved = E.setPose(a, 'rear-right', E.pose(E.add(p.position, [0, 1, 0]), p.quaternion))
  expect(() => new Trial(E.createMachineRuntime(moved), 'runway')).toThrow(/binding/)
})
function simulate(a: E.Assembly, site: 'air' | 'runway', steer: number) {
  const run = new Trial(E.createMachineRuntime(a), site)
  try {
    for (let i = 0; i < 120; i++) run.tick({ power: true, steer, pitch: 0, brake: false })
    return run.body.worldCom()
  } finally {
    run.dispose()
  }
}
it('steers both ways on the ground and in the air', () => {
  for (const site of ['air', 'runway'] as const) {
    const a = site === 'air' ? presets['Survey glider']() : presets['Trail buggy']()
    expect(simulate(a, site, 1).z).toBeGreaterThan(0.1)
    expect(simulate(a, site, -1).z).toBeLessThan(-0.1)
  }
})
it('removing the battery stops the buggy', () => {
  const a = presets['Trail buggy']()
  expect(simulate(a, 'runway', 0).x).toBeGreaterThan(1)
  expect(simulate(E.removeNode(a, 'pack'), 'runway', 0).x).toBeLessThan(0.1)
})
it('changes mass with stock and can align, bolt and load two loose plates', () => {
  const a = presets['Bolted plates']()
  const heavier = resize(a, 'plate-a', { material: 'steel-4130' })
  expect(E.compileAssembly(heavier).massKg).toBeGreaterThan(E.compileAssembly(a).massKg)
  const c = a.connections[0]
  const loose = E.setPose(E.disconnect(a, c.id), c.a.node, E.pose([0.5, 0.5, 0]))
  const test = (d: E.Assembly) =>
    pullTest(E.compileAssembly(d), c.b.node, c.a.node, [500, 0, 0], E.defaultEnv())
  expect(test(loose)).toContain('No load path')
  const back = join(loose, c.a, c.b, 'fastened', true, c.fastener!.bolt)
  expect(test(back)).toContain('N shear')
  expect(E.compileAssembly(back).issues.filter((i) => i.severity === 'error')).toEqual([])
})
it('rejects a hub or clamped surface displaced along its axis', () => {
  const move = (a: E.Assembly, id: string, delta: E.Vec3) => {
    const p = a.nodes.find((n) => n.id === id)!.pose
    return E.setPose(a, id, E.pose(E.add(p.position, delta), p.quaternion))
  }
  const buggy = move(presets['Trail buggy'](), 'rear-right', [0, 0, 2])
  expect(() => new Trial(E.createMachineRuntime(buggy), 'runway')).toThrow(/shaft end/)
  const plates = move(presets['Bolted plates'](), 'plate-b', [0, 1, 0])
  expect(() =>
    pullTest(E.compileAssembly(plates), 'plate-a', 'plate-b', [500, 0, 0], E.defaultEnv()),
  ).toThrow(/separated/)
})

it('compiles all vehicle presets cleanly into connected structures', () => {
  const structural = new Set<E.Behavior>(['fixed', 'fastened', 'hinge', 'slider'])
  for (const name of [
    'Trail buggy',
    'Lift truck',
    'Bush trailer',
    'Lake skimmer',
    'Survey glider',
    'Lifter',
  ] as const) {
    const a = presets[name]()
    expect(E.compileAssembly(a).issues, name).toEqual([])
    const seen = new Set([a.nodes[0].id])
    const queue = [a.nodes[0].id]
    while (queue.length) {
      const id = queue.pop()!
      for (const c of a.connections) {
        if (!structural.has(c.behavior)) continue
        const other = c.a.node === id ? c.b.node : c.b.node === id ? c.a.node : undefined
        if (other && !seen.has(other)) seen.add(other), queue.push(other)
      }
    }
    expect([...seen].sort(), name).toEqual(a.nodes.map((n) => n.id).sort())
    if (name !== 'Lift truck' && name !== 'Bush trailer') {
      expect(cluster(a, a.nodes[0].id).sort(), name).toEqual(a.nodes.map((n) => n.id).sort())
    }
  }
})

it('sinks open hollow tubing in water and ignores thick structural plates as aero surfaces', () => {
  const tube = E.blueprint('Hollow')
    .part('tube', E.squareTube({ sideMm: 100, wallMm: 2, lengthM: 1, material: 'al-6061-t6' }))
    .assembly
  const wet = new Trial(E.createMachineRuntime(tube), 'water')
  try {
    for (let i = 0; i < 240; i++) wet.tick({ power: false, steer: 0, pitch: 0, brake: false })
    expect(wet.body.worldCom().y).toBeLessThan(-1)
  } finally {
    wet.dispose()
  }

  const slab = E.blueprint('Deck')
    .part('bed', E.sheetPlate({ widthM: 2, heightM: 1, thicknessMm: 22, material: 'birch-ply' }))
    .assembly
  const neutral = new Trial(E.createMachineRuntime(slab), 'air')
  const pitched = new Trial(E.createMachineRuntime(slab), 'air')
  try {
    for (let i = 0; i < 60; i++) {
      neutral.tick({ power: false, steer: 0, pitch: 0, brake: false })
      pitched.tick({ power: false, steer: 1, pitch: 1, brake: false })
    }
    expect(pitched.body.worldCom().y).toBeCloseTo(neutral.body.worldCom().y, 4)
    expect(pitched.body.worldCom().z).toBeCloseTo(neutral.body.worldCom().z, 4)
  } finally {
    neutral.dispose()
    pitched.dispose()
  }
})
