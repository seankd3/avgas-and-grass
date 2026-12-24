import { expect, it } from 'vitest'
import { wrap } from '../paper'
import { Plume } from '../smoke'

const out = { x: 0, z: 0 }
const at = (p: Plume, age: number) => ({ ...p.drift(age, out) })

it('leans the way the wind blows', () => {
  const p = new Plume((w) => w.set(-3, 0, 4))
  p.advance(1)
  const d = at(p, 20)
  expect(Math.atan2(d.z, d.x)).toBeCloseTo(Math.atan2(4, -3), 5)
  expect(Math.hypot(d.x, d.z)).toBeGreaterThan(80)
  expect(Math.hypot(d.x, d.z)).toBeLessThan(100)
  expect(at(new Plume((w) => w.set(0, 0, 0)), 20)).toEqual({ x: 0, z: 0 })
})

it('bends from the fire outward when the wind shifts', () => {
  let east = 5
  const p = new Plume((w) => w.set(east, 0, 0))
  p.advance(5)
  east = -5
  for (let i = 0; i < 60; i++) p.advance(0.1)
  expect(at(p, 4).x).toBeLessThan(-5) // young smoke goes the new way
  expect(at(p, 28).x).toBeGreaterThan(40) // old smoke is still where the old wind took it
})

it('draws the same plume at any frame rate, gusts included', () => {
  const run = (fps: number) => {
    let n = 0
    const p = new Plume((w) => w.set(4 + 3 * Math.sin(n++ * 0.13), 0, Math.cos(n * 0.07)))
    for (let i = 0; i < 20 * fps; i++) p.advance(1 / fps)
    return [2, 9, 25].map((a) => at(p, a))
  }
  const [a, b] = [run(30), run(144)]
  a.forEach((d, i) => {
    expect(d.x).toBeCloseTo(b[i].x, 3)
    expect(d.z).toBeCloseTo(b[i].z, 3)
  })
})

it('breaks a word too long for the paper instead of running off it', () => {
  const c = { measureText: (s: string) => ({ width: s.length * 10 }) } as unknown as CanvasRenderingContext2D
  const lines = wrap(c, 'to Llanfairpwllgwyngyllgogerychwyrndrobwll today', 120)
  expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(12)
  expect(lines.join('').replace(/ /g, '')).toBe('toLlanfairpwllgwyngyllgogerychwyrndrobwlltoday')
  expect(wrap(c, 'Eggs, 30 doz', 120)).toEqual(['Eggs, 30 doz'])
})
