import { Career, freshState } from '../career/model'
import { places, flat } from '../career/test/fixtures'
import { packDrawing, packed } from './outfit'
import { createMachines } from './machines'
import { readDrive, off } from './power'
import { place, emptyField, fieldFromJSON, fieldToJSON } from './state'
import { it, expect } from 'vitest'
import * as E from '../engineering'
import { presets, resize } from '../workshop/design'
import { dynamometer } from '../workshop/dynamometer'
import { inspectDrive, rpm, advanceDrive, describe, motorDemand, petrol, selfPowered, type Homebuilt } from './homebuilt'

function rig(a: E.Assembly) {
  const rt = E.createMachineRuntime(a)
  const h = inspectDrive(rt)
  if (!h || typeof h === 'string') throw Error(h ?? 'No head')
  const stand = dynamometer(h)
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 20; i++) stand.tick(0.05, 15)
  }
  return { stand, rt, h, run }
}
it('drives edited starter machines on the actual shafts', () => {
  for (const k of [
    'Skid generator',
    'Belt drill',
    'Bench turning lathe',
    'Vertical mill',
    'Motor welder',
  ] as const) {
    const { stand, rt, h, run } = rig(presets[k]())
    run(6)
    expect(stand.read()).not.toMatch(/Overload|Overheated/)
    expect(rpm(h)).toBeGreaterThan(k === 'Motor welder' ? 2500 : 500)
    expect(rt.failures).toEqual([])
  }
})
it('rejects disconnected and axially separated drives', () => {
  const a = presets['Skid generator']()
  const broken = E.disconnect(a, a.connections[0].id)
  expect(inspectDrive(E.createMachineRuntime(broken))).toMatch(/No drive/)
  expect(inspectDrive(E.createMachineRuntime(E.setPose(a, 'alternator', E.pose([0.8, 0.159, 0]))))).toMatch(
    /hub is 680 mm from shaft end/,
  )
})
it('uses actual pulley ratio and pickup speed', () => {
  const a = presets['Belt drill']()
  const r = rig(resize(a, 'driven', { radiusM: 0.1 }))
  r.run(5)
  expect(rpm(r.h) / rpm(r.h, r.h.driver)).toBeCloseTo(0.5)
  const b = rig(resize(presets['Skid generator'](), 'engine', { governorRpm: 2100 }))
  b.run(5)
  expect(b.stand.read()).toContain('0.0 V')
})
it('recognizes a scratch-built generator inside a kit, trips its own breaker and recovers', () => {
  const gen = E.blueprint('Field unit')
    .part('prime', E.petrolEngine({ displacementCc: 100 }))
    .part('coil', E.inverterAlternator({ ratingW: 600 }))
    .snap('coil.hub', 'prime.shaft', 'concentric', { axialOffsetM: 0 })
    .join('prime.shaft', 'coil.hub', 'fixed')
  const { stand, run } = rig(E.blueprint('Truck').sub('aux', gen.assembly).assembly)
  stand.loadW = 1500
  run(5)
  expect(stand.read()).toContain('Overload')
  stand.loadW = 400
  stand.reset()
  run(5)
  expect(stand.read()).toMatch(/39\d W/)
})
it('can drive an inverter through a separately wired DC motor', () => {
  const set = E.blueprint('Silent set')
    .part('cell', E.battery({ nominalV: 24, capacityAh: 25 }), [0, 0, -0.3])
    .part('motor', E.dcMotor({ kvRpmPerV: 100, armatureOhm: 0.25, maxCurrentA: 300, shaftMm: 20 }))
    .part('coil', E.inverterAlternator({ ratedRpm: 1800 }))
    .snap('coil.hub', 'motor.shaft', 'concentric', { axialOffsetM: 0 })
    .join('motor.shaft', 'coil.hub', 'fixed')
    .wire('cell.pos', 'motor.pos', 4)
    .wire('cell.neg', 'motor.neg', 4)
  const { stand, run } = rig(set.assembly)
  stand.loadW = 80
  run(6)
  expect(stand.read()).toMatch(/80 W/)
  expect(stand.read()).not.toContain(' L')
})
it('changes ram force and travel with bore and needs a hydraulic connection', () => {
  const a = presets['Shop press']()
  const lift = resize(a, 'ram', { operation: 'hoist', boreMm: 20 })
  const h = rig(lift).h
  expect(h.tool).toBe('hoist')
  expect(h.ram!.area * 4).toBeCloseTo(rig(a).h.ram!.area, 8)
  const loose = E.disconnect(lift, lift.connections.find((j) => j.behavior === 'hose')!.id)
  expect(inspectDrive(E.createMachineRuntime(loose))).toMatch(/Hose/)
})
it('keeps a stripped tooth through freight and a reload until the gear is replaced', () => {
  const gear = E.spurGear({ teeth: 40, moduleMm: 0.5, faceWidthMm: 2, boreMm: 10, material: 'al-6061-t6' })
  const a = E.blueprint('Weak link')
    .part('prime', E.petrolEngine({ shaftMm: 10, displacementCc: 300 }))
    .part('pinion', gear, [0.15, 0, 0])
    .join('prime.shaft', 'pinion.bore', 'fixed')
    .part('drive', gear, [0.15, 0, 0.02])
    .join('pinion.teeth', 'drive.teeth', 'gear')
    .part('axle', E.shaft({ diameterMm: 10, lengthM: 0.1 }), [0.2, 0, 0.02])
    .join('drive.bore', 'axle.end-a', 'fixed')
    .part('end', E.inverterAlternator({ boreMm: 10 }), [0.37, 0, 0.02])
    .join('axle.end-b', 'end.hub', 'fixed')
  const { rt, h } = rig(a.assembly)
  const drive = readDrive('generator', { on: true })
  advanceDrive(h, drive, off(), 0.05, 0)
  expect(rt.state.broken[0]).toBe(1)
  const pose = { x: 0, y: 0, z: 0, yaw: 0 }
  const made = place(emptyField(), 'workshop:test', 'Test', a.assembly, pose, drive)
  const career = new Career(places, freshState(42), { altitude: flat })
  const crate = packDrawing(career, made.build)
  const placed = place(
    emptyField(),
    'packed:' + crate.spec.id,
    'Test',
    packed(crate)!.make(),
    pose,
    crate.drive,
  )
  const reloaded = fieldFromJSON(fieldToJSON(placed.field))
  const m = createMachines()
  m.sync(reloaded, () => ({ ambientTempC: 18, windSpeedMs: 0, sunIrradiance: 0 }))
  const id = placed.build.id
  expect(m.runtime(id)!.state.broken[0]).toBe(1)
  m.service(id, 'drive')!.replace()
  expect(m.runtime(id)!.state.broken[0]).toBe(0)
  expect(reloaded.builds[0].drive?.brokenGears).toEqual([])
})

it('drives the alternator from a parts-built engine exactly as from the catalogue engine', () => {
  const kit = rig(presets['Kit-engine generator']())
  const stock = rig(presets['Skid generator']())
  expect(kit.h.engine).toBe(0)
  expect(kit.h.driver.path).toBe('crankshaft')
  expect(petrol(kit.h)).toBe(true)
  expect(describe(kit.h)).toBe(describe(stock.h))
  for (const r of [kit, stock]) {
    r.stand.loadW = 900
    r.run(8)
  }
  const reading = kit.stand.read()
  expect(reading).toMatch(/^3[45]\d\d rpm · (8[5-9]|9\d)\d W/)
  expect(reading).toMatch(/1\.99\d L/)
  expect(stock.stand.read()).toMatch(/ (8[5-9]|9\d)\d W/)
  expect(kit.rt.state.engines[0].phase).toBe('running')
  expect(kit.rt.state.engines[0].powerW).toBeGreaterThan(869)
  expect(kit.rt.failures).toEqual([])
  // Overload trips its own breaker; a lighter load and a reset bring it back.
  kit.stand.loadW = 2400
  kit.run(5)
  expect(kit.stand.read()).toContain('Overload')
  kit.stand.loadW = 600
  kit.stand.reset()
  kit.run(6)
  expect(kit.stand.read()).toMatch(/^3[4-6]\d\d rpm · 5\d\d W/)
})
it('switches a parts-built engine with the drive and burns the drive’s own tank', () => {
  const rt = E.createMachineRuntime(presets['Kit-engine generator']())
  const h = inspectDrive(rt) as Homebuilt
  const d = readDrive('generator', { on: true, fuelL: 0.4 })
  for (let i = 0; i < 100; i++) advanceDrive(h, d, off(), 0.05, 0)
  const run = rt.state.engines[0]
  expect(run.on).toBe(true)
  expect(d.rpm).toBeGreaterThan(3400)
  expect(d.fuelL).toBeLessThan(0.4)
  expect(d.fuelL).toBeCloseTo(run.fuelL, 12)
  d.on = false
  for (let i = 0; i < 240; i++) advanceDrive(h, d, off(), 0.05, 0)
  expect(run.on).toBe(false)
  expect(d.rpm).toBe(0)
  // A dry tank will not start it.
  const dry = readDrive('generator', { on: true, fuelL: 0 })
  for (let i = 0; i < 40; i++) advanceDrive(h, dry, off(), 0.05, 0)
  expect(dry.rpm).toBe(0)
})
it('cranks a faulty parts-built engine on the stand instead of refusing it', () => {
  const a = presets['Kit-engine generator']()
  const wide = {
    ...a,
    nodes: a.nodes.map((n) => (n.id === 'plug-1' && n.kind === 'part' ? { ...n, part: E.sparkPlug({ gapMm: 1.5 }) } : n)),
  }
  const { stand, rt, run } = rig(wide)
  run(4)
  expect(rt.state.engines[0].symptom).toBe('Cranking: no spark')
  expect(stand.read()).toMatch(/^\d{1,3} rpm · 0 W/)
})
it('lets an engine turn a drill and a motor turn a welder; an induction motor cannot feed its own panel', () => {
  const drill = presets['Belt drill']()
  const engined = {
    ...drill,
    nodes: drill.nodes.map((n) =>
      n.id === 'motor' && n.kind === 'part' ? { ...n, part: E.petrolEngine({ shaftMm: 20 }) } : n,
    ),
  }
  const { h, rt } = rig(engined)
  expect(h.kind).toBe('petrol')
  expect(selfPowered(h)).toBe(true)
  expect(motorDemand(h)).toBe(0)
  const d = readDrive('drill', { on: true })
  d.fuelL = 1
  for (let i = 0; i < 100; i++) advanceDrive(h, d, { ...off(), load: true }, 0.05, 1725)
  expect(rpm(h)).toBeGreaterThan(1000)
  expect(d.fuelL).toBeLessThan(1)
  expect(rt.failures).toEqual([])
  const motored = E.blueprint('Motor set')
    .part('motor', E.inductionMotor())
    .part('coil', E.inverterAlternator())
    .snap('coil.hub', 'motor.shaft', 'concentric', { axialOffsetM: 0 })
    .join('motor.shaft', 'coil.hub', 'fixed').assembly
  expect(inspectDrive(E.createMachineRuntime(motored))).toMatch(/induction motor runs from the panel/)
})
