import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { step } from '../flight'
import { Hanging, Pendulum } from './hanging'

const room = { left: 0.9, right: 0.8, fore: 0.45, aft: 0.9 }
// An airplane flying level at 30 m/s, banked, turning at `rate` rad/s.
function flown(bank: number, rate: number, hz: number, seconds = 12) {
  const cabin = new Hanging()
  const charm = cabin.add(new Pendulum(0.1, room), () => {})
  const p = { vx: 0, vy: 0, vz: -30, heading: 0, pitch: 0, bank: 0 }
  let lag = 0,
    t = 0,
    widest = 0
  for (let f = 0; f < seconds * hz; f++)
    for (lag += 1 / hz; lag >= step - 1e-9; lag -= step) {
      t += step
      const share = Math.min(1, t / 3)
      p.bank = bank * share
      p.heading += rate * share * step
      p.vx = 30 * Math.sin(p.heading)
      p.vz = -30 * Math.cos(p.heading)
      cabin.step(p)
      widest = Math.max(widest, Math.abs(charm.hang.x))
    }
  return { lean: Math.atan2(charm.hang.x, -charm.hang.y), widest, hang: charm.hang }
}
const bank = 20 * (Math.PI / 180)
const coordinated = (9.81 * Math.tan(bank)) / 30

describe('what hangs in the cabin', () => {
  it('stays centred in a coordinated turn', () => expect(Math.abs(flown(bank, coordinated, 60).lean)).toBeLessThan(0.02))
  it('leans to the low wing in a slip and to the outside in a skid', () => {
    expect(flown(bank, 0, 60).lean).toBeCloseTo(bank, 2)
    expect(flown(0, coordinated, 60).lean).toBeCloseTo(-bank, 2)
  })
  it('swings the same at 30 and 60 frames a second', () => {
    const a = flown(bank, coordinated, 30, 2),
      b = flown(bank, coordinated, 60, 2)
    expect(a.hang.distanceTo(b.hang)).toBeLessThan(1e-9)
  })
  it('never swings past the room it has, however hard it is thrown', () => {
    const p = new Pendulum(0.1, room),
      pull = new T.Vector3()
    let [right, left, fore, aft, up] = [0, 0, 0, 0, -1]
    for (let i = 0; i < 12000; i++) {
      pull.set(60 * Math.sin(i * 0.05), 40 * Math.sin(i * 0.013), 60 * Math.cos(i * 0.031))
      p.step(pull)
      const { x, y, z } = p.hang
      up = Math.max(up, y)
      right = Math.max(right, x / -y)
      left = Math.max(left, x / y)
      fore = Math.max(fore, z / y)
      aft = Math.max(aft, z / -y)
    }
    expect(up).toBeLessThan(0)
    expect(right).toBeLessThan(room.right + 1e-9)
    expect(left).toBeLessThan(room.left + 1e-9)
    expect(fore).toBeLessThan(room.fore + 1e-9)
    expect(aft).toBeLessThan(room.aft + 1e-9)
  })
})
