import { expect, it } from 'vitest'
import { glsl } from '../../tests/glsl'
import { neutral, Plane, step } from '../flight'
import { replay, TapeRecorder } from '../record/tape'
import { sampleSurface } from '../surface'
import { maxSweeps, remainingWater, settleWater, sweepLib, sweepWater, type Sweep } from './tyreWake'

it('draws the water a following tyre feels through the hollow and both moving ridges', () => {
  const { sweepAt } = glsl(sweepLib)
  let compared = 0, error = 0, slopes = 0
  for (const width of [.1, .22, .33]) for (const mm of [.2, 2, 6, 12]) {
    const row = { wheel: 0, x: 34, z: -106, dx: .6, dz: -.8, age: 0, duration: .08, strength: .95, width }
    for (row.age = 0; row.age < 2; row.age += .07) {
      for (let i = -65; i <= 65; i++) {
        const x = row.x + .3 + .008 * i, z = row.z - .4 + .006 * i
        const [cut, nx, nz] = sweepAt([x, z], mm, [row.x, row.z, row.dx, row.dz], [row.age, row.duration, width, row.strength])
        const left = remainingWater([row], x, z, mm)
        error = Math.max(error, Math.abs(mm * (1 - cut) - left))
        if (Math.abs(nx) + Math.abs(nz) > .001) slopes++
        compared++
      }
    }
  }
  console.log('Wheel wake samples, maximum depth error in mm, tilted samples', compared, error, slopes)
  expect(error).toBeLessThan(.00001)
  expect(slopes).toBeGreaterThan(500)
})

it('parts the water to either side, refills faster in deeper water and leaves no permanent rut', () => {
  const rows: Sweep[] = []
  sweepWater(rows, 0, { x: 0, z: 0, vx: 0, vz: -12 }, 2000, .32, step)
  const water = (x: number, mm = 6) => remainingWater(rows, x, .05, mm)
  expect(water(0)).toBeLessThan(.2)
  expect(water(.19)).toBeGreaterThan(8)
  expect(water(.19)).toBeCloseTo(water(-.19))
  expect(water(.6)).toBe(6)
  expect(remainingWater(rows, 0, -.1, 6)).toBe(6)
  expect(remainingWater(rows, 0, .12, 6)).toBe(6)
  settleWater(rows, .4)
  expect(water(.29)).toBeGreaterThan(water(.19))
  expect(water(0, 12) / 12).toBeGreaterThan(water(0, 1))
  settleWater(rows, 1.4)
  expect(rows).toHaveLength(0)
  expect(water(0)).toBe(6)
})

it('does not bridge a skip or a turn, and bounds history under rapid changes of load', () => {
  const rows: Sweep[] = []
  function roll(x: number, z: number, vx: number, vz: number, load = 2300) {
    settleWater(rows, step)
    sweepWater(rows, 1, { x, z, vx, vz }, load, .3, step)
  }
  roll(0, 0, 0, 0)
  roll(0, 0, 12, 0, 0)
  expect(rows).toHaveLength(0)
  for (let i = 1; i <= 16; i++) roll(i / 10, 0, 12, 0)
  expect(rows).toHaveLength(1)
  roll(1.6, -.1, 0, -12)
  expect(rows).toHaveLength(2)
  settleWater(rows, .15)
  roll(1.6, -2, 0, -12)
  expect(remainingWater(rows, 1.6, -1, 5)).toBe(5)
  for (let i = 1; i <= 100; i++) roll(1.6, -2 - i / 10, 0, -12, i % 2 ? 2600 : 120)
  expect(rows).toHaveLength(maxSweeps)
  expect(remainingWater(rows, .8, 0, 5)).toBe(5)
  // The penultimate step carried the full load, the last only 120 N.
  expect(remainingWater(rows, 1.6, -11.85, 5)).toBeLessThan(1)
  const light = remainingWater(rows, 1.6, -11.95, 5)
  expect(light).toBeGreaterThan(3)
  expect(light).toBeLessThan(4)
})

it('changes the drag of a second crossing, survives exact replay and forgets water on repositioning', () => {
  const p = new Plane(), input = { ...neutral, engine: 0, rpm: 0, pitch: 1 }
  p.place(0, -50, 0)
  p.vz = -20
  p.surfaceWetness = 1
  let start = ''
  for (let i = 0; i < 360; i++) {
    start = JSON.stringify(p.snapshot())
    p.tick(input)
    if (p.wheelContacts[0].load > 500 && (p.wheelContacts[0].surface?.puddle ?? 0) > 2) break
  }
  const { x, z } = p.impacts.spray[0]
  const full = sampleSurface(x, z, 1).puddle!
  expect(full).toBeGreaterThan(2)
  expect(p.wheelContacts[0].surface?.puddle).toBeCloseTo(full)
  const second = new Plane()
  second.restore(JSON.parse(start))
  sweepWater(second.puddleRuns, 1, { x: x + .05, z, vx: 12, vz: 0 }, 2400, .32, step)
  const tape = new TapeRecorder(second)
  function tick() {
    tape.before(second, input)
    second.tick(input)
    tape.after(second)
  }
  tick()
  const reduced = second.wheelContacts[0].surface!.puddle!
  expect(reduced).toBeLessThan(.1 * full)
  expect(second.vz).toBeLessThan(p.vz)
  console.log('First and second crossing depth in mm, forward velocity retained in m/s', full, reduced, p.vz - second.vz)
  for (let i = 0; i < 120; i++) tick()
  expect(replay(JSON.parse(JSON.stringify(tape.tape)))).toBeUndefined()
  expect(second.puddleRuns.length).toBeGreaterThan(0)
  second.place(0, -50, 0)
  expect(second.puddleRuns).toHaveLength(0)
})
