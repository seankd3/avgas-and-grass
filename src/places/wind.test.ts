import { expect, it } from 'vitest'
import { strips } from '../land'
import { Yard } from './yard'
import { SmokeDrift, windsock } from './wind'

it('keeps the hoop fixed, hangs slack in calm air and inflates downwind without stretching', () => {
  const { fly, pieces } = windsock(new Yard(strips[0], []))
  const { position, normal } = pieces.merged!.attributes
  const tail: number[] = []
  for (let i = 0; i < position.count; i++) if (position.getX(i) > 2.59) tail.push(i)
  const mean = (axis: number) => tail.reduce((s, i) => s + position.getComponent(i, axis), 0) / tail.length
  const hoop = position.clone()
  fly(12, 0, 0)
  expect(mean(1)).toBeLessThan(-1.9)
  expect(mean(0)).toBeLessThan(1)
  expect(fly(15, 0, 10)).toBeCloseTo(-Math.PI / 2)
  expect(mean(0)).toBeGreaterThan(2.5)
  expect(mean(1)).toBeGreaterThan(-0.4)
  const frozen = position.array.slice()
  fly(15, -10, 0)
  expect(position.array).toEqual(frozen)
  expect(fly(15.05, 10, 0)).toBeLessThan(-1)
  expect(fly(18, 10, 0)).toBeCloseTo(0)
  expect(normal.array.every(Number.isFinite)).toBe(true)
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(hoop.getX(i)) > 0.02) continue
    for (const j of [0, 1, 2]) expect(position.getComponent(i, j)).toBe(hoop.getComponent(i, j))
  }
})

it('turns fresh smoke with the wind while older smoke keeps its previous drift', () => {
  for (const frames of [1, 30, 144]) {
    const smoke = new SmokeDrift()
    smoke.update(1, 4, 0)
    for (let i = 1; i <= frames; i++) smoke.update(1 + i / frames, 0, 3)
    expect(smoke.path[1].x).toBe(0)
    expect(smoke.path[1].y).toBeCloseTo(3)
    expect(smoke.path[10].x).toBeCloseTo(36)
    smoke.update(2.5, 0, 3)
    expect(smoke.path[10].x).toBeCloseTo(34)
    expect(smoke.path[10].y).toBeCloseTo(4.5)
    smoke.update(2.5, -1, 0)
    expect(smoke.path[10].x).toBeCloseTo(34)
    smoke.update(50, -1, 0)
    expect(smoke.path[15].x).toBe(-15)
    smoke.update(0, 0, 0)
    expect(smoke.path.every(v => !v.length())).toBe(true)
  }
})
