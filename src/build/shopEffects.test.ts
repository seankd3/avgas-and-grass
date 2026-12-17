import * as T from 'three'
import { expect, it } from 'vitest'
import { Career, freshState } from '../career/model'
import { flat, places } from '../career/test/fixtures'
import * as E from '../engineering'
import { presets } from '../workshop/design'
import { fakeAudio } from '../../tests/fake-audio'
import { fixture, toolId } from './equipment'
import { createMachines } from './machines'
import { issue, type Outfit } from './outfit'
import { createPlant } from './plant'
import { readDrive } from './power'
import { shopEffects } from './shopEffects'
import { emptyField, place } from './state'

// A lathe turned by its own petrol engine draws nothing from the panel, and cuts a shaft.
function engineLathe() {
  const m = new Career(places, freshState(1), { altitude: flat })
  const home = { x: places[0].x, z: places[0].z }
  const at = { x: 2000, z: 2000 }
  const out: Outfit = { model: () => m, plane: () => home, held: () => undefined, home }
  issue(out, home, at, 'stock')
  const drawing = presets['Bench turning lathe']()
  const lathe = {
    ...drawing,
    nodes: drawing.nodes.map((n) =>
      n.id === 'motor' && n.kind === 'part' ? { ...n, part: E.petrolEngine({ shaftMm: 20 }) } : n,
    ),
  }
  let field = emptyField()
  field = place(field, toolId('bench'), 'bench', fixture('bench'), { ...at, y: 0, yaw: 0 }).field
  field = place(field, 'workshop:EngineLathe', 'Engine lathe', lathe, { x: at.x + 1.5, y: 0, z: at.z, yaw: 0 }, readDrive('lathe', { fuelL: 2 }, true)).field
  m.state.builds = [...field.builds]
  const machines = createMachines()
  machines.sync(field, () => ({ ambientTempC: 15, windSpeedMs: 0, sunIrradiance: 0 }))
  const plant = createPlant(out)
  plant.sync(m.state.builds, (b) => machines.runtime(b.id))
  const [bench, engine] = field.builds.map((b) => b.id)
  plant.command(at, engine, { bench, kind: 'heavy' })
  const shaft = {
    id: 'workshop:Shaft',
    name: 'Shaft',
    make: () => E.blueprint('Shaft').part('s', E.shaft({ diameterMm: 20, lengthM: 0.35, material: 'steel-4130' })).assembly,
  }
  expect(plant.start(at, bench, shaft)).toMatch(/Queued/)
  expect(plant.command(at, engine, 'operate')).toMatch(/Started/)
  for (let i = 0; i < 40; i++) plant.update(0.1, () => 15, () => {})
  return { plant, at, engine }
}

it('voices a petrol-driven lathe with its engine and its cut, without leaking nodes', () => {
  const { plant, at, engine } = engineLathe()
  const reading = plant.readings.get(engine)!
  expect(reading.watts).toBe(0)
  expect(reading.load).toBe(true)
  const audio = fakeAudio()
  let buffers = 0
  const makeBuffer = audio.ctx.createBuffer.bind(audio.ctx)
  audio.ctx.createBuffer = ((...args: Parameters<AudioContext['createBuffer']>) => (buffers++, makeBuffer(...args))) as AudioContext['createBuffer']
  const bus = audio.ctx.createGain()
  const fx = shopEffects(new T.Scene(), plant, () => 0, () => ({ ctx: audio.ctx, bus }))
  const ear = new T.Vector3(at.x + 1.5, 1.5, at.z + 1)
  fx.sync()
  fx.update(0.05, ear)
  const kinds = (kind: string) => audio.nodes.filter((n) => n.kind === kind)
  // Engine: firing note, sub-harmonic, firing-stroke swing. Spindle: hum and its harmonic.
  expect(kinds('oscillator')).toHaveLength(5)
  expect(kinds('buffer-source')).toHaveLength(2)
  expect(kinds('oscillator').map((o) => o.type).sort()).toEqual(['sine', 'sine', 'sine', 'triangle', 'triangle'])
  expect(buffers).toBe(1)
  const rises = (value: (v: number) => boolean) =>
    audio.calls.some((c) => c.param === 'gain' && c.method === 'setTargetAtTime' && value(c.args[0]))
  // The chips crackle at full bite while the tool cuts.
  expect(rises((v) => v === 0.6)).toBe(true)
  const made = audio.nodes.length
  for (let i = 0; i < 20; i++) fx.update(0.05, ear)
  expect(audio.nodes.length).toBe(made)
  expect(buffers).toBe(1)
  // Every source stops and every node lets go of the bus.
  const stopped = new Set<unknown>()
  const released = new Set<unknown>()
  for (const n of audio.nodes) {
    n.stop = () => stopped.add(n)
    n.disconnect = () => released.add(n)
  }
  fx.dispose()
  for (const n of [...kinds('oscillator'), ...kinds('buffer-source')]) expect(stopped.has(n)).toBe(true)
  expect(released.size).toBe(audio.nodes.filter((n) => n !== (bus as unknown) && n.kind !== 'destination').length)
})

it('stays silent when a queued petrol lathe has not been started yet', () => {
  const m = new Career(places, freshState(1), { altitude: flat })
  const home = { x: places[0].x, z: places[0].z }
  const at = { x: 2000, z: 2000 }
  const out: Outfit = { model: () => m, plane: () => home, held: () => undefined, home }
  issue(out, home, at, 'stock')
  const drawing = presets['Bench turning lathe']()
  const lathe = {
    ...drawing,
    nodes: drawing.nodes.map((n) =>
      n.id === 'motor' && n.kind === 'part' ? { ...n, part: E.petrolEngine({ shaftMm: 20 }) } : n,
    ),
  }
  let field = emptyField()
  field = place(field, toolId('bench'), 'bench', fixture('bench'), { ...at, y: 0, yaw: 0 }).field
  field = place(field, 'workshop:EngineLathe', 'Engine lathe', lathe, { x: at.x + 1.5, y: 0, z: at.z, yaw: 0 }, readDrive('lathe', { fuelL: 2 }, true)).field
  m.state.builds = [...field.builds]
  const machines = createMachines()
  machines.sync(field, () => ({ ambientTempC: 15, windSpeedMs: 0, sunIrradiance: 0 }))
  const plant = createPlant(out)
  plant.sync(m.state.builds, (b) => machines.runtime(b.id))
  const [bench, engine] = field.builds.map((b) => b.id)
  plant.command(at, engine, { bench, kind: 'heavy' })
  const shaft = {
    id: 'workshop:Shaft',
    name: 'Shaft',
    make: () => E.blueprint('Shaft').part('s', E.shaft({ diameterMm: 20, lengthM: 0.35, material: 'steel-4130' })).assembly,
  }
  expect(plant.start(at, bench, shaft)).toMatch(/Queued/)
  plant.update(0.1, () => 15, () => {})
  expect(plant.devices.get(engine)!.drive.on).toBe(false)
  expect(plant.devices.get(engine)!.drive.rpm).toBe(0)
  expect(plant.readings.get(engine)!.load).toBe(true)

  const audio = fakeAudio()
  const bus = audio.ctx.createGain()
  const fx = shopEffects(new T.Scene(), plant, () => 0, () => ({ ctx: audio.ctx, bus }))
  fx.sync()
  fx.update(0.05, new T.Vector3(at.x + 1.5, 1.5, at.z + 1))
  expect(audio.nodes.filter((n) => n.kind === 'oscillator')).toHaveLength(0)
  expect(audio.nodes.filter((n) => n.kind === 'buffer-source')).toHaveLength(0)
  fx.dispose()
})
