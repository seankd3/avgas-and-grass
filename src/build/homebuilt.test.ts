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
import { inspectDrive, rpm, advanceDrive } from './homebuilt'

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
