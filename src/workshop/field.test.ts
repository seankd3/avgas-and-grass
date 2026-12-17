import { expect, it, beforeAll } from 'vitest'
import R from '@dimforge/rapier3d-compat'
import * as E from '../engineering'
import { presets, resize } from './design'
import { join } from './joins'
import { Trial } from './trial'
import { saw, drill } from './tools'
beforeAll(async () => {
  await R.init()
})
const drive = { power: true, steer: 0, pitch: 0, brake: false }
it('raises and holds the platform, bleeds down and stops at both rail ends', () => {
  const run = new Trial(E.createMachineRuntime(presets['Lift truck']()), 'runway')
  const lift = run.rig.lifts[0]
  const move = (valve: number, seconds: number) => {
    for (let i = 0; i < 120 * seconds; i++) run.tick({ ...drive, power: false, valve })
    return lift.stroke
  }
  try {
    expect(run.rig.of('platform')).toBe(run.rig.of('carrier'))
    expect(run.rig.of('mast')).toBe(run.body)
    const raised = move(1, 3)
    expect(raised).toBeGreaterThan(0.21)
    expect(lift.pressure).toBeGreaterThan(0.1)
    expect(move(0, 2)).toBeCloseTo(raised, 2)
    expect(move(1, 10)).toBeCloseTo(0.8, 2)
    expect(move(-1, 12)).toBeCloseTo(0, 2)
  } finally {
    run.dispose()
  }
})
it('loses lift when the hose is disconnected or relief pressure is too low for the load', () => {
  const a = presets['Lift truck']()
  for (const d of [
    E.disconnect(a, a.connections.find((c) => c.behavior === 'hose')!.id),
    resize(resize(a, 'pump', { reliefMPa: 1 }), 'platform', { material: 'steel-4130' }),
  ]) {
    const run = new Trial(E.createMachineRuntime(d), 'runway')
    try {
      for (let i = 0; i < 240; i++) run.tick({ ...drive, power: false, valve: 1 })
      expect(run.rig.lifts[0].stroke).toBeLessThan(0.01)
    } finally {
      run.dispose()
    }
  }
})
it('pivots a bolted branch about a hinge and rejects a welded loop', () => {
  const a = presets['Bolted plates']()
  const l = a.connections[0]
  const d = E.connect(E.disconnect(a, l.id), { a: l.a, b: l.b, behavior: 'hinge' })
  const run = new Trial(E.createMachineRuntime(d), 'air')
  try {
    const leaf = run.rig.of(l.a.node)
    leaf.setAngvel({ x: 0, y: 4, z: 0 }, true)
    for (let i = 0; i < 20; i++) run.tick(drive)
    expect(Math.abs(leaf.rotation().y - run.body.rotation().y)).toBeGreaterThan(0.05)
  } finally {
    run.dispose()
  }
  expect(() => new Trial(E.createMachineRuntime(E.connect(d, { ...l, id: 'lock' })), 'runway')).toThrow(
    /closed loop/,
  )
})
it('crosses streamed ground and contacts a real obstacle beyond the first patch', () => {
  const x = 500,
    z = 200
  const sample = () => ({ bed: 8, top: 8 })
  for (const wall of [false, true]) {
    const obstacles = wall ? [{ x, z: z - 38, y: 8, w: 12, d: 2, h: 6 }] : []
    const run = new Trial(E.createMachineRuntime(presets['Trail buggy']()), 'runway', {
      x,
      z,
      obstacles,
      sample,
    })
    try {
      for (let i = 0; i < 960; i++) run.tick(drive)
      expect(run.distance).toBeGreaterThan(32)
      if (wall) expect(run.distance).toBeLessThan(38)
      else expect(run.distance).toBeGreaterThan(42)
      expect(run.body.worldCom().y).toBeGreaterThan(8)
    } finally {
      run.dispose()
    }
  }
})
it('cuts rotated stock without moving its datum and drills durable, usable holes', () => {
  const node = E.partNode(
    'stock',
    E.lumber({ lengthM: 1, widthMm: 50, depthMm: 20 }),
    E.pose([2, 0, 3], E.quatFromAxisAngle([0, 1, 0], 1)),
  )
  const a = E.addNode(E.emptyAssembly('Cut'), node)
  const datum = (v: E.Assembly) => E.worldPort(E.compileAssembly(v).parts[0], 'end-a').position
  const cut = saw(a, node, 250)
  expect(E.distance(datum(a), datum(cut))).toBeLessThan(1e-8)
  expect(() => saw(a, node, 1100)).toThrow()
  const plates = presets['Bolted plates']()
  const part = plates.nodes[0] as E.PartNode
  const machined = drill(plates, part, 20, 0, 20)
  const reloaded = E.compileAssembly(E.deserializeAssembly(E.serializeAssembly(machined))).parts[0]
  expect(reloaded.com[0]).toBeLessThan(0)
  expect(reloaded.massKg).toBeCloseTo(part.part.massKg * (1 - (Math.PI * 100) / (160 * 60)), 7)
  expect(E.worldPort(reloaded, 'drill-1').position).toEqual([0.02, 0, 0])
  expect(() => drill(plates, part, 77, 0, 10)).toThrow(/edge/)
  expect(() => drill(machined, machined.nodes[0] as E.PartNode, 15, 0, 6)).toThrow(/overlaps/)
})
it('tows the wheeled trailer through a turn with its drilled hitch still coupled', () => {
  const run = new Trial(E.createMachineRuntime(presets['Bush trailer']()), 'runway')
  try {
    for (let i = 0; i < 480; i++) run.tick({ ...drive, steer: i > 280 ? 0.5 : 0 })
    const truck = run.body,
      trailer = run.rig.of('trailer')
    expect(run.distance).toBeGreaterThan(8)
    expect(Math.abs(truck.rotation().y - trailer.rotation().y)).toBeGreaterThan(0.02)
    expect(trailer.worldCom().y).toBeGreaterThan(0.25)
  } finally {
    run.dispose()
  }
})

it('centres an off-axis carriage on a rotated track', () => {
  const a = E.blueprint('Guide')
    .part('slide', E.hydraulicSlide(), [1, 0, 0], E.quatFromAxisAngle([0, 0, 1], Math.PI / 2))
    .part('carriage', E.linearCarriage(), [0.2, 0.1, 0.05]).assembly
  const connect = (align: boolean) =>
    join(a, { node: 'carriage', port: 'track' }, { node: 'slide', port: 'track' }, 'slider', align)
  expect(() => new Trial(E.createMachineRuntime(connect(false)), 'runway')).toThrow(/Realign/)
  const run = new Trial(E.createMachineRuntime(connect(true)), 'runway')
  run.dispose()
})

it('removes mass asymmetrically while keeping the stock collision envelope in place', () => {
  const sheet = E.sheetPlate({
    widthM: 0.3,
    heightM: 0.14,
    thicknessMm: 6,
    material: 'al-6061-t6',
    bores: '[[80,10,100]]',
  })
  const run = new Trial(E.createMachineRuntime(E.blueprint('Cutout').part('plate', sheet).assembly), 'runway')
  try {
    const box = run.body.collider(0)
    expect(run.body.worldCom().x).toBeCloseTo(sheet.com[0], 6)
    expect(box.translation().x).toBeCloseTo(0, 6)
    expect(box.translation().z).toBeCloseTo(0, 6)
    const inertia = run.body.effectiveAngularInertia()
    expect(inertia.m11).toBeCloseTo(sheet.inertia[0], 6)
    expect(inertia.m13).toBeCloseTo(sheet.inertia[2], 6)
  } finally {
    run.dispose()
  }
})

it('launches an offset kit at the field datum', () => {
  const a = E.blueprint('Kit').sub('offset', presets['Trail buggy'](), [10, 4, 2]).assembly
  const run = new Trial(E.createMachineRuntime(a), 'runway', {
    x: 0,
    z: 0,
    obstacles: [],
    sample: () => ({ bed: 8, top: 8 }),
  })
  try {
    expect(run.body.worldCom().z).toBeCloseTo(0, 4)
    expect(run.body.worldCom().x).toBeCloseTo(0, 4)
  } finally {
    run.dispose()
  }
})

it('enforces rail limits and lifts when a slider connection is declared rail-to-carriage', () => {
  const truck = presets['Lift truck']()
  const slide = truck.connections.find((c) => c.behavior === 'slider')!
  const reversed = E.connect(E.disconnect(truck, slide.id), {
    a: slide.b,
    b: slide.a,
    behavior: 'slider',
  })
  const run = new Trial(E.createMachineRuntime(reversed), 'runway')
  try {
    expect(run.rig.of('mast')).toBe(run.body)
    expect(run.rig.of('platform')).toBe(run.rig.of('carrier'))
    const lift = run.rig.lifts[0]
    expect(lift.connected).toBe(true)
    for (let i = 0; i < 360; i++) run.tick({ ...drive, power: false, valve: 1 })
    expect(lift.stroke).toBeGreaterThan(0.2)
    expect(lift.stroke).toBeLessThanOrEqual(0.82)
  } finally {
    run.dispose()
  }
})

it('preserves distinct obstacles returned via a reused mutable scratch object while deduplicating repeats', () => {
  const scratch = { x: 0, y: 0, z: 0, w: 0.6, d: 0.6, h: 8 }
  const stems = [
    { x: 10, y: 8, z: -20 },
    { x: 14, y: 8, z: -20 },
    { x: 10, y: 8, z: -20 },
  ]
  const obstacles = Object.assign([], {
    nearby: (_at: unknown, visit: (o: typeof scratch) => boolean) => {
      for (const s of stems) {
        scratch.x = s.x
        scratch.y = s.y
        scratch.z = s.z
        visit(scratch)
      }
      return false
    },
  })
  const run = new Trial(E.createMachineRuntime(presets['Trail buggy']()), 'runway', {
    x: 0,
    z: 0,
    obstacles,
    sample: () => ({ bed: 8, top: 8 }),
  })
  try {
    // 1 heightfield + 2 distinct stems (the duplicate 3rd stem and 3x3 sweep repeats are deduplicated).
    expect(run.world.colliders.len() - run.machine.compiled.parts.length - run.machine.compiled.hardware.length).toBe(3)
  } finally {
    run.dispose()
  }
})
