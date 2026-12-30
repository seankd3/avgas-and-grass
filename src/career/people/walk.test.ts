import { describe, expect, it } from 'vitest'
import { Walk, type Footing } from './walk'

type Box = [x: number, z: number, w: number, d: number]
const land = (walls: Box[] = [], water?: (x: number, z: number) => number): Footing => ({
  height: (x, z) => 0.03 * x + 0.05 * Math.sin(z * 0.7),
  depth: (x, z) => water?.(x, z) ?? 0,
  clear: (x, z) => !walls.some(([bx, bz, w, d]) => Math.abs(x - bx) < w / 2 + 0.3 && Math.abs(z - bz) < d / 2 + 0.3),
})
const inside = (walls: Box[], x: number, z: number) => walls.some(([bx, bz, w, d]) => Math.abs(x - bx) < w / 2 && Math.abs(z - bz) < d / 2)
function go(w: Walk, to: { x: number; z: number }, seconds: number, fps = 60, each?: () => void) {
  w.target = to
  for (let i = 0; i < seconds * fps; i++) {
    w.update(1 / fps)
    each?.()
  }
  return Math.hypot(to.x - w.x, to.z - w.z)
}

describe('feet', () => {
  it('never slide while they are down, straight, turning, limping or hurrying', () => {
    for (const [limp, pace] of [[0, 1.4], [1, 1.4], [0, 2.3], [0, 0.7]]) {
      const w = new Walk(land())
      w.place(0, 0, 0)
      w.limp = limp
      w.pace = w.hurry = pace
      let worst = 0, steps = 0
      const last = w.drawn.feet.map((f) => ({ ...f }))
      const watch = () => w.drawn.feet.forEach((f, i) => {
        if (f.swing >= 1 && last[i].swing >= 1 && f.lift === 0 && last[i].lift === 0) worst = Math.max(worst, Math.hypot(f.x - last[i].x, f.z - last[i].z))
        if (f.swing < 1 && last[i].swing >= 1) steps++
        Object.assign(last[i], f)
      })
      go(w, { x: 0, z: 14 }, 12, 144, watch)
      go(w, { x: 9, z: 6 }, 12, 144, watch)
      expect(worst).toBeLessThan(0.005)
      expect(steps).toBeGreaterThan(20)
    }
  })
  it('keep at least one on the ground, and both under a person who has stopped', () => {
    const w = new Walk(land())
    w.place(0, 0, 1)
    go(w, { x: 3, z: 12 }, 12, 60, () => expect(w.feet.some((f) => f.swing >= 1)).toBe(true))
    expect(w.speed).toBe(0)
    for (const f of w.feet) {
      expect(f.swing).toBe(1)
      expect(Math.hypot(f.x - w.x, f.z - w.z)).toBeLessThan(0.3)
    }
  })
  it('come down in the same places at 30 and 144 frames a second', () => {
    const run = (fps: number) => {
      const w = new Walk(land())
      w.place(0, 0, 0)
      go(w, { x: 5, z: 9 }, 5, fps)
      return [w.x, w.z, w.yaw, w.feet[0].x, w.feet[1].z]
    }
    const a = run(30), b = run(144)
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 1))
  })
})

describe('getting there', () => {
  const house: Box[] = [[0, 8, 8, 6]]
  const trap: Box[] = [[0, 10, 6, 0.4], [-3, 7, 0.4, 6], [3, 7, 0.4, 6]]
  it.each([['a house', house, { x: 0, z: 16 }], ['a dead end', trap, { x: 0, z: 15 }]] as const)('walks round %s without passing through it', (_, walls, to) => {
    const w = new Walk(land([...walls]))
    w.place(0, 0, 0)
    let through = false
    const left = go(w, to, 60, 60, () => (through ||= inside([...walls], w.x, w.z)))
    expect(through).toBe(false)
    expect(left).toBeLessThan(2.4)
  })
  it('gets out by the nearest way when set down against something', () => {
    const w = new Walk(land([[0, 0, 2, 5]]))
    w.place(1.1, 0, 0)
    expect(go(w, { x: 9, z: 0 }, 15)).toBeLessThan(2)
  })
  it('stops at deep water rather than wading in, and crosses a shallow', () => {
    const river = (deep: number) => (_: number, z: number) => (z > 6 && z < 9 ? deep : 0)
    const w = new Walk(land([], river(1.2)))
    w.place(0, 0, 0)
    let deepest = 0
    go(w, { x: 0, z: 15 }, 30, 60, () => (deepest = Math.max(deepest, w.z)))
    expect(deepest).toBeLessThan(6)
    const s = new Walk(land([], river(0.2)))
    s.place(0, 0, 0)
    expect(go(s, { x: 0, z: 15 }, 20)).toBeLessThan(2.4)
  })
  it('follows a route when it is given one', () => {
    const w = new Walk(land(), 1, (from, to) => (from.z < 5 ? { x: 6, z: 6 } : to))
    w.place(0, 0, 0)
    let far = 0
    go(w, { x: 0, z: 14 }, 20, 60, () => (far = Math.max(far, w.x)))
    expect(far).toBeGreaterThan(3)
  })
})
