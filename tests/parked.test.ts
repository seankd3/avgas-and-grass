import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { Plane, neutral, step, type Controls } from '../src/flight'
import { moorings } from '../src/player/moorings'

const nobody: Controls = { ...neutral, rpm: 0, empty: true }
function parked() {
  const p = new Plane()
  while (!p.asleep) p.tick(nobody)
  const root = new T.Group()
  const pose = () => {
    root.position.set(p.x, p.y, p.z)
    root.rotation.set(p.pitch, -p.heading, -p.bank, 'YXZ')
    root.updateMatrixWorld()
  }
  pose()
  return { p, ties: moorings(new T.Group(), root, p) }
}
// main.ts's rule on foot: asleep, the step is skipped.
function stand(p: Plane, seconds: number, c = nobody) {
  for (let i = 0; i < seconds / step; i++) if (c.rpm !== 0 || !p.asleep) p.tick(c)
}
// Wind blowing onto the airplane from `from` radians off the nose, gusting by 15 %.
function gale(p: Plane, ms: number, from: number, seconds: number) {
  const to = p.heading + from + Math.PI
  let t = 0
  p.weather = {
    wind: () => {
      const g = ms * (1 + 0.15 * Math.sin((t += step) * 3))
      return { x: g * Math.sin(to), y: 0, z: -g * Math.cos(to) }
    },
  }
  stand(p, seconds)
}
const at = (p: Plane) => [p.x, p.y, p.z, p.heading, p.pitch, p.bank]
const drift = (p: Plane, was: number[]) => Math.hypot(p.x - was[0], p.z - was[2])

describe('a parked airplane', { timeout: 60_000 }, () => {
  it('does not move by a single bit in calm air', () => {
    const { p } = parked()
    const was = at(p)
    p.weather = { wind: { x: 1.4, y: 0, z: -0.8 } }
    stand(p, 60)
    expect(at(p)).toEqual(was)
  })
  it('swings its nose into a blow, and stays put tied down', () => {
    const free = parked().p,
      was = at(free)
    gale(free, 15, Math.PI / 2, 8)
    expect(free.heading - was[3]).toBeGreaterThan(1) // toward the wind on its right
    const { p, ties } = parked(),
      then = at(p)
    for (const i of [0, 1, 2]) expect(ties.tie(i)).toBe(true)
    gale(p, 25, Math.PI / 2, 8)
    expect(drift(p, then)).toBeLessThan(0.6)
    expect(Math.abs(p.heading - then[3])).toBeLessThan(0.3)
    expect(p.moorings.ropes.every(Boolean)).toBe(true)
  })
  it('draws its stakes in a storm no rope could hold, and hurts nobody', () => {
    const { p, ties } = parked()
    for (const i of [0, 1, 2]) ties.tie(i)
    gale(p, 35, Math.PI / 2, 8)
    expect(p.moorings.ropes.some((r) => !r)).toBe(true)
    expect(p.impacts.injury).toBe(0)
    expect(p.crash).toBe('')
  })
  it('runs away with its engine left running, unless it is chocked', () => {
    const running = { ...nobody, rpm: 1300 }
    const free = parked().p,
      was = at(free)
    stand(free, 5, running)
    expect(drift(free, was)).toBeGreaterThan(2)
    const { p, ties } = parked(),
      then = at(p)
    ties.block(0)
    ties.block(1)
    stand(p, 5, running)
    expect(drift(p, then)).toBeLessThan(0.1)
    ties.block(0)
    ties.block(1)
    stand(p, 5, running)
    expect(drift(p, then)).toBeGreaterThan(2)
  })
  it('starts each flight untied, and keeps its tyres while it is moored', () => {
    const { p, ties } = parked()
    ties.tie(2)
    p.swap()
    expect(p.wheels).toBe('Tundra')
    p.reset()
    expect(ties.any()).toBe(false)
  })
})
