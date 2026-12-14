import { expect, it } from 'vitest'
import { neutral } from '../flight'
import { ControlMotion } from './controls'

const pilot = { trim: 0, throttle: 0, input: { ...neutral, pitch: 1, roll: -1, rudder: 1 } }

it('limits travel, ignores zero-time collision probes and reverses without overshoot', () => {
  const m = new ControlMotion()
  m.update(pilot, 0, true)
  expect(m).toEqual(new ControlMotion())
  m.update(pilot, 1 / 60, true)
  expect(m.pitch).toBeCloseTo(0.1)
  expect(m.roll).toBeCloseTo(-0.1)
  expect(m.rudder).toBeCloseTo(2.5 / 60)
  for (let i = 0; i < 60; i++) {
    const previous = m.pitch
    m.update({ ...pilot, input: { ...neutral, pitch: -1 } }, 1 / 60, true)
    expect(m.pitch).toBeLessThanOrEqual(previous)
    expect(m.pitch).toBeGreaterThanOrEqual(-1)
  }
  expect(m.pitch).toBeCloseTo(-1)
})

it('reads throttle position, independent heel brakes and trim, then releases pedals on exit', () => {
  const m = new ControlMotion()
  const input = { ...pilot.input, power: -1, brake: true, brakeLeft: 0, brakeRight: 1 }
  const p = { input, trim: 0.65, throttle: 0.73 }
  for (let i = 0; i < 180; i++) m.update(p, 1 / 60, true)
  expect(m.throttle).toBeCloseTo(0.73)
  expect(m.trim).toBeCloseTo(0.65)
  expect(m.leftBrake).toBe(0)
  expect(m.rightBrake).toBeCloseTo(1)
  for (let i = 0; i < 60; i++) m.update(p, 1 / 60, false)
  expect(m.rightBrake).toBeCloseTo(0)
  expect(m.rudder).toBeCloseTo(0)
  expect(m.trim).toBeCloseTo(0.65)
})

it('uses four flap detents and follows actual travel when the flight model supplies it', () => {
  const m = new ControlMotion()
  for (const [i, degrees] of [0, 15, 30, 50].entries()) {
    for (let j = 0; j < 120; j++) m.update({ ...pilot, flaps: i / 3 }, 1 / 60, true)
    expect(m.flapLever).toBeCloseTo(i / 3)
    expect(m.flap).toBeCloseTo(degrees)
  }
  for (let j = 0; j < 120; j++) m.update({ ...pilot, flaps: 0, flap: 1 / 3 }, 1 / 60, true)
  expect(m.flapLever).toBeCloseTo(0)
  expect(m.flap).toBeCloseTo(15)
})
