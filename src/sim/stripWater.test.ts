import { expect, it } from 'vitest'
import { glsl } from '../../tests/glsl'
import { strata } from '../env/alpine/strata'
import { pave } from '../env/patch'
import { neutral, Plane } from '../flight'
import { localPoint, outposts, strips } from '../land'
import { replay, TapeRecorder } from '../record/tape'
import { sampleSurface } from '../surface'
import { puddleForce } from './damage'
import { stripWaterLib } from './stripWater'

it('draws the water each wheel encounters across all surveyed runway headings and materials', () => {
  const shader = glsl(strata.slice(strata.indexOf('float dice'), strata.indexOf('// wander()')) + stripWaterLib)
  const field = new Float32Array(4)
  let count = 0, maxError = 0
  for (const strip of [...strips, ...outposts]) {
    const areas = [0, 0, 0, 0]
    for (let i = 0; i < 600; i++) {
      const across = i % 3 ? Math.sin(i) * (strip.width / 2 - .05) : 1.07
      const along = ((i * .61803399) % 1 - .5) * (strip.length - .1)
      const { x, z } = localPoint(strip, across, along)
      pave(x, z, strip, field, 0)
      const [u, v, w, code] = field, kind = Math.floor(code / 1000)
      const edge = Math.max(Math.abs(u) - w, Math.abs(v) - (code - 1000 * kind))
      let prior = 0
      for (const [j, wet] of [0, .4, .75, 1].entries()) {
        const mm = sampleSurface(x, z, wet, strip.y).puddle ?? 0
        const drawn = shader.stripWater([x, z], [u, v], edge, kind, wet)
        maxError = Math.max(maxError, Math.abs(mm - drawn))
        if (mm < prior || mm > 12) throw Error('Non-monotonic or excessive water on ' + strip.name)
        prior = mm
        if (mm > 0) areas[j]++
        count++
      }
    }
    if (strip.surface === 'grass' || strip.surface === 'ice') expect(areas).toEqual([0, 0, 0, 0])
    else {
      expect(areas[0]).toBe(0)
      expect(areas[1]).toBeLessThan(areas[3])
      expect(areas[3]).toBeGreaterThan(0)
      expect(areas[3]).toBeLessThan(300)
    }
  }
  console.log('Runway depth comparisons and largest difference in mm', count, maxError)
  expect(maxError).toBeLessThan(.001)
}, 30000)

it('keeps the parked tyre planted and unloads low pressure tyres sooner in deeper water', () => {
  const force = (mm: number, speed: number, tyre: 'Standard' | 'Tundra' = 'Tundra') => puddleForce(mm, speed, .24, 2500, tyre)
  expect(force(10, 0)).toEqual({ grip: 1, drag: 0 })
  expect(force(0, 25)).toEqual({ grip: 1, drag: 0 })
  expect(force(6, 5).grip).toBe(1)
  expect(force(6, 14).grip).toBeLessThan(force(6, 14, 'Standard').grip)
  expect(force(6, 14).grip).toBeLessThan(force(1, 14).grip)
  expect(force(6, 14).drag).toBeGreaterThan(force(1, 14).drag)
  expect(force(12, 50).drag).toBeLessThan(2500 * .15)
})

it('lets a short splash sound past the trailing edge and clears it on repositioning', () => {
  const p = new Plane()
  p.place(0, -50, 0)
  p.vz = -20
  p.surfaceWetness = 1
  const input = { ...neutral, engine: 0, rpm: 0, pitch: 1 }
  for (let i = 0; i < 360 && !p.impacts.spray.some(w => w.rush > .25); i++) p.tick(input)
  const wheel = p.impacts.spray.find(w => w.rush > .25)!
  expect(wheel).toBeDefined()
  expect(p.snapshot().wheelContacts[0]).not.toHaveProperty('rush')
  const peak = wheel.rush
  expect(peak).toBeLessThanOrEqual(1)
  p.surfaceWetness = 0
  p.tick(input)
  expect(p.wheelContacts[p.impacts.spray.indexOf(wheel)].surface?.puddle).toBeUndefined()
  expect(wheel.rush).toBeGreaterThan(peak * .8)
  for (let i = 0; i < 24; i++) p.tick(input)
  expect(wheel.rush).toBeLessThan(peak * .1)
  p.place(0, -50, 0)
  expect(p.impacts.spray.every(w => !w.rush)).toBe(true)
})

it('crosses pools one wheel at a time and replays a wet rollout exactly', () => {
  const p = new Plane()
  p.place(0, -50, 0)
  p.vz = -17
  p.surfaceWetness = 1
  const tape = new TapeRecorder(p)
  let split = 0, wet = 0, peak = 0
  for (let i = 0; i < 480; i++) {
    const input = { ...neutral, engine: 0, rpm: 0, pitch: 1 }
    tape.before(p, input)
    p.tick(input)
    tape.after(p)
    const [left, right] = p.wheelContacts.map(w => w.load > 0 ? w.surface?.puddle ?? 0 : 0)
    if (left || right) wet++
    if (Math.abs(left - right) > 1) split++
    peak = Math.max(peak, left, right)
  }
  console.log('Wet and asymmetric steps, peak mm', wet, split, peak)
  expect(split).toBeGreaterThan(0)
  expect(wet).toBeLessThan(480)
  expect(p.crash).toBe('')
  expect(replay(JSON.parse(JSON.stringify(tape.tape)))).toBeUndefined()
})
